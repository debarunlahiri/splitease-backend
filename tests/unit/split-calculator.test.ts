import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Decimal from 'decimal.js';
import { calculateSplit } from '../../src/utils/split-calculator';
import { HttpError } from '../../src/utils/errors';

const d = (value: string | number) => new Decimal(value);
const users = (n: number) => Array.from({ length: n }, (_, i) => ({ userId: `u${i + 1}` }));
const sum = (shares: { amount: Decimal }[]) => shares.reduce((a, s) => a.plus(s.amount), d(0));

describe('calculateSplit', () => {
    it('splits EQUAL evenly', () => {
        const shares = calculateSplit(d(90), 'EQUAL', users(3));
        assert.deepEqual(shares.map((s) => s.amount.toString()), ['30', '30', '30']);
    });

    it('gives the EQUAL rounding remainder to the first participant', () => {
        const shares = calculateSplit(d(100), 'EQUAL', users(3));
        assert.deepEqual(shares.map((s) => s.amount.toFixed(2)), ['33.34', '33.33', '33.33']);
        assert.ok(sum(shares).equals(100));
    });

    it('accepts EXACT shares that add up', () => {
        const shares = calculateSplit(d(50), 'EXACT', [
            { userId: 'a', value: d(20) },
            { userId: 'b', value: d('30') },
        ]);
        assert.deepEqual(shares.map((s) => s.amount.toString()), ['20', '30']);
    });

    it('rejects EXACT shares that do not add up', () => {
        assert.throws(
            () => calculateSplit(d(50), 'EXACT', [{ userId: 'a', value: d(20) }, { userId: 'b', value: d(20) }]),
            HttpError,
        );
    });

    it('rejects EXACT shares with more than 2 decimals', () => {
        assert.throws(
            () => calculateSplit(d(1), 'EXACT', [{ userId: 'a', value: d('0.333') }, { userId: 'b', value: d('0.667') }]),
            HttpError,
        );
    });

    it('splits by PERCENTAGE and always sums to the total', () => {
        const shares = calculateSplit(d('100.01'), 'PERCENTAGE', [
            { userId: 'a', value: d(33.33) },
            { userId: 'b', value: d(33.33) },
            { userId: 'c', value: d(33.34) },
        ]);
        assert.ok(sum(shares).equals('100.01'));
    });

    it('rejects PERCENTAGE not adding up to 100', () => {
        assert.throws(
            () => calculateSplit(d(10), 'PERCENTAGE', [{ userId: 'a', value: d(50) }, { userId: 'b', value: d(40) }]),
            HttpError,
        );
    });

    it('splits by SHARES proportionally', () => {
        const shares = calculateSplit(d(100), 'SHARES', [
            { userId: 'a', value: d(1) },
            { userId: 'b', value: d(3) },
        ]);
        assert.deepEqual(shares.map((s) => s.amount.toString()), ['25', '75']);
    });

    it('charges nothing to someone with 0 shares', () => {
        const shares = calculateSplit(d(10), 'SHARES', [
            { userId: 'a', value: d(1) },
            { userId: 'b', value: d(0) },
        ]);
        assert.deepEqual(shares.map((s) => s.amount.toString()), ['10', '0']);
    });

    it('rejects duplicate users and missing values', () => {
        assert.throws(() => calculateSplit(d(10), 'EQUAL', [{ userId: 'a' }, { userId: 'a' }]), HttpError);
        assert.throws(() => calculateSplit(d(10), 'EXACT', [{ userId: 'a' }]), HttpError);
    });
});
