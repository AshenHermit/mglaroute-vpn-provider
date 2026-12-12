import { createHash } from 'node:crypto';
import { decodeTestUrls, ServiceTestUrl } from '../online-services/service-test-url';
import { ProbeSettings, resolveServiceUrls } from './service-urls';

export function computeServicesFingerprint(
  services: Array<{ id: string; testUrls: ServiceTestUrl[] | string[] }>,
  settings: ProbeSettings = { serviceProbeDeepEnabled: true, serviceProbeBodyBytes: 32768, serviceSuccessStatusCodes: '' },
): string {
  const encoded = [...services]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((service) => {
      const resolved = resolveServiceUrls(decodeTestUrls(service.testUrls || []), settings)
        .map((r) => `${r.url}|${r.bodyBytes}|${r.acceptedCodes.join(',')}`)
        .sort()
        .join(',');
      return `${service.id}:${resolved}`;
    })
    .join('|');

  return createHash('sha256').update(encoded).digest('hex');
}
