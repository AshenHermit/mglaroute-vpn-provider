import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SettingsService } from '../settings/settings.service';
import { ProviderProxy } from './provider.entity';
import { ProviderProxyEndpoint, ProviderEndpointProtocol } from './provider-endpoint.entity';

export const GEONODE_BASE_URL = 'https://proxylist.geonode.com/api/proxy-list';
export const GEONODE_URL =
  `${GEONODE_BASE_URL}?country=RU&page=1&limit=500&sort_by=responseTime&sort_type=asc`;

const PLAIN_PROTOCOLS: ProviderEndpointProtocol[] = ['socks5', 'http', 'https'];

function isPlainProtocol(protocol: string): protocol is ProviderEndpointProtocol {
  return PLAIN_PROTOCOLS.includes(protocol as ProviderEndpointProtocol);
}

export interface GeoNodeProxyRow {
  asn?: number | string;
  isp?: string;
  org?: string;
  ip?: string;
  port?: number | string;
  protocols?: string[];
  uptime?: number | string;
  upTime?: number | string;
  responseTime?: number | string;
  lastChecked?: string | number | Date | null;
}

export interface GeoNodeSyncResult {
  providers: number;
  endpoints: number;
  skippedSocks4: number;
}

export interface GeoNodeSyncProviderResult {
  endpoints: number;
  skippedSocks4: number;
}

interface SyncRowOutcome {
  endpoints: number;
  skippedSocks4: number;
}

interface ProviderIdentity {
  asn: string;
  slug: string;
}

interface HealthInfo {
  lastCheckedAt: Date;
  lastCheckOk: boolean;
  healthLatencyMs: number | null;
}

@Injectable()
export class GeoNodeSyncService {
  private readonly logger = new Logger(GeoNodeSyncService.name);

  constructor(
    @InjectRepository(ProviderProxy)
    private readonly providersRepository: Repository<ProviderProxy>,
    @InjectRepository(ProviderProxyEndpoint)
    private readonly endpointsRepository: Repository<ProviderProxyEndpoint>,
    private readonly settingsService: SettingsService,
  ) {}

  async syncAll(): Promise<GeoNodeSyncResult> {
    const rows = await this.fetchProxyList();
    let endpoints = 0;
    let skippedSocks4 = 0;
    const seenSlugs = new Set<string>();
    const processedEndpoints = new Set<string>();
    for (const row of rows) {
      const identity = this.normalizeIdentity(row);
      if (!identity) continue;
      if (!seenSlugs.has(identity.slug)) {
        seenSlugs.add(identity.slug);
      }
      let provider = await this.providersRepository.findOne({
        where: { slug: identity.slug },
      });
      if (!provider) {
        const isp = row.isp || row.org || 'Unknown';
        const created = this.providersRepository.create({
          slug: identity.slug,
          name: isp,
          asn: identity.asn,
          isp,
          enabled: true,
        });
        provider = await this.providersRepository.save(created);
      }
      const outcome = await this.syncRow(provider, row, processedEndpoints);
      endpoints += outcome.endpoints;
      skippedSocks4 += outcome.skippedSocks4;
    }
    return { providers: seenSlugs.size, endpoints, skippedSocks4 };
  }

  async syncProvider(provider: ProviderProxy): Promise<GeoNodeSyncProviderResult> {
    const rows = await this.fetchProxyList();
    let endpoints = 0;
    let skippedSocks4 = 0;
    const processedEndpoints = new Set<string>();
    for (const row of rows) {
      const identity = this.normalizeIdentity(row);
      if (!identity || identity.slug !== provider.slug) continue;
      const outcome = await this.syncRow(provider, row, processedEndpoints);
      endpoints += outcome.endpoints;
      skippedSocks4 += outcome.skippedSocks4;
    }
    return { endpoints, skippedSocks4 };
  }

  private normalizeIdentity(row: GeoNodeProxyRow): ProviderIdentity | null {
    const match = /^(?:AS)?(\d+)$/.exec(String(row.asn ?? '').trim());
    if (!match) return null;
    return { asn: `AS${match[1]}`, slug: `as${match[1]}` };
  }

