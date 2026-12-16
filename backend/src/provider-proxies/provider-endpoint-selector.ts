import { ProviderProxyEndpoint } from './provider-endpoint.entity';

const cursors = new Map<string, number>();

function compareEndpoints(a: ProviderProxyEndpoint, b: ProviderProxyEndpoint): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  const aLatency = a.healthLatencyMs ?? Infinity;
  const bLatency = b.healthLatencyMs ?? Infinity;
  if (aLatency !== bLatency) return aLatency - bLatency;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export const ProviderEndpointSelector = {
  nextCandidates(providerId: string, endpoints: ProviderProxyEndpoint[], limit = 3): ProviderProxyEndpoint[] {
    const pool = (endpoints || []).filter((e) => e.enabled === true && e.lastCheckOk !== false);
    if (pool.length === 0) return [];
    const sorted = [...pool].sort(compareEndpoints);
    const start = cursors.get(providerId) ?? 0;
    const count = Math.max(0, Math.min(limit, sorted.length));
    const result: ProviderProxyEndpoint[] = [];
    for (let i = 0; i < count; i++) {
      result.push(sorted[(start + i) % sorted.length]);
    }
    cursors.set(providerId, (start + 1) % sorted.length);
    return result;
  },
};
