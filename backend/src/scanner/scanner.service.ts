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
import { isAbortError, ScanStopReason, throwIfAborted } from './scan-abort';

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
  private stopping = false;
  private abortController?: AbortController;
  private abortReason: ScanStopReason | null = null;
  private startedAt: Date | null = null;
  private lastHeartbeatAt: Date | null = null;
  private lastScanAt: Date | null = null;
  private nextScanAt: Date | null = null;
  private scanTimeoutSeconds = 1800;
  private maxProfilesPerScan = 500;
  private profileScanCursor = '';
  private progress = {
    phase: 'idle' as 'idle' | 'subscriptions' | 'profiles' | 'providers' | 'finishing',
    profilesScanned: 0,
    profilesTotal: 0,
    profilesSkipped: 0,
    providerPairsScanned: 0,
    providerPairsSkipped: 0,
    elapsedMs: null as number | null,
  };
  private lastScanResult: any = {
    status: 'completed' as 'completed' | ScanStopReason,
    profilesScanned: 0,
    succeeded: 0,
    failed: 0,
    providerPairsScanned: 0,
    providerPairsSkipped: 0,
    details: [] as any[],
  };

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
      stopping: this.stopping,
      startedAt: this.startedAt,
      lastHeartbeatAt: this.lastHeartbeatAt,
      lastScanAt: this.lastScanAt,
      nextScanAt: this.nextScanAt,
      progress: { ...this.progress },
      lastScanResult: this.lastScanResult,
    };
  }

  stopScan(): { stopping: boolean } {
    if (!this.running || !this.abortController) return { stopping: false };
    this.stopping = true;
    this.abortReason = 'stopped';
    this.lastHeartbeatAt = new Date();
    this.abortController.abort('stopped');
    return { stopping: true };
  }

  async runScan(waitForCompletion = true): Promise<{ started: boolean; reason?: 'already-running' | 'stopping' }> {
    if (this.running) {
      return { started: false, reason: this.stopping ? 'stopping' : 'already-running' };
    }
    this.running = true;
    this.stopping = false;
    this.abortReason = null;
    this.startedAt = new Date();
    this.lastHeartbeatAt = new Date();
    this.progress = {
      phase: 'subscriptions',
      profilesScanned: 0,
      profilesTotal: 0,
      profilesSkipped: 0,
      providerPairsScanned: 0,
      providerPairsSkipped: 0,
      elapsedMs: 0,
    };

    const controller = new AbortController();
    this.abortController = controller;
    const work = this.executeScan(controller.signal, controller);
    if (waitForCompletion) {
      await work;
    }
    return { started: true };
  }

  private async executeScan(signal: AbortSignal, controller: AbortController): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const armTimeout = () => {
      if (timer) clearTimeout(timer);
      if (!this.running || signal.aborted) return;
      timer = setTimeout(() => {
        if (!this.running) return;
        this.abortReason = 'timeout';
        controller.abort('timeout');
      }, Math.max(60, this.scanTimeoutSeconds) * 1000);
    };
    armTimeout();

    const results: any[] = [];
    let providerResults: any[] = [];
    let status: 'completed' | ScanStopReason = 'completed';
    let errorMessage: string | undefined;
    let intervalSeconds = 300;

    try {
      const settings = await this.settingsService.getSettings();
      const concurrency = Math.max(1, settings?.concurrency ?? 10);
      const timeoutMs = settings?.timeoutMs ?? 5000;
      intervalSeconds = settings?.intervalSeconds ?? 300;
      this.scanTimeoutSeconds = Number(settings?.scanTimeoutSeconds ?? 1800);
      this.maxProfilesPerScan = Math.max(1, Number(settings?.maxProfilesPerScan ?? 500));
      this.profileScanCursor = settings?.profileScanCursor ?? this.profileScanCursor;
      armTimeout();

      const subscriptions = await this.subscriptionsRepository.find({ where: { enabled: true } });
      const candidates: Profile[] = [];
      for (const sub of subscriptions) {
        throwIfAborted(signal);
        try {
          const profiles = await this.refreshSubscription(sub, timeoutMs, settings, signal);
          candidates.push(...profiles);
        } catch (err: any) {
          if (isAbortError(err)) throw err;
          this.logger.error(`Scan failed for subscription ${sub.id}: ${err?.message || err}`);
          await this.subscriptionsService.markFetchError(sub.id, err?.message || String(err));
        }
      }
      this.lastHeartbeatAt = new Date();

      const sorted = [...candidates].sort((a, b) => String(a.id).localeCompare(String(b.id)));
      const startIndex = this.profileScanCursor
        ? Math.max(0, sorted.findIndex((p) => String(p.id) >= this.profileScanCursor))
        : 0;
      const selected = sorted.slice(startIndex, startIndex + this.maxProfilesPerScan);
      const nextCursor = sorted[startIndex + this.maxProfilesPerScan]?.id ?? '';
      this.progress.phase = 'profiles';
      this.progress.profilesTotal = selected.length;

      const onlineServices = await this.onlineServicesRepository.find({ where: { isEnabled: true } });
      await this.scanProfiles(selected, onlineServices, settings, timeoutMs, concurrency, results, signal);

      this.profileScanCursor = nextCursor;
      if (typeof (this.settingsService as any).updateSettings === 'function') {
        await (this.settingsService as any).updateSettings({ profileScanCursor: nextCursor });
      }

      throwIfAborted(signal);
      this.progress.phase = 'providers';
      this.lastHeartbeatAt = new Date();
      providerResults = await this.providerScanService.scanAll(settings as any, concurrency, timeoutMs, signal);
      this.progress.providerPairsScanned = providerResults.length;
      this.progress.providerPairsSkipped = this.providerScanService.lastRunSkippedPairs ?? 0;
      this.progress.phase = 'finishing';
      status = 'completed';
    } catch (err: any) {
      if (isAbortError(err)) {
        status = this.abortReason ?? 'stopped';
      } else {
        status = 'failed';
        errorMessage = err?.message || String(err);
        this.logger.error(`Scan failed: ${errorMessage}`);
      }
    } finally {
      if (timer) clearTimeout(timer);
      this.progress.elapsedMs = this.startedAt ? Date.now() - this.startedAt.getTime() : null;
      if (status !== 'completed') {
        this.progress.profilesSkipped = Math.max(0, this.progress.profilesTotal - this.progress.profilesScanned);
      }
      this.lastHeartbeatAt = new Date();
      this.lastScanAt = new Date();
      this.nextScanAt = status === 'completed'
        ? new Date(this.lastScanAt.getTime() + intervalSeconds * 1000)
        : null;
      this.lastScanResult = {
        status,
        profilesScanned: results.length,
        succeeded: results.filter((r) => !r.error).length,
        failed: results.filter((r) => Boolean(r.error)).length,
        providerPairsScanned: providerResults.length,
        providerPairsSkipped: this.providerScanService.lastRunSkippedPairs ?? 0,
        details: [...results, ...providerResults],
        ...(errorMessage ? { error: errorMessage } : {}),
      };
      this.running = false;
      this.stopping = false;
      this.startedAt = null;
      this.abortController = undefined;
    }
  }

  private shouldRefresh(sub: Subscription): boolean {
    const interval = Number(sub.autoUpdateIntervalMinutes ?? 0);
    if (interval <= 0) return false;
    if (!sub.lastFetchedAt) return true;
    const elapsed = Date.now() - new Date(sub.lastFetchedAt).getTime();
    return elapsed >= interval * 60_000;
  }

  private async refreshSubscription(
    sub: Subscription,
    timeoutMs: number,
    settings: any,
    signal: AbortSignal,
  ): Promise<Profile[]> {
    let profiles: Profile[];

    if (this.shouldRefresh(sub)) {
      try {
        const response = await axios.get(sub.url, { timeout: timeoutMs, proxy: false, signal });
        const text = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
        const { profiles: parsed } = this.parserService.parseSubscriptionText(text);
        profiles = await upsertParsedProfiles(this.profilesRepository, sub.id, parsed as Profile[]);
        await this.subscriptionsService.setServerCount(sub.id, parsed.length);
        await this.subscriptionsService.updateStatus(sub.id, SubscriptionStatus.ACTIVE);
        await markMissingParsedProfiles(this.profilesRepository, sub.id, profiles.map((p) => p.serverId));
      } catch (err: any) {
        if (isAbortError(err) || signal.aborted) throw err;
        this.logger.warn(`Fetch failed for subscription ${sub.id}: ${err?.message || err}`);
        await this.subscriptionsService.markFetchError(sub.id, err?.message || String(err));
        profiles = await this.profilesRepository.find({ where: { subscriptionId: sub.id } });
      }
    } else {
      profiles = await this.profilesRepository.find({ where: { subscriptionId: sub.id, present: true } });
    }

    return profiles;
  }

  private async scanProfiles(
    profiles: Profile[],
    onlineServices: OnlineService[],
    settings: any,
    timeoutMs: number,
    concurrency: number,
    results: any[],
    signal: AbortSignal,
  ): Promise<void> {
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, profiles.length || 1) }, async () => {
      while (cursor < profiles.length) {
        if (signal.aborted) return;
        const profile = profiles[cursor++];
        try {
          const result = await this.scanProfile(profile, onlineServices, settings, timeoutMs, signal);
          results.push(result);
        } catch (err: any) {
          if (isAbortError(err) || signal.aborted) return;
          const message = err?.message || String(err);
          this.logger.warn(`Profile scan failed for ${profile.id}: ${message}`);
          results.push({ profileId: profile.id, latency: null, reachable: false, error: message });
        }
        this.progress.profilesScanned = results.length;
        this.lastHeartbeatAt = new Date();
      }
    });
    await Promise.all(workers);
  }

  private async scanProfile(
    profile: Profile,
    onlineServices: OnlineService[],
    settings: any,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<any> {
    throwIfAborted(signal);
    const decodedServices = onlineServices.map((service) => ({
      ...service, testUrls: decodeTestUrls(service.testUrls),
    }));
    const fingerprint = computeServicesFingerprint(decodedServices, settings);
    const useTcpOnly = settings?.delayMode === 'tcp' || !this.xrayDelayService.isAvailable();
    let latency: number | null = null;
    let outcomes: Map<string, ServiceCheckOutcome> | null = null;

    if (useTcpOnly) {
      latency = await this.latencyService.measureLatency(profile.address, profile.port, timeoutMs, signal);
    } else {
      const expirationMs = Math.max(1, Number(settings?.serviceCheckExpirationSeconds ?? 3600)) * 1000;
      const checkedAt = profile.servicesCheckedAt ? new Date(profile.servicesCheckedAt).getTime() : 0;
      const due = !profile.servicesCheckedAt || profile.servicesFingerprint !== fingerprint
        || Date.now() - checkedAt >= expirationMs;

      let session: { delay: number | null; outcomes: Map<string, ServiceCheckOutcome> | null } | null = null;
      for (let attempt = 0; attempt < XRAY_RETRY_ATTEMPTS; attempt++) {
        try {
          session = await this.xrayDelayService.withProxy(profile, timeoutMs, async (proxy) => {
            const delay = await this.xrayDelayService.probeDelay(proxy, timeoutMs, signal);
            if (delay === null || !due) return { delay, outcomes: null as Map<string, ServiceCheckOutcome> | null };
            const collected = new Map<string, ServiceCheckOutcome>();
            for (const service of decodedServices) {
              throwIfAborted(signal);
              const resolved = resolveServiceUrls(service.testUrls, settings);
              collected.set(service.id, await this.serviceCheckService.checkServiceProfile(resolved, proxy, timeoutMs, signal));
            }
            return { delay, outcomes: collected };
          }, null, signal);
          if (session === null) throw new XraySessionError('xray session unavailable');
          break;
        } catch (error) {
          if (isAbortError(error) || signal.aborted) throw error;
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
          throwIfAborted(signal);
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
