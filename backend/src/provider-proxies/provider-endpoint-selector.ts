import { ProviderProxyEndpoint } from './provider-endpoint.entity';

const cursors = new Map<string, number>();

/**
 * Cooldown before an endpoint marked unhealthy is retried. Without it a single failed
 * probe (for example a transient local xray failure) would exclude the endpoint forever.
 */
export const UNHEALTHY_COOLDOWN_MS = 10 * 60 * 1000;

function compareEndpoints(a: ProviderProxyEndpoint, b: ProviderProxyEndpoint): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  const aLatency = a.healthLatencyMs ?? Infinity;
  const bLatency = b.healthLatencyMs ?? Infinity;
  if (aLatency !== bLatency) return aLatency - bLatency;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Enabled, and either never proven bad or cooled down since the last failure. */
export function isEndpointEligible(endpoint: ProviderProxyEndpoint, now = Date.now()): boolean {
  if (endpoint.enabled !== true) return false;
  if (endpoint.lastCheckOk !== false) return true;
  if (!endpoint.lastCheckedAt) return false;
  const checkedAt = new Date(endpoint.lastCheckedAt).getTime();
  if (!Number.isFinite(checkedAt)) return false;
  return now - checkedAt >= UNHEALTHY_COOLDOWN_MS;
}

export function resetProviderEndpointCursors(): void {
  cursors.clear();
}

export const ProviderEndpointSelector = {
  nextCandidates(
    providerId: string,
    endpoints: ProviderProxyEndpoint[],
    limit = 3,
    now = Date.now(),
  ): ProviderProxyEndpoint[] {
    const pool = (endpoints || []).filter((e) => isEndpointEligible(e, now));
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
