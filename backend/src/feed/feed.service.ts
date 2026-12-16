import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThanOrEqual, Repository } from 'typeorm';
import { Profile } from '../profiles/profile.entity';
import { AnycastScore } from '../scanner/anycast-scores.entity';
import { ScannerSettings } from '../settings/settings.entity';
import { OnlineServicesService } from '../online-services/online-services.service';
import { ProfileServiceResult } from '../scanner/profile-service-result.entity';
import { ProfileProviderResult } from '../scanner/profile-provider-result.entity';
import { ProfileProviderServiceResult } from '../scanner/profile-provider-service-result.entity';
import { ProvidersService } from '../provider-proxies/providers.service';
import {
  applyServerFilters,
  applyServerSort,
  providerServiceDelaysByProfile,
  serviceDelaysByProfile,
} from '../query/server-filter';
import { FeedQueryDto } from './dto/feed-query.dto';
import { buildProfileLink } from './subscription-link.builder';

export interface FeedResult {
  body: string;
  contentType: 'application/json' | 'text/plain; charset=utf-8';
}

export interface FeedServiceEntry {
  id: string;
  name: string;
}

function iso(value: Date | string | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

@Injectable()
export class FeedService {
  constructor(
    @InjectRepository(Profile)
    private readonly profileRepository: Repository<Profile>,
    @InjectRepository(AnycastScore)
    private readonly anycastScoreRepository: Repository<AnycastScore>,
    @InjectRepository(ScannerSettings)
    private readonly settingsRepository: Repository<ScannerSettings>,
    @InjectRepository(ProfileServiceResult)
    private readonly profileServiceResultRepository: Repository<ProfileServiceResult>,
    private readonly onlineServicesService: OnlineServicesService,
    @InjectRepository(ProfileProviderResult)
    private readonly profileProviderResultRepository: Repository<ProfileProviderResult>,
    @InjectRepository(ProfileProviderServiceResult)
    private readonly profileProviderServiceResultRepository: Repository<ProfileProviderServiceResult>,
    private readonly providersService: ProvidersService,
  ) {}

  async listPublicServices(): Promise<FeedServiceEntry[]> {
    const rows = await this.onlineServicesService.getEnabled();
    return rows.map(({ id, name }) => ({ id, name }));
  }

  async generate(dto: FeedQueryDto): Promise<FeedResult> {
    const settings = await this.settingsRepository.findOne({ where: { id: 'singleton' } });
    const threshold = Number(settings?.anycastThreshold ?? 0.5);
    const isJson = dto.format === 'json';

    const provider = dto.provider ? await this.providersService.resolve(dto.provider) : null;
    if (dto.provider && !provider) {
      return {
        body: isJson ? JSON.stringify({ generatedAt: new Date().toISOString(), count: 0, skipped: 0, servers: [] }) : '',
        contentType: isJson ? 'application/json' : 'text/plain; charset=utf-8',
      };
    }

    const freshSince = provider
      ? new Date(Date.now() - Number(settings?.providerResultExpirationSeconds ?? 900) * 1000)
      : undefined;
    const serviceFreshSince = provider
      ? new Date(Date.now() - Number(settings?.serviceCheckExpirationSeconds ?? 3600) * 1000)
      : undefined;
    const providerContext = provider
      ? { id: provider.id, freshSince: freshSince as Date, serviceFreshSince: serviceFreshSince as Date }
      : undefined;

    const qb = this.profileRepository.createQueryBuilder('profile');
    qb.innerJoin('profile.subscription', 'subscription');
    qb.andWhere('subscription.status = :status', { status: 'active' });
    qb.andWhere('subscription.enabled = :enabled', { enabled: true });
    applyServerFilters(qb, dto, threshold, providerContext);
    applyServerSort(qb, dto.sort, dto.services, providerContext);
    qb.take(dto.limit ?? 200);

    const profiles = await qb.getMany();
    const profileIds = profiles.map((p) => p.id);
    const resolvedIps = await this.resolveIps(profileIds);
    const serviceDelays = provider
      ? await providerServiceDelaysByProfile(
        this.profileProviderServiceResultRepository, profileIds, provider.id, serviceFreshSince)
      : await serviceDelaysByProfile(this.profileServiceResultRepository, profileIds);
    const providerRows = provider
      ? await this.resolveProviderResults(profileIds, provider.id, freshSince as Date)
      : new Map<string, ProfileProviderResult>();

    const links: string[] = [];
    const servers: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    let skipped = 0;

    for (const profile of profiles) {
      const link = buildProfileLink(profile);
      if (!link || seen.has(link)) {
        skipped++;
        continue;
      }
      seen.add(link);
      links.push(link);
      const result = provider ? providerRows.get(profile.id) : undefined;
      servers.push({
        id: profile.id,
        name: profile.name,
        remarks: profile.remarks ?? null,
        protocol: profile.protocol,
        address: profile.address,
        port: profile.port,
        link,
        ...(provider
          ? {
            provider: {
              id: provider.id,
              slug: provider.slug,
              name: provider.name,
              asn: provider.asn,
              isp: provider.isp,
            },
            latencyMs: result?.latencyMs ?? null,
            reachable: result?.reachable ?? null,
            anycastConfidence: result?.anycastScore ?? null,
            anycastSamples: result?.anycastSamples ?? 0,
            resolvedIp: result?.resolvedIp ?? null,
            services: result?.serviceIds ?? [],
            servicesCheckedAt: iso(result?.servicesCheckedAt),
            lastScannedAt: iso(result?.checkedAt),
          }
          : {
            latencyMs: profile.lastLatencyMs ?? null,
            reachable: profile.lastReachable ?? null,
            anycastConfidence: profile.anycastScore === null || profile.anycastScore === undefined
              ? null
              : Number(profile.anycastScore),
            anycastSamples: profile.anycastSamples ?? 0,
            resolvedIp: resolvedIps.get(profile.id) ?? null,
            lastScannedAt: iso(profile.lastScannedAt),
            services: profile.serviceIds ?? [],
            servicesCheckedAt: iso(profile.servicesCheckedAt),
          }),
        serviceDelays: serviceDelays.get(profile.id) ?? {},
      });
    }

    if (isJson) {
      return {
        body: JSON.stringify({
          generatedAt: new Date().toISOString(),
          count: servers.length,
          skipped,
          servers,
        }),
        contentType: 'application/json',
      };
    }

    return {
      body: links.length ? `${links.join('\n')}\n` : '',
      contentType: 'text/plain; charset=utf-8',
    };
  }

  private async resolveProviderResults(
    profileIds: string[],
    providerId: string,
    freshSince: Date,
  ): Promise<Map<string, ProfileProviderResult>> {
    const result = new Map<string, ProfileProviderResult>();
    if (!profileIds.length) return result;
    const rows = await this.profileProviderResultRepository.find({
      where: { providerId, profileId: In(profileIds), checkedAt: MoreThanOrEqual(freshSince) },
    });
    for (const row of rows) {
      if (row.checkedAt && new Date(row.checkedAt) < freshSince) continue;
      if (!result.has(row.profileId)) result.set(row.profileId, row);
    }
    return result;
  }

  private async resolveIps(profileIds: string[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (!profileIds.length) return result;
    const rows = await this.anycastScoreRepository.find({
      where: { profileId: In(profileIds) },
      order: { lastUpdated: 'DESC' },
    });
    rows.sort((a, b) => new Date(b.lastUpdated).getTime() - new Date(a.lastUpdated).getTime());
    for (const row of rows) {
      if (!result.has(row.profileId)) result.set(row.profileId, row.resolvedIp);
    }
    return result;
  }
}
