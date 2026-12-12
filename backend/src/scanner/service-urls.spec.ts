import { parseStatusCodes, resolveServiceUrls } from './service-urls';

const settings = { serviceProbeDeepEnabled: true, serviceProbeBodyBytes: 32768, serviceSuccessStatusCodes: '' };

describe('parseStatusCodes', () => {
  it('keeps valid deduped codes, drops invalid tokens', () => {
    expect(parseStatusCodes('200, 204, abc, 99, 600, 200, 2xx,')).toEqual([200, 204]);
  });
  it('empty -> [] (any 2xx)', () => {
    expect(parseStatusCodes('')).toEqual([]);
    expect(parseStatusCodes(undefined)).toEqual([]);
  });
});

describe('resolveServiceUrls', () => {
  it('global deep off forces bodyBytes 0', () => {
    const [r] = resolveServiceUrls([{ url: 'https://a.test' } as any], { ...settings, serviceProbeDeepEnabled: false });
    expect(r.bodyBytes).toBe(0);
  });
  it('per-url deepProbe=false forces 0', () => {
    const [r] = resolveServiceUrls([{ url: 'https://a.test', deepProbe: false } as any], settings);
    expect(r.bodyBytes).toBe(0);
  });
  it('custom bytes wins; default is global', () => {
    const [a, b] = resolveServiceUrls([
      { url: 'https://a.test', customBytes: true, bodyBytes: 10 } as any,
      { url: 'https://b.test' } as any,
    ], settings);
    expect(a.bodyBytes).toBe(10);
    expect(b.bodyBytes).toBe(32768);
  });
  it('custom bytes without value falls back to global; clamps', () => {
    const [r] = resolveServiceUrls([{ url: 'https://a.test', customBytes: true, bodyBytes: 99999999 } as any], settings);
    expect(r.bodyBytes).toBe(1048576);
  });
  it('codes: per-url custom else global; empty custom means any 2xx', () => {
    const [a, b, c] = resolveServiceUrls([
      { url: 'https://a.test', customSuccessCodes: true, successCodes: '301' } as any,
      { url: 'https://b.test', customSuccessCodes: true, successCodes: '' } as any,
      { url: 'https://c.test' } as any,
    ], { ...settings, serviceSuccessStatusCodes: '204' });
    expect(a.acceptedCodes).toEqual([301]);
    expect(b.acceptedCodes).toEqual([]);
    expect(c.acceptedCodes).toEqual([204]);
  });
});
