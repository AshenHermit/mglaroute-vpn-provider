import { ProviderSyncCronService } from './provider-sync.cron';

function harness(settingsOverrides: Record<string, any> = {}) {
  const geoNodeSyncAll = jest.fn().mockResolvedValue(undefined);
  const spysOneSyncAll = jest.fn().mockResolvedValue(undefined);
  const settings = {
    getSettings: jest.fn().mockResolvedValue({
      geonodeSyncIntervalSeconds: 3600,
      spysOneEnabled: false,
      ...settingsOverrides,
    }),
  };
  const geoNodeSync = {
    syncAll: geoNodeSyncAll,
  };
  const spysOneSync = {
    syncAll: spysOneSyncAll,
  };
  const service = new ProviderSyncCronService(
    geoNodeSync as any,
    spysOneSync as any,
    settings as any,
  );
  return { service, geoNodeSyncAll, spysOneSyncAll, settings };
}

describe('ProviderSyncCronService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('runs syncAll on the first call and not before the interval elapses', async () => {
    const h = harness();
    await h.service.handleCron();
    expect(h.geoNodeSyncAll).toHaveBeenCalledTimes(1);
    await h.service.handleCron();
    expect(h.geoNodeSyncAll).toHaveBeenCalledTimes(1);
  });

  it('runs syncAll again once the interval has elapsed', async () => {
    const h = harness();
    await h.service.handleCron();
    expect(h.geoNodeSyncAll).toHaveBeenCalledTimes(1);
    const last = (h.service as any).lastSyncAt as number;
    const spy = jest.spyOn(Date, 'now').mockReturnValue(last + 3600001);
    await h.service.handleCron();
    expect(h.geoNodeSyncAll).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it('logs sync errors and does not leave the in-flight flag set', async () => {
    const h = harness();
    h.geoNodeSyncAll.mockRejectedValue(new Error('boom'));
    await expect(h.service.handleCron()).resolves.toBeUndefined();
    expect((h.service as any).inFlight).toBe(false);
  });

  it('skips handleCron while a sync is in flight', async () => {
    const h = harness();
    (h.service as any).inFlight = true;
    await h.service.handleCron();
    expect(h.geoNodeSyncAll).not.toHaveBeenCalled();
  });

  it('skips spys.one sync when disabled', async () => {
    const h = harness({ spysOneEnabled: false });
    await h.service.handleCron();
    expect(h.geoNodeSyncAll).toHaveBeenCalledTimes(1);
    expect(h.spysOneSyncAll).not.toHaveBeenCalled();
  });

  it('runs both GeoNode and spys.one sync when enabled', async () => {
    const h = harness({ spysOneEnabled: true });
    await h.service.handleCron();
    expect(h.geoNodeSyncAll).toHaveBeenCalledTimes(1);
    expect(h.spysOneSyncAll).toHaveBeenCalledTimes(1);
  });

  it('still runs spys.one sync when GeoNode sync throws', async () => {
    const h = harness({ spysOneEnabled: true });
    h.geoNodeSyncAll.mockRejectedValue(new Error('geonode down'));
    await h.service.handleCron();
    expect(h.spysOneSyncAll).toHaveBeenCalledTimes(1);
  });

  it('skips GeoNode sync when geonodeEnabled is false', async () => {
    const h = harness({ geonodeEnabled: false, spysOneEnabled: true });
    await h.service.handleCron();
    expect(h.geoNodeSyncAll).not.toHaveBeenCalled();
    expect(h.spysOneSyncAll).toHaveBeenCalledTimes(1);
  });

  it('skips all sync services when both sources are disabled', async () => {
    const h = harness({ geonodeEnabled: false, spysOneEnabled: false });
    await h.service.handleCron();
    expect(h.geoNodeSyncAll).not.toHaveBeenCalled();
    expect(h.spysOneSyncAll).not.toHaveBeenCalled();
  });
});
