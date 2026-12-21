import { EventEmitter } from 'node:events';
import * as childProcess from 'node:child_process';
import * as net from 'node:net';
import * as fs from 'node:fs';
import axios from 'axios';
import { Profile, Protocol } from '../profiles/profile.entity';
import { ProviderProxyEndpoint } from '../provider-proxies/provider-endpoint.entity';
import * as providerBuilder from '../provider-proxies/provider-outbound.builder';
import { ProviderProbeError, XrayDelayService, XraySessionError } from './xray-delay.service';
import { ScanAbortError } from './scan-abort';

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: 'p1',
    subscriptionId: 's1',
    serverId: 'server-1',
    name: 'test',
    remarks: null,
    protocol: Protocol.VLESS,
    address: 'example.com',
    port: 443,
    uuid: 'uuid-1',
    password: null,
    alterId: null,
    security: 'none',
    network: 'tcp',
    path: '',
    host: '',
    tls: '',
    sni: '',
    alpn: '',
    fingerprint: '',
    flow: '',
    rawConfig: {},
    lastLatencyMs: null,
    lastReachable: null,
    anycastScore: null,
    anycastSamples: 0,
    present: true,
    lastScannedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as Profile;
}

describe('XrayDelayService', () => {
  let service: XrayDelayService;
  let spawnSpy: jest.SpyInstance;
  let connectSpy: jest.SpyInstance;
  let getSpy: jest.SpyInstance;
  let kill: jest.Mock;
  let nowSpy: jest.SpyInstance;

  beforeEach(() => {
    // Tests mock spawn; the binary only needs to exist on disk for binaryPath().
    // CI runners have no downloaded xray, so point at the node executable.
    process.env.XRAY_BINARY_PATH = process.execPath;
    service = new XrayDelayService();
    kill = jest.fn();
    spawnSpy = jest.spyOn(childProcess, 'spawn').mockImplementation(() => {
      const child = new EventEmitter() as any;
      child.pid = 4242;
      child.kill = kill;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      return child;
    });
    connectSpy = jest.spyOn(net, 'connect').mockImplementation(() => {
      const socket = new EventEmitter() as any;
      socket.destroy = jest.fn();
      socket.setTimeout = jest.fn();
      process.nextTick(() => socket.emit('connect'));
      return socket;
    });
    getSpy = jest.spyOn(axios, 'get').mockResolvedValue({ status: 204, data: '' });
    nowSpy = jest.spyOn(Date, 'now')
      .mockReturnValueOnce(1000) // start
      .mockReturnValueOnce(1010) // before request 1
      .mockReturnValueOnce(1020) // after request 1
      .mockReturnValueOnce(1030) // before request 2
      .mockReturnValueOnce(1040); // after request 2
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.XRAY_BINARY_PATH;
    delete process.env.XRAY_STARTUP_TIMEOUT_MS;
  });

  it('returns null without spawning when the profile cannot produce an outbound', async () => {
    const result = await service.measureDelay(makeProfile({ uuid: undefined }), 5000);

    expect(result).toBeNull();
    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it('returns the smallest positive delay and kills the child', async () => {
    const result = await service.measureDelay(makeProfile(), 5000);

    expect(result).toBe(10);
    expect(kill).toHaveBeenCalled();
    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(getSpy.mock.calls[0][1]).toMatchObject({
      proxy: { protocol: 'http', host: '127.0.0.1' },
      timeout: 5000,
    });
    expect(connectSpy).toHaveBeenCalled();
  });

  it('withProxy rejects an already-aborted signal without spawning xray', async () => {
    const controller = new AbortController();
    controller.abort('stopped');

    await expect(service.withProxy(makeProfile(), 5000, async () => 'unused', null, controller.signal))
      .rejects.toBeInstanceOf(ScanAbortError);
    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it('withProxy propagates XraySessionError from the callback so the scanner can retry', async () => {
    const sessionError = new XraySessionError('core died during callback');

    await expect(service.withProxy(makeProfile(), 5000, async () => {
      throw sessionError;
    })).rejects.toBe(sessionError);
    expect(kill).toHaveBeenCalledTimes(1);
  });

  it('reports a provider probe error when a ping through the proxy fails', async () => {
    getSpy.mockRejectedValueOnce(Object.assign(new Error('timeout of 4000ms exceeded'), { code: 'ECONNABORTED' }));

    await expect(service.probeDelay({ protocol: 'http', host: '127.0.0.1', port: 4321 }, 5000))
      .rejects.toBeInstanceOf(ProviderProbeError);
  });

  it('reports a proxy/session error when the core dies during a ping', async () => {
    getSpy.mockRejectedValueOnce(Object.assign(new Error('connect ECONNRESET'), { code: 'ECONNRESET' }));

    await expect(service.probeDelay({ protocol: 'http', host: '127.0.0.1', port: 4321 }, 5000))
      .rejects.toBeInstanceOf(XraySessionError);
  });

  it('reports binary availability', () => {
    const existsSpy = jest.spyOn(fs, 'existsSync').mockReturnValue(false);
    expect(service.isAvailable()).toBe(false);
    existsSpy.mockReturnValue(true);
    expect(service.isAvailable()).toBe(true);
  });

  it('retries with a fresh port when the first core fails to bind', async () => {
    process.env.XRAY_STARTUP_TIMEOUT_MS = '100';
    let connects = 0;
    connectSpy.mockReset().mockImplementation(() => {
      const socket = new EventEmitter() as any;
      socket.destroy = jest.fn();
      socket.setTimeout = jest.fn();
      const failed = ++connects === 1;
      process.nextTick(() => socket.emit(failed ? 'error' : 'connect'));
      return socket;
    });
    let spawns = 0;
    spawnSpy.mockImplementation(() => {
      spawns += 1;
      const child = new EventEmitter() as any;
      child.pid = 4242 + spawns;
      child.kill = kill;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      if (spawns === 1) child.exitCode = 1;
      return child;
    });

    const result = await service.measureDelay(makeProfile(), 5000);

    expect(result).toBe(10);
    expect(spawns).toBe(2);
    expect(kill).toHaveBeenCalled();
  });

  it('returns null when spawn throws', async () => {
    spawnSpy.mockImplementationOnce(() => { throw new Error('spawn failed'); });

    await expect(service.measureDelay(makeProfile(), 5000)).resolves.toBeNull();
    expect(nowSpy).toHaveBeenCalled();
  });

  it('withProxy passes a loopback proxy and kills the core after the callback resolves', async () => {
    let aliveDuringCallback = false;

    const result = await service.withProxy(makeProfile(), 5000, async (proxy) => {
      expect(proxy).toEqual({ protocol: 'http', host: '127.0.0.1', port: expect.any(Number) });
      aliveDuringCallback = kill.mock.calls.length === 0;
      return 'done';
    });

    expect(result).toBe('done');
    expect(aliveDuringCallback).toBe(true);
    expect(kill).toHaveBeenCalledTimes(1);
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('withProxy kills the core and returns null when the callback rejects', async () => {
    const result = await service.withProxy(makeProfile(), 5000, async () => {
      throw new Error('callback failed');
    });

    expect(result).toBeNull();
    expect(kill).toHaveBeenCalledTimes(1);
  });

  it('withProxy writes a chained config when a provider endpoint is supplied', async () => {
    const writeSpy = jest.spyOn(fs, 'writeFileSync');
    const providerEndpoint = {
      id: 'e1',
      providerId: 'provider-1',
      protocol: 'socks5',
      host: 'provider.example.com',
      port: 1080,
      configUri: null,
    } as ProviderProxyEndpoint;

    const result = await service.withProxy(makeProfile(), 5000, async () => 'chained', providerEndpoint);

    expect(result).toBe('chained');
    const written = JSON.parse(String(writeSpy.mock.calls[0][1]));
    expect(written.outbounds[0].streamSettings.sockopt.dialerProxy).toBe('provider-out');
    expect(written.outbounds[1].tag).toBe('provider-out');
    expect(spawnSpy).toHaveBeenCalled();
  });

  it('withProxy does not spawn when the provider endpoint cannot build an outbound', async () => {
    jest.spyOn(providerBuilder, 'buildProviderOutbound').mockReturnValue(null);
    const providerEndpoint = {
      id: 'e1',
      providerId: 'provider-1',
      protocol: 'vless',
      host: 'provider.example.com',
      port: 443,
      configUri: null,
    } as ProviderProxyEndpoint;

    await expect(service.withProxy(makeProfile(), 5000, async () => 'unreachable', providerEndpoint))
      .resolves.toBeNull();

    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it('probeDelay uses the supplied proxy and returns the smallest positive sample', async () => {
    const suppliedProxy = { protocol: 'http', host: '127.0.0.1', port: 4321 } as const;

    const result = await service.probeDelay(suppliedProxy, 5000);

    expect(result).toBe(10);
    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(getSpy.mock.calls[0][1].proxy).toEqual(suppliedProxy);
    expect(connectSpy).not.toHaveBeenCalled();
  });
});
