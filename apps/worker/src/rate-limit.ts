/**
 * Best-effort in-memory fixed-window rate limiter.
 *
 * IMPORTANT: Cloudflare Workers run many isolates across many machines. This
 * limiter only sees requests handled by the current isolate, so IP limits are
 * approximate and reset on isolate eviction/deploy. Durable per-account limits
 * (daily wishes, per-tree wish count, cooldown, tree-creation log, duplicate
 * content) live in D1 and remain authoritative. See docs/CF_WORKER.md.
 */

interface Window {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, Window>();
  private readonly maxKeys: number;

  constructor(maxKeys = 20_000) {
    this.maxKeys = maxKeys;
  }

  consume(
    key: string,
    limit: number,
    windowMs: number,
    now = Date.now(),
  ): { allowed: boolean; retryAfterSeconds: number } {
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, bucket);
      if (this.buckets.size > this.maxKeys) this.prune(now);
    }
    if (bucket.count >= limit) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
    }
    bucket.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  clear(): void {
    this.buckets.clear();
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
    if (this.buckets.size > this.maxKeys) {
      const sorted = [...this.buckets.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt);
      for (let i = 0; i < sorted.length - this.maxKeys; i += 1) {
        this.buckets.delete(sorted[i]![0]);
      }
    }
  }
}

/* One limiter per bucket group, matching the Node server's limits. */
export const registerIpLimiter = new RateLimiter();
export const loginIpLimiter = new RateLimiter();
export const loginUserLimiter = new RateLimiter();
export const changePasswordLimiter = new RateLimiter();
export const messageIpLimiter = new RateLimiter();
export const messageIpHourLimiter = new RateLimiter();
export const treeWriteLimiter = new RateLimiter();
export const treeCreateIpLimiter = new RateLimiter();
export const ownerActionLimiter = new RateLimiter();
export const adminLimiter = new RateLimiter();

/** Test helper: clear all isolate-local limit counters. */
export function resetRateLimiters(): void {
  for (const limiter of [
    registerIpLimiter,
    loginIpLimiter,
    loginUserLimiter,
    changePasswordLimiter,
    messageIpLimiter,
    messageIpHourLimiter,
    treeWriteLimiter,
    treeCreateIpLimiter,
    ownerActionLimiter,
    adminLimiter,
  ]) {
    limiter.clear();
  }
}
