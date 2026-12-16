import { Profile } from '../profiles/profile.entity';
import { ParserService } from '../scanner/parser.service';
import { buildXrayOutbound } from '../scanner/xray-outbound.builder';
import { ProviderProxyEndpoint } from './provider-endpoint.entity';

const parser = new ParserService();

export function buildProviderOutbound(endpoint: ProviderProxyEndpoint): Record<string, any> | null {
  if (endpoint.protocol === 'socks5') {
    return {
      protocol: 'socks',
      tag: 'provider-out',
      settings: { servers: [{ address: endpoint.host, port: endpoint.port }] },
    };
  }

  if (endpoint.protocol === 'http' || endpoint.protocol === 'https') {
    return {
      protocol: 'http',
      tag: 'provider-out',
      settings: { servers: [{ address: endpoint.host, port: endpoint.port }] },
      streamSettings: { security: endpoint.protocol === 'https' ? 'tls' : 'none' },
    };
  }

  if (!endpoint.configUri) return null;
  const parsed = parser.parseEndpointUri(endpoint.configUri);
  if (!parsed) return null;
  const outbound = buildXrayOutbound(parsed as Profile);
  return outbound ? { ...outbound, tag: 'provider-out' } : null;
}
