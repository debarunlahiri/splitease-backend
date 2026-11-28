import type { RequestHandler } from 'express';
import { config } from '../config';

interface Options {
    /** Name used in the Retry-After error body and for separate counters. */
    name: string;
    windowMs: number;
    max: number;
    /** Requests for which this returns true are not counted. */
    skip?: (path: string) => boolean;
}

const MAX_TRACKED_KEYS = 100_000;

/**
 * Fixed-window, in-memory request limiter per client IP. One process serves the API, so memory is enough.
 * Over the limit: 429 with Retry-After. The table is capped so a flood of fake addresses cannot exhaust memory.
 */
export function createRateLimiter(options: Options, now: () => number = Date.now): RequestHandler {
    const hits = new Map<string, { count: number; resetAt: number }>();
    const sweep = setInterval(() => {
        const time = now();
        for (const [key, entry] of hits) if (entry.resetAt <= time) hits.delete(key);
    }, Math.max(1000, options.windowMs));
    sweep.unref();

    return (req, res, next) => {
        if (!config.rateLimit.enabled || options.skip?.(req.path)) {
            next();
            return;
        }
        const key = req.ip ?? 'unknown';
        const time = now();
        let entry = hits.get(key);
        if (!entry || entry.resetAt <= time) {
            if (!entry && hits.size >= MAX_TRACKED_KEYS) {
                // Table full: refuse new addresses rather than grow without bound.
                res.set('Retry-After', String(Math.ceil(options.windowMs / 1000)));
                res.status(429).json(tooMany());
                return;
            }
            entry = { count: 0, resetAt: time + options.windowMs };
            hits.set(key, entry);
        }
        entry.count++;
        res.set('RateLimit-Limit', String(options.max));
        res.set('RateLimit-Remaining', String(Math.max(0, options.max - entry.count)));
        if (entry.count > options.max) {
            res.set('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - time) / 1000))));
            res.status(429).json(tooMany());
            return;
        }
        next();
    };
}

function tooMany() {
    return {
        timestamp: new Date().toISOString(),
        status: 429,
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many requests. Please slow down and try again shortly.',
        fieldErrors: {},
    };
}

const healthPaths = (path: string) => path === '/health' || path === '/actuator/health';

/** Every request, per IP. */
export const globalRateLimit = createRateLimiter({
    name: 'global',
    windowMs: config.rateLimit.windowMs,
    max: config.rateLimit.globalMax,
    skip: healthPaths,
});

/** Sign-in, sign-up, token and email endpoints, per IP: much tighter, against password guessing and spam. */
export const authRateLimit = createRateLimiter({
    name: 'auth',
    windowMs: config.rateLimit.windowMs,
    max: config.rateLimit.authMax,
});
