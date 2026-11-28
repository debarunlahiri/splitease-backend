import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../../src/app';
import { pool } from '../../src/database';
import { migrate } from '../../src/database/migrate';

// Needs PostgreSQL (DATABASE_URL). CI provides one; locally run `docker compose up -d postgres`.
let server: Server;
let base: string;

before(async () => {
    await migrate();
    server = createApp().listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
});

const post = (path: string, body: unknown) =>
    fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });

describe('API', () => {
    it('GET /health reports UP when the database is reachable', async () => {
        const res = await fetch(`${base}/health`);
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { status: 'UP' });
    });

    it('returns a JSON 404 for unknown routes', async () => {
        const res = await fetch(`${base}/nope`);
        assert.equal(res.status, 404);
        assert.equal(((await res.json()) as { code: string }).code, 'NOT_FOUND');
    });

    it('requires a bearer token on protected routes', async () => {
        assert.equal((await fetch(`${base}/api/v1/groups`)).status, 401);
        const res = await fetch(`${base}/api/v1/groups`, { headers: { authorization: 'Bearer garbage' } });
        assert.equal(res.status, 401);
    });

    it('rejects an invalid registration with field errors', async () => {
        const res = await post('/api/v1/auth/register', { email: 'not-an-email', displayName: 'x', password: 'short' });
        assert.equal(res.status, 400);
        const body = (await res.json()) as { code: string; fieldErrors: Record<string, string> };
        assert.equal(body.code, 'VALIDATION_FAILED');
        assert.ok(Object.keys(body.fieldErrors).length >= 2);
    });

    it('registers a user and refuses a duplicate', async () => {
        const email = `ci-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
        const payload = { email, displayName: 'CI User', password: 'correct-horse-battery' };
        assert.equal((await post('/api/v1/auth/register', payload)).status, 201);
        assert.equal((await post('/api/v1/auth/register', payload)).status, 409);
    });

    it('rejects a login with wrong credentials', async () => {
        const res = await post('/api/v1/auth/login', { email: 'ghost@example.com', password: 'whatever-123' });
        assert.equal(res.status, 401);
    });

    it('returns 400 for malformed JSON', async () => {
        const res = await fetch(`${base}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{bad',
        });
        assert.equal(res.status, 400);
    });
});

describe('API: public endpoints', () => {
    it('GET /actuator/health is an alias of /health', async () => {
        const res = await fetch(`${base}/actuator/health`);
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { status: 'UP' });
    });

    it('GET /api/v1/app/links returns the web URL without signing in', async () => {
        const res = await fetch(`${base}/api/v1/app/links`);
        assert.equal(res.status, 200);
        assert.equal(typeof ((await res.json()) as { webUrl: string }).webUrl, 'string');
    });

    it('GET /api/v1/app/languages is public', async () => {
        const res = await fetch(`${base}/api/v1/app/languages`);
        assert.equal(res.status, 200);
    });

    it('GET /api/v1/app/strings/:lang falls back for an invalid language code', async () => {
        const res = await fetch(`${base}/api/v1/app/strings/!!bad!!`);
        assert.equal(res.status, 200);
    });

    it('GET /api/v1/subscriptions/plans is public', async () => {
        const res = await fetch(`${base}/api/v1/subscriptions/plans`);
        assert.equal(res.status, 200);
    });

    it('does not expose X-Powered-By', async () => {
        const res = await fetch(`${base}/health`);
        assert.equal(res.headers.get('x-powered-by'), null);
    });
});

describe('API: authentication is required everywhere else', () => {
    const protectedPaths = [
        '/api/v1/users/me',
        '/api/v1/groups',
        '/api/v1/expenses',
        '/api/v1/expense-templates',
        '/api/v1/friends',
        '/api/v1/ledger',
        '/api/v1/invoices',
        '/api/v1/pay-links',
        '/api/v1/recurring',
        '/api/v1/settlements',
        '/api/v1/notifications',
    ];
    for (const path of protectedPaths) {
        it(`GET ${path} returns 401 without a token`, async () => {
            assert.equal((await fetch(base + path)).status, 401);
        });
    }

    it('POST /api/v1/groups returns 401 without a token', async () => {
        assert.equal((await post('/api/v1/groups', { name: 'x', defaultCurrency: 'INR' })).status, 401);
    });
});

describe('API: auth validation', () => {
    it('login requires both fields', async () => {
        const res = await post('/api/v1/auth/login', {});
        assert.equal(res.status, 400);
        const body = (await res.json()) as { fieldErrors: Record<string, string> };
        assert.ok('email' in body.fieldErrors && 'password' in body.fieldErrors);
    });

    it('refresh with an unknown token is rejected', async () => {
        const res = await post('/api/v1/auth/refresh', { refreshToken: 'does-not-exist' });
        assert.ok([400, 401].includes(res.status), `status ${res.status}`);
    });

    it('verify-email requires a token', async () => {
        assert.equal((await post('/api/v1/auth/verify-email', {})).status, 400);
    });

    it('verify-email rejects an unknown token', async () => {
        const res = await post('/api/v1/auth/verify-email', { token: 'unknown-token' });
        assert.ok(res.status >= 400 && res.status < 500, `status ${res.status}`);
    });

    it('registration normalises email case for duplicates', async () => {
        const email = `ci-case-${Date.now()}@example.com`;
        const payload = { displayName: 'Case User', password: 'correct-horse-battery' };
        assert.equal((await post('/api/v1/auth/register', { ...payload, email })).status, 201);
        assert.equal((await post('/api/v1/auth/register', { ...payload, email: email.toUpperCase() })).status, 409);
    });
});

describe('API: CORS', () => {
    it('answers a preflight request from an allowed origin', async () => {
        const origin = process.env.APP_URL?.split(',')[0]?.trim() || 'http://localhost:3000';
        const res = await fetch(`${base}/api/v1/groups`, {
            method: 'OPTIONS',
            headers: { origin, 'access-control-request-method': 'POST' },
        });
        assert.equal(res.status, 204);
        assert.equal(res.headers.get('access-control-allow-origin'), origin);
    });

    it('does not grant CORS to unknown origins', async () => {
        const res = await fetch(`${base}/health`, { headers: { origin: 'https://evil.example' } });
        assert.equal(res.headers.get('access-control-allow-origin'), null);
    });
});
