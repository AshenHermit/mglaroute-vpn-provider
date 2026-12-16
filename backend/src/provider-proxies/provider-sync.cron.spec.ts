import { ProviderSyncCronService } from './provider-sync.cron';

function harness(settingsOverrides: Record<string, any> = {}) {
  const syncAll = jest.fn().mockResolvedValue(undefined);
  const settings = {
    getSettings: jest.fn().mockResolvedValue({
      geonodeSyncIntervalSeconds: 3600,
      ...settingsOverrides,
    }),
  };
  const geoNodeSync = {
    syncAll,
  };
  const service = new ProviderSyncCronService(geoNodeSync as any, settings as any);
  return { service, syncAll, settings };
}

describe('ProviderSyncCronService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('runs syncAll on the first call and not before the interval elapses', async () => {
    const h = harness();
    await h.service.handleCron();
    expect(h.syncAll).toHaveBeenCalledTimes(1);
    await h.service.handleCron();
    expect(h.syncAll).toHaveBeenCalledTimes(1);
  });

  it('runs syncAll again once the interval has elapsed', async () => {
    const h = harness();
    await h.service.handleCron();
    expect(h.syncAll).toHaveBeenCalledTimes(1);
    const last = (h.service as any).lastSyncAt as number;
    const spy = jest.spyOn(Date, 'now').mockReturnValue(last + 3600001);
    await h.service.handleCron();
    expect(h.syncAll).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it('does not leave the in-flight flag set when syncAll throws', async () => {
    const h = harness();
    h.syncAll.mockRejectedValue(new Error('boom'));
    await expect(h.service.handleCron()).rejects.toThrow('boom');
    expect((h.service as any).inFlight).toBe(false);
  });

  it('skips handleCron while a sync is in flight', async () => {
    const h = harness();
    (h.service as any).inFlight = true;
    await h.service.handleCron();
    expect(h.syncAll).not.toHaveBeenCalled();
  });
});
