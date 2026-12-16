import { ParserService } from '../scanner/parser.service';

describe('Provider endpoint URI parsing', () => {
  const parser = new ParserService();

  it('parses supported v2ray endpoint URIs', () => {
    const parsed = parser.parseEndpointUri(
      'vless://uuid@example.com:443?encryption=none&security=tls#RU',
    );

    expect(parsed).toMatchObject({
      protocol: 'vless',
      address: 'example.com',
      port: 443,
    });
  });

  it('returns null for non-v2ray URIs', () => {
    expect(parser.parseEndpointUri('socks5://1.2.3.4:1080')).toBeNull();
  });
});
