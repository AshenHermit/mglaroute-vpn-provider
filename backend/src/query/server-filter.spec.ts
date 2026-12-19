import 'reflect-metadata';
import { applyServerFilters, applyServerSort, providerServiceDelaysByProfile } from './server-filter';

function makeQb() {
  return {
    andWhere: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    setParameter: jest.fn().mockReturnThis(),
  };
}

describe('applyServerFilters', () => {
  it('always restricts to present profiles', () => {
    const qb = makeQb();
    applyServerFilters(qb as any, {}, 0.5);
    expect(qb.andWhere).toHaveBeenCalledWith('profile.present = :present', { present: true });
  });

  it('applies search, protocol and reachable clauses', () => {
    const qb = makeQb();
    applyServerFilters(
      qb as any,
      { search: 'ru', protocol: 'vless', reachable: false },
      0.5,
    );
    const clauses = qb.andWhere.mock.calls.map((call) => String(call[0]));
    expect(clauses.some((c) => c.includes('ILIKE :search'))).toBe(true);
    expect(clauses).toContain('profile.protocol = :protocol');
    expect(clauses).toContain('profile.lastReachable = :reachable');
  });

  it('requires all requested services to be reachable', () => {
    const qb = makeQb();
    applyServerFilters(qb as any, { services: ['a', 'b'] }, 0.5);
    expect(qb.andWhere).toHaveBeenCalledWith('profile.serviceIds @> :serviceIds::jsonb', {
      serviceIds: JSON.stringify(['a', 'b']),
    });
  });

  it('stable score zero is excluded by anycast=true and included by anycast=false', () => {
    const yes = makeQb();
    const no = makeQb();
    applyServerFilters(yes as any, { anycast: true }, 0.5);
    applyServerFilters(no as any, { anycast: false }, 0.5);

    expect(yes.andWhere).toHaveBeenCalledWith('profile.anycastScore >= :threshold', { threshold: 0.5 });
    expect(no.andWhere).toHaveBeenCalledWith(
      '(profile.anycastScore < :threshold OR profile.anycastScore IS NULL)',
      { threshold: 0.5 },
    );
  });

  it('uses the configured threshold for anycast filters', () => {
    const yes = makeQb();
    const no = makeQb();
    applyServerFilters(yes as any, { anycast: true }, 0.7);
    applyServerFilters(no as any, { anycast: false }, 0.7);
    expect(yes.andWhere).toHaveBeenCalledWith('profile.anycastScore >= :threshold', { threshold: 0.7 });
    expect(no.andWhere).toHaveBeenCalledWith(
      '(profile.anycastScore < :threshold OR profile.anycastScore IS NULL)',
      { threshold: 0.7 },
    );
  });

  it('keeps direct SQL unchanged without a provider', () => {
    const qb = makeQb();
    applyServerFilters(qb as any, { services: ['svc-1'], anycast: true }, 0.5);
    expect(qb.innerJoin).not.toHaveBeenCalled();
    const clauses = qb.andWhere.mock.calls.map((call) => String(call[0]));
    expect(clauses.some((c) => c.includes('providerResult'))).toBe(false);
  });

  it('joins provider results with freshness and reachability when a provider is given', () => {
    const qb = makeQb();
    const freshSince = new Date('2026-12-16T00:00:00.000Z');
    applyServerFilters(
      qb as any,
      {},
      0.5,
      { id: 'provider-1', freshSince },
    );
    expect(qb.innerJoin).toHaveBeenCalledWith(
      'ProfileProviderResult',
      'providerResult',
      'providerResult.profileId = profile.id AND providerResult.providerId = :providerId',
    );
    expect(qb.setParameter).toHaveBeenCalledWith('providerId', 'provider-1');
    expect(qb.andWhere).toHaveBeenCalledWith('providerResult.reachable = true');
    expect(qb.andWhere).toHaveBeenCalledWith('providerResult.checkedAt >= :providerFreshSince');
    expect(qb.setParameter).toHaveBeenCalledWith('providerFreshSince', freshSince);
  });

  it('returns no rows explicitly when reachable=false is requested for a provider', () => {
    const qb = makeQb();
    applyServerFilters(
      qb as any,
      { reachable: false },
      0.5,
      { id: 'provider-1', freshSince: new Date() },
    );
    expect(qb.andWhere).toHaveBeenCalledWith('providerResult.reachable = true');
    expect(qb.andWhere).toHaveBeenCalledWith('1=0');
    expect(qb.andWhere).not.toHaveBeenCalledWith('providerResult.reachable = :reachable', {
      reachable: false,
    });
  });

  it('targets provider service ids and anycast score with a provider', () => {
    const qb = makeQb();
    applyServerFilters(
      qb as any,
      { services: ['svc-1'], anycast: true },
      0.6,
      { id: 'provider-1', freshSince: new Date() },
    );
    expect(qb.andWhere).toHaveBeenCalledWith(
      'providerResult.serviceIds @> :serviceIds::jsonb',
      { serviceIds: JSON.stringify(['svc-1']) },
    );
    expect(qb.andWhere).toHaveBeenCalledWith('providerResult.anycastScore >= :threshold', {
      threshold: 0.6,
    });
  });
});

