import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Profile } from '../profiles/profile.entity';
import { OnlineService } from '../online-services/online-service.entity';
import { SubscriptionStatus } from '../subscriptions/subscription.entity';
import { ProviderProxy } from '../provider-proxies/provider.entity';
import { ProviderProxyEndpoint } from '../provider-proxies/provider-endpoint.entity';
import { buildProviderOutbound } from '../provider-proxies/provider-outbound.builder';
import { ProviderEndpointSelector } from '../provider-proxies/provider-endpoint-selector';
import { computeProviderFingerprint } from '../provider-proxies/provider-fingerprint';
import { ProfileProviderResult } from './profile-provider-result.entity';
import { ProfileProviderServiceResult } from './profile-provider-service-result.entity';
import { ServiceCheckService, ServiceCheckOutcome } from './service-check.service';
import { ProviderProbeError, XrayDelayService, XraySessionError } from './xray-delay.service';
import { resolveProfileIp } from './resolve-ip';
import { isAbortError, throwIfAborted } from './scan-abort';
import { scoreAnycastWindow, ANYCAST_WINDOW_SIZE } from './anycast.service';
import { computeServicesFingerprint } from './service-fingerprint';
import { decodeTestUrls } from '../online-services/service-test-url';
import { resolveServiceUrls } from './service-urls';

const AUTO_PATTERN = /anycast|auto/i;

/**
 * Upper bound of (profile, provider) pairs probed per scan run. Direct profile scans are
 * not affected. Pairs beyond the budget rotate to the front of the next run, so a large
 * provider pool never starves the same profiles forever.
 */
export const PROVIDER_SCAN_MAX_PAIRS = 200;

/** Sanitized log detail: error name only, never raw message (may contain endpoint host/port/configUri). */
function errorName(error: unknown): string {
  if (error instanceof Error) return error.name || 'Error';
  return typeof error === 'string' && error ? 'Error' : 'UnknownError';
}

export interface ProviderScanResult {
  profileId: string;
  providerId: string;
  reachable: boolean;
  latencyMs: number | null;
  failureCode: string | null;
  error?: boolean;
}

export interface ProviderScanSettings {
  serviceCheckExpirationSeconds?: number;
  serviceProbeDeepEnabled?: boolean;
  serviceProbeBodyBytes?: number;
  serviceSuccessStatusCodes?: string;
  [key: string]: unknown;
}

interface SessionOutcome {
  delay: number | null;
  outcomes: Map<string, ServiceCheckOutcome> | null;
  endpointFingerprint: string | null;
}

@Injectable()
export class ProviderScanService {
  private readonly logger = new Logger(ProviderScanService.name);
  /** Pairs left out of the most recent run because of {@link PROVIDER_SCAN_MAX_PAIRS}. */
  lastRunSkippedPairs = 0;
  /** Rotating start offset so the budget covers different pairs on each run. */
  private pairCursor = 0;

  constructor(
    @InjectRepository(ProviderProxy)
    private readonly providerProxyRepository: Repository<ProviderProxy>,
    @InjectRepository(ProviderProxyEndpoint)
    private readonly providerProxyEndpointRepository: Repository<ProviderProxyEndpoint>,
    @InjectRepository(Profile)
    private readonly profileRepository: Repository<Profile>,
    @InjectRepository(OnlineService)
    private readonly onlineServiceRepository: Repository<OnlineService>,
    @InjectRepository(ProfileProviderResult)
    private readonly profileProviderResultRepository: Repository<ProfileProviderResult>,
    @InjectRepository(ProfileProviderServiceResult)
    private readonly profileProviderServiceResultRepository: Repository<ProfileProviderServiceResult>,
    private readonly xrayDelayService: XrayDelayService,
    private readonly serviceCheckService: ServiceCheckService,
  ) {}

