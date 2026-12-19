import { EventEmitter } from 'node:events';
import * as net from 'net';
import { LatencyService } from './latency.service';

describe('LatencyService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('destroys the socket and resolves null when aborted', async () => {
    const destroy = jest.fn();
    jest.spyOn(net, 'Socket').mockImplementation(() => {
      const socket = new EventEmitter() as any;
      socket.destroy = destroy;
      socket.setTimeout = jest.fn();
      socket.connect = jest.fn();
      return socket;
    });
    const controller = new AbortController();
    const service = new LatencyService();

    const resultPromise = service.measureLatency('example.com', 443, 1000, controller.signal);
    controller.abort('stopped');

    await expect(resultPromise).resolves.toBeNull();
    expect(destroy).toHaveBeenCalled();
  });
});
