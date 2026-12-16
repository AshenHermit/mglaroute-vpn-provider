import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import axios from 'axios';
import { Subscription, SubscriptionStatus } from '../subscriptions/subscription.entity';
import { Profile } from '../profiles/profile.entity';
import { OnlineService } from '../online-services/online-service.entity';
import { ScanHistory } from './scan-history.entity';
import { AnycastScore } from './anycast-scores.entity';
import { ParserService } from './parser.service';
import { LatencyService } from './latency.service';
import { ServiceCheckService, ServiceCheckOutcome } from './service-check.service';
import { computeServicesFingerprint } from './service-fingerprint';
import { ProfileServiceResult } from './profile-service-result.entity';
import { decodeTestUrls } from '../online-services/service-test-url';
import { resolveServiceUrls } from './service-urls';
import { AnycastService } from './anycast.service';
import { resolveProfileIp } from './resolve-ip';
import { XrayDelayService, XraySessionError } from './xray-delay.service';

const XRAY_RETRY_ATTEMPTS = 3;
const XRAY_RETRY_DELAY_MS = 100;
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { ProfilesService } from '../profiles/profiles.service';
import { SettingsService } from '../settings/settings.service';
import { markMissingParsedProfiles, upsertParsedProfiles } from './profile-upsert.helper';
import { ProviderScanService } from './provider-scan.service';

@Injectable()
export class ScannerService {
  private readonly logger = new Logger(ScannerService.name);
  private running = false;
  private lastScanAt: Date | null = null;
  private nextScanAt: Date | null = null;
  private lastScanResult: any = { profilesScanned: 0, succeeded: 0, failed: 0, details: [] };

  constructor(
    @InjectRepository(Subscription)
    private subscriptionsRepository: Repository<Subscription>,
    @InjectRepository(Profile)
    private profilesRepository: Repository<Profile>,
    @InjectRepository(OnlineService)
    private onlineServicesRepository: Repository<OnlineService>,
    @InjectRepository(ScanHistory)
    private scanHistoryRepository: Repository<ScanHistory>,
    @InjectRepository(ProfileServiceResult)
    private profileServiceResultRepository: Repository<ProfileServiceResult>,
    private parserService: ParserService,
    private latencyService: LatencyService,
    private serviceCheckService: ServiceCheckService,
    private anycastService: AnycastService,
    private subscriptionsService: SubscriptionsService,
    private profilesService: ProfilesService,
    private settingsService: SettingsService,
    private xrayDelayService: XrayDelayService,
    private providerScanService: ProviderScanService,
  ) {}

  isRunning(): boolean {
    return this.running;
  }

  getStatus() {
    return {
      running: this.running,
      lastScanAt: this.lastScanAt,
      nextScanAt: this.nextScanAt,
      lastScanResult: this.lastScanResult,
    };
  }

  async runScan(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const results: any[] = [];
    try {
      const settings = await this.settingsService.getSettings();
      const concurrency = Math.max(1, settings?.concurrency ?? 10);
      const timeoutMs = settings?.timeoutMs ?? 5000;
      const intervalSeconds = settings?.intervalSeconds ?? 300;

      const subscriptions = await this.subscriptionsRepository.find({ where: { enabled: true } });
      for (const sub of subscriptions) {
        try {
          const subResults = await this.scanSubscription(sub, concurrency, timeoutMs, settings);
          results.push(...subResults);
        } catch (err: any) {
          this.logger.error(`Scan failed for subscription ${sub.id}: ${err?.message || err}`);
          await this.subscriptionsService.markFetchError(sub.id, err?.message || String(err));
        }
      }

      const providerResults = await this.providerScanService.scanAll(settings as any, concurrency, timeoutMs);

      this.lastScanAt = new Date();
      this.nextScanAt = new Date(this.lastScanAt.getTime() + intervalSeconds * 1000);
      this.lastScanResult = {
        // Direct profile scans only; provider chain pairs are reported separately so the
        // number never double counts a profile that was also probed through a provider.
        profilesScanned: results.length,
        succeeded: results.filter((r) => !r.error).length,
        failed: results.filter((r) => Boolean(r.error)).length,
        providerPairsScanned: providerResults.length,
        providerPairsSkipped: this.providerScanService.lastRunSkippedPairs ?? 0,
        details: [...results, ...providerResults],
      };
    } finally {
      this.running = false;
    }
  }

