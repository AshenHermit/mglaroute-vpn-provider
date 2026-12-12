export interface ServiceTestUrl {
  url: string;
  deepProbe: boolean;
  customBytes: boolean;
  bodyBytes?: number | null;
  customSuccessCodes: boolean;
  successCodes?: string | null;
}

export type ServiceTestUrlInput = string | Partial<ServiceTestUrl> | unknown;

export const MAX_BODY_BYTES = 1_048_576;

export function clampBodyBytes(value: number): number {
  return Math.min(MAX_BODY_BYTES, Math.max(0, Math.trunc(value)));
}

/** Legacy `string[]` and rich objects -> rich entries. Bad entries dropped. */
export function decodeTestUrls(raw: unknown): ServiceTestUrl[] {
  if (!Array.isArray(raw)) return [];
  const result: ServiceTestUrl[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const url = entry.trim();
      if (url) result.push({ url, deepProbe: true, customBytes: false, customSuccessCodes: false });
      continue;
    }
    if (entry && typeof entry === 'object' && typeof (entry as any).url === 'string') {
      const e = entry as Partial<ServiceTestUrl>;
      const rich: ServiceTestUrl = {
        url: (e.url as string).trim(),
        deepProbe: e.deepProbe !== false,
        customBytes: e.customBytes === true,
        customSuccessCodes: e.customSuccessCodes === true,
      };
      if (e.bodyBytes != null) rich.bodyBytes = e.bodyBytes;
      if (e.successCodes != null) rich.successCodes = e.successCodes;
      result.push(rich);
    }
  }
  return result;
}

/** Store-time shape: clamp bytes, drop inactive optional fields. */
export function canonicalTestUrls(entries: ServiceTestUrl[]): ServiceTestUrl[] {
  return entries.map((e) => {
    const out: ServiceTestUrl = {
      url: e.url,
      deepProbe: e.deepProbe !== false,
      customBytes: e.customBytes === true,
      customSuccessCodes: e.customSuccessCodes === true,
    };
    if (out.customBytes && e.bodyBytes != null) out.bodyBytes = clampBodyBytes(e.bodyBytes);
    if (out.customSuccessCodes && e.successCodes != null) out.successCodes = e.successCodes;
    return out;
  });
}

/** Returns list of human-readable problems; empty = valid. Input may be legacy strings or rich. */
export function validateTestUrls(raw: unknown): string[] {
  const errors: string[] = [];
  if (!Array.isArray(raw) || raw.length === 0) {
    errors.push('testUrls must be a non-empty array');
    return errors;
  }
  for (const entry of decodeTestUrls(raw)) {
    let parsed: URL | null = null;
    try { parsed = new URL(entry.url); } catch { parsed = null; }
    if (!parsed || parsed.protocol !== 'https:') {
      errors.push(`testUrl must be a valid https URL: ${entry.url}`);
    }
    if (entry.customBytes && entry.bodyBytes == null) {
      errors.push(`bodyBytes is required when customBytes is true: ${entry.url}`);
    }
  }
  return errors;
}
