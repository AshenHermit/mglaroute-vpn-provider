import { Protocol } from '../profiles/profile.entity';
import { SubscriptionStatus } from '../subscriptions/subscription.entity';
import { computeProviderFingerprint } from '../provider-proxies/provider-fingerprint';
import { resetProviderEndpointCursors } from '../provider-proxies/provider-endpoint-selector';
import { ProviderProbeError, XraySessionError } from './xray-delay.service';
import { ScanAbortError } from './scan-abort';
import { PROVIDER_SCAN_MAX_PAIRS, ProviderScanService } from './provider-scan.service';

function providerFixture(id = 'prov-1') {
  return { id, name: id, isp: 'X', asn: 'AS1', enabled: true } as any;
}

function endpointFixture(id = 'e-1') {
  return {
    id,
    providerId: 'prov-1',
    protocol: 'socks5',
    host: '127.0.0.1',
    port: 1080,
    configUri: null,
    priority: 0,
    enabled: true,
    lastCheckedAt: null,
    lastCheckOk: null,
    healthLatencyMs: null,
  } as any;
}

function profileFixture(id = 'p-1') {
  return {
    id,
    subscriptionId: 'sub-1',
    name: id,
    remarks: '',
    protocol: Protocol.VLESS,
    address: '127.0.0.1',
    port: 443,
    present: true,
    subscription: { id: 'sub-1', status: SubscriptionStatus.ACTIVE, enabled: true },
    serviceIds: [],
    servicesCheckedAt: null,
    servicesFingerprint: null,
  } as any;
}

function onlineService(id: string, testUrls: string[], isEnabled = true) {
  return { id, name: id, isEnabled, testUrls } as any;
}

function settingsFixture() {
  return {
    concurrency: 1,
    timeoutMs: 1000,
    serviceCheckExpirationSeconds: 3600,
    serviceProbeDeepEnabled: true,
    serviceProbeBodyBytes: 32768,
    serviceSuccessStatusCodes: '',
  };
}

function createHarness(overrides: any = {}) {
  resetProviderEndpointCursors();
  const providers = overrides.providers ?? [providerFixture()];
  const endpoints = overrides.endpoints ?? [endpointFixture()];
  const profiles = overrides.profiles ?? [profileFixture()];
  const services = overrides.services ?? [];
  const providerRepo = {
    find: jest.fn(async () => providers),
    findOne: jest.fn(async () => null),
  };
  const endpointRepo = {
    find: jest.fn(async () => endpoints),
    save: jest.fn(async (e: any) => e),
  };
  const profileSave = jest.fn(async (v: any) => v);
  const profileRepo = { find: jest.fn(async () => profiles), save: profileSave };
  const onlineServiceRepo = { find: jest.fn(async (opts?: any) => {
    const rows = (opts?.where?.isEnabled === true)
      ? services.filter((s: any) => s.isEnabled !== false)
      : services;
    return rows;
  }) };
  const pprStore = new Map<string, any>();
  const pprRepo = {
    find: jest.fn(async () => []),
    findOne: jest.fn(async (opts: any) => {
      const where = opts?.where ?? {};
      return pprStore.get(`${where.profileId}|${where.providerId}`) ?? null;
    }),
    create: jest.fn((v: any) => ({ ...v })),
    save: jest.fn(async (v: any) => {
      pprStore.set(`${v.profileId}|${v.providerId}`, v);
      return v;
    }),
  };
  const ppsrStore = new Map<string, any>();
  const ppsrRepo = {
    find: jest.fn(async () => []),
    findOne: jest.fn(async (opts: any) => {
      const where = opts?.where ?? {};
      return ppsrStore.get(`${where.profileId}|${where.providerId}|${where.serviceProfileId}`) ?? null;
    }),
    create: jest.fn((v: any) => ({ ...v })),
    save: jest.fn(async (v: any) => {
      ppsrStore.set(`${v.profileId}|${v.providerId}|${v.serviceProfileId}`, v);
      return v;
    }),
  };
  const xrayDelay = {
    isAvailable: jest.fn(() => true),
    withProxy: jest.fn(async (_profile: any, _timeout: number, callback: any, endpoint?: any) => {
      return endpoint?.__returnNullOnce ? null : await callback({ protocol: 'http', host: '127.0.0.1', port: 0 });
    }),
    probeDelay: jest.fn(),
  };
  const serviceCheck = { checkServiceProfile: jest.fn() };
  const svc = new ProviderScanService(
    providerRepo as any,
    endpointRepo as any,
    profileRepo as any,
    onlineServiceRepo as any,
    pprRepo as any,
    ppsrRepo as any,
    xrayDelay as any,
    serviceCheck as any,
  );
  xrayDelay.probeDelay.mockResolvedValue(42);
  return {
    svc,
    providerRepo,
    endpointRepo,
    profileRepo,
    onlineServiceRepo,
    pprRepo,
    ppsrRepo,
    xrayDelay,
    serviceCheck,
    profileSave,
    providers,
    endpoints,
    profiles,
    services,
  };
}

