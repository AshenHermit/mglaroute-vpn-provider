import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';

@Injectable()
export class SpysOneClient {
  static readonly SPYS_ONE_URL_TEMPLATE = 'https://spys.one/free-proxy-list/{CODE}/';
  // xpp=0 yields 30 rows per country quickly. xpp=5 (500 rows) repeatedly timed out
  // on live requests with 25s/60s timeouts observed on 2026-12-23.
  static readonly FORM_BODY_TEMPLATE = 'xx00=&xpp={XPP}&xf1=0&xf2=0&xf4=0&xf5=0';
  static readonly DEFAULT_XPP = 0;
  static readonly MAX_XPP = 5;
  static readonly TIMEOUT_MS = 30000;

  private readonly logger = new Logger(SpysOneClient.name);

  static formBody(xpp: number = SpysOneClient.DEFAULT_XPP): string {
    const safe =
      Number.isInteger(xpp) && xpp >= 0 && xpp <= SpysOneClient.MAX_XPP
        ? xpp
        : SpysOneClient.DEFAULT_XPP;
    return SpysOneClient.FORM_BODY_TEMPLATE.replace('{XPP}', String(safe));
  }

  async fetchHtml(countryCode: string, xpp: number = SpysOneClient.DEFAULT_XPP): Promise<string | null> {
    if (!/^[A-Z]{2}$/.test(countryCode)) {
      throw new Error(`Invalid country code: ${countryCode}`);
    }
    const url = SpysOneClient.SPYS_ONE_URL_TEMPLATE.replace('{CODE}', countryCode);
    try {
      const response = await axios.post(url, SpysOneClient.formBody(xpp), {
        proxy: false,
        timeout: SpysOneClient.TIMEOUT_MS,
        maxBodyLength: 2 * 1024 * 1024,
        maxContentLength: 2 * 1024 * 1024,
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'user-agent': 'Mozilla/5.0',
        },
      });
      return typeof response.data === 'string' ? response.data : null;
    } catch (err) {
      this.logger.error(
        `spys.one fetch failed for ${countryCode}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }
}
