import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SettingsService } from '../settings/settings.service';
import {
  SpysOneClient,
  SpysOneHtmlParser,
  SpysOneProxyRow,
} from '../proxy-sources/spys-one';
import { ProviderProxy } from './provider.entity';
import { ProviderProxyEndpoint, ProviderEndpointProtocol } from './provider-endpoint.entity';
import { normalizeOrgSlug, resolveOrgAliasSlug } from './org-aliases';

export interface SpysOneSyncResult {
  providers: number;
  endpoints: number;
  skippedUnsupported: number;
  skippedInvalid: number;
}

export interface SpysOneSyncProviderResult {
  endpoints: number;
  skippedUnsupported: number;
  skippedInvalid: number;
}

function isUniqueViolation(error: unknown): boolean {
  const err = error as { code?: string; driverError?: { code?: string } };
  return err?.code === '23505' || err?.driverError?.code === '23505';
}

@Injectable()
export class SpysOneSyncService {
  private readonly logger = new Logger(SpysOneSyncService.name);
  private readonly parser = new SpysOneHtmlParser();

  constructor(
    @InjectRepository(ProviderProxy)
    private readonly providersRepository: Repository<ProviderProxy>,
    @InjectRepository(ProviderProxyEndpoint)
    private readonly endpointsRepository: Repository<ProviderProxyEndpoint>,
    private readonly client: SpysOneClient,
    private readonly settingsService: SettingsService,
  ) {}

  async syncAll(): Promise<SpysOneSyncResult> {
    const result: SpysOneSyncResult = {
      providers: 0,
      endpoints: 0,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    };
    const rows = await this.collectRows();
    if (rows === null) return result;

    const processedEndpoints = new Set<string>();
    const seenSlugs = new Set<string>();

    for (const row of rows.rows) {
      const provider = await this.resolveProvider(row, seenSlugs, result);
      if (!provider) continue;
      const created = await this.syncRow(provider, row, processedEndpoints);
      if (created) result.endpoints++;
    }
    result.skippedUnsupported = rows.skippedUnsupported;
    result.skippedInvalid = rows.skippedInvalid;
    return result;
  }

  async syncProvider(provider: ProviderProxy): Promise<SpysOneSyncProviderResult> {
    const result: SpysOneSyncProviderResult = {
      endpoints: 0,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    };
    const rows = await this.collectRows();
    if (rows === null) return result;

    const processedEndpoints = new Set<string>();
    for (const row of rows.rows) {
      if (this.providerSlugForRow(row) !== provider.slug) continue;
      const created = await this.syncRow(provider, row, processedEndpoints);
      if (created) result.endpoints++;
    }
    result.skippedUnsupported = rows.skippedUnsupported;
    result.skippedInvalid = rows.skippedInvalid;
    return result;
  }

  private async collectRows(): Promise<{
    rows: SpysOneProxyRow[];
    skippedUnsupported: number;
    skippedInvalid: number;
  } | null> {
    const settings = await this.settingsService.getSettings();
    if (!settings?.spysOneEnabled) return null;

    const countries = (settings.spysOneCountries ?? '')
      .split(',')
      .map((code) => code.trim().toUpperCase())
      .filter((code) => /^[A-Z]{2}$/.test(code));

    const rawXpp = Number(settings.spysOneXpp ?? 0);
    const xpp = Number.isInteger(rawXpp) && rawXpp >= 0 && rawXpp <= 5 ? rawXpp : 0;
    const rows: SpysOneProxyRow[] = [];
    let skippedUnsupported = 0;
    let skippedInvalid = 0;
    for (const country of countries) {
      let html: string | null;
      try {
        html = await this.client.fetchHtml(country, xpp);
      } catch (err) {
        this.logger.error(
          `spys.one fetch failed for ${country}: ${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }
      if (!html) continue;
      const parsed = this.parser.parse(html);
      rows.push(...parsed.rows);
      skippedUnsupported += parsed.skippedUnsupported;
      skippedInvalid += parsed.skippedInvalid;
    }
    return { rows, skippedUnsupported, skippedInvalid };
  }

  private providerSlugForRow(row: SpysOneProxyRow): string {
    const alias = resolveOrgAliasSlug(row.org);
    return alias ?? `org-${normalizeOrgSlug(row.org)}`;
  }

  private async resolveProvider(
    row: SpysOneProxyRow,
    seenSlugs: Set<string>,
    result: SpysOneSyncResult,
  ): Promise<ProviderProxy | null> {
    const alias = resolveOrgAliasSlug(row.org);
    if (alias) {
      const existing = await this.providersRepository.findOne({ where: { slug: alias } });
      if (existing) return existing;
    }
    const slug = `org-${normalizeOrgSlug(row.org)}`;
    const existing = await this.providersRepository.findOne({ where: { slug } });
    if (existing) return existing;

    const org = row.org?.trim() || 'Unknown';
    try {
      const created = this.providersRepository.create({
        slug,
        name: org,
        asn: 'UNKNOWN',
        isp: org,
        enabled: true,
      });
      const saved = await this.providersRepository.save(created);
      if (!seenSlugs.has(slug)) {
        seenSlugs.add(slug);
        result.providers++;
      }
      return saved;
    } catch (err) {
      if (isUniqueViolation(err)) {
        return this.providersRepository.findOne({ where: { slug } });
      }
      throw err;
    }
  }

  private async syncRow(
    provider: ProviderProxy,
    row: SpysOneProxyRow,
    processed: Set<string>,
  ): Promise<boolean> {
    const protocol = row.protocol as ProviderEndpointProtocol;
    const key = `${provider.id}|${protocol}|${row.host}|${row.port}`;
    if (processed.has(key)) return false;

    const existing = await this.endpointsRepository.findOne({
      where: { providerId: provider.id, protocol, host: row.host, port: row.port },
    });
    if (existing && existing.configUri !== null) return false;

    const lastCheckedAt = row.checkedAt ?? new Date();
    const healthLatencyMs = row.latency > 0 ? Math.round(row.latency * 1000) : null;

    if (existing) {
      existing.lastCheckedAt = lastCheckedAt;
      existing.lastCheckOk = row.lastCheckOk;
      existing.healthLatencyMs = healthLatencyMs;
      await this.endpointsRepository.save(existing);
    } else {
      const endpoint = this.endpointsRepository.create({
        providerId: provider.id,
        protocol,
        host: row.host,
        port: row.port,
        configUri: null,
        priority: 0,
        enabled: true,
        lastCheckedAt,
        lastCheckOk: row.lastCheckOk,
        healthLatencyMs,
      });
      try {
        await this.endpointsRepository.save(endpoint);
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        return false;
      }
    }
    processed.add(key);
    return true;
  }
}
