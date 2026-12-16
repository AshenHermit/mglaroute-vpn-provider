import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, MoreThanOrEqual, Not, IsNull } from 'typeorm';
import { Profile } from '../profiles/profile.entity';
import { AnycastScore } from '../scanner/anycast-scores.entity';
import { ScannerSettings } from '../settings/settings.entity';
import { ProfileServiceResult } from '../scanner/profile-service-result.entity';
import { ProfileProviderResult } from '../scanner/profile-provider-result.entity';
import { ProfileProviderServiceResult } from '../scanner/profile-provider-service-result.entity';
import { ProvidersService } from '../provider-proxies/providers.service';
import {
  applyServerFilters,
  applyServerSort,
  providerServiceDelaysByProfile,
  serviceDelaysByProfile,
} from './server-filter';

function iso(value: Date | string | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

@Injectable()
export class QueryService {
  constructor(
    @InjectRepository(Profile)
    private profileRepository: Repository<Profile>,
    @InjectRepository(AnycastScore)
    private anycastScoreRepository: Repository<AnycastScore>,
    @InjectRepository(ScannerSettings)
    private settingsRepository: Repository<ScannerSettings>,
    @InjectRepository(ProfileServiceResult)
    private profileServiceResultRepository: Repository<ProfileServiceResult>,
    @InjectRepository(ProfileProviderResult)
    private profileProviderResultRepository: Repository<ProfileProviderResult>,
    @InjectRepository(ProfileProviderServiceResult)
    private profileProviderServiceResultRepository: Repository<ProfileProviderServiceResult>,
    private providersService: ProvidersService,
  ) {}

  async queryServers(dto: any) {
    const page = dto.page || 1;
    const limit = Math.min(dto.limit || 20, 100);
    const offset = (page - 1) * limit;

    const settings = await this.settingsRepository.findOne({ where: { id: 'singleton' } });
    const threshold = settings?.anycastThreshold || 0.5;

    const provider = dto.provider ? await this.providersService.resolve(dto.provider) : null;
    if (dto.provider && !provider) return { servers: [], total: 0, page, limit };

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
    applyServerFilters(qb, dto, threshold, providerContext);
    applyServerSort(qb, dto.sort, dto.services, providerContext);

    const [profiles, total] = await qb
      .skip(offset)
      .take(limit)
      .getManyAndCount();
    const profileIds = profiles.map((p) => p.id);
    const serviceDelays = provider
      ? await providerServiceDelaysByProfile(
        this.profileProviderServiceResultRepository, profileIds, provider.id, serviceFreshSince)
      : await serviceDelaysByProfile(this.profileServiceResultRepository, profileIds);
    const providerRows = provider
      ? await this.resolveProviderResults(profileIds, provider.id, freshSince as Date)
      : new Map<string, ProfileProviderResult>();

    const servers = provider
      ? profiles.map((p) => {
        const result = providerRows.get(p.id);
        return {
          id: p.id,
          address: p.address,
          port: p.port,
          protocol: p.protocol,
          name: p.name,
          remarks: p.remarks,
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
          serviceDelays: serviceDelays.get(p.id) ?? {},
          servicesCheckedAt: iso(result?.servicesCheckedAt),
          lastScannedAt: iso(result?.checkedAt),
        };
      })
      : profiles.map((p) => ({
        id: p.id,
        address: p.address,
        port: p.port,
        protocol: p.protocol,
        name: p.name,
        remarks: p.remarks,
        latency: p.lastLatencyMs,
        reachable: p.lastReachable,
        anycastConfidence: p.anycastScore,
        anycastSampleCount: p.anycastSamples,
        lastScannedAt: p.lastScannedAt,
        services: p.serviceIds ?? [],
        serviceDelays: serviceDelays.get(p.id) ?? {},
        servicesCheckedAt: iso(p.servicesCheckedAt),
      }));

    return {
      servers,
      total,
      page,
      limit,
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

  async getAnycastList() {
    const profiles = await this.profileRepository.find({
      where: { anycastScore: Not(IsNull()), present: true },
      order: { anycastScore: 'DESC' },
    });

    if (profiles.length === 0) {
      return [];
    }

    const scores = await this.anycastScoreRepository.find({
      where: { profileId: In(profiles.map((profile) => profile.id)) },
      order: { lastUpdated: 'DESC' },
    });

    const latestIpByProfile = new Map<string, string>();
    for (const score of scores) {
      if (!latestIpByProfile.has(score.profileId)) {
        latestIpByProfile.set(score.profileId, score.resolvedIp);
      }
    }

    return profiles.map((profile) => ({
      id: profile.id,
      profileId: profile.id,
      profileName: profile.name,
      resolvedIp: latestIpByProfile.get(profile.id) || profile.address,
      score: Number(profile.anycastScore),
      sampleCount: profile.anycastSamples,
      lastUpdated: profile.lastScannedAt || profile.updatedAt,
      createdAt: profile.createdAt,
    }));
  }

  async getAnycastDetail(profileId: string) {
    const profile = await this.profileRepository.findOne({ where: { id: profileId } });
    if (!profile) {
      return null;
    }

    const scores = await this.anycastScoreRepository.find({
      where: { profileId },
      order: { lastUpdated: 'DESC' },
    });

    const uniqueIps = new Set(scores.map((s) => s.resolvedIp));

    return {
      profileId: profile.id,
      confidence: profile.anycastScore,
      sampleCount: profile.anycastSamples,
      uniqueIpCount: uniqueIps.size,
      resolvedIps: scores.map((s) => ({
        ip: s.resolvedIp,
        score: s.score,
        sampleCount: s.sampleCount,
        lastUpdated: s.lastUpdated,
      })),
      lastUpdated: profile.lastScannedAt,
    };
  }
}