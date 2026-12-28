import * as axiosModule from 'axios';
import { GeoNodeSyncService, GEONODE_URL } from './geonode-sync.service';

interface GeoNodeRow {
  asn: number | string;
  isp?: string;
  org?: string;
  ip?: string;
  port?: number | string;
  protocols?: string[];
  uptime?: number | string;
  upTime?: number | string;
  responseTime?: number | string;
  lastChecked?: string | number | Date | null;
}

function geoRow(overrides: Partial<GeoNodeRow> = {}): GeoNodeRow {
  return {
    asn: 8359,
    isp: 'MTS',
    org: undefined,
    ip: undefined,
    port: undefined,
    protocols: [],
    uptime: 0,
    responseTime: 0,
    lastChecked: null,
    ...overrides,
  };
}

function harness(
  options: {
    providers?: any[];
    endpoints?: any[];
    settings?: Record<string, any>;
  } = {},
) {
  const providers = options.providers ?? [];
  const endpoints = options.endpoints ?? [];

  const providersRepo = {
    findOne: jest.fn(async ({ where }: any) => {
      if (where?.slug) return providers.find((p) => p.slug === where.slug) || null;
      if (where?.id) return providers.find((p) => p.id === where.id) || null;
      return null;
    }),
    find: jest.fn(async () => providers),
    create: jest.fn((value: any) => {
      const created = { id: `p${providers.length + 1}`, ...value };
      providers.push(created);
      return created;
    }),
    save: jest.fn(async (value: any) => value),
  };

  const endpointsRepo = {
    findOne: jest.fn(async ({ where }: any) => {
      if (!where) return null;
      return (
        endpoints.find(
          (e) =>
            e.providerId === where.providerId &&
            e.protocol === where.protocol &&
            e.host === where.host &&
            e.port === where.port,
        ) || null
      );
    }),
    find: jest.fn(async () => endpoints),
    create: jest.fn((value: any) => {
      const created = { id: `e${endpoints.length + 1}`, ...value };
      endpoints.push(created);
      return created;
    }),
    save: jest.fn(async (value: any) => value),
  };

  const settingsService = {
    getSettings: jest.fn().mockResolvedValue({
      geonodeCountries: 'RU',
      geonodeLimit: 500,
      ...options.settings,
    }),
  };
  const service = new GeoNodeSyncService(
    providersRepo as any,
    endpointsRepo as any,
    settingsService as any,
  );
  return { service, providersRepo, endpointsRepo, providers, endpoints, settingsService };
}

function mockGeoNode(rows: GeoNodeRow[]) {
  return jest.spyOn(axiosModule.default, 'get').mockResolvedValue({ data: { data: rows } });
}

