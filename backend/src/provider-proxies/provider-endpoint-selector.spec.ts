import { ProviderProxyEndpoint } from '../provider-proxies/provider-endpoint.entity';
import {
  ProviderEndpointSelector,
  UNHEALTHY_COOLDOWN_MS,
} from '../provider-proxies/provider-endpoint-selector';

function endpoint(overrides: Record<string, any> = {}) {
  return {
    id: 'e-1',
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
    ...overrides,
  } as unknown as ProviderProxyEndpoint;
}

describe('ProviderEndpointSelector', () => {
  it('excludes disabled endpoints and endpoints with lastCheckOk=false', () => {
    const endpoints = [
      endpoint({ id: 'a', enabled: false }),
      endpoint({ id: 'b', lastCheckOk: false }),
      endpoint({ id: 'c' }),
    ];
    const result = ProviderEndpointSelector.nextCandidates('prov-1', endpoints, 3);
    expect(result.map((e) => e.id)).toEqual(['c']);
  });

  it('orders by priority, then healthLatencyMs (nulls last), then id', () => {
    const endpoints = [
      endpoint({ id: 'z', priority: 1, healthLatencyMs: 10 }),
      endpoint({ id: 'a', priority: 1, healthLatencyMs: 50 }),
      endpoint({ id: 'b', priority: 0, healthLatencyMs: null }),
    ];
    const result = ProviderEndpointSelector.nextCandidates('prov-2', endpoints, 3);
    expect(result.map((e) => e.id)).toEqual(['b', 'z', 'a']);
  });

  it('rotates the starting candidate on each call', () => {
    const endpoints = [endpoint({ id: 'e-1' }), endpoint({ id: 'e-2' })];
    const first = ProviderEndpointSelector.nextCandidates('prov-3', endpoints, 2);
    const second = ProviderEndpointSelector.nextCandidates('prov-3', endpoints, 2);
    expect(first.map((e) => e.id)).toEqual(['e-1', 'e-2']);
    expect(second.map((e) => e.id)).toEqual(['e-2', 'e-1']);
  });

  it('caps result at limit (default 3)', () => {
    const endpoints = [1, 2, 3, 4, 5].map((i) => endpoint({ id: `e-${i}` }));
    const result = ProviderEndpointSelector.nextCandidates('prov-4', endpoints);
    expect(result.map((e) => e.id)).toEqual(['e-1', 'e-2', 'e-3']);
  });

  it('returns empty array when no eligible endpoints', () => {
    expect(ProviderEndpointSelector.nextCandidates('prov-5', [])).toEqual([]);
  });

  it('skips an endpoint still inside the unhealthy cooldown', () => {
    const now = Date.now();
    const endpoints = [
      endpoint({ id: 'recent', lastCheckOk: false, lastCheckedAt: new Date(now - 1000) }),
      endpoint({ id: 'unknown' }),
    ];
    const result = ProviderEndpointSelector.nextCandidates('prov-6', endpoints, 3, now);
    expect(result.map((e) => e.id)).toEqual(['unknown']);
  });

  it('retries an unhealthy endpoint once the cooldown elapsed', () => {
    const now = Date.now();
    const endpoints = [
      endpoint({
        id: 'stale',
        lastCheckOk: false,
        lastCheckedAt: new Date(now - UNHEALTHY_COOLDOWN_MS - 1),
      }),
    ];
    const result = ProviderEndpointSelector.nextCandidates('prov-7', endpoints, 3, now);
    expect(result.map((e) => e.id)).toEqual(['stale']);
  });

  it('recovers a poisoned endpoint after the cooldown window passes', () => {
    const now = Date.now();
    const poisoned = endpoint({
      id: 'p',
      lastCheckOk: false,
      lastCheckedAt: new Date(now),
    });
    expect(
      ProviderEndpointSelector.nextCandidates('prov-8', [poisoned], 3, now),
    ).toEqual([]);
    expect(
      ProviderEndpointSelector.nextCandidates('prov-8', [poisoned], 3, now + UNHEALTHY_COOLDOWN_MS),
    ).toHaveLength(1);
  });
});
