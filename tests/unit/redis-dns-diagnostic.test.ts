import { describe, expect, it, vi, beforeEach } from 'vitest';
import { logger } from '../../apps/api/src/utils/logger.js';
import {
  diagnoseRedisDns,
  type DnsLookupAllFn,
} from '../../apps/api/src/services/redis-dns-diagnostic.js';

describe('diagnoseRedisDns', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('logs resolved IP addresses on successful DNS lookup without exposing credentials', async () => {
    const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => logger);
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);

    const mockLookup: DnsLookupAllFn = vi.fn(async () => [
      { address: '10.0.12.34', family: 4 },
      { address: 'fd00::1', family: 6 },
    ]);

    const secretUrl = 'redis://myuser:super-secret-pass@red-demo123:6379';
    await diagnoseRedisDns(secretUrl, mockLookup);

    expect(mockLookup).toHaveBeenCalledWith('red-demo123', { all: true });
    expect(warnSpy).not.toHaveBeenCalled();
    expect(infoSpy).toHaveBeenCalledWith(
      {
        hostname: 'red-demo123',
        success: true,
        addresses: [
          { address: '10.0.12.34', family: 4 },
          { address: 'fd00::1', family: 6 },
        ],
      },
      'Redis DNS lookup diagnostic'
    );

    const logged = JSON.stringify(infoSpy.mock.calls);
    expect(logged).not.toContain('myuser');
    expect(logged).not.toContain('super-secret-pass');
    expect(logged).not.toContain('redis://');
  });

  it('logs error code and message on failed DNS lookup without throwing or exposing credentials', async () => {
    const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => logger);
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);

    const mockLookup: DnsLookupAllFn = vi.fn(async () => {
      throw Object.assign(new Error('getaddrinfo ENOTFOUND red-missing'), {
        code: 'ENOTFOUND',
      });
    });

    const secretUrl = 'rediss://admin:top-secret-token@red-missing:6379';
    await expect(diagnoseRedisDns(secretUrl, mockLookup)).resolves.toBeUndefined();

    expect(mockLookup).toHaveBeenCalledWith('red-missing', { all: true });
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      {
        hostname: 'red-missing',
        success: false,
        code: 'ENOTFOUND',
        message: 'getaddrinfo ENOTFOUND red-missing',
      },
      'Redis DNS lookup diagnostic'
    );

    const logged = JSON.stringify(warnSpy.mock.calls);
    expect(logged).not.toContain('admin');
    expect(logged).not.toContain('top-secret-token');
    expect(logged).not.toContain('rediss://');
  });
});
