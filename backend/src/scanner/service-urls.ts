import { ServiceTestUrl, clampBodyBytes } from '../online-services/service-test-url';

export interface ProbeSettings {
  serviceProbeDeepEnabled?: boolean;
  serviceProbeBodyBytes?: number;
  serviceSuccessStatusCodes?: string;
}

export interface ResolvedServiceUrl {
  url: string;
  bodyBytes: number;
  acceptedCodes: number[];
}

export function parseStatusCodes(raw: string | undefined | null): number[] {
  if (!raw) return [];
  const seen = new Set<number>();
  const result: number[] = [];
  for (const token of String(raw).split(',')) {
    const trimmed = token.trim();
    if (!/^\d+$/.test(trimmed)) continue;
    const code = Number(trimmed);
    if (code < 100 || code > 599 || seen.has(code)) continue;
    seen.add(code);
    result.push(code);
  }
  return result;
}

export function resolveServiceUrls(entries: ServiceTestUrl[], settings: ProbeSettings): ResolvedServiceUrl[] {
  const globalBytes = clampBodyBytes(settings?.serviceProbeBodyBytes ?? 32768);
  const globalOn = settings?.serviceProbeDeepEnabled !== false;
  return (entries || []).map((entry) => {
    let bodyBytes = 0;
    if (globalOn && entry.deepProbe !== false) {
      bodyBytes = entry.customBytes ? clampBodyBytes(entry.bodyBytes ?? globalBytes) : globalBytes;
    }
    const codesRaw = entry.customSuccessCodes ? entry.successCodes : settings?.serviceSuccessStatusCodes;
    return { url: entry.url, bodyBytes, acceptedCodes: parseStatusCodes(codesRaw ?? undefined) };
  });
}
