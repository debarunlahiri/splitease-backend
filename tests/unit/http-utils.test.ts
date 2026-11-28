import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request } from 'express';
import { HttpError, badRequest, conflict, forbidden, notFound, tooManyRequests, validationFailed } from '../../src/utils/errors';
import { currentUser, isUuid, pageRequest, pageResponse, uuidParam } from '../../src/utils/http';
import { generateToken, sha256Hex } from '../../src/utils/tokens';

const req = (parts: object) => parts as unknown as Request;

describe('errors', () => {
    it('map to the right status and code', () => {
        assert.deepEqual([badRequest('x').status, badRequest('x').code], [400, 'INVALID_REQUEST']);
        assert.equal(forbidden('x').status, 403);
        assert.equal(notFound('x').status, 404);
        assert.equal(conflict('x').status, 409);
        assert.equal(tooManyRequests('x').status, 429);
        assert.equal(validationFailed({ a: 'b' }).fieldErrors.a, 'b');
        assert.ok(notFound('x') instanceof HttpError);
    });
});

describe('http helpers', () => {
    it('isUuid', () => {
        assert.equal(isUuid('123e4567-e89b-42d3-a456-426614174000'), true);
        assert.equal(isUuid('123E4567-E89B-42D3-A456-426614174000'), true);
        assert.equal(isUuid('nope'), false);
        assert.equal(isUuid(undefined), false);
    });
    it('uuidParam lower-cases and validates', () => {
        const id = '123E4567-E89B-42D3-A456-426614174000';
        assert.equal(uuidParam(req({ params: { id } }), 'id'), id.toLowerCase());
        assert.throws(() => uuidParam(req({ params: { id: 'x' } }), 'id'), HttpError);
    });
    it('currentUser requires an authenticated user', () => {
        assert.throws(() => currentUser(req({})), HttpError);
        const user = { id: 'u', email: 'e' };
        assert.equal(currentUser(req({ user })), user);
    });
    it('pageRequest defaults and validates', () => {
        assert.deepEqual(pageRequest(req({ query: {} })), { page: 0, size: 20, offset: 0 });
        assert.deepEqual(pageRequest(req({ query: { page: '2', size: '10' } })), { page: 2, size: 10, offset: 20 });
        for (const query of [{ page: '-1' }, { size: '0' }, { size: '101' }, { page: 'x' }, { size: '1.5' }]) {
            assert.throws(() => pageRequest(req({ query })), HttpError, JSON.stringify(query));
        }
    });
    it('pageResponse computes total pages', () => {
        const page = { page: 0, size: 10, offset: 0 };
        assert.equal(pageResponse([], page, 25).totalPages, 3);
        assert.equal(pageResponse([], page, 0).totalPages, 0);
    });
});

describe('tokens', () => {
    it('generateToken is a unique 43 character URL-safe string', () => {
        const a = generateToken();
        assert.match(a, /^[A-Za-z0-9_-]{43}$/);
        assert.notEqual(a, generateToken());
    });
    it('sha256Hex is deterministic and hex encoded', () => {
        assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    });
});