  private shouldRefresh(sub: Subscription): boolean {
    const interval = Number(sub.autoUpdateIntervalMinutes ?? 0);
    if (interval <= 0) return false;
    if (!sub.lastFetchedAt) return true;
    const elapsed = Date.now() - new Date(sub.lastFetchedAt).getTime();
    return elapsed >= interval * 60_000;
  }

  private async scanSubscription(sub: Subscription, concurrency: number, timeoutMs: number, settings: any): Promise<any[]> {
    let profiles: Profile[];

    if (this.shouldRefresh(sub)) {
      try {
        const response = await axios.get(sub.url, { timeout: timeoutMs, proxy: false });
        const text = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
        const { profiles: parsed } = this.parserService.parseSubscriptionText(text);
        profiles = await upsertParsedProfiles(this.profilesRepository, sub.id, parsed as Profile[]);
        await this.subscriptionsService.setServerCount(sub.id, parsed.length);
        await this.subscriptionsService.updateStatus(sub.id, SubscriptionStatus.ACTIVE);
        await markMissingParsedProfiles(this.profilesRepository, sub.id, profiles.map((p) => p.serverId));
      } catch (err: any) {
        this.logger.warn(`Fetch failed for subscription ${sub.id}: ${err?.message || err}`);
        await this.subscriptionsService.markFetchError(sub.id, err?.message || String(err));
        profiles = await this.profilesRepository.find({ where: { subscriptionId: sub.id } });
      }
    } else {
      profiles = await this.profilesRepository.find({ where: { subscriptionId: sub.id, present: true } });
    }

    const onlineServices = await this.onlineServicesRepository.find({ where: { isEnabled: true } });
    return this.scanProfiles(profiles, onlineServices, settings, timeoutMs, concurrency);
  }

