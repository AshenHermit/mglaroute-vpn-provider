import { SpysOneSyncService } from './spys-one-sync.service';
import { SpysOneParseResult, SpysOneProxyRow } from '../proxy-sources/spys-one';

function row(overrides: Partial<SpysOneProxyRow> = {}): SpysOneProxyRow {
  return {
    host: '1.1.1.1',
    port: 1080,
    protocol: 'socks5',
    country: 'RU',
    org: 'MTS',
    anonymity: 'HIA',
    hostname: '1.1.1.1',
    latency: 3.4,
    uptime: 30,
    checkedAt: new Date('2026-12-23T13:30:00.000Z'),
    lastCheckOk: true,
    ...overrides,
  };
}

function harness(options: { providers?: any[]; endpoints?: any[]; settings?: any } = {}) {
  const providers = options.providers ?? [];
  const endpoints = options.endpoints ?? [];
  const settings = {
    spysOneEnabled: true,
    spysOneCountries: 'RU',
    ...options.settings,
  };

  const providersRepo = {
    findOne: jest.fn(async ({ where }: any) => {
      if (where?.slug) return providers.find((p) => p.slug === where.slug) || null;
      if (where?.id) return providers.find((p) => p.id === where.id) || null;
      return null;
    }),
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
    create: jest.fn((value: any) => {
      const created = { id: `e${endpoints.length + 1}`, ...value };
      endpoints.push(created);
      return created;
    }),
    save: jest.fn(async (value: any) => value),
  };

  const client = {
    fetchHtml: jest.fn(async (country: string) => `<html>${country}</html>`),
  };

  const parser = {
    parse: jest.fn(
      (html: string): SpysOneParseResult => ({
        rows: [],
        skippedUnsupported: 0,
        skippedInvalid: 0,
      }),
    ),
  };

  const settingsService = {
    getSettings: jest.fn(async () => settings),
  };

  const service = new SpysOneSyncService(
    providersRepo as any,
    endpointsRepo as any,
    client as any,
    settingsService as any,
  );
  (service as any).parser = parser;

  return {
    service,
    providersRepo,
    endpointsRepo,
    client,
    parser,
    settingsService,
    providers,
    endpoints,
  };
}

function parseRows(rows: SpysOneProxyRow[], extra: Partial<SpysOneParseResult> = {}): SpysOneParseResult {
  return {
    rows,
    skippedUnsupported: extra.skippedUnsupported ?? 0,
    skippedInvalid: extra.skippedInvalid ?? 0,
  };
}