function storedRowOf(h: any, profileId: string, providerId: string) {
  return h.pprRepo.save.mock.calls
    .map((c: any[]) => c[0])
    .find((r: any) => r.profileId === profileId && r.providerId === providerId);
}

describe('computeProviderFingerprint', () => {
  it('changes with endpoint.configUri and with base fingerprint', () => {
    const provider = providerFixture();
    const ep1 = endpointFixture();
    const ep2 = endpointFixture('e-2');
    const base = 'base-fp';
    expect(computeProviderFingerprint(base, provider, ep1)).not.toBe(computeProviderFingerprint(base, provider, ep2));
    expect(computeProviderFingerprint(base, provider, ep1)).not.toBe(computeProviderFingerprint(`${base}-x`, provider, ep1));
  });
});

describe('ProviderScanService', () => {
  it('rejects an already-aborted signal before scanning pairs', async () => {
    const h = createHarness();
    const controller = new AbortController();
    controller.abort('stopped');

    await expect(h.svc.scanAll(settingsFixture(), 1, 1000, controller.signal))
      .rejects.toBeInstanceOf(ScanAbortError);
    expect(h.providerRepo.find).not.toHaveBeenCalled();
  });

  it('rotates past a candidate that fails with XraySessionError; second succeeds', async () => {
    const h = createHarness({ endpoints: [endpointFixture('e-1'), endpointFixture('e-2')] });
    h.xrayDelay.probeDelay.mockImplementationOnce(() => Promise.reject(new XraySessionError('boom')));
    h.xrayDelay.probeDelay.mockResolvedValue(42);
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(results).toHaveLength(1);
    expect(results[0].reachable).toBe(true);
    expect(results[0].latencyMs).toBe(42);
    expect(results[0].failureCode).toBeNull();
    // Local session failure is not an endpoint verdict: health stays unknown for e-1.
    expect(h.endpoints[0].lastCheckOk).toBeNull();
    expect(h.endpoints[1].lastCheckOk).toBe(true);
    expect(h.endpoints[1].healthLatencyMs).toBe(42);
    expect(h.endpoints[1].lastCheckedAt).toBeInstanceOf(Date);
    const row = storedRowOf(h, 'p-1', 'prov-1');
    expect(row).toBeDefined();
    expect(row.reachable).toBe(true);
  });

  it('provider probe failure marks endpoint unhealthy and rotates', async () => {
    const h = createHarness({ endpoints: [endpointFixture('e-1'), endpointFixture('e-2')] });
    h.xrayDelay.probeDelay.mockImplementationOnce(() => Promise.reject(new ProviderProbeError('dial tcp 127.0.0.1:1080')));
    h.xrayDelay.probeDelay.mockResolvedValue(42);

    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);

    expect(results[0].reachable).toBe(true);
    expect(h.endpoints[0].lastCheckOk).toBe(false);
    expect(h.endpoints[0].lastCheckedAt).toBeInstanceOf(Date);
    expect(h.endpoints[1].lastCheckOk).toBe(true);
  });

  it('all candidates failing provider probe -> provider_dial_failed and unhealthy endpoints', async () => {
    const h = createHarness({ endpoints: [endpointFixture('e-1'), endpointFixture('e-2')] });
    h.xrayDelay.probeDelay.mockRejectedValue(new ProviderProbeError('dial tcp 127.0.0.1:1080'));

    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);

    expect(results[0].reachable).toBe(false);
    expect(results[0].failureCode).toBe('provider_dial_failed');
    expect(h.endpoints.every((e: any) => e.lastCheckOk === false)).toBe(true);
    expect(h.endpointRepo.save).toHaveBeenCalledTimes(2);
  });

  it('all candidates failing -> provider_dial_failed, no service checks, no health poisoning', async () => {
    const h = createHarness({ endpoints: [endpointFixture('e-1'), endpointFixture('e-2')] });
    h.xrayDelay.probeDelay.mockRejectedValue(new XraySessionError('boom'));
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(results[0].reachable).toBe(false);
    expect(results[0].failureCode).toBe('provider_dial_failed');
    expect(h.serviceCheck.checkServiceProfile).not.toHaveBeenCalled();
    expect(h.endpoints.every((e: any) => e.lastCheckOk === null)).toBe(true);
    expect(h.endpointRepo.save).not.toHaveBeenCalled();
  });

  it('target probeDelay null -> target_unreachable, no service checks, endpoint marked unhealthy', async () => {
    const h = createHarness({ endpoints: [endpointFixture('e-1')] });
    h.xrayDelay.probeDelay.mockResolvedValue(null);
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(results[0].reachable).toBe(false);
    expect(results[0].failureCode).toBe('target_unreachable');
    expect(h.serviceCheck.checkServiceProfile).not.toHaveBeenCalled();
    expect(h.endpoints[0].lastCheckOk).toBe(false);
    expect(h.endpointRepo.save).toHaveBeenCalledTimes(1);
  });

  it('rotates to the next candidate when the chain yields no target sample', async () => {
    const h = createHarness({ endpoints: [endpointFixture('e-1'), endpointFixture('e-2')] });
    h.xrayDelay.probeDelay.mockResolvedValueOnce(null).mockResolvedValue(42);
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(h.xrayDelay.withProxy).toHaveBeenCalledTimes(2);
    expect(results[0].reachable).toBe(true);
    expect(results[0].latencyMs).toBe(42);
    expect(results[0].failureCode).toBeNull();
    // No target sample from the chain is an endpoint verdict: mark it unhealthy.
    expect(h.endpoints[0].lastCheckOk).toBe(false);
    expect(h.endpoints[1].lastCheckOk).toBe(true);
  });

  it('reports target_unreachable only after all candidates yield no sample', async () => {
    const h = createHarness({ endpoints: [endpointFixture('e-1'), endpointFixture('e-2')] });
    h.xrayDelay.probeDelay.mockResolvedValue(null);
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(h.xrayDelay.withProxy).toHaveBeenCalledTimes(2);
    expect(results[0].reachable).toBe(false);
    expect(results[0].failureCode).toBe('target_unreachable');
    expect(h.serviceCheck.checkServiceProfile).not.toHaveBeenCalled();
    expect(h.endpointRepo.save).toHaveBeenCalledTimes(2);
    expect(h.endpoints.every((e: any) => e.lastCheckOk === false)).toBe(true);
  });

  it('endpoint with unsupported protocol and no configUri is skipped (config failure)', async () => {
    const h = createHarness({ endpoints: [endpointFixture('e-1'), endpointFixture('e-2')] });
    h.endpoints[0].protocol = 'grpc';
    h.endpoints[0].configUri = null;
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(results[0].reachable).toBe(true);
    expect(h.endpoints[0].lastCheckOk).toBe(false);
    expect(h.endpoints[1].lastCheckOk).toBe(true);
  });

  it('non-XraySessionError service errors are stored as request_failed without endpoint rotation', async () => {
    const h = createHarness({ endpoints: [endpointFixture('e-1'), endpointFixture('e-2')], services: [onlineService('svc-1', ['https://a.test/'])] });
    h.serviceCheck.checkServiceProfile.mockRejectedValueOnce(Object.assign(new Error('ECONNRESET 127.0.0.1:1080 socks://secret'), { code: 'ECONNRESET' }));
    h.serviceCheck.checkServiceProfile.mockResolvedValue({ reachable: true, latencyMs: 5, failureCode: null, message: null });
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(results[0].reachable).toBe(true);
    expect(h.endpoints.some((e: any) => e.lastCheckOk === false)).toBe(false);
    const saved = h.ppsrRepo.save.mock.calls.map((c: any[]) => c[0]);
    expect(saved.find((r: any) => r.serviceProfileId === 'svc-1')).toMatchObject({
      reachable: false,
      failureCode: 'request_failed',
    });
  });

  it('endpoint failure logs do not leak raw error message', async () => {
    const h = createHarness({ endpoints: [endpointFixture('e-1'), endpointFixture('e-2')] });
    const warn = jest.spyOn(require('@nestjs/common').Logger.prototype, 'warn').mockImplementation(() => undefined);
    h.xrayDelay.probeDelay.mockImplementationOnce(() => Promise.reject(new XraySessionError('dial 127.0.0.1:1080 socks://secret')));
    h.xrayDelay.probeDelay.mockResolvedValue(42);
    await h.svc.scanAll(settingsFixture(), 1, 1000);
    const joined = warn.mock.calls.map((c: any[]) => String(c[0])).join('\n');
    expect(joined).not.toContain('127.0.0.1:1080');
    expect(joined).not.toContain('socks://secret');
    warn.mockRestore();
  });

  it('withProxy null (local session failure) rotates without poisoning endpoint health', async () => {
    const h = createHarness({ endpoints: [endpointFixture('e-1'), endpointFixture('e-2')] });
    h.endpoints.forEach((e: any) => { e.__returnNullOnce = true; });
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(results[0].reachable).toBe(false);
    expect(results[0].failureCode).toBe('provider_dial_failed');
    expect(h.xrayDelay.withProxy).toHaveBeenCalledTimes(2);
    expect(h.endpoints.every((e: any) => e.lastCheckOk === null)).toBe(true);
    expect(h.endpointRepo.save).not.toHaveBeenCalled();
    expect(h.serviceCheck.checkServiceProfile).not.toHaveBeenCalled();
  });

  it('queries only enabled online services and excludes disabled ones from checks and anycast', async () => {
    const h = createHarness({
      services: [onlineService('svc-on', ['https://on.test/']), onlineService('svc-off', ['https://off.test/'], false)],
    });
    h.serviceCheck.checkServiceProfile.mockResolvedValue({ reachable: true, latencyMs: 5, failureCode: null, message: null });
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(h.onlineServiceRepo.find).toHaveBeenCalledWith({ where: { isEnabled: true } });
    expect(h.serviceCheck.checkServiceProfile).toHaveBeenCalledTimes(1);
    const row = storedRowOf(h, 'p-1', 'prov-1');
    expect(row.serviceIds).toEqual(['svc-on']);
    expect(row.anycastWindow).toEqual([false]);
    expect(results[0].reachable).toBe(true);
  });

  it('stores serviceIds from service check outcomes and service result rows', async () => {
    const h = createHarness({
      services: [onlineService('svc-1', ['https://a.test/']), onlineService('svc-2', ['https://b.test/'])],
    });
    h.serviceCheck.checkServiceProfile.mockImplementation(async (urls: any[]) => ({
      reachable: urls.some((u) => u.url === 'https://a.test/'),
      latencyMs: 5,
      failureCode: null,
      message: null,
    }));
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(results[0].reachable).toBe(true);
    const row = storedRowOf(h, 'p-1', 'prov-1');
    expect(row.serviceIds).toEqual(['svc-1']);
    expect(h.serviceCheck.checkServiceProfile).toHaveBeenCalledTimes(2);
    const saved = h.ppsrRepo.save.mock.calls.map((c: any[]) => c[0]);
    expect(saved.map((r: any) => r.serviceProfileId).sort()).toEqual(['svc-1', 'svc-2']);
    expect(saved.find((r: any) => r.serviceProfileId === 'svc-1').reachable).toBe(true);
    expect(saved.find((r: any) => r.serviceProfileId === 'svc-2').reachable).toBe(false);
  });

  it('reuses stored service results while fresh', async () => {
    const h = createHarness({
      services: [onlineService('svc-1', ['https://a.test/'])],
    });
    h.serviceCheck.checkServiceProfile.mockImplementation(async () => ({
      reachable: true,
      latencyMs: 5,
      failureCode: null,
      message: null,
    }));
    await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(h.serviceCheck.checkServiceProfile).toHaveBeenCalledTimes(1);
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(results[0].reachable).toBe(true);
    expect(h.serviceCheck.checkServiceProfile).toHaveBeenCalledTimes(1);
    const row = storedRowOf(h, 'p-1', 'prov-1');
    expect(row.serviceIds).toEqual(['svc-1']);
  });

  it('never calls profilesRepository.save', async () => {
    const h = createHarness();
    await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(h.profileSave).not.toHaveBeenCalled();
  });

  it('skips provider scanning when xray unavailable', async () => {
    const h = createHarness();
    h.xrayDelay.isAvailable.mockReturnValue(false);
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(results).toEqual([]);
    expect(h.xrayDelay.withProxy).not.toHaveBeenCalled();
  });

  it('no candidates -> provider_no_endpoints', async () => {
    const h = createHarness({ endpoints: [] });
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(results[0].reachable).toBe(false);
    expect(results[0].failureCode).toBe('provider_no_endpoints');
  });

  it('only scans profiles joined to active enabled subscriptions', async () => {
    const h = createHarness({
      profiles: [profileFixture('p-1'), { ...profileFixture('p-2'), subscription: { id: 's', status: SubscriptionStatus.INACTIVE, enabled: true } }],
    });
    const results = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(results.map((r: any) => r.profileId)).toEqual(['p-1']);
  });

  it('caps pairs per run and rotates the remaining pairs to the next run', async () => {
    const profiles = Array.from({ length: PROVIDER_SCAN_MAX_PAIRS + 5 }, (_, i) =>
      profileFixture(`p-${String(i).padStart(3, '0')}`),
    );
    const h = createHarness({ profiles });

    const first = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(first).toHaveLength(PROVIDER_SCAN_MAX_PAIRS);
    expect(h.svc.lastRunSkippedPairs).toBe(5);
    expect(first[0].profileId).toBe('p-000');

    const second = await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(second).toHaveLength(PROVIDER_SCAN_MAX_PAIRS);
    expect(h.svc.lastRunSkippedPairs).toBe(5);
    expect(second[0].profileId).toBe(`p-${String(PROVIDER_SCAN_MAX_PAIRS).padStart(3, '0')}`);
  });

  it('reports no skipped pairs when the pair count fits the budget', async () => {
    const h = createHarness();
    await h.svc.scanAll(settingsFixture(), 1, 1000);
    expect(h.svc.lastRunSkippedPairs).toBe(0);
  });
});
