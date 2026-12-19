import { Injectable } from '@nestjs/common';
import * as net from 'net';

@Injectable()
export class LatencyService {
  async measureLatency(host: string, port: number, timeoutMs: number, signal?: AbortSignal): Promise<number | null> {
    return new Promise((resolve) => {
      const start = Date.now();
      const socket = new net.Socket();
      let done = false;

      const finish = (value: number | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        socket.destroy();
        resolve(value);
      };
      const onAbort = () => finish(null);

      const timer = setTimeout(() => finish(null), timeoutMs);
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
      socket.setTimeout(timeoutMs);
      socket.connect(port, host, () => {
        const latency = Date.now() - start;
        finish(latency);
      });
      socket.on('error', () => finish(null));
      socket.on('timeout', () => finish(null));
    });
  }
}
