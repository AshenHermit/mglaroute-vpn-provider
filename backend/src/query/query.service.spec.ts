import { QueryService } from './query.service';

function qbMock() {
  const qb: any = {
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    addOrderBy: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    setParameter: jest.fn().mockReturnThis(),
  };
  return qb;
}

function makeService(qb: any, provider?: any, settings: any = { anycastThreshold: 0.5, providerResultExpirationSeconds: 900 }) {
  const profileRepository = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
  const settingsRepository = { findOne: jest.fn().mockResolvedValue(settings) };
  const profileProviderResultRepository = {
    find: jest.fn().mockResolvedValue([
      {
        profileId: 'p-1',
        providerId: 'provider-1',
        reachable: true,
        latencyMs: 77,
        serviceIds: ['svc-provider'],
        anycastScore: 0.42,
        anycastSamples: 9,
        resolvedIp: '9.9.9.9',
        servicesCheckedAt: new Date('2026-12-16T08:00:00.000Z'),
        checkedAt: new Date(),
      },
    ]),
  };
  const profileProviderServiceResultRepository = {
    find: jest.fn().mockResolvedValue([
      {
        profileId: 'p-1',
        providerId: 'provider-1',
        serviceProfileId: 'svc-provider',
        reachable: true,
        latencyMs: 88,
        checkedAt: new Date('2026-12-16T10:00:00.000Z'),
      },
    ]),
  };
  const providersService = {
    resolve: jest.fn().mockResolvedValue(
      provider === undefined ? { id: 'provider-1', slug: 'as8359', name: 'Provider 1', asn: 'AS8359', isp: 'MTS' } : provider,
    ),
  };
  const service = new QueryService(
    profileRepository as any,
    {} as any,
    settingsRepository as any,
    { find: jest.fn().mockResolvedValue([]) } as any,
    profileProviderResultRepository as any,
    profileProviderServiceResultRepository as any,
    providersService as any,
  );
  return { service, profileRepository, settingsRepository, providersService, profileProviderResultRepository,
    profileProviderServiceResultRepository };
}

