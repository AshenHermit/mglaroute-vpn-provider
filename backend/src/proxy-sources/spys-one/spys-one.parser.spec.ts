import { SpysOneHtmlParser, decodeSpysOneTokens, decodeSpysOnePort } from './spys-one.parser';

// Real packed token script observed on https://spys.one/free-proxy-list/RU/ (2026-12-23).
const PACKED_SCRIPT = String.raw`eval(function(p,r,o,x,y,s){y=function(c){return(c<r?'':y(parseInt(c/r)))+((c=c%r)>35?String.fromCharCode(c+29):c.toString(36))};if(!''.replace(/^/,String)){while(o--){s[y(o)]=x[o]||y(o)}x=[function(y){return s[y]}];y=function(){return'\\w+'};o=1};while(o--){if(x[o]){p=p.replace(new RegExp('\\b'+y(o)+'\\b','g'),x[o])}}return p}('0=1^2;3=4^5;6=7;8=9;a=b;c=d;e=f^g;h=i^j;k=l;m=n^o;p=q^r;s=t^u;v=w;x=y^z;A=B^C;D=E;F=G;H=I^J;K=L;M=N;O=v^H;P=D^p;Q=a^0;R=8^3;S=M^m;T=k^s;U=K^e;V=F^x;W=6^A;X=c^h',60,60,'Eight3Nine^5501^8090^FourOneFour^10510^1080^One^8^Three^3^Eight^2^Six^9^SixSixEight^9259^3127^Nine4Zero^5423^8080^Five^5^TwoFourSix^364^8888^NineEightThree^8150^8118^SevenFiveTwo^11355^8088^Four^0^Seven0Five^7553^443^Three5Seven^3615^9090^Seven^1^Zero^7^One6One^995^8909^Nine^6^Two^4^Three0ZeroNine^Zero2SixTwo^FourFiveTwoOne^SevenSixFiveZero^SixFiveOneFive^Eight6EightEight^ZeroSevenNineFour^Two7SevenSix^SevenEightThreeThree^OneOneFourSeven'.split('\u005e'),0,{}))`;

function row(cells: string[], alt = false): string {
  return `<tr class=spy1${alt ? 'x' : 'xx'} onmouseover="x()">${cells
    .map((c) => `<td colspan=1>${c}</td>`)
    .join('')}</tr>`;
}

function addressCell(ip: string, expr: string): string {
  return `<font class=spy14>${ip}<script>document.write(":"+(Zero2SixTwo^NineEightThree)+(Three0ZeroNine^One6One)+(SevenEightThreeThree^Three5Seven)+(Three0ZeroNine^One6One))</script></font>`;
}

