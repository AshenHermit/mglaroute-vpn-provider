import { Injectable } from '@nestjs/common';
import axios from 'axios';
import { DelayProxy, XraySessionError } from './xray-delay.service';

const SESSION_ERROR_PATTERN = /ECONNRESET|ECONNREFUSED|ERR_PROXY|socket hang up|network/i;

@Injectable()
export class ServiceCheckService {
  async check(urls: string[], proxy: DelayProxy, timeoutMs: number): Promise<Set<string>> {
    const results = await Promise.all(
      (urls || []).map(async (url) => {
        try {
          const response = await axios.get(url, {
            proxy,
            timeout: timeoutMs,
            validateStatus: () => true,
          });
          return response.status >= 200 && response.status < 300 ? url : null;
        } catch (error) {
          const code = (error as { code?: string })?.code || '';
          const message = (error as Error)?.message ?? '';
          if (error instanceof XraySessionError || SESSION_ERROR_PATTERN.test(code)
            || SESSION_ERROR_PATTERN.test(message)) {
            throw new XraySessionError((error as Error)?.message ?? String(error));
          }
          return null;
        }
      }),
    );

    return new Set(results.filter((url): url is string => url !== null));
  }
}
