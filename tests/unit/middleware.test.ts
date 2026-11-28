import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../../src/config';
import { authenticate } from '../../src/middlewares/authenticate';
import { cors } from '../../src/middlewares/cors';
import { errorHandler, notFoundHandler } from '../../src/middlewares/error-handler';
import { HttpError, conflict, validationFailed } from '../../src/utils/errors';

const ID = '123e4567-e89b-42d3-a456-426614174000';

function mockRes() {
    const res = {
        statusCode: 0,
        body: undefined as any,
        headers: {} as Record<string, string>,
        ended: false,
        headersSent: false,
        status(code: number) { this.statusCode = code; return this; },
        json(body: unknown) { this.body = body; this.ended = true; return this; },
        end() { this.ended = true; return this; },
        set(name: string, value: string) { this.headers[name] = value; return this; },
        vary() { return this; },
    };
    return res;
}
const asRes = (res: ReturnType<typeof mockRes>) => res as unknown as Response;

function run(handler: (req: Request, res: Response, next: () => void) => void, req: object) {
    const res = mockRes();
    let nexted = false;
    handler(req as Request, asRes(res), () => { nexted = true; });
    return { res, nexted };
}

const header = (value?: string) => (name: string) => (name.toLowerCase() === 'authorization' ? value : undefined);

describe('authenticate', () => {
    it('lets non-API and public paths through', () => {
        for (const path of ['/health', '/api/v1/auth/login', '/api/v1/app/version', '/api/v1/public/pay/x', '/api/v1/subscriptions/plans']) {
            assert.equal(run(authenticate, { path, header: header() }).nexted, true, path);
        }
    });
    it('rejects missing or malformed tokens with 401', () => {
        for (const auth of [undefined, 'Basic abc', 'Bearer garbage']) {
            const { res, nexted } = run(authenticate, { path: '/api/v1/groups', header: header(auth) });
            assert.equal(nexted, false);
            assert.equal(res.statusCode, 401);
        }
    });
    it('rejects a token signed with another secret', () => {
        const token = jwt.sign({ sub: ID }, 'x'.repeat(40));
        assert.equal(run(authenticate, { path: '/api/v1/groups', header: header(`Bearer ${token}`) }).res.statusCode, 401);
    });
    it('rejects a token whose subject is not a UUID', () => {
        const token = jwt.sign({ sub: 'not-a-uuid' }, config.jwt.secret);
        assert.equal(run(authenticate, { path: '/api/v1/groups', header: header(`Bearer ${token}`) }).res.statusCode, 401);
    });
    it('rejects an expired token', () => {
        const token = jwt.sign({ sub: ID }, config.jwt.secret, { expiresIn: -10 });
        assert.equal(run(authenticate, { path: '/api/v1/groups', header: header(`Bearer ${token}`) }).res.statusCode, 401);
    });
    it('accepts a valid token and sets req.user', () => {
        const token = jwt.sign({ sub: ID.toUpperCase(), email: 'a@b.co' }, config.jwt.secret);
        const req: any = { path: '/api/v1/groups', header: header(`Bearer ${token}`) };
        const { nexted } = run(authenticate, req);
        assert.equal(nexted, true);
        assert.deepEqual(req.user, { id: ID, email: 'a@b.co' });
    });
});

describe('cors', () => {
    const origin = config.appUrls[0];
    const reqWith = (method: string, headers: Record<string, string>) => ({
        method,
        get: (name: string) => headers[name],
    });
    it('ignores unknown origins', () => {
        const { res, nexted } = run(cors, reqWith('GET', { Origin: 'https://evil.example' }));
        assert.equal(nexted, true);
        assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
    });
    it('allows configured origins', () => {
        const { res, nexted } = run(cors, reqWith('GET', { Origin: origin }));
        assert.equal(nexted, true);
        assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
    });
    it('answers preflight requests with 204', () => {
        const { res, nexted } = run(cors, reqWith('OPTIONS', { Origin: origin, 'Access-Control-Request-Method': 'POST' }));
        assert.equal(nexted, false);
        assert.equal(res.statusCode, 204);
        assert.match(res.headers['Access-Control-Allow-Headers'], /Authorization/);
    });
});

describe('error handlers', () => {
    const handle = (error: unknown) => {
        const res = mockRes();
        errorHandler(error, { method: 'POST', path: '/x' } as Request, asRes(res), () => {});
        return res;
    };
    it('notFoundHandler returns a JSON 404', () => {
        const res = mockRes();
        notFoundHandler({} as Request, asRes(res), () => {});
        assert.equal(res.statusCode, 404);
        assert.equal(res.body.code, 'NOT_FOUND');
    });
    it('maps HttpError to its status and body', () => {
        const res = handle(conflict('taken'));
        assert.equal(res.statusCode, 409);
        assert.equal(res.body.message, 'taken');
    });
    it('includes field errors for validation failures', () => {
        const res = handle(validationFailed({ name: 'must not be blank' }));
        assert.equal(res.statusCode, 400);
        assert.equal(res.body.fieldErrors.name, 'must not be blank');
    });
    it('maps malformed and oversized JSON', () => {
        assert.equal(handle(Object.assign(new Error('x'), { type: 'entity.parse.failed' })).statusCode, 400);
        assert.equal(handle(Object.assign(new Error('x'), { type: 'entity.too.large' })).statusCode, 413);
    });
    it('hides details of unexpected errors behind a 500', () => {
        const res = handle(new Error('secret db detail'));
        assert.equal(res.statusCode, 500);
        assert.doesNotMatch(JSON.stringify(res.body), /secret db detail/);
    });
    it('is an HttpError subclass check', () => {
        assert.ok(conflict('x') instanceof HttpError);
    });
});
