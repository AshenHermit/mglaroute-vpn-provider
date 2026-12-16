import * as dns from 'dns';
import * as net from 'net';

export async function resolveProfileIp(address: string): Promise<string | null> {
  if (net.isIP(address)) return address;
  try {
    const addresses = await dns.promises.resolve4(address);
    return addresses[0] || null;
  } catch {
    try {
      const addresses = await dns.promises.resolve6(address);
      return addresses[0] || null;
    } catch {
      return null;
    }
  }
}
