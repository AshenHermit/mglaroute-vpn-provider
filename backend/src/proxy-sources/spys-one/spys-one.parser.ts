import { SpysOneParseResult, SpysOneProtocol, SpysOneProxyRow } from './spys-one.types';

const PACK_SCRIPT_PATTERN =
  /eval\(function\(p,r,o,x,y,s\)\{[\s\S]*?\}\('([^']*)',(\d+),(\d+),'([^']*)'\.split\('\\u005e'\),0,\{\}\)\)/;

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Deterministic reimplementation of the packer used by spys.one to obfuscate
 * numeric XOR tokens. No `eval` on remote HTML.
 */
export function decodeSpysOneTokens(html: string): Map<string, number> {
  const tokens = new Map<string, number>();
  const match = PACK_SCRIPT_PATTERN.exec(html);
  if (!match) return tokens;

  let p = match[1];
  const r = Number(match[2]);
  let o = Number(match[3]);
  const words = match[4].split('^');
  if (!Number.isInteger(r) || r < 1 || r > 1000) return tokens;
  if (!Number.isInteger(o) || o < 0 || o > 10000 || words.length > 10000) return tokens;
  if (p.length > 100000) return tokens;

  const base36 = (n: number): string => {
    const digit = n % r;
    return (n < r ? '' : base36(Math.floor(n / r))) +
      (digit > 35 ? String.fromCharCode(digit + 29) : digit.toString(36));
  };

  const dict: Record<string, string> = {};
  while (o--) {
    dict[base36(o)] = words[o] || base36(o);
  }
  p = p.replace(/\b\w+\b/g, (name: string) => dict[name] ?? name);

  // Statements may reference earlier tokens, e.g. `Three0ZeroNine=Four^One6One`.
  for (const stmt of Array.from(
    p.matchAll(/([A-Za-z0-9_]+)=([A-Za-z0-9_]+)\^([A-Za-z0-9_]+)|([A-Za-z0-9_]+)=(\d+)/g),
  )) {
    if (stmt[1]) {
      // Packer leaves numeric XOR operands unresolved; bitwise XOR coerces them to 0.
      tokens.set(stmt[1], (tokens.get(stmt[2]) ?? 0) ^ (tokens.get(stmt[3]) ?? 0));
    } else {
      tokens.set(stmt[4], Number(stmt[5]));
    }
  }
  return tokens;
}

export function decodeSpysOnePort(expr: string, tokens: Map<string, number>): number | null {
  const parts = Array.from(expr.matchAll(/\(([A-Za-z0-9_]+)\^([A-Za-z0-9_]+)\)/g));
  if (parts.length === 0) return null;
  let digits = '';
  for (const part of parts) {
    const left = tokens.get(part[1]);
    const right = tokens.get(part[2]);
    if (left === undefined || right === undefined) return null;
    digits += String(left ^ right);
  }
  const port = Number(digits);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return port;
}

function isValidIpv4(host: string): boolean {
  const parts = host.split('.');
  return (
    parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  );
}

function parseProtocol(cell: string): SpysOneProtocol | null {
  const raw = stripTags(cell);
  if (/SOCKS4/i.test(raw)) return null;
  if (/SOCKS5/i.test(raw)) return 'socks5';
  if (/HTTP/i.test(raw)) {
    return /<font[^>]*>\s*S\s*<\/font>/i.test(cell) ? 'https' : 'http';
  }
  return null;
}

function parseOrg(cell: string, hostname: string): string {
  const fontOrg = /<font[^>]*>\s*\(([^)]+)\)\s*<\/font>/i.exec(cell);
  if (fontOrg) return fontOrg[1].trim();
  const plainOrg = /\(([^)]+)\)/.exec(stripTags(cell));
  if (plainOrg) return plainOrg[1].trim();
  return hostname || 'Unknown';
}

function parseCheckedAt(cell: string): Date | null {
  const match = /(\d{1,2})-([a-z]{3})-(\d{4})\s+(\d{2}):(\d{2})/i.exec(stripTags(cell));
  if (!match) return null;
  const month = MONTHS[match[2].toLowerCase()];
  if (!month) return null;
  const day = Number(match[1]);
  const year = Number(match[3]);
  const hours = Number(match[4]);
  const minutes = Number(match[5]);
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00+03:00`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

export class SpysOneHtmlParser {
  parse(html: string): SpysOneParseResult {
    const result: SpysOneParseResult = {
      rows: [],
      skippedUnsupported: 0,
      skippedInvalid: 0,
    };
    if (typeof html !== 'string' || html.length === 0) return result;

    let tokens: Map<string, number>;
    try {
      tokens = decodeSpysOneTokens(html);
    } catch {
      tokens = new Map();
    }

    const rows = Array.from(html.matchAll(/<tr class=spy1(?:xx|x)\b[^>]*>([\s\S]*?)<\/tr>/g));
    for (const row of rows) {
      const cells = Array.from(row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)).map((c) => c[1]);
      if (cells.length !== 9) continue;

      const addressCell = cells[0];
      const host = stripTags(addressCell.replace(/<script[\s\S]*?<\/script>/gi, ''));
      const expr = /document\.write\(":"\+([\s\S]*?)\)<\/script>/i.exec(addressCell)?.[1];
      const port = expr ? decodeSpysOnePort(expr, tokens) : null;
      if (!isValidIpv4(host) || port === null) {
        result.skippedInvalid++;
        continue;
      }

      const protocol = parseProtocol(cells[1]);
      if (!protocol) {
        result.skippedUnsupported++;
        continue;
      }

      const country = /^\s*([A-Z]{2})\b/.exec(stripTags(cells[3]))?.[1] ?? '';
      const hostnameCell = /<font[^>]*>([^<]+)<\/font>/i.exec(cells[4]);
      const hostname = (hostnameCell ? hostnameCell[1] : stripTags(cells[4]).split(' ')[0]).trim();
      const org = parseOrg(cells[4], hostname);
      const anonymity = stripTags(cells[2]);
      const latency = Number.parseFloat(stripTags(cells[5])) || 0;
      const uptime = Number.parseFloat(/(\d+(?:\.\d+)?)%/.exec(stripTags(cells[7]))?.[1] ?? '0') || 0;
      const checkedAt = parseCheckedAt(cells[8]);
      const rowData: SpysOneProxyRow = {
        host,
        port,
        protocol,
        country,
        org,
        anonymity,
        hostname,
        latency,
        uptime,
        checkedAt,
        lastCheckOk: uptime > 0 && latency > 0,
      };
      result.rows.push(rowData);
    }
    return result;
  }
}