  async scanAll(
    settings: ProviderScanSettings,
    concurrency = 1,
    timeoutMs = 5000,
    signal?: AbortSignal,
  ): Promise<ProviderScanResult[]> {
    throwIfAborted(signal);
    if (!this.xrayDelayService.isAvailable()) {
      this.logger.warn('provider scan skipped: xray binary unavailable');
      return [];
    }
    const providers = await this.providerProxyRepository.find({ where: { enabled: true } });
    if (!providers || providers.length === 0) return [];
    const profiles = await this.profileRepository.find({
      where: { present: true },
      relations: ['subscription'],
    });
    const scopedProfiles = (profiles || []).filter(
      (p: any) =>
        p.present !== false &&
        p.subscription &&
        p.subscription.status === SubscriptionStatus.ACTIVE &&
        p.subscription.enabled !== false,
    );
    const services = await this.onlineServiceRepository.find({ where: { isEnabled: true } });
    const endpoints = await this.providerProxyEndpointRepository.find();
    const endpointByProvider = new Map<string, ProviderProxyEndpoint[]>();
    for (const endpoint of endpoints || []) {
      const list = endpointByProvider.get(endpoint.providerId) ?? [];
      list.push(endpoint);
      endpointByProvider.set(endpoint.providerId, list);
    }
    const pairs: Array<{ profile: Profile; provider: ProviderProxy }> = [];
    for (const profile of scopedProfiles) {
      for (const provider of providers) {
        pairs.push({ profile, provider });
      }
    }
    this.lastRunSkippedPairs = 0;
    const budget = Math.min(PROVIDER_SCAN_MAX_PAIRS, pairs.length);
    const scheduled: typeof pairs = [];
    if (pairs.length > 0) {
      const start = this.pairCursor % pairs.length;
      for (let i = 0; i < budget; i++) {
        scheduled.push(pairs[(start + i) % pairs.length]);
      }
      this.pairCursor = (start + budget) % pairs.length;
    }
    this.lastRunSkippedPairs = pairs.length - scheduled.length;
    if (this.lastRunSkippedPairs > 0) {
      this.logger.warn(
        `provider scan budget reached: ${scheduled.length}/${pairs.length} pairs probed, `
        + `${this.lastRunSkippedPairs} deferred to the next run`,
      );
    }
    const results: Array<ProviderScanResult | null> = new Array(scheduled.length).fill(null);
    const workerCount = Math.max(1, Math.min(concurrency || 1, scheduled.length || 1));
    let cursor = 0;
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < scheduled.length) {
        throwIfAborted(signal);
        const index = cursor++;
        const pair = scheduled[index];
        const result = await this.scanPair(
          pair.profile,
          pair.provider,
          endpointByProvider.get(pair.provider.id) ?? [],
          services || [],
          settings || {},
          timeoutMs,
          signal,
        );
        if (result) results[index] = result;
      }
    });
    await Promise.all(workers);
    return results.filter((r): r is ProviderScanResult => r !== null);
  }

  private async scanPair(
    profile: Profile,
    provider: ProviderProxy,
    endpointList: ProviderProxyEndpoint[],
    services: OnlineService[],
    settings: ProviderScanSettings,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<ProviderScanResult | null> {
    try {
      const baseFingerprint = computeServicesFingerprint(
        services.map((s) => ({
          id: s.id,
          testUrls: decodeTestUrls((s as any).testUrls || []),
        })),
        settings,
      );
      const stored = await this.profileProviderResultRepository.findOne({
        where: { profileId: profile.id, providerId: provider.id },
      });
      const candidates = ProviderEndpointSelector.nextCandidates(provider.id, endpointList, 3);

      let reachable = false;
      let latencyMs: number | null = null;
      let failureCode: string | null = null;
      let usedEndpoint: ProviderProxyEndpoint | null = null;
      let chainOutcome: SessionOutcome | null = null;
      // A candidate that dialed through the provider but produced no target sample is not a
      // provider failure: rotate to the next candidate and only then decide the verdict.
      let sawNoSample = false;
      let sawProviderProbeError = false;

      if (candidates.length === 0) {
        failureCode = 'provider_no_endpoints';
      } else {
        for (const endpoint of candidates) {
          if (!buildProviderOutbound(endpoint)) {
            await this.markEndpointUnhealthy(endpoint);
            continue;
          }
          let session: SessionOutcome | null;
          try {
            session = await this.xrayDelayService.withProxy(
              profile,
              timeoutMs,
              async (proxy) =>
                this.runProviderSession(proxy, timeoutMs, services, settings, stored, provider, endpoint, baseFingerprint, signal),
              endpoint,
              signal,
            );
          } catch (error) {
            if (error instanceof ProviderProbeError) {
              // Provider chain probe failed: this endpoint is unhealthy, not merely unknown.
              await this.markEndpointUnhealthy(endpoint);
              sawProviderProbeError = true;
              this.logger.warn(`provider probe failed (${errorName(error)}); rotating endpoint`);
              continue;
            }
            if (error instanceof XraySessionError) {
              // Local core failure, not an endpoint verdict: rotate without poisoning health.
              this.logger.warn(`provider session failed (${errorName(error)}); rotating endpoint`);
              continue;
            }
            throw error;
          }
          if (session === null) {
            // Local proxy session never came up: same as above, do not persist a failure.
            this.logger.warn('provider session unavailable; rotating endpoint');
            continue;
          }
          if (session.delay === null) {
            this.logger.warn('provider chain returned no target sample; rotating endpoint');
            await this.markEndpointUnhealthy(endpoint);
            sawNoSample = true;
            continue;
          }
          reachable = true;
          latencyMs = session.delay;
          usedEndpoint = endpoint;
          chainOutcome = session;
          break;
        }
        if (!reachable && failureCode === null) {
          failureCode = sawNoSample && !sawProviderProbeError ? 'target_unreachable' : 'provider_dial_failed';
        }
      }

      if (usedEndpoint) await this.markEndpointHealthy(usedEndpoint, latencyMs);

      const resolvedIp = await resolveProfileIp((profile as any).address);

      let serviceIds: string[] = Array.isArray((stored as any)?.serviceIds)
        ? [...(stored as any).serviceIds]
        : [];
      let servicesCheckedAt: Date | null = (stored as any)?.servicesCheckedAt ?? null;
      let rowFingerprint: string | null = (stored as any)?.servicesFingerprint ?? null;
      let anycastWindow: boolean[] = Array.isArray((stored as any)?.anycastWindow)
        ? [...(stored as any).anycastWindow]
        : [];

      if (reachable && chainOutcome?.outcomes) {
        servicesCheckedAt = new Date();
        serviceIds = [];
        const expectedCount = services.filter((s) => ((s as any).testUrls || []).length > 0).length;
        let reachableCount = 0;
        for (const service of services) {
          const outcome = chainOutcome.outcomes.get(service.id);
          if (!outcome) continue;
          await this.profileProviderServiceResultRepository.save(
            this.profileProviderServiceResultRepository.create({
              profileId: profile.id,
              providerId: provider.id,
              serviceProfileId: service.id,
              reachable: outcome.reachable,
              latencyMs: outcome.latencyMs,
              failureCode: outcome.failureCode,
              message: outcome.message,
              checkedAt: new Date(),
            } as any),
          );
          if (outcome.reachable) {
            serviceIds.push(service.id);
            reachableCount += 1;
          }
        }
        if (rowFingerprint !== chainOutcome.endpointFingerprint) {
          anycastWindow = [];
          rowFingerprint = chainOutcome.endpointFingerprint;
        }
        if (expectedCount > 0) {
          anycastWindow.push(reachableCount < expectedCount);
        }
      } else if (reachable && chainOutcome?.endpointFingerprint !== null) {
        // Service checks not due: reuse stored fingerprint/services window.
        rowFingerprint = (stored as any)?.servicesFingerprint ?? rowFingerprint;
      }

      if (anycastWindow.length > ANYCAST_WINDOW_SIZE) {
        anycastWindow = anycastWindow.slice(anycastWindow.length - ANYCAST_WINDOW_SIZE);
      }

      const row = (stored ??
        this.profileProviderResultRepository.create({
          profileId: profile.id,
          providerId: provider.id,
        })) as ProfileProviderResult;
      row.reachable = reachable;
      row.latencyMs = reachable ? latencyMs : null;
      row.failureCode = failureCode;
      row.serviceIds = serviceIds;
      row.servicesCheckedAt = servicesCheckedAt;
      row.servicesFingerprint = rowFingerprint;
      row.anycastWindow = anycastWindow;
      row.anycastSamples = anycastWindow.length;
      row.anycastScore = scoreAnycastWindow(
        anycastWindow,
        AUTO_PATTERN.test(`${profile.remarks || ''} ${profile.name || ''}`),
      );
      row.resolvedIp = resolvedIp;
      row.checkedAt = new Date();
      await this.profileProviderResultRepository.save(row);

      return {
        profileId: profile.id,
        providerId: provider.id,
        reachable,
        latencyMs: reachable ? latencyMs : null,
        failureCode,
      };
    } catch (err) {
      if (isAbortError(err)) throw err;
      this.logger.warn(
        `provider scan failed for profile ${profile.id} provider ${provider.id} (${errorName(err)})`,
      );
      return {
        profileId: profile.id,
        providerId: provider.id,
        reachable: false,
        latencyMs: null,
        failureCode: null,
        error: true,
      };
    }
  }

  private async runProviderSession(
    proxy: { protocol: string; host: string; port: number },
    timeoutMs: number,
    services: OnlineService[],
    settings: ProviderScanSettings,
    stored: ProfileProviderResult | null,
    provider: ProviderProxy,
    endpoint: ProviderProxyEndpoint,
    baseFingerprint: string,
    signal?: AbortSignal,
  ): Promise<SessionOutcome> {
    throwIfAborted(signal);
    const endpointFingerprint = computeProviderFingerprint(baseFingerprint, provider, endpoint);
    const delay = await this.xrayDelayService.probeDelay(proxy as any, timeoutMs, signal);
    if (delay === null) return { delay: null, outcomes: null, endpointFingerprint };
    if (!this.serviceChecksDue(stored, endpointFingerprint, settings)) {
      return { delay, outcomes: null, endpointFingerprint };
    }
    const outcomes = new Map<string, ServiceCheckOutcome>();
    await Promise.all(
      services.map(async (service) => {
        const urls = resolveServiceUrls(decodeTestUrls((service as any).testUrls || []), settings);
        try {
          outcomes.set(
            service.id,
            await this.serviceCheckService.checkServiceProfile(urls, proxy as any, timeoutMs, signal),
          );
        } catch (error) {
          if (isAbortError(error)) throw error;
          if (error instanceof XraySessionError) {
            throw new ProviderProbeError('service probe failed');
          }
          outcomes.set(service.id, {
            reachable: false,
            latencyMs: 0,
            failureCode: 'request_failed',
            message: (error as Error)?.message ?? String(error),
          });
        }
      }),
    );
    return { delay, outcomes, endpointFingerprint };
  }

  private serviceChecksDue(
    stored: ProfileProviderResult | null | undefined,
    endpointFingerprint: string,
    settings: ProviderScanSettings,
  ): boolean {
    if (!stored) return true;
    if (stored.servicesFingerprint !== endpointFingerprint) return true;
    const expirationSeconds = Number(settings?.serviceCheckExpirationSeconds ?? 3600);
    if (!stored.servicesCheckedAt) return true;
    const elapsed = Date.now() - new Date(stored.servicesCheckedAt).getTime();
    return elapsed >= expirationSeconds * 1000;
  }

  private async markEndpointUnhealthy(endpoint: ProviderProxyEndpoint): Promise<void> {
    endpoint.lastCheckOk = false;
    endpoint.lastCheckedAt = new Date();
    await this.providerProxyEndpointRepository.save(endpoint);
  }

  private async markEndpointHealthy(
    endpoint: ProviderProxyEndpoint,
    latencyMs?: number | null,
  ): Promise<void> {
    endpoint.lastCheckOk = true;
    endpoint.lastCheckedAt = new Date();
    if (latencyMs !== null && latencyMs !== undefined) endpoint.healthLatencyMs = latencyMs;
    await this.providerProxyEndpointRepository.save(endpoint);
  }
}