  private async scanProfiles(
    profiles: Profile[],
    onlineServices: OnlineService[],
    settings: any,
    timeoutMs: number,
    concurrency: number,
  ): Promise<any[]> {
    const results: any[] = [];
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, profiles.length || 1) }, async () => {
      while (cursor < profiles.length) {
        const profile = profiles[cursor++];
        try {
          results.push(await this.scanProfile(profile, onlineServices, settings, timeoutMs));
        } catch (err: any) {
          const message = err?.message || String(err);
          this.logger.warn(`Profile scan failed for ${profile.id}: ${message}`);
          results.push({ profileId: profile.id, latency: null, reachable: false, error: message });
        }
      }
    });
    await Promise.all(workers);
    return results;
  }

  private async scanProfile(
    profile: Profile,
    onlineServices: OnlineService[],
    settings: any,
    timeoutMs: number,
  ): Promise<any> {
    const decodedServices = onlineServices.map((service) => ({
      ...service, testUrls: decodeTestUrls(service.testUrls),
    }));
    const fingerprint = computeServicesFingerprint(decodedServices, settings);
    const useTcpOnly = settings?.delayMode === 'tcp' || !this.xrayDelayService.isAvailable();
    let latency: number | null = null;
    let outcomes: Map<string, ServiceCheckOutcome> | null = null;

    if (useTcpOnly) {
      latency = await this.latencyService.measureLatency(profile.address, profile.port, timeoutMs);
    } else {
      const expirationMs = Math.max(1, Number(settings?.serviceCheckExpirationSeconds ?? 3600)) * 1000;
      const checkedAt = profile.servicesCheckedAt ? new Date(profile.servicesCheckedAt).getTime() : 0;
      const due = !profile.servicesCheckedAt || profile.servicesFingerprint !== fingerprint
        || Date.now() - checkedAt >= expirationMs;

      let session: { delay: number | null; outcomes: Map<string, ServiceCheckOutcome> | null } | null = null;
      for (let attempt = 0; attempt < XRAY_RETRY_ATTEMPTS; attempt++) {
        try {
          session = await this.xrayDelayService.withProxy(profile, timeoutMs, async (proxy) => {
            const delay = await this.xrayDelayService.probeDelay(proxy, timeoutMs);
            if (delay === null || !due) return { delay, outcomes: null as Map<string, ServiceCheckOutcome> | null };
            const collected = new Map<string, ServiceCheckOutcome>();
            for (const service of decodedServices) {
              const resolved = resolveServiceUrls(service.testUrls, settings);
              collected.set(service.id, await this.serviceCheckService.checkServiceProfile(resolved, proxy, timeoutMs));
            }
            return { delay, outcomes: collected };
          });
          if (session === null) throw new XraySessionError('xray session unavailable');
          break;
        } catch (error) {
          const exhausted = attempt === XRAY_RETRY_ATTEMPTS - 1;
          if (!(error instanceof XraySessionError) || exhausted) {
            if (error instanceof XraySessionError) {
              this.logger.warn(`Xray session failed for ${profile.id} after ${XRAY_RETRY_ATTEMPTS} attempts; keeping last known state`);
              profile.lastScannedAt = new Date();
              await this.profilesRepository.save(profile);
              return {
                profileId: profile.id,
                latency: null,
                reachable: profile.lastReachable ?? null,
                resolvedIp: null,
                sessionError: true,
              };
            }
            throw error;
          }
          await new Promise((resolve) => setTimeout(resolve, XRAY_RETRY_DELAY_MS));
        }
      }

      if (session !== null) {
        latency = session.delay;
        if (session.outcomes !== null) {
          outcomes = session.outcomes;
          profile.serviceIds = decodedServices.filter((s) => outcomes!.get(s.id)?.reachable).map((s) => s.id);
          profile.servicesCheckedAt = new Date();
        }
      }
    }

    const resolvedIp = await this.resolveIp(profile.address);
    const storedIds = new Set(profile.serviceIds || []);
    const expectedCount = decodedServices.filter((service) => (service.testUrls || []).length > 0).length;
    const reachableCount = outcomes !== null
      ? decodedServices.filter((s) => outcomes!.get(s.id)?.reachable).length
      : 0;
    const observation = outcomes !== null
      ? { fingerprint, reachableCount, expectedCount }
      : null;

    profile.lastLatencyMs = latency as any;
    profile.lastReachable = latency !== null;
    profile.lastScannedAt = new Date();
    if (resolvedIp) {
      profile.rawConfig = { ...(profile.rawConfig || {}), resolvedIps: [resolvedIp] };
    }
    const score = this.anycastService.applyScore(profile, observation);
    await this.profilesRepository.save(profile);

    if (outcomes !== null) {
      for (const service of decodedServices) {
        const o = outcomes.get(service.id);
        await this.profileServiceResultRepository.save(this.profileServiceResultRepository.create({
          profileId: profile.id,
          serviceProfileId: service.id,
          reachable: o?.reachable ?? false,
          latencyMs: o?.latencyMs ?? null,
          failureCode: o?.failureCode ?? null,
          message: o?.message ?? null,
        }));
      }
    }

    if (resolvedIp) {
      for (const service of decodedServices) {
        for (const entry of service.testUrls) {
          const o = outcomes?.get(service.id);
          const historyEntry = this.scanHistoryRepository.create({
            profileId: profile.id,
            onlineServiceId: service.id,
            latencyMs: latency ?? undefined,
            reachable: outcomes !== null ? (o?.reachable ?? false) : storedIds.has(service.id),
            error: outcomes !== null && o && !o.reachable ? (o.failureCode ?? undefined) : undefined,
            resolvedIp,
          });
          await this.scanHistoryRepository.save(historyEntry);
        }
      }

      await this.anycastService.updateAnycastScore(profile.id, resolvedIp, score, profile.anycastSamples);
    }

    return { profileId: profile.id, latency, reachable: latency !== null, resolvedIp };
  }

  private async resolveIp(address: string): Promise<string | null> {
    return resolveProfileIp(address);
  }
}
