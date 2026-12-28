import mongoose from 'mongoose';
import container from '../config/container';
import type CacheService from './CacheService';

/** How long a dependency may take to answer before it counts as down. */
const CHECK_TIMEOUT_MS = 2000;
/** The endpoint is public and not rate limited, so callers share one check for this long. */
const REUSE_MS = 5000;

const withTimeout = async (check: () => Promise<unknown>): Promise<void> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${CHECK_TIMEOUT_MS} ms`)), CHECK_TIMEOUT_MS);
  });
  try {
    await Promise.race([check(), timeout]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Tells whether the API can serve requests, that is, whether MongoDB and Redis
 * answer. Both clients queue commands while they reconnect, so a check without
 * a timeout would hang instead of failing.
 */
class HealthService {
  private readonly cacheService: CacheService;
  private latest: { startedAt: number; ready: Promise<boolean> } | null = null;

  constructor() {
    this.cacheService = container.resolve('cacheService');
  }

  isReady(): Promise<boolean> {
    if (!this.latest || Date.now() - this.latest.startedAt >= REUSE_MS) {
      this.latest = { startedAt: Date.now(), ready: this.check() };
    }
    return this.latest.ready;
  }

  private async check(): Promise<boolean> {
    const checks: Record<string, () => Promise<unknown>> = {
      MongoDB: async () => {
        const { db, readyState } = mongoose.connection;
        if (!db || readyState !== mongoose.ConnectionStates.connected) throw new Error('not connected');
        await db.command({ ping: 1 });
      },
      Redis: () => this.cacheService.ping(),
    };

    const results = await Promise.all(
      Object.entries(checks).map(async ([name, check]) => {
        try {
          await withTimeout(check);
          return true;
        } catch (error) {
          // The answer never says which one failed; the log does.
          console.error(`Readiness check: ${name} is down (${(error as Error).message})`);
          return false;
        }
      })
    );
    return results.every(Boolean);
  }
}

export default HealthService;
