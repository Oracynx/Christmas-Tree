import type { NextFunction, Request, Response } from 'express';
import { AppError } from '@gift-tree/core';

interface Window {
  count: number;
  resetAt: number;
}

/**
 * Tiny in-memory fixed-window limiter. Good enough for a single-instance MVP;
 * if the deployment ever runs multiple Node processes, move this to a shared store.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Window>();
  private readonly maxKeys: number;

  constructor(maxKeys = 20_000) {
    this.maxKeys = maxKeys;
  }

  consume(key: string, limit: number, windowMs: number, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, bucket);
      if (this.buckets.size > this.maxKeys) {
        this.prune(now);
      }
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

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
    // Still too many live keys: drop the oldest window boundaries.
    if (this.buckets.size > this.maxKeys) {
      const sorted = [...this.buckets.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt);
      for (let i = 0; i < sorted.length - this.maxKeys; i += 1) {
        this.buckets.delete(sorted[i]![0]);
      }
    }
  }
}

export interface RateLimitOptions {
  limiter: RateLimiter;
  bucket: string;
  limit: number;
  windowMs: number;
  key?: (req: Request) => string;
}

export function rateLimitMiddleware(options: RateLimitOptions) {
  const { limiter, bucket, limit, windowMs } = options;
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${bucket}:${options.key ? options.key(req) : (req.ip ?? 'unknown')}`;
    const result = limiter.consume(key, limit, windowMs);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      next(new AppError('RATE_LIMITED', 429, '操作有点频繁，请稍等一会儿再试'));
      return;
    }
    next();
  };
}