describe('GeoNodeSyncService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('creates provider and endpoints from the GeoNode list', async () => {
    const rows: GeoNodeRow[] = [
      geoRow({ ip: '1.1.1.1', port: '1080', protocols: ['socks5'] }),
      geoRow({ ip: '1.1.1.2', port: '80', protocols: ['http'] }),
      geoRow({ ip: '1.1.1.3', port: '443', protocols: ['https'] }),
      geoRow({ ip: '1.1.1.4', port: '22', protocols: ['socks4'] }),
      geoRow({ ip: '1.1.1.1', port: '1080', protocols: ['socks5', 'http'] }),
    ];
    const h = harness();
    mockGeoNode(rows);

    const result = await h.service.syncAll();

    expect(result).toEqual({ providers: 1, endpoints: 3, skippedSocks4: 1 });
    expect(axiosModule.default.get).toHaveBeenCalledWith(GEONODE_URL, {
      proxy: false,
      timeout: 10000,
    });
    expect(h.providersRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: 'as8359',
        asn: 'AS8359',
        isp: 'MTS',
        name: 'MTS',
        enabled: true,
      }),
    );
    const created = h.endpointsRepo.create.mock.calls.map((call) => call[0]);
    expect(created.map((e) => `${e.protocol}:${e.host}:${e.port}`)).toEqual([
      'socks5:1.1.1.1:1080',
      'http:1.1.1.2:80',
      'https:1.1.1.3:443',
    ]);
    for (const e of created) {
      expect(e.configUri).toBeNull();
      expect(e.enabled).toBe(true);
    }
  });

  it('preserves disabled endpoints and manual endpoints', async () => {
    const providers = [
      { id: 'p1', slug: 'as8359', name: 'MTS', asn: 'AS8359', isp: 'MTS', enabled: true },
    ];
    const endpoints = [
      {
        id: 'e1',
        providerId: 'p1',
        protocol: 'socks5',
        host: '1.1.1.1',
        port: 1080,
        configUri: null,
        enabled: false,
      },
      {
        id: 'e2',
        providerId: 'p1',
        protocol: 'socks5',
        host: '5.5.5.5',
        port: 1080,
        configUri: 'vmess://uuid@example.com:443?encryption=none',
        enabled: true,
      },
    ];
    const rows: GeoNodeRow[] = [
      geoRow({
        ip: '1.1.1.1',
        port: '1080',
        protocols: ['socks5'],
        uptime: 10,
        responseTime: 5,
        lastChecked: '2026-02-02T00:00:00Z',
      }),
      geoRow({ ip: '5.5.5.5', port: '1080', protocols: ['socks5'] }),
      geoRow({ ip: '1.1.1.9', port: '80', protocols: ['http'] }),
    ];
    const h = harness({ providers, endpoints });
    mockGeoNode(rows);

    const result = await h.service.syncAll();

    expect(result).toEqual({ providers: 1, endpoints: 2, skippedSocks4: 0 });
    const e1 = endpoints.find((e) => e.id === 'e1') as any;
    expect(e1.enabled).toBe(false);
    expect(e1.lastCheckOk).toBe(true);
    expect(e1.healthLatencyMs).toBe(5);
    expect(e1.lastCheckedAt).toEqual(new Date('2026-02-02T00:00:00Z'));
    const e2 = endpoints.find((e) => e.id === 'e2') as any;
    expect(e2.configUri).toBe('vmess://uuid@example.com:443?encryption=none');
    expect(e2.lastCheckOk).toBeUndefined();
    expect(h.endpointsRepo.create).toHaveBeenCalledTimes(1);
    expect(h.endpointsRepo.save).toHaveBeenCalledWith(e1);
  });

  it('reads GeoNode upTime and responseTime from the API envelope', async () => {
    const h = harness();
    mockGeoNode([
      geoRow({
        ip: '4.4.4.4',
        port: '1080',
        protocols: ['socks5'],
        upTime: 99.1,
        responseTime: 250,
        lastChecked: '2026-02-03T00:00:00Z',
      }),
    ]);

    await h.service.syncAll();

    const created = h.endpointsRepo.create.mock.calls.map((call) => call[0]);
    expect(created).toHaveLength(1);
    expect(created[0].lastCheckOk).toBe(true);
    expect(created[0].healthLatencyMs).toBe(250);
    expect(created[0].lastCheckedAt).toEqual(new Date('2026-02-03T00:00:00Z'));
  });

  it('converts GeoNode Unix-second lastChecked to milliseconds', async () => {
    const h = harness();
    mockGeoNode([
      geoRow({
        ip: '4.4.4.5',
        port: '1080',
        protocols: ['socks5'],
        upTime: 99,
        responseTime: 123,
        lastChecked: 1797787142,
      }),
    ]);

    await h.service.syncAll();

    const created = h.endpointsRepo.create.mock.calls.map((call) => call[0]);
    expect(created).toHaveLength(1);
    expect(created[0].lastCheckedAt).toEqual(new Date(1797787142 * 1000));
  });

  it('creates provider with isp fallback to org and strips AS prefix', async () => {
    const rows: GeoNodeRow[] = [
      geoRow({
        asn: 'AS1234',
        isp: undefined,
        org: 'SomeOrg',
        ip: '3.3.3.3',
        port: '80',
        protocols: ['http'],
      }),
    ];
    const h = harness();
    mockGeoNode(rows);

    const result = await h.service.syncAll();

    expect(result).toEqual({ providers: 1, endpoints: 1, skippedSocks4: 0 });
    expect(h.providersRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: 'as1234',
        asn: 'AS1234',
        isp: 'SomeOrg',
        name: 'SomeOrg',
      }),
    );
  });

  it('does not duplicate an existing provider', async () => {
    const providers = [
      { id: 'p9', slug: 'as1234', name: 'SomeOrg', asn: 'AS1234', isp: 'SomeOrg', enabled: true },
    ];
    const rows: GeoNodeRow[] = [geoRow({ asn: 1234, ip: '3.3.3.3', port: '80', protocols: ['http'] })];
    const h = harness({ providers });
    mockGeoNode(rows);

    const result = await h.service.syncAll();

    expect(result).toEqual({ providers: 1, endpoints: 1, skippedSocks4: 0 });
    expect(h.providersRepo.create).not.toHaveBeenCalled();
  });

  it('syncProvider only processes rows matching the provider', async () => {
    const providers = [
      { id: 'p1', slug: 'as8359', name: 'MTS', asn: 'AS8359', isp: 'MTS', enabled: true },
    ];
    const rows: GeoNodeRow[] = [
      geoRow({ ip: '1.1.1.1', port: '1080', protocols: ['socks5'] }),
      geoRow({ asn: 1111, ip: '2.2.2.2', port: '1080', protocols: ['socks5'] }),
    ];
    const h = harness({ providers });
    mockGeoNode(rows);

    const provider = { id: 'p1', slug: 'as8359', asn: 'AS8359', isp: 'MTS', enabled: true };
    const result = await h.service.syncProvider(provider as any);

    expect(result).toEqual({ endpoints: 1, skippedSocks4: 0 });
    expect(h.providersRepo.create).not.toHaveBeenCalled();
    expect(h.endpointsRepo.create).toHaveBeenCalledTimes(1);
  });

  it('builds GeoNode URL from geonodeCountries and geonodeLimit', async () => {
    const h = harness({ settings: { geonodeCountries: 'RU,DE', geonodeLimit: 200 } });
    mockGeoNode([]);

    await h.service.syncAll();

    expect(axiosModule.default.get).toHaveBeenCalledTimes(2);
    expect(axiosModule.default.get).toHaveBeenNthCalledWith(
      1,
      'https://proxylist.geonode.com/api/proxy-list?country=RU&page=1&limit=200&sort_by=responseTime&sort_type=asc',
      { proxy: false, timeout: 10000 },
    );
    expect(axiosModule.default.get).toHaveBeenNthCalledWith(
      2,
      'https://proxylist.geonode.com/api/proxy-list?country=DE&page=1&limit=200&sort_by=responseTime&sort_type=asc',
      { proxy: false, timeout: 10000 },
    );
  });

  it('omits country parameter when geonodeCountries is empty', async () => {
    const h = harness({ settings: { geonodeCountries: '' } });
    mockGeoNode([]);

    await h.service.syncAll();

    expect(axiosModule.default.get).toHaveBeenCalledTimes(1);
    expect(axiosModule.default.get).toHaveBeenCalledWith(
      'https://proxylist.geonode.com/api/proxy-list?page=1&limit=500&sort_by=responseTime&sort_type=asc',
      { proxy: false, timeout: 10000 },
    );
  });

  it('continues other countries when one GeoNode request fails', async () => {
    const h = harness({ settings: { geonodeCountries: 'RU,DE' } });
    const get = jest
      .spyOn(axiosModule.default, 'get')
      .mockRejectedValueOnce(new Error('ru failed'))
      .mockResolvedValueOnce({ data: { data: [geoRow({ ip: '5.5.5.5', port: '1080', protocols: ['socks5'] })] } });

    const result = await h.service.syncAll();

    expect(get).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ providers: 1, endpoints: 1, skippedSocks4: 0 });
  });
});