  private async syncRow(
    provider: ProviderProxy,
    row: GeoNodeProxyRow,
    processed: Set<string>,
  ): Promise<SyncRowOutcome> {
    const protocols = Array.isArray(row.protocols) ? row.protocols : [];
    const protocol = protocols[0];
    if (!protocol || !isPlainProtocol(protocol)) {
      const onlySocks4 = protocols.length > 0 && protocols.every((p) => p === 'socks4');
      return { endpoints: 0, skippedSocks4: onlySocks4 ? 1 : 0 };
    }
    const host = row.ip;
    const port = Number(row.port);
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      return { endpoints: 0, skippedSocks4: 0 };
    }
    const key = `${protocol}|${host}|${port}`;
    const existing = await this.endpointsRepository.findOne({
      where: { providerId: provider.id, protocol, host, port },
    });
    if (existing && existing.configUri !== null) {
      return { endpoints: 0, skippedSocks4: 0 };
    }
    const health = this.healthFromRow(row);
    if (existing) {
      existing.lastCheckedAt = health.lastCheckedAt;
      existing.lastCheckOk = health.lastCheckOk;
      existing.healthLatencyMs = health.healthLatencyMs;
      await this.endpointsRepository.save(existing);
    } else {
      const endpoint = this.endpointsRepository.create({
        providerId: provider.id,
        protocol,
        host,
        port,
        configUri: null,
        priority: 0,
        enabled: true,
        lastCheckedAt: health.lastCheckedAt,
        lastCheckOk: health.lastCheckOk,
        healthLatencyMs: health.healthLatencyMs,
      });
      await this.endpointsRepository.save(endpoint);
    }
    if (!processed.has(key)) {
      processed.add(key);
      return { endpoints: 1, skippedSocks4: 0 };
    }
    return { endpoints: 0, skippedSocks4: 0 };
  }

  private healthFromRow(row: GeoNodeProxyRow): HealthInfo {
    const lastCheckedAt = this.dateFromRow(row.lastChecked);
    const uptime = this.toNumber(row.upTime ?? row.uptime);
    const responseTime = this.toNumber(row.responseTime);
    return {
      lastCheckedAt,
      lastCheckOk: uptime > 0 && responseTime > 0,
      healthLatencyMs: responseTime > 0 ? responseTime : null,
    };
  }

  private dateFromRow(value: unknown): Date {
    if (value instanceof Date) return value;
    if (typeof value === 'string' || typeof value === 'number') {
      const raw = String(value).trim();
      if (/^\d+(?:\.\d+)?$/.test(raw)) {
        const numeric = Number(raw);
        return new Date(numeric < 1e12 ? numeric * 1000 : numeric);
      }
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  }

  private toNumber(value: unknown): number {
    if (value === null || value === undefined || value === '') return 0;
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  static buildUrl(countries: string, limit: number): string {
    const safeLimit = Number.isInteger(limit) && limit >= 1 && limit <= 500 ? limit : 500;
    const params = new URLSearchParams();
    if (countries) params.set('country', countries);
    params.set('page', '1');
    params.set('limit', String(safeLimit));
    params.set('sort_by', 'responseTime');
    params.set('sort_type', 'asc');
    return `${GEONODE_BASE_URL}?${params.toString()}`;
  }

  private async fetchProxyList(): Promise<GeoNodeProxyRow[]> {
    const settings = await this.settingsService.getSettings();
    const rawCountries = settings?.geonodeCountries ?? 'RU';
    const countries = (rawCountries ?? '')
      .split(',')
      .map((code) => code.trim().toUpperCase())
      .filter((code) => /^[A-Z]{2}$/.test(code));
    const limit = Number(settings?.geonodeLimit ?? 500);
    const urls = countries.length
      ? countries.map((code) => GeoNodeSyncService.buildUrl(code, limit))
      : [GeoNodeSyncService.buildUrl('', limit)];

    const rows: GeoNodeProxyRow[] = [];
    for (const url of urls) {
      try {
        const response = await axios.get(url, { proxy: false, timeout: 10000 });
        const payload = response.data as GeoNodeProxyRow[] | { data?: GeoNodeProxyRow[] } | undefined;
        if (Array.isArray(payload)) rows.push(...payload);
        else if (Array.isArray(payload?.data)) rows.push(...payload.data);
      } catch (err) {
        this.logger.error(
          `GeoNode proxy list fetch failed (${url}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return rows;
  }
}