const FIXTURE_HTML = `<html><head><script>${PACKED_SCRIPT}</script></head><body><table>
${row(['<font class=spy2>Proxy address:port</font>', '<font class=spy2>Proxy type</font>'])}
${row([
  addressCell('92.43.166.54', ''),
  'SOCKS5',
  '<font class=spy1>HIA</font>',
  '<font class=spy14>RU <font class=spy1>Sergiyev Posad (<font class=spy14>Moscow Oblast</font>)</font></font>',
  '<font class=spy1>92-43-166-54.lansp.ru</font> <font class=spy14>(Infotelecom SP Ltd.)</font>',
  '<font class=spy1>3.407</font>',
  '<TABLE width=17></TABLE>',
  "<font class=spy1><acronym title='3 of 10 - last check status=OK'>30% <font class=spy1>(3)</font></acronym></font>",
  '<font class=spy1><font class=spy14>23-dec-2026</font> 16:30 <font class=spy5>(58 mins ago)</font></font>',
])}
${row(
  [
    `<font class=spy14>89.111.155.50<script>document.write(":"+(SevenSixFiveZero^FourOneFour)+(Zero2SixTwo^NineEightThree)+(FourFiveTwoOne^Eight3Nine)+(SevenEightThreeThree^Three5Seven))</script></font>`,
    `<a href='/en/https-ssl-proxy/'><font class=spy1>HTTP</font><font class=spy14>S</font></a> <font class=spy5>(Squid)</font>`,
    '<font class=spy5>NOA</font>',
    '<font class=spy14>RU <font class=spy1>Moscow</font></font>',
    '<font class=spy1>89-111-155-50.cloudvps.regruhosting.ru</font> <font class=spy14>(Domain names registrar REG.RU, Ltd)</font>',
    '<font class=spy1>17.92</font>',
    '<TABLE width=2></TABLE>',
    "<font class=spy1><acronym title='5 of 25 - last check status=OK'>20% <font class=spy1>(5)</font></acronym></font>",
    '<font class=spy1><font class=spy14>23-dec-2026</font> 14:41</font>',
  ],
  true,
)}
${row(
  [
    `<font class=spy14>109.252.226.30<script>document.write(":"+(SevenEightThreeThree^Three5Seven)+(Three0ZeroNine^One6One)+(SevenEightThreeThree^Three5Seven)+(Three0ZeroNine^One6One))</script></font>`,
    'HTTP (Mikrotik)',
    '<font class=spy5>NOA</font>',
    '<font class=spy14>US <font class=spy1>Ashburn</font></font>',
    '<font class=spy1>109.252.226.30</font>',
    '<font class=spy1>12.897</font>',
    '<TABLE width=2></TABLE>',
    "<font class=spy1><acronym title='1 of 10'>10% (1)</acronym></font>",
    '<font class=spy1><font class=spy14>22-dec-2026</font> 10:00</font>',
  ],
)}
${row(['<font class=spy14>1.2.3.4<script>document.write(":"+(Zero2SixTwo^NineEightThree))</script></font>', 'SOCKS4', 'HIA', 'RU', '1.2.3.4', '1.0', '', '50%', '23-dec-2026 16:30'], true)}
${row(['<font class=spy14>999.1.1.1<script>document.write(":"+(Zero2SixTwo^NineEightThree))</script></font>', 'SOCKS5', 'HIA', 'RU', 'bad', '1.0', '', '50%', '23-dec-2026 16:30'])}
</table></body></html>`;

describe('SpysOneHtmlParser', () => {
  it('unpacks the packed token script without eval', () => {
    const tokens = decodeSpysOneTokens(FIXTURE_HTML);
    expect(tokens.get('Zero2SixTwo')).toBe(1);
    expect(tokens.get('NineEightThree')).toBe(0);
    expect(tokens.get('Three0ZeroNine')).toBe(0);
    expect(tokens.size).toBeGreaterThanOrEqual(30);
  });

  it('decodes document.write port expression', () => {
    const tokens = decodeSpysOneTokens(FIXTURE_HTML);
    const expr =
      ':(Zero2SixTwo^NineEightThree)+(Three0ZeroNine^One6One)+(SevenEightThreeThree^Three5Seven)+(Three0ZeroNine^One6One)';
    expect(decodeSpysOnePort(expr, tokens)).toBe(1080);
  });

  it('parses proxy rows including ports, protocols, ORG, country and health', () => {
    const result = new SpysOneHtmlParser().parse(FIXTURE_HTML);
    expect(result.skippedUnsupported).toBe(1);
    expect(result.skippedInvalid).toBe(1);
    expect(result.rows).toHaveLength(3);

    expect(result.rows[0]).toMatchObject({
      host: '92.43.166.54',
      port: 1080,
      protocol: 'socks5',
      country: 'RU',
      org: 'Infotelecom SP Ltd.',
      anonymity: 'HIA',
      hostname: '92-43-166-54.lansp.ru',
      latency: 3.407,
      uptime: 30,
      lastCheckOk: true,
    });
    expect(result.rows[0].checkedAt?.toISOString()).toBe('2026-12-23T13:30:00.000Z');

    expect(result.rows[1]).toMatchObject({
      host: '89.111.155.50',
      port: 3128,
      protocol: 'https',
      country: 'RU',
      org: 'Domain names registrar REG.RU, Ltd',
      anonymity: 'NOA',
      latency: 17.92,
      uptime: 20,
      lastCheckOk: true,
    });

    expect(result.rows[2]).toMatchObject({
      host: '109.252.226.30',
      port: 8080,
      protocol: 'http',
      country: 'US',
      org: '109.252.226.30',
      latency: 12.897,
      uptime: 10,
      lastCheckOk: true,
    });
  });

  it('returns empty result without throwing on garbage HTML', () => {
    const result = new SpysOneHtmlParser().parse('<html><body>not a proxy list</body></html>');
    expect(result).toEqual({ rows: [], skippedUnsupported: 0, skippedInvalid: 0 });
  });
});
