import { ProviderProxyEndpoint } from '../provider-proxies/provider-endpoint.entity';
import { ProviderEndpointSelector } from '../provider-proxies/provider-endpoint-selector';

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
      endpoint({ id: 'z', priority: 1, healthLatencyMs: 5 }),
      endpoint({ id: 'y', priority: 0, healthLatencyMs: null }),
      endpoint({ id: 'x', priority: 0, healthLatencyMs: 10 }),
      endpoint({ id: 'w', priority: 0, healthLatencyMs: 10 }),
    ];
    const result = ProviderEndpointSelector.nextCandidates('prov-2', endpoints, 10);
    expect(result.map((e) => e.id)).toEqual(['w', 'x', 'y', 'z']);
  });

  it('rotates between consecutive calls for same provider', () => {
    const endpoints = [endpoint({ id: 'e-1' }), endpoint({ id: 'e-2' })];
    const first = ProviderEndpointSelector.nextCandidates('prov-3', endpoints, 2);
    expect(first.map((e) => e.id)).toEqual(['e-1', 'e-2']);
    const second = ProviderEndpointSelector.nextCandidates('prov-3', endpoints, 2);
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
});