describe('QueryService.queryServers', () => {
  it('hides stale profiles and searches remarks, name and address', async () => {
    const qb = qbMock();
    const { service } = makeService(qb);

    await service.queryServers({ search: 'alpha' });

    const clauses = qb.andWhere.mock.calls.map((call: any[]) => String(call[0]));
    expect(clauses.some((c: string) => c.includes('present'))).toBe(true);
    expect(clauses.some((c: string) => c.includes('remarks'))).toBe(true);
    expect(clauses.some((c: string) => c.includes('name'))).toBe(true);
    expect(clauses.some((c: string) => c.includes('address'))).toBe(true);
  });

  it('returns remarks in the server list', async () => {
    const qb = qbMock();
    qb.getManyAndCount.mockResolvedValue([[
      {
        id: 'p-1', address: 'example.com', port: 443, protocol: 'vless',
        name: 'example.com:443', remarks: 'Alpha', lastLatencyMs: 12, lastReachable: true,
        anycastScore: null, anycastSamples: 0, lastScannedAt: new Date(),
      },
    ], 1]);
    const { service } = makeService(qb);

    const result = await service.queryServers({});

    expect(result.servers[0].remarks).toBe('Alpha');
  });

  it('maps stored service ids and check time to server rows', async () => {
    const qb = qbMock();
    const checkedAt = new Date('2026-11-24T10:00:00.000Z');
    qb.getManyAndCount.mockResolvedValue([[
      {
        id: 'p-1', address: 'example.com', port: 443, protocol: 'vless',
        name: 'example.com:443', remarks: null, lastLatencyMs: 12, lastReachable: true,
        anycastScore: null, anycastSamples: 0, lastScannedAt: new Date(),
        serviceIds: ['svc-1', 'svc-2'], servicesCheckedAt: checkedAt,
      },
    ], 1]);
    const { service } = makeService(qb);

    const result = await service.queryServers({});

    expect(result.servers[0].services).toEqual(['svc-1', 'svc-2']);
    expect(result.servers[0].servicesCheckedAt).toBe(checkedAt.toISOString());
  });

  it('maps absent service ids to an empty list', async () => {
    const qb = qbMock();
    qb.getManyAndCount.mockResolvedValue([[
      {
        id: 'p-1', address: 'example.com', port: 443, protocol: 'vless',
        name: 'example.com:443', remarks: null, lastLatencyMs: 12, lastReachable: true,
        anycastScore: null, anycastSamples: 0, lastScannedAt: new Date(),
      },
    ], 1]);
    const { service } = makeService(qb);

    const result = await service.queryServers({});

    expect(result.servers[0].services).toEqual([]);
    expect(result.servers[0].servicesCheckedAt).toBeNull();
  });

  it('filters by jsonb containment when services are requested', async () => {
    const qb = qbMock();
    const { service } = makeService(qb);

    await service.queryServers({ services: ['svc-1', 'svc-2'] });

    const call = qb.andWhere.mock.calls.find((args: any[]) =>
      String(args[0]).includes('profile.serviceIds'));
    expect(call).toBeDefined();
    expect(String(call[0])).toContain('@>');
    expect(call[1]).toEqual({ serviceIds: JSON.stringify(['svc-1', 'svc-2']) });
  });

  it('returns an empty page for an unknown or disabled provider', async () => {
    const qb = qbMock();
    const { service, profileRepository, providersService } = makeService(qb, null);

    await expect(service.queryServers({ provider: 'missing', page: 2, limit: 10 }))
      .resolves.toEqual({ servers: [], total: 0, page: 2, limit: 10 });
    expect(providersService.resolve).toHaveBeenCalledWith('missing');
    expect(profileRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('projects provider metadata and per-provider values', async () => {
    const qb = qbMock();
    qb.getManyAndCount.mockResolvedValue([[
      {
        id: 'p-1', address: 'example.com', port: 443, protocol: 'vless',
        name: 'example.com:443', remarks: 'Alpha', lastLatencyMs: 12, lastReachable: true,
        anycastScore: 0.8, anycastSamples: 3, lastScannedAt: new Date('2026-11-24T10:00:00.000Z'),
        serviceIds: ['svc-1'], servicesCheckedAt: new Date('2026-11-24T09:00:00.000Z'),
      },
    ], 1]);
    const { service, providersService, profileProviderResultRepository,
      profileProviderServiceResultRepository } = makeService(qb);

    const result = await service.queryServers({ provider: 'as8359', services: ['svc-provider'] });

    expect(providersService.resolve).toHaveBeenCalledWith('as8359');
    expect(qb.innerJoin).toHaveBeenCalledWith(
      'ProfileProviderResult',
      'providerResult',
      'providerResult.profileId = profile.id AND providerResult.providerId = :providerId',
    );
    expect(qb.andWhere).toHaveBeenCalledWith('providerResult.checkedAt >= :providerFreshSince');
    expect(qb.setParameter).toHaveBeenCalledWith('providerId', 'provider-1');
    const freshSince = qb.setParameter.mock.calls
      .find((call: any[]) => call[0] === 'providerFreshSince')?.[1] as Date;
    expect(freshSince).toBeInstanceOf(Date);
    expect(Date.now() - freshSince.getTime()).toBeGreaterThanOrEqual(900_000);
    expect(Date.now() - freshSince.getTime()).toBeLessThan(901_000);
    expect(profileProviderResultRepository.find).toHaveBeenCalledWith({
      where: {
        providerId: 'provider-1',
        profileId: expect.anything(),
        checkedAt: expect.objectContaining({ _value: freshSince }),
      },
    });
    // Provider service delays follow the service-check window (3600s default), not 900s.
    const serviceFreshSince = qb.setParameter.mock.calls
      .find((call: any[]) => call[0] === 'providerServiceFreshSince')?.[1] as Date;
    expect(serviceFreshSince).toBeInstanceOf(Date);
    expect(Date.now() - serviceFreshSince.getTime()).toBeGreaterThanOrEqual(3_600_000);
    expect(Date.now() - serviceFreshSince.getTime()).toBeLessThan(3_601_000);
    expect(profileProviderServiceResultRepository.find).toHaveBeenCalledWith({
      where: {
        providerId: 'provider-1',
        profileId: expect.anything(),
        checkedAt: expect.objectContaining({ _value: serviceFreshSince }),
      },
    });
    expect(result.servers[0]).toMatchObject({
      provider: { id: 'provider-1', slug: 'as8359', name: 'Provider 1', asn: 'AS8359', isp: 'MTS' },
      latencyMs: 77,
      reachable: true,
      anycastConfidence: 0.42,
      anycastSamples: 9,
      services: ['svc-provider'],
      serviceDelays: { 'svc-provider': 88 },
      servicesCheckedAt: '2026-12-16T08:00:00.000Z',
      resolvedIp: '9.9.9.9',
    });
    const lastScannedAt = String(result.servers[0].lastScannedAt);
    expect(lastScannedAt).not.toBe('null');
    expect(Date.now() - new Date(lastScannedAt).getTime()).toBeLessThan(60_000);
    expect(result.servers[0]).not.toHaveProperty('latency');
  });

  it('uses serviceCheckExpirationSeconds for provider service delays and 900s for provider results', async () => {
    const qb = qbMock();
    qb.getManyAndCount.mockResolvedValue([[[], 0]]);
    const { service, profileProviderResultRepository, profileProviderServiceResultRepository } =
      makeService(qb, undefined, {
        anycastThreshold: 0.5,
        providerResultExpirationSeconds: 900,
        serviceCheckExpirationSeconds: 120,
      });

    await service.queryServers({ provider: 'as8359', services: ['svc-provider'] });

    const resultFreshSince = profileProviderResultRepository.find.mock.calls[0][0].where
      .checkedAt._value as Date;
    const serviceFreshSince = profileProviderServiceResultRepository.find.mock.calls[0][0].where
      .checkedAt._value as Date;
    expect(Date.now() - resultFreshSince.getTime()).toBeGreaterThanOrEqual(900_000);
    expect(Date.now() - resultFreshSince.getTime()).toBeLessThan(901_000);
    expect(Date.now() - serviceFreshSince.getTime()).toBeGreaterThanOrEqual(120_000);
    expect(Date.now() - serviceFreshSince.getTime()).toBeLessThan(121_000);
  });

  it('falls back to threshold 0.5 when settings anycastThreshold is 0', async () => {
    const qb = qbMock();
    const { service } = makeService(qb, undefined, { anycastThreshold: 0, providerResultExpirationSeconds: 900 });

    await service.queryServers({ anycast: true });

    expect(qb.andWhere).toHaveBeenCalledWith('profile.anycastScore >= :threshold', { threshold: 0.5 });
  });

  it('keeps the original Date for no-provider lastScannedAt', async () => {
    const qb = qbMock();
    const checkedAt = new Date('2026-11-24T10:00:00.000Z');
    qb.getManyAndCount.mockResolvedValue([[
      {
        id: 'p-1', address: 'example.com', port: 443, protocol: 'vless',
        name: 'example.com:443', remarks: null, lastLatencyMs: 12, lastReachable: true,
        anycastScore: null, anycastSamples: 0, lastScannedAt: checkedAt,
      },
    ], 1]);
    const { service } = makeService(qb);

    const result = await service.queryServers({});

    expect(result.servers[0].lastScannedAt).toBe(checkedAt);
  });
});
