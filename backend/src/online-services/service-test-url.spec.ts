import {
  canonicalTestUrls,
  decodeTestUrls,
  validateTestUrls,
} from './service-test-url';

describe('decodeTestUrls', () => {
  it('maps legacy strings to rich defaults', () => {
    expect(decodeTestUrls(['https://www.youtube.com'])).toEqual([
      { url: 'https://www.youtube.com', deepProbe: true, customBytes: false, customSuccessCodes: false },
    ]);
  });

  it('passes rich objects through (missing flags defaulted)', () => {
    expect(decodeTestUrls([{ url: 'https://a.test', bodyBytes: 10, customBytes: true }])).toEqual([
      { url: 'https://a.test', deepProbe: true, customBytes: true, bodyBytes: 10, customSuccessCodes: false },
    ]);
  });

  it('drops bad entries and non-arrays', () => {
    expect(decodeTestUrls([42, null, {}, { url: 5 }, 'https://ok.test'])).toEqual([
      { url: 'https://ok.test', deepProbe: true, customBytes: false, customSuccessCodes: false },
    ]);
    expect(decodeTestUrls(undefined as any)).toEqual([]);
  });
});

describe('canonicalTestUrls', () => {
  it('drops bodyBytes when !customBytes and successCodes when !customSuccessCodes', () => {
    const [entry] = canonicalTestUrls([
      { url: 'https://a.test', deepProbe: true, customBytes: false, bodyBytes: 99, customSuccessCodes: false, successCodes: '200' },
    ]);
    expect(entry.bodyBytes).toBeUndefined();
    expect(entry.successCodes).toBeUndefined();
  });

  it('clamps bodyBytes to 0..1048576', () => {
    const [a, b] = canonicalTestUrls([
      { url: 'https://a.test', deepProbe: true, customBytes: true, bodyBytes: 99999999, customSuccessCodes: false },
      { url: 'https://b.test', deepProbe: true, customBytes: true, bodyBytes: -5, customSuccessCodes: false },
    ]);
    expect(a.bodyBytes).toBe(1048576);
    expect(b.bodyBytes).toBe(0);
  });
});

describe('validateTestUrls', () => {
  it('accepts https rich and legacy entries', () => {
    expect(validateTestUrls(['https://a.test'])).toEqual([]);
    expect(validateTestUrls([{ url: 'https://a.test' }])).toEqual([]);
  });

  it('rejects http, unparseable, empty list, customBytes without bodyBytes', () => {
    expect(validateTestUrls(['http://a.test']).length).toBeGreaterThan(0);
    expect(validateTestUrls(['not-a-url']).length).toBeGreaterThan(0);
    expect(validateTestUrls([]).length).toBeGreaterThan(0);
    expect(
      validateTestUrls([{ url: 'https://a.test', customBytes: true }]).length,
    ).toBeGreaterThan(0);
  });
});
