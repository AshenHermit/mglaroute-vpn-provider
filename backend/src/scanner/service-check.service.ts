import { Injectable } from '@nestjs/common';
import axios from 'axios';
import { DelayProxy, XraySessionError } from './xray-delay.service';
import { ResolvedServiceUrl } from './service-urls';
import { isAbortError, throwIfAborted } from './scan-abort';

const SESSION_ERROR_PATTERN = /ECONNRESET|ECONNREFUSED|ERR_PROXY|socket hang up|network/i;

export interface ServiceCheckOutcome {
  reachable: boolean;
  latencyMs: number;
  failureCode: string | null;
  message: string | null;
}

type UrlOutcome = { ok: true } | { ok: false; failureCode: string; message: string };

function isSessionError(error: unknown): boolean {
  if (error instanceof XraySessionError) return true;
  const code = (error as { code?: string })?.code || '';
  const message = (error as Error)?.message ?? '';
  return SESSION_ERROR_PATTERN.test(code) || SESSION_ERROR_PATTERN.test(message);
}

@Injectable()
export class ServiceCheckService {
  /** Deep-probe one service: all URLs parallel, timeout wraps connect+headers+body. */
  async checkServiceProfile(
    urls: ResolvedServiceUrl[],
    proxy: DelayProxy,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<ServiceCheckOutcome> {
    const started = Date.now();
    const finish = (o: Omit<ServiceCheckOutcome, 'latencyMs'>): ServiceCheckOutcome =>
      ({ ...o, latencyMs: Math.max(0, Date.now() - started) });

    if (!urls?.length) {
      return finish({ reachable: false, failureCode: 'empty_urls', message: 'Service has no test URLs' });
    }

    const outcomes = await Promise.all(urls.map((u) => this.checkUrl(u, proxy, timeoutMs, signal).catch((e) => {
      if (isAbortError(e)) throw e;
      if (isSessionError(e)) throw new XraySessionError((e as Error)?.message ?? String(e));
      throw e;
    })));

    const firstFailure = outcomes.find((o): o is Extract<UrlOutcome, { ok: false }> => !o.ok);
    if (firstFailure) {
      return finish({ reachable: false, failureCode: firstFailure.failureCode, message: firstFailure.message });
    }
    return finish({ reachable: true, failureCode: null, message: null });
  }

  private async checkUrl(
    target: ResolvedServiceUrl,
    proxy: DelayProxy,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<UrlOutcome> {
    const startedAt = Date.now();
    const controller = new AbortController();
    let intentionalAbort = false;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1, timeoutMs));
    const onAbort = () => {
      intentionalAbort = true;
      controller.abort();
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });

    const fail = (failureCode: string, message: string): UrlOutcome => ({ ok: false, failureCode, message });

    try {
      const response = await axios.get(target.url, {
        proxy,
        timeout: timeoutMs,
        validateStatus: () => true,
        responseType: 'stream',
        signal: controller.signal,
      });

      const accepted = target.acceptedCodes.length
        ? target.acceptedCodes.includes(response.status)
        : response.status >= 200 && response.status < 300;
      if (!accepted) {
        (response.data as any)?.destroy?.();
        return fail('http_status', `Unexpected HTTP status ${response.status}`);
      }

      if (target.bodyBytes > 0) {
        let received = 0;
        for await (const chunk of response.data as AsyncIterable<Buffer>) {
          if (Date.now() - startedAt >= Math.max(1, timeoutMs)) {
            timedOut = true;
            controller.abort();
            break;
          }
          received += (chunk as Buffer).length;
          if (received >= target.bodyBytes) {
            intentionalAbort = true;
            controller.abort();
            break;
          }
        }
        if (received < target.bodyBytes) {
          return timedOut
            ? fail('timeout', 'Request timed out')
            : fail('body_too_short', 'Response body shorter than required');
        }
      } else {
        (response.data as any)?.destroy?.();
      }
      return { ok: true };
    } catch (error) {
      if (signal?.aborted) throwIfAborted(signal);
      if (intentionalAbort) return { ok: true };
      if (timedOut || (error as any)?.code === 'ECONNABORTED' || (error as any)?.name === 'CanceledError') {
        // axios timeout error while waiting for headers/stream
        if (!isSessionError(error)) return fail('timeout', 'Request timed out');
      }
      if (isSessionError(error)) throw error;
      return fail('request_failed', 'Request failed');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
}
