import { buildProviderOutbound } from './provider-outbound.builder';
import { ProviderEndpointProtocol, ProviderProxyEndpoint } from './provider-endpoint.entity';

function makeEndpoint(overrides: Partial<ProviderProxyEndpoint> = {}): ProviderProxyEndpoint {
  return {
    id: 'e1',
    providerId: 'provider-1',
    protocol: 'socks5',
    host: 'provider.example.com',
    port: 1080,
    configUri: null,
    priority: 0,
    enabled: true,
    lastCheckedAt: null,
    lastCheckOk: null,
    healthLatencyMs: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as ProviderProxyEndpoint;
}

describe('buildProviderOutbound', () => {
  it('builds a socks5 outbound', () => {
    expect(buildProviderOutbound(makeEndpoint({ protocol: 'socks5' }))).toEqual({
      protocol: 'socks',
      tag: 'provider-out',
      settings: { servers: [{ address: 'provider.example.com', port: 1080 }] },
    });
  });

  it('builds an http outbound with security none', () => {
    expect(buildProviderOutbound(makeEndpoint({ protocol: 'http' }))).toEqual({
      protocol: 'http',
      tag: 'provider-out',
      settings: { servers: [{ address: 'provider.example.com', port: 1080 }] },
      streamSettings: { security: 'none' },
    });
  });

  it('builds an https outbound with TLS security', () => {
    const outbound = buildProviderOutbound(
      makeEndpoint({ protocol: 'https', port: 443 }),
    );

    expect(outbound).toMatchObject({
      protocol: 'http',
      tag: 'provider-out',
      settings: { servers: [{ address: 'provider.example.com', port: 443 }] },
      streamSettings: { security: 'tls' },
    });
    expect(outbound!.streamSettings.security).toBe('tls');
  });

  it('parses an ss config URI into a tagged shadowsocks outbound', () => {
    const userInfo = Buffer.from('aes-256-gcm:pass').toString('base64');
    const outbound = buildProviderOutbound(makeEndpoint({
      protocol: 'ss',
      configUri: `ss://${userInfo}@provider.example.com:8388#Provider`,
    }));

    expect(outbound).toMatchObject({
      protocol: 'shadowsocks',
      tag: 'provider-out',
      settings: { servers: [{ address: 'provider.example.com', port: 8388 }] },
    });
  });

  it('returns null when a manual protocol has no config URI', () => {
    const protocol = 'vless' as ProviderEndpointProtocol;
    expect(buildProviderOutbound(makeEndpoint({ protocol, configUri: null }))).toBeNull();
  });
});