describe('applyServerSort', () => {
  it('defaults to latency ascending with nulls last', () => {
    const qb = makeQb();
    applyServerSort(qb as any, undefined);
    expect(qb.orderBy).toHaveBeenCalledWith('profile.lastLatencyMs', 'ASC', 'NULLS LAST');
  });

  it('sorts by confidence descending', () => {
    const qb = makeQb();
    applyServerSort(qb as any, 'confidence_desc');
    expect(qb.orderBy).toHaveBeenCalledWith('profile.anycastScore', 'DESC', 'NULLS LAST');
  });

  it('orders by median of requested service delays for latency asc with services', () => {
    const qb = makeQb();
    applyServerSort(qb as any, 'latency_asc', ['s1', 's2']);
    // Raw subquery must be selected under an alias (TypeORM parses bare
    // orderBy expressions as property paths) and ordered through the alias.
    const [expr, alias] = qb.addSelect.mock.calls[0];
    expect(expr).toContain('percentile_cont(0.5)');
    expect(expr).toContain('profile_service_results');
    expect(alias).toBe('svcmedian');
    expect(qb.orderBy).toHaveBeenCalledWith('svcmedian', 'ASC', 'NULLS LAST');
    expect(qb.addOrderBy).toHaveBeenCalledWith('profile.lastLatencyMs', 'ASC', 'NULLS LAST');
    expect(qb.addOrderBy).toHaveBeenCalledWith('profile.id', 'ASC');
  });

  it('median desc mirrors direction for latency_desc with services', () => {
    const qb = makeQb();
    applyServerSort(qb as any, 'latency_desc', ['s1']);
    expect(qb.orderBy).toHaveBeenCalledWith('svcmedian', 'DESC', 'NULLS LAST');
    expect(qb.addOrderBy).toHaveBeenCalledWith('profile.lastLatencyMs', 'DESC', 'NULLS LAST');
  });

  it('ignores services for non-latency sorts and when services empty', () => {
    const a = makeQb();
    applyServerSort(a as any, 'name_asc', ['s1']);
    expect(a.orderBy).toHaveBeenCalledWith('profile.name', 'ASC', 'NULLS LAST');
    expect(a.addOrderBy).not.toHaveBeenCalled();
    const b = makeQb();
    applyServerSort(b as any, 'latency_asc', []);
    expect(b.orderBy).toHaveBeenCalledWith('profile.lastLatencyMs', 'ASC', 'NULLS LAST');
    expect(b.addOrderBy).not.toHaveBeenCalled();
  });

  it('falls back to latency for an unknown sort', () => {
    const qb = makeQb();
    applyServerSort(qb as any, 'bogus');
    expect(qb.orderBy).toHaveBeenCalledWith('profile.lastLatencyMs', 'ASC', 'NULLS LAST');
  });

  it('sorts by provider profile anycast score with confidence sort', () => {
    const qb = makeQb();
    applyServerSort(qb as any, 'confidence_desc', undefined, { id: 'provider-1' });
    expect(qb.orderBy).toHaveBeenCalledWith('providerConfidence', 'DESC', 'NULLS LAST');
    expect(qb.addSelect).toHaveBeenCalledWith('providerResult.anycastScore', 'providerConfidence');
  });

  it('sorts by provider profile latency without services', () => {
    const qb = makeQb();
    applyServerSort(qb as any, 'latency_desc', undefined, { id: 'provider-1' });
    expect(qb.orderBy).toHaveBeenCalledWith('providerLatency', 'DESC', 'NULLS LAST');
  });

  it('exposes joined provider latency under an alias for skip/take pagination', () => {
    const qb = makeQb();
    applyServerSort(qb as any, 'latency_desc', undefined, { id: 'provider-1' });
    expect(qb.addSelect).toHaveBeenCalledWith('providerResult.latencyMs', 'providerLatency');
  });

  it('sorts by provider service median and provider latency with services', () => {
    const qb = makeQb();
    const freshSince = new Date('2026-12-16T00:00:00.000Z');
    const serviceFreshSince = new Date('2026-12-15T23:00:00.000Z');
    applyServerSort(
      qb as any,
      'latency_asc',
      ['svc-1'],
      { id: 'provider-1', freshSince, serviceFreshSince },
    );
    const [expr, alias] = qb.addSelect.mock.calls[0];
    expect(expr).toContain('profile_provider_service_results');
    expect(expr).toContain('r."providerId" = :providerId');
    expect(expr).toContain('r."checkedAt" >= :providerServiceFreshSince');
    expect(expr).not.toContain(':providerFreshSince');
    expect(alias).toBe('svcmedian');
    expect(qb.orderBy).toHaveBeenCalledWith('svcmedian', 'ASC', 'NULLS LAST');
    expect(qb.addOrderBy).toHaveBeenCalledWith('providerLatency', 'ASC', 'NULLS LAST');
    expect(qb.addOrderBy).toHaveBeenCalledWith('profile.id', 'ASC');
    expect(qb.setParameter).toHaveBeenCalledWith('svcMedianIds', ['svc-1']);
    // Service delays use the service-check window (default 3600s), not the provider result window.
    expect(qb.setParameter).toHaveBeenCalledWith('providerServiceFreshSince', serviceFreshSince);
    expect(qb.setParameter).not.toHaveBeenCalledWith('providerFreshSince', freshSince);
    expect(qb.setParameter).not.toHaveBeenCalledWith('providerId', 'provider-1');
  });

  it('falls back to the provider result window when no service window is given', () => {
    const qb = makeQb();
    const freshSince = new Date('2026-12-16T00:00:00.000Z');
    applyServerSort(qb as any, 'latency_asc', ['svc-1'], { id: 'provider-1', freshSince });
    const [expr] = qb.addSelect.mock.calls[0];
    expect(expr).toContain('r."checkedAt" >= :providerServiceFreshSince');
    expect(qb.setParameter).toHaveBeenCalledWith('providerServiceFreshSince', freshSince);
  });
});

