import axios from 'axios';
import { Readable } from 'stream';
import { XraySessionError } from './xray-delay.service';
import { ScanAbortError } from './scan-abort';
import { ServiceCheckService } from './service-check.service';

const proxy = { protocol: 'http', host: '127.0.0.1', port: 1080 } as const;

function streamResponse(status: number, chunks: Buffer[]) {
  return Promise.resolve({ status, data: Readable.from(chunks), headers: {} });
}

describe('ServiceCheckService.checkServiceProfile', () => {
  let service: ServiceCheckService;
  let getSpy: jest.SpyInstance;

  beforeEach(() => {
    service = new ServiceCheckService();
    getSpy = jest.spyOn(axios, 'get');
  });
  afterEach(() => jest.restoreAllMocks());

  it('status-only pass at bodyBytes 0 returns reachable + latency', async () => {
    getSpy.mockImplementation(() => streamResponse(200, [Buffer.from('x')]));
    const r = await service.checkServiceProfile(
      [{ url: 'https://a.test', bodyBytes: 0, acceptedCodes: [] }], proxy, 1000);
    expect(r.reachable).toBe(true);
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
    expect(r.failureCode).toBeNull();
  });

  it('short body -> body_too_short', async () => {
    getSpy.mockImplementation(() => streamResponse(200, [Buffer.from('abc')]));
    const r = await service.checkServiceProfile(
      [{ url: 'https://a.test', bodyBytes: 10, acceptedCodes: [] }], proxy, 1000);
    expect(r).toMatchObject({ reachable: false, failureCode: 'body_too_short' });
  });

  it('exact bytes pass; stops early (does not drain whole stream)', async () => {
    let pulled = 0;
    async function* gen() {
      for (let i = 0; i < 10; i++) { pulled++; yield Buffer.alloc(10); }
    }
    getSpy.mockImplementation(() => Promise.resolve({ status: 200, data: Readable.from(gen()), headers: {} }));
    const r = await service.checkServiceProfile(
      [{ url: 'https://a.test', bodyBytes: 20, acceptedCodes: [] }], proxy, 1000);
    expect(r.reachable).toBe(true);
    expect(pulled).toBeLessThan(10);
  });

  it('custom codes accept listed, reject other 2xx', async () => {
    getSpy.mockImplementation((_u: string, c: any) => streamResponse(c.__status ?? 200, []));
    // status baked per-call via mockResolvedValueOnce sequence
    getSpy.mockReset();
    getSpy
      .mockImplementationOnce(() => streamResponse(301, []))
      .mockImplementationOnce(() => streamResponse(200, []));
    const ok = await service.checkServiceProfile(
      [{ url: 'https://a.test', bodyBytes: 0, acceptedCodes: [301] }], proxy, 1000);
    expect(ok.reachable).toBe(true);
    const no = await service.checkServiceProfile(
      [{ url: 'https://a.test', bodyBytes: 0, acceptedCodes: [301] }], proxy, 1000);
    expect(no).toMatchObject({ reachable: false, failureCode: 'http_status' });
  });

  it('empty urls -> empty_urls, no requests', async () => {
    const r = await service.checkServiceProfile([], proxy, 1000);
    expect(r).toMatchObject({ reachable: false, failureCode: 'empty_urls' });
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('first failing url (array order) determines failure code', async () => {
    getSpy
      .mockImplementationOnce(() => streamResponse(500, []))
      .mockImplementationOnce(() => streamResponse(200, [Buffer.from('x')]));
    const r = await service.checkServiceProfile([
      { url: 'https://a.test', bodyBytes: 0, acceptedCodes: [] },
      { url: 'https://b.test', bodyBytes: 100, acceptedCodes: [] },
    ], proxy, 1000);
    expect(r.failureCode).toBe('http_status');
  });

  it('slow body -> timeout', async () => {
    async function* gen() { await new Promise((r) => setTimeout(r, 200)); yield Buffer.alloc(100); }
    getSpy.mockImplementation(() => Promise.resolve({ status: 200, data: Readable.from(gen()), headers: {} }));
    const r = await service.checkServiceProfile(
      [{ url: 'https://a.test', bodyBytes: 50, acceptedCodes: [] }], proxy, 30);
    expect(r).toMatchObject({ reachable: false, failureCode: 'timeout' });
  });

  it('proxy session error still throws XraySessionError', async () => {
    getSpy.mockRejectedValueOnce(Object.assign(new Error('tunnel failed'), { code: 'ERR_PROXY_CONNECTION_FAILED' }));
    await expect(service.checkServiceProfile(
      [{ url: 'https://a.test', bodyBytes: 0, acceptedCodes: [] }], proxy, 1000)).rejects.toBeInstanceOf(XraySessionError);
  });

  it('socket hang up message throws XraySessionError', async () => {
    getSpy.mockRejectedValueOnce(new Error('socket hang up'));
    await expect(service.checkServiceProfile(
      [{ url: 'https://a.test', bodyBytes: 0, acceptedCodes: [] }], proxy, 1000)).rejects.toBeInstanceOf(XraySessionError);
  });

  it('non-session request error -> request_failed, latency recorded', async () => {
    getSpy.mockRejectedValueOnce(new Error('invalid URL'));
    const r = await service.checkServiceProfile(
      [{ url: 'https://a.test', bodyBytes: 0, acceptedCodes: [] }], proxy, 1000);
    expect(r).toMatchObject({ reachable: false, failureCode: 'request_failed' });
    expect(typeof r.latencyMs).toBe('number');
  });

  it('external abort rejects with ScanAbortError', async () => {
    const controller = new AbortController();
    getSpy.mockImplementation((_url: string, config: any) => {
      config.signal.addEventListener('abort', () => {
        const error = new Error('canceled');
        error.name = 'CanceledError';
        throw error;
      });
      return Promise.reject(Object.assign(new Error('canceled'), { name: 'CanceledError' }));
    });
    controller.abort();

    await expect(service.checkServiceProfile(
      [{ url: 'https://a.test', bodyBytes: 0, acceptedCodes: [] }], proxy, 1000, controller.signal,
    )).rejects.toBeInstanceOf(ScanAbortError);
  });

  it('sends proxy + timeout + stream responseType', async () => {
    getSpy.mockImplementation(() => streamResponse(200, []));
    await service.checkServiceProfile([{ url: 'https://a.test', bodyBytes: 0, acceptedCodes: [] }], proxy, 2500);
    const [, config] = getSpy.mock.calls[0];
    expect(config.proxy).toBe(proxy);
    expect(config.timeout).toBe(2500);
    expect(config.responseType).toBe('stream');
    expect(config.validateStatus(403)).toBe(true);
  });
});
