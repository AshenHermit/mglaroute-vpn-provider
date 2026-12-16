import { createHash } from 'node:crypto';
import { ProviderProxy } from './provider.entity';
import { ProviderProxyEndpoint } from './provider-endpoint.entity';

export function computeProviderFingerprint(
  baseFingerprint: string,
  provider: ProviderProxy,
  endpoint: ProviderProxyEndpoint,
): string {
  const payload = [
    baseFingerprint,
    provider.id,
    endpoint.id,
    endpoint.protocol,
    endpoint.host,
    String(endpoint.port),
    endpoint.configUri || '',
    '',
    '',
  ].join('|');
  return createHash('sha256').update(payload).digest('hex');
}
