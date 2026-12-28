import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ParserService } from '../scanner/parser.service';
import { ProviderProxyEndpoint, ProviderEndpointProtocol } from './provider-endpoint.entity';
import { ProviderProxy } from './provider.entity';
import { CreateProviderDto } from './dto/create-provider.dto';
import { UpdateProviderDto } from './dto/update-provider.dto';
import { CreateProviderEndpointDto } from './dto/create-provider-endpoint.dto';
import { UpdateProviderEndpointDto } from './dto/update-provider-endpoint.dto';
import { SettingsService } from '../settings/settings.service';
import { GeoNodeSyncService } from './geonode-sync.service';
import { SpysOneSyncService } from './spys-one-sync.service';

export interface ProviderSyncAllResult {
  providers: number;
  endpoints: number;
  skippedSocks4: number;
  skippedUnsupported: number;
  skippedInvalid: number;
}

export interface ProviderSyncProviderResult {
  endpoints: number;
  skippedSocks4: number;
  skippedUnsupported: number;
  skippedInvalid: number;
}

const V2RAY_PROTOCOLS: ProviderEndpointProtocol[] = ['vless', 'vmess', 'trojan', 'ss'];
const PLAIN_PROTOCOLS: ProviderEndpointProtocol[] = ['socks5', 'http', 'https'];
const SUPPORTED_PROTOCOLS: ProviderEndpointProtocol[] = [...PLAIN_PROTOCOLS, ...V2RAY_PROTOCOLS];
const HOST_PATTERN =
  /^(?:(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z]{2,63}|(?:\d{1,3}\.){3}\d{1,3}|localhost)$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Postgres rejects non-uuid text compared with a uuid column, so guard before querying `id`. */