describe('providerServiceDelaysByProfile', () => {
  it('returns provider service latencies grouped by profile', async () => {
    const find = jest.fn().mockResolvedValue([
      { profileId: 'p1', serviceProfileId: 'svc-1', latencyMs: 12 },
      { profileId: 'p1', serviceProfileId: 'svc-2', latencyMs: null },
      { profileId: 'p2', serviceProfileId: 'svc-1', latencyMs: 34 },
    ]);
    const result = await providerServiceDelaysByProfile(
      { find } as any,
      ['p1', 'p2'],
      'provider-1',
    );
    expect(find).toHaveBeenCalledWith({
      where: { providerId: 'provider-1', profileId: expect.anything() },
    });
    expect(result.get('p1')).toEqual({ 'svc-1': 12, 'svc-2': null });
    expect(result.get('p2')).toEqual({ 'svc-1': 34 });
  });

  it('filters provider service delays by freshness when supplied', async () => {
    const find = jest.fn().mockResolvedValue([]);
    const freshSince = new Date('2026-12-16T00:00:00.000Z');
    await providerServiceDelaysByProfile(
      { find } as any,
      ['p1'],
      'provider-1',
      freshSince,
    );
    expect(find).toHaveBeenCalledWith({
      where: {
        providerId: 'provider-1',
        profileId: expect.anything(),
        checkedAt: expect.objectContaining({ _type: 'moreThanOrEqual', _value: freshSince }),
      },
    });
  });

  it('does not query for empty profile lists', async () => {
    const find = jest.fn();
    const result = await providerServiceDelaysByProfile({ find } as any, [], 'provider-1');
    expect(find).not.toHaveBeenCalled();
    expect(result.size).toBe(0);
  });
});
