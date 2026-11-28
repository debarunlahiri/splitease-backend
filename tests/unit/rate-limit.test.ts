import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request, Response } from 'express';
import { createRateLimiter } from '../../src/middlewares/rate-limit';
import { securityHeaders } from '../../src/middlewares/security-headers';

function call(handler: ReturnType<typeof createRateLimiter>, ip: string, path = '/api/v1/x') {
    const res: any = {
        statusCode: 200,
        headers: {} as Record<string, string>,
        body: undefined,
        set(name: string, value: string) { this.headers[name] = value; return this; },
        status(code: number) { this.statusCode = code; return this; },
        json(body: unknown) { this.body = body; return this; },
    };
    let nexted = false;
    handler({ ip, path } as Request, res as Response, () => { nexted = true; });
    return { res, nexted };
}

describe('rate limiter', () => {
    it('allows up to max requests per window, then answers 429 with Retry-After', () => {
        const limiter = createRateLimiter({ name: 't', windowMs: 60_000, max: 3 });
        for (let i = 0; i < 3; i++) assert.equal(call(limiter, '1.1.1.1').nexted, true);
        const blocked = call(limiter, '1.1.1.1');
        assert.equal(blocked.nexted, false);
        assert.equal(blocked.res.statusCode, 429);
        assert.equal(blocked.res.body.code, 'TOO_MANY_REQUESTS');
        assert.ok(Number(blocked.res.headers['Retry-After']) >= 1);
    });

    it('counts each client address separately', () => {
        const limiter = createRateLimiter({ name: 't', windowMs: 60_000, max: 1 });
        assert.equal(call(limiter, '1.1.1.1').nexted, true);
        assert.equal(call(limiter, '2.2.2.2').nexted, true);
        assert.equal(call(limiter, '1.1.1.1').nexted, false);
    });

    it('starts a new window once the old one expires', () => {
        let time = 1_000;
        const limiter = createRateLimiter({ name: 't', windowMs: 1_000, max: 1 }, () => time);
        assert.equal(call(limiter, '1.1.1.1').nexted, true);
        assert.equal(call(limiter, '1.1.1.1').nexted, false);
        time += 1_001;
        assert.equal(call(limiter, '1.1.1.1').nexted, true);
    });

    it('skips excluded paths', () => {
        const limiter = createRateLimiter({ name: 't', windowMs: 60_000, max: 1, skip: (p) => p === '/health' });
        for (let i = 0; i < 5; i++) assert.equal(call(limiter, '1.1.1.1', '/health').nexted, true);
    });
});

describe('security headers', () => {
    const run = (req: object) => {
        const headers: Record<string, string> = {};
        securityHeaders(req as Request, { set: (n: string, v: string) => { headers[n] = v; } } as unknown as Response, () => {});
        return headers;
    };
    it('always sets the anti-sniffing and anti-framing headers', () => {
        const h = run({ path: '/health', secure: false });
        assert.equal(h['X-Content-Type-Options'], 'nosniff');
        assert.equal(h['X-Frame-Options'], 'DENY');
        assert.equal(h['Strict-Transport-Security'], undefined);
        assert.equal(h['Content-Security-Policy'], undefined);
    });
    it('adds HSTS only over HTTPS', () => {
        assert.match(run({ path: '/health', secure: true })['Strict-Transport-Security'], /max-age=31536000/);
    });
    it('makes API responses uncacheable with a locked-down CSP', () => {
        const h = run({ path: '/api/v1/groups', secure: true });
        assert.equal(h['Cache-Control'], 'no-store');
        assert.match(h['Content-Security-Policy'], /default-src 'none'/);
    });
});
