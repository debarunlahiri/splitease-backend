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
