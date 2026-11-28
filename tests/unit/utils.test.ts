import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { toAmountText, toJsonNumber } from '../../src/utils/money';
import { checkUpiId } from '../../src/utils/upi';
import { parseDuration } from '../../src/config';

describe('money', () => {
    it('formats amounts with two decimals', () => {
        assert.equal(toAmountText('5'), '5.00');
        assert.equal(toAmountText('1.5'), '1.50');
    });
    it('converts NUMERIC strings to JSON numbers', () => {
        assert.equal(toJsonNumber('12.30'), 12.3);
    });
});

describe('parseDuration', () => {
    it('parses ISO-8601 durations', () => {
        assert.equal(parseDuration('PT5S'), 5_000);
        assert.equal(parseDuration('PT15M'), 900_000);
        assert.equal(parseDuration('PT1H'), 3_600_000);
        assert.equal(parseDuration('P30D'), 30 * 86_400_000);
    });
    it('rejects invalid durations', () => {
        assert.throws(() => parseDuration('soon'));
        assert.throws(() => parseDuration('P'));
    });
});

describe('checkUpiId', () => {
    it('accepts and normalises a valid UPI ID', () => {
        const result = checkUpiId('  Rahul.S@OKSBI ');
        assert.equal(result.valid, true);
        assert.equal(result.upiId, 'rahul.s@oksbi');
        assert.equal(result.unknownHandle, false);
    });
    it('flags unknown handles without rejecting', () => {
        const result = checkUpiId('someone@newbank');
        assert.equal(result.valid, true);
        assert.equal(result.unknownHandle, true);
    });
    it('rejects malformed IDs', () => {
        for (const bad of ['', 'no-at-sign', 'a@ybl', 'two@@ybl', 'me@gmail.com', 'has space@ybl', '-abc@ybl']) {
            assert.equal(checkUpiId(bad).valid, false, bad);
        }
    });
});