describe('SpysOneSyncService', () => {
  it('returns zeros when spysOneEnabled is false', async () => {
    const h = harness({ settings: { spysOneEnabled: false } });

    await expect(h.service.syncAll()).resolves.toEqual({
      providers: 0,
      endpoints: 0,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    });
    expect(h.client.fetchHtml).not.toHaveBeenCalled();
  });

  it('maps aliased ORG to an existing ASN provider without creating a new provider', async () => {
    const providers = [
      { id: 'p1', slug: 'as8359', name: 'MTS', asn: 'AS8359', isp: 'MTS', enabled: true },
    ];
    const h = harness({ providers });
    h.parser.parse.mockReturnValue(
      parseRows([
        row({ org: 'MTS' }),
        row({ org: 'ПАО "МТС"', host: '2.2.2.2', port: 8080, protocol: 'http' }),
      ]),
    );

    const result = await h.service.syncAll();

    expect(result).toEqual({ providers: 0, endpoints: 2, skippedUnsupported: 0, skippedInvalid: 0 });
    expect(h.providersRepo.create).not.toHaveBeenCalled();
    const created = h.endpointsRepo.create.mock.calls.map((c) => c[0]);
    expect(created.map((e) => `${e.providerId}:${e.protocol}:${e.host}:${e.port}`)).toEqual([
      'p1:socks5:1.1.1.1:1080',
      'p1:http:2.2.2.2:8080',
    ]);
    expect(created[0]).toMatchObject({
      configUri: null,
      priority: 0,
      enabled: true,
      lastCheckOk: true,
      healthLatencyMs: 3400,
    });
    expect(created[0].lastCheckedAt).toEqual(new Date('2026-12-23T13:30:00.000Z'));
  });

  it('creates org-* providers with asn UNKNOWN for unmatched ORGs', async () => {
    const h = harness();
    h.parser.parse.mockReturnValue(parseRows([row({ org: 'Infotelecom SP Ltd.' })]));

    const result = await h.service.syncAll();

    expect(result).toEqual({ providers: 1, endpoints: 1, skippedUnsupported: 0, skippedInvalid: 0 });
    expect(h.providersRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: 'org-infotelecom-sp-ltd',
        asn: 'UNKNOWN',
        name: 'Infotelecom SP Ltd.',
        isp: 'Infotelecom SP Ltd.',
        enabled: true,
      }),
    );
  });

  it('falls back to org provider when aliased ASN provider is missing', async () => {
    const h = harness();
    h.parser.parse.mockReturnValue(parseRows([row({ org: 'MTS' })]));

    const result = await h.service.syncAll();

    expect(result.providers).toBe(1);
    expect(h.providersRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'org-mts', asn: 'UNKNOWN' }),
    );
  });

  it('updates existing endpoint health and preserves manual configUri endpoints', async () => {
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
        configUri: 'vmess://uuid@example.com:443',
        enabled: true,
      },
    ];
    const h = harness({ providers, endpoints });
    h.parser.parse.mockReturnValue(
      parseRows([
        row({ host: '1.1.1.1', latency: 7.2, checkedAt: new Date('2026-12-23T10:00:00.000Z') }),
        row({ host: '5.5.5.5', org: 'MTS' }),
      ]),
    );

    const result = await h.service.syncAll();

    expect(result).toEqual({ providers: 0, endpoints: 1, skippedUnsupported: 0, skippedInvalid: 0 });
    const e1 = endpoints.find((e) => e.id === 'e1') as any;
    expect(e1.enabled).toBe(false);
    expect(e1.healthLatencyMs).toBe(7200);
    expect(e1.lastCheckedAt).toEqual(new Date('2026-12-23T10:00:00.000Z'));
    const e2 = endpoints.find((e) => e.id === 'e2') as any;
    expect(e2.configUri).toBe('vmess://uuid@example.com:443');
    expect(e2.lastCheckOk).toBeUndefined();
  });

  it('deduplicates rows across countries and aggregates skip counts', async () => {
    const h = harness({ settings: { spysOneCountries: 'RU, DE ,bad,us' } });
    const duplicate = row({ org: 'MTS' });
    h.parser.parse
      .mockReturnValueOnce(parseRows([duplicate], { skippedUnsupported: 2, skippedInvalid: 1 }))
      .mockReturnValueOnce(parseRows([duplicate, row({ org: 'MTS', host: '3.3.3.3', country: 'US' })], { skippedInvalid: 4 }));

    const result = await h.service.syncAll();

    expect(h.client.fetchHtml.mock.calls.map((c) => c[0])).toEqual(['RU', 'DE', 'US']);
    expect(result).toEqual({ providers: 1, endpoints: 2, skippedUnsupported: 2, skippedInvalid: 5 });
  });

  it('passes configured spysOneXpp to fetchHtml', async () => {
    const h = harness({ settings: { spysOneCountries: 'RU', spysOneXpp: 2 } });
    h.parser.parse.mockReturnValue(parseRows([row()]));

    await h.service.syncAll();

    expect(h.client.fetchHtml).toHaveBeenCalledWith('RU', 2);
  });

  it('defaults spysOneXpp to 0 when missing or out of range', async () => {
    const h = harness({ settings: { spysOneCountries: 'RU', spysOneXpp: 99 } });
    h.parser.parse.mockReturnValue(parseRows([row()]));

    await h.service.syncAll();

    expect(h.client.fetchHtml).toHaveBeenCalledWith('RU', 0);
  });

  it('handles null fetchHtml without aborting other countries', async () => {
    const h = harness({ settings: { spysOneCountries: 'RU,DE' } });
    h.client.fetchHtml
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce('<html>DE</html>');
    h.parser.parse.mockReturnValue(parseRows([row({ org: 'Infotelecom SP Ltd.' })]));

    const result = await h.service.syncAll();

    expect(h.parser.parse).toHaveBeenCalledTimes(1);
    expect(result.endpoints).toBe(1);
  });

  it('syncProvider processes only rows belonging to the provider', async () => {
    const providers = [
      { id: 'p1', slug: 'as8359', name: 'MTS', asn: 'AS8359', isp: 'MTS', enabled: true },
      { id: 'p2', slug: 'org-other', name: 'Other', asn: 'UNKNOWN', isp: 'Other', enabled: true },
    ];
    const h = harness({ providers });
    h.parser.parse.mockReturnValue(
      parseRows([
        row({ org: 'MTS', host: '1.1.1.1' }),
        row({ org: 'Other', host: '2.2.2.2' }),
      ]),
    );

    const mts = providers[0];
    const result = await h.service.syncProvider(mts as any);

    expect(result).toEqual({ endpoints: 1, skippedUnsupported: 0, skippedInvalid: 0 });
    expect(h.providersRepo.create).not.toHaveBeenCalled();
    const created = h.endpointsRepo.create.mock.calls.map((c) => c[0]);
    expect(created.map((e) => `${e.providerId}:${e.host}`)).toEqual(['p1:1.1.1.1']);
  });
});
