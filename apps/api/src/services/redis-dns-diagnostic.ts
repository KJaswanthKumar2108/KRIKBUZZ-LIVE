import dns from 'node:dns';
import { logger } from '../utils/logger.js';

export type DnsLookupAllFn = (
  hostname: string,
  options: { all: true }
) => Promise<Array<{ address: string; family: number }>>;

const defaultLookupAll: DnsLookupAllFn = (hostname, options) =>
  dns.promises.lookup(hostname, options);

/**
 * Temporary startup diagnostic to verify DNS resolution of the Redis hostname
 * without exposing REDIS_URL, usernames, passwords, or credentials.
 */
export async function diagnoseRedisDns(
  rawRedisUrl: string,
  lookupFn: DnsLookupAllFn = defaultLookupAll
): Promise<void> {
  const trimmed = rawRedisUrl.trim();
  if (!trimmed) return;

  let hostname: string;
  try {
    hostname = new URL(trimmed).hostname;
  } catch {
    logger.warn(
      { hostname: 'unparseable', success: false, code: 'ERR_INVALID_URL', message: 'Invalid Redis URL hostname' },
      'Redis DNS lookup diagnostic'
    );
    return;
  }

  if (!hostname) return;

  try {
    const resolved = await lookupFn(hostname, { all: true });
    logger.info(
      {
        hostname,
        success: true,
        addresses: resolved.map((entry) => ({ address: entry.address, family: entry.family })),
      },
      'Redis DNS lookup diagnostic'
    );
  } catch (err) {
    const errObj = err as { code?: unknown; message?: unknown };
    logger.warn(
      {
        hostname,
        success: false,
        code: typeof errObj?.code === 'string' ? errObj.code : 'UNKNOWN',
        message: typeof errObj?.message === 'string' ? errObj.message : 'DNS lookup failed',
      },
      'Redis DNS lookup diagnostic'
    );
  }
}