export function isUuid(value: string | null | undefined): boolean {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function isUniqueViolation(error: unknown): boolean {
  const err = error as { code?: string; driverError?: { code?: string } };
  return err?.code === '23505' || err?.driverError?.code === '23505';
}

@Injectable()
export class ProvidersService {
  private readonly logger = new Logger(ProvidersService.name);

  constructor(
    @InjectRepository(ProviderProxy)
    private providersRepository: Repository<ProviderProxy>,
    @InjectRepository(ProviderProxyEndpoint)
    private endpointsRepository: Repository<ProviderProxyEndpoint>,
    private parserService: ParserService,
    private geoNodeSyncService: GeoNodeSyncService,
    private spysOneSyncService: SpysOneSyncService,
    private settingsService: SettingsService,
  ) {}

  async list(enabledOnly = false): Promise<ProviderProxy[]> {
    return enabledOnly
      ? this.providersRepository.find({ where: { enabled: true } })
      : this.providersRepository.find();
  }

  async findOne(idOrSlug: string): Promise<ProviderProxy> {
    const provider = await this.findByIdOrSlug(idOrSlug);
    if (!provider) throw new NotFoundException(`Provider ${idOrSlug} not found`);
    return provider;
  }

  async resolve(idOrSlug: string): Promise<ProviderProxy | null> {
    const provider = await this.findByIdOrSlug(idOrSlug);
    return provider?.enabled ? provider : null;
  }

  /**
   * Lookup by uuid `id` or by `slug`. Non-uuid input only queries `slug`, because
   * Postgres casts the parameter to uuid for the `id` column and throws otherwise.
   */
  private findByIdOrSlug(idOrSlug: string): Promise<ProviderProxy | null> {
    if (!isUuid(idOrSlug)) {
      return this.providersRepository.findOne({ where: { slug: idOrSlug } });
    }
    return this.providersRepository.findOne({
      where: [{ id: idOrSlug }, { slug: idOrSlug }],
    });
  }

  async syncAll(): Promise<ProviderSyncAllResult> {
    const combined: ProviderSyncAllResult = {
      providers: 0,
      endpoints: 0,
      skippedSocks4: 0,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    };
    const settings = await this.settingsService.getSettings();
    if (settings?.geonodeEnabled !== false) {
      try {
        const geo = await this.geoNodeSyncService.syncAll();
        combined.providers += geo.providers;
        combined.endpoints += geo.endpoints;
        combined.skippedSocks4 += geo.skippedSocks4;
      } catch (err) {
        this.logger.error(
          `GeoNode sync failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (settings?.spysOneEnabled) {
      try {
        const spys = await this.spysOneSyncService.syncAll();
        combined.providers += spys.providers;
        combined.endpoints += spys.endpoints;
        combined.skippedUnsupported += spys.skippedUnsupported;
        combined.skippedInvalid += spys.skippedInvalid;
      } catch (err) {
        this.logger.error(
          `spys.one sync failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return combined;
  }

  async syncProvider(idOrSlug: string): Promise<ProviderSyncProviderResult> {
    const provider = await this.resolve(idOrSlug);
    if (!provider) throw new NotFoundException(`Provider ${idOrSlug} not found`);
    const combined: ProviderSyncProviderResult = {
      endpoints: 0,
      skippedSocks4: 0,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    };
    const settings = await this.settingsService.getSettings();
    if (settings?.geonodeEnabled !== false) {
      try {
        const geo = await this.geoNodeSyncService.syncProvider(provider);
        combined.endpoints += geo.endpoints;
        combined.skippedSocks4 += geo.skippedSocks4;
      } catch (err) {
        this.logger.error(
          `GeoNode provider sync failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (settings?.spysOneEnabled) {
      try {
        const spys = await this.spysOneSyncService.syncProvider(provider);
        combined.endpoints += spys.endpoints;
        combined.skippedUnsupported += spys.skippedUnsupported;
        combined.skippedInvalid += spys.skippedInvalid;
      } catch (err) {
        this.logger.error(
          `spys.one provider sync failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return combined;
  }

  async create(dto: CreateProviderDto): Promise<ProviderProxy> {
    const asn = this.normalizeAsn(dto.asn);
    const slug = dto.slug || `as${asn.slice(2)}`;
    const existing = await this.providersRepository.findOne({ where: { slug } });
    if (existing) throw new ConflictException(`Provider slug ${slug} already exists`);

    const provider = this.providersRepository.create({
      ...dto,
      asn,
      slug,
      enabled: dto.enabled ?? true,
    });
    return this.providersRepository.save(provider);
  }

  async update(id: string, dto: UpdateProviderDto): Promise<ProviderProxy> {
    const provider = await this.findOne(id);
    let nextAsn = provider.asn;
    let nextSlug = provider.slug;
    if (dto.asn !== undefined) {
      nextAsn = this.normalizeAsn(dto.asn);
      if (dto.slug === undefined) {
        nextSlug = `as${nextAsn.slice(2)}`;
      }
    }
    if (dto.slug !== undefined) {
      nextSlug = dto.slug;
    }
    if (nextSlug !== provider.slug) {
      const existing = await this.providersRepository.findOne({ where: { slug: nextSlug } });
      if (existing && existing.id !== provider.id) {
        throw new ConflictException(`Provider slug ${nextSlug} already exists`);
      }
    }
    Object.assign(provider, dto, { asn: nextAsn, slug: nextSlug });
    return this.providersRepository.save(provider);
  }

  async remove(id: string): Promise<void> {
    const provider = await this.findOne(id);
    await this.providersRepository.remove(provider);
  }

  async listEndpoints(providerId: string): Promise<ProviderProxyEndpoint[]> {
    const provider = await this.findOne(providerId);
    return this.endpointsRepository.find({ where: { providerId: provider.id } });
  }

  async findEndpoint(providerId: string, endpointId: string): Promise<ProviderProxyEndpoint> {
    const provider = await this.findOne(providerId);
    if (!isUuid(endpointId)) {
      throw new NotFoundException(`Endpoint ${endpointId} not found`);
    }
    const endpoint = await this.endpointsRepository.findOne({
      where: { id: endpointId, providerId: provider.id },
    });
    if (!endpoint) throw new NotFoundException(`Endpoint ${endpointId} not found`);
    return endpoint;
  }

  async createEndpoint(
    providerId: string,
    dto: CreateProviderEndpointDto,
  ): Promise<ProviderProxyEndpoint> {
    const provider = await this.findOne(providerId);
    const normalized = this.normalizeEndpoint(dto);
    const endpoint = this.endpointsRepository.create({
      providerId: provider.id,
      ...normalized,
      configUri: normalized.configUri ?? null,
      priority: dto.priority ?? 0,
      enabled: dto.enabled ?? true,
    });
    return this.saveEndpoint(endpoint);
  }

  async updateEndpoint(
    providerId: string,
    endpointId: string,
    dto: UpdateProviderEndpointDto,
  ): Promise<ProviderProxyEndpoint | null> {
    const endpoint = await this.findEndpoint(providerId, endpointId);
    if ((dto.protocol as string) === 'socks4') {
      throw new BadRequestException('Unsupported endpoint protocol: socks4');
    }
    const merged = {
      protocol: dto.protocol ?? endpoint.protocol,
      host: dto.host ?? endpoint.host,
      port: dto.port ?? endpoint.port,
      configUri: dto.configUri === undefined ? endpoint.configUri : dto.configUri,
    };
    const normalized = this.normalizeEndpoint(merged as CreateProviderEndpointDto);
    Object.assign(endpoint, dto, normalized);
    return this.saveEndpoint(endpoint);
  }

  async removeEndpoint(providerId: string, endpointId: string): Promise<void> {
    const endpoint = await this.findEndpoint(providerId, endpointId);
    await this.endpointsRepository.remove(endpoint);
  }

  /** Duplicate (providerId, protocol, host, port) surfaces as a 409 instead of a 500. */
  private async saveEndpoint(
    endpoint: ProviderProxyEndpoint,
  ): Promise<ProviderProxyEndpoint> {
    try {
      return await this.endpointsRepository.save(endpoint);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'Endpoint with the same protocol, host and port already exists for this provider',
        );
      }
      throw error;
    }
  }

  private normalizeAsn(raw: string): string {
    const match = /^(?:AS)?(\d+)$/i.exec((raw || '').trim());
    if (!match) throw new BadRequestException(`Invalid ASN: ${raw}`);
    return `AS${match[1]}`;
  }

  private normalizeEndpoint(
    dto: CreateProviderEndpointDto,
  ): Pick<ProviderProxyEndpoint, 'protocol' | 'host' | 'port' | 'configUri'> {
    const protocol = dto.protocol;
    if (!SUPPORTED_PROTOCOLS.includes(protocol)) {
      throw new BadRequestException(`Unsupported endpoint protocol: ${protocol}`);
    }

    if (V2RAY_PROTOCOLS.includes(protocol)) {
      if (!dto.configUri) {
        throw new BadRequestException(`${protocol} endpoints require configUri`);
      }
      const parsed = this.parserService.parseEndpointUri(dto.configUri);
      if (!parsed || !parsed.address || !parsed.port) {
        throw new BadRequestException(`Invalid ${protocol} configUri`);
      }
      return { protocol, host: parsed.address, port: parsed.port, configUri: dto.configUri };
    }

    if (dto.configUri) {
      throw new BadRequestException('configUri is only allowed for v2ray endpoints');
    }
    if (!dto.host || !dto.port) {
      throw new BadRequestException('host and port are required for plain endpoints');
    }
    if (!HOST_PATTERN.test(dto.host)) {
      throw new BadRequestException(`Invalid endpoint host: ${dto.host}`);
    }
    if (!Number.isInteger(dto.port) || dto.port < 1 || dto.port > 65535) {
      throw new BadRequestException(`Invalid endpoint port: ${dto.port}`);
    }
    return { protocol, host: dto.host, port: dto.port, configUri: null };
  }
}
