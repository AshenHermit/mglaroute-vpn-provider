export type SpysOneProtocol = 'socks5' | 'http' | 'https';

export interface SpysOneProxyRow {
  host: string;
  port: number;
  protocol: SpysOneProtocol;
  country: string;
  org: string;
  anonymity: string;
  hostname: string;
  latency: number;
  uptime: number;
  checkedAt: Date | null;
  lastCheckOk: boolean;
}

export interface SpysOneParseResult {
  rows: SpysOneProxyRow[];
  skippedUnsupported: number;
  skippedInvalid: number;
}
