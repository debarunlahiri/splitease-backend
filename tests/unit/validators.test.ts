import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpError } from '../../src/utils/errors';
import { isoDate, currency, decimal, email, parseBody } from '../../src/validators/common';
import { z } from 'zod';
import { Login, Register, UpdateCountry, UpdatePhone, UpdateUpiId } from '../../src/validators/auth.validator';
import { AddContactMember, CreateGroup, InviteFriends, JoinLink } from '../../src/validators/group.validator';
import { CreateExpense, NudgeUnpaid, RecordSharePayment } from '../../src/validators/expense.validator';
import { CreateSettlement } from '../../src/validators/settlement.validator';

const ID = '123e4567-e89b-42d3-a456-426614174000';
const ID2 = '223e4567-e89b-42d3-a456-426614174001';

function fieldErrors(schema: z.ZodTypeAny, body: unknown): Record<string, string> {
    try {
        parseBody(schema, body);
    } catch (error) {
        assert.ok(error instanceof HttpError);
        assert.equal(error.status, 400);
        assert.equal(error.code, 'VALIDATION_FAILED');
        return error.fieldErrors;
    }
    assert.fail('expected validation to fail');
}

describe('common validators', () => {
    it('parseBody treats a missing body as an empty object', () => {
        assert.deepEqual(parseBody(z.object({}), undefined), {});
    });
    it('parseBody reports nested paths', () => {
        const errors = fieldErrors(z.object({ a: z.array(z.object({ b: z.string() })) }), { a: [{ b: 1 }] });
        assert.ok('a[0].b' in errors);
    });
    it('email accepts valid and rejects invalid', () => {
        assert.equal(email.safeParse('a@b.co').success, true);
        for (const bad of ['', '  ', 'nope', 'a@', 'x'.repeat(320) + '@b.co']) {
            assert.equal(email.safeParse(bad).success, false, bad);
        }
    });
    it('currency is upper-cased and must be 3 letters', () => {
        assert.equal(currency.parse('inr'), 'INR');
        assert.equal(currency.safeParse('IN').success, false);
        assert.equal(currency.safeParse('RUPEE').success, false);
    });
    it('decimal reads numbers and numeric strings exactly', () => {
        assert.equal(decimal.parse('0.10').toString(), '0.1');
        assert.equal(decimal.parse(12.5).toString(), '12.5');
        assert.equal(decimal.safeParse('abc').success, false);
        assert.equal(decimal.safeParse(Number.POSITIVE_INFINITY).success, false);
    });
    it('isoDate accepts real dates only', () => {
        assert.equal(isoDate.safeParse('2024-02-29').success, true);
        for (const bad of ['2023-02-29', '2024-13-01', '24-01-01', '2024-1-1', 'today']) {
            assert.equal(isoDate.safeParse(bad).success, false, bad);
        }
    });
});

describe('auth validators', () => {
    it('Register accepts valid input', () => {
        assert.ok(Register.safeParse({ email: 'a@b.co', displayName: 'Ann', password: 'password1' }).success);
    });
    it('Register rejects short name, short and overlong password', () => {
        const errors = fieldErrors(Register, { email: 'a@b.co', displayName: 'A', password: 'x' });
        assert.ok(errors.displayName && errors.password);
        assert.ok('password' in fieldErrors(Register, { email: 'a@b.co', displayName: 'Ann', password: 'x'.repeat(73) }));
    });
    it('Login requires email and password', () => {
        assert.deepEqual(Object.keys(fieldErrors(Login, {})).sort(), ['email', 'password']);
    });
    it('UpdateCountry normalises and validates', () => {
        assert.equal(UpdateCountry.parse({ country: ' in ' }).country, 'IN');
        assert.equal(UpdateCountry.parse({ country: null }).country, null);
        assert.equal(UpdateCountry.parse({ country: '  ' }).country, null);
        assert.equal(UpdateCountry.safeParse({ country: 'ZZ' }).success, false);
    });
    it('UpdatePhone requires a valid international number', () => {
        assert.equal(UpdatePhone.parse({ phone: '+91 98765 43210' }).phone, '+919876543210');
        assert.equal(UpdatePhone.parse({ phone: null }).phone, null);
        assert.equal(UpdatePhone.safeParse({ phone: '9876543210' }).success, false);
        assert.equal(UpdatePhone.safeParse({ phone: '+1' }).success, false);
    });
    it('UpdateUpiId normalises and rejects invalid IDs', () => {
        assert.equal(UpdateUpiId.parse({ upiId: ' Ann@YBL ' }).upiId, 'ann@ybl');
        assert.equal(UpdateUpiId.parse({ upiId: '' }).upiId, null);
        assert.equal(UpdateUpiId.safeParse({ upiId: 'bad' }).success, false);
    });
});

describe('group validators', () => {
    it('CreateGroup validates name and currency', () => {
        assert.deepEqual(CreateGroup.parse({ name: 'Trip', defaultCurrency: 'usd' }), { name: 'Trip', defaultCurrency: 'USD' });
        assert.ok('name' in fieldErrors(CreateGroup, { name: '   ', defaultCurrency: 'USD' }));
        assert.ok('name' in fieldErrors(CreateGroup, { name: 'x'.repeat(121), defaultCurrency: 'USD' }));
    });
    it('InviteFriends needs 1-20 UUIDs', () => {
        assert.equal(InviteFriends.safeParse({ friendIds: [] }).success, false);
        assert.equal(InviteFriends.safeParse({ friendIds: [ID] }).success, true);
        assert.equal(InviteFriends.safeParse({ friendIds: Array(21).fill(ID) }).success, false);
        assert.equal(InviteFriends.safeParse({ friendIds: ['nope'] }).success, false);
    });
    it('JoinLink needs a 43 character token', () => {
        assert.equal(JoinLink.safeParse({ token: 'a'.repeat(43) }).success, true);
        assert.equal(JoinLink.safeParse({ token: 'short' }).success, false);
    });
    it('AddContactMember needs an email or phone', () => {
        assert.equal(AddContactMember.safeParse({ name: 'Bob' }).success, false);
        assert.equal(AddContactMember.safeParse({ name: 'Bob', phone: '+919876543210' }).success, true);
        assert.equal(AddContactMember.safeParse({ name: 'Bob', email: 'b@b.co' }).success, true);
    });
});

describe('expense validators', () => {
    const valid = {
        groupId: ID,
        paidBy: ID,
        description: 'Dinner',
        amount: 100,
        currency: 'inr',
        expenseDate: '2024-05-01',
        splitType: 'EQUAL',
        shares: [{ userId: ID }, { userId: ID2 }],
    };
    it('CreateExpense accepts a valid expense', () => {
        const parsed = CreateExpense.parse(valid);
        assert.equal(parsed.currency, 'INR');
        assert.equal(parsed.amount.toString(), '100');
    });
    it('accepts an optional spin-the-bottle result and rejects a non-UUID one', () => {
        assert.equal(CreateExpense.safeParse({ ...valid, spinLoserId: ID2 }).success, true);
        assert.equal(CreateExpense.safeParse({ ...valid, spinLoserId: null }).success, true);
        assert.ok('spinLoserId' in fieldErrors(CreateExpense, { ...valid, spinLoserId: 'nope' }));
    });
    it('rejects bad amounts', () => {
        assert.ok('amount' in fieldErrors(CreateExpense, { ...valid, amount: 0 }));
        assert.ok('amount' in fieldErrors(CreateExpense, { ...valid, amount: '1.234' }));
        assert.ok('amount' in fieldErrors(CreateExpense, { ...valid, amount: -5 }));
    });
    it('rejects bad split type, empty shares and bad reminder', () => {
        assert.ok('splitType' in fieldErrors(CreateExpense, { ...valid, splitType: 'HALF' }));
        assert.ok('shares' in fieldErrors(CreateExpense, { ...valid, shares: [] }));
        assert.ok('remindAfterDays' in fieldErrors(CreateExpense, { ...valid, remindAfterDays: 5 }));
        assert.equal(CreateExpense.safeParse({ ...valid, remindAfterDays: 7 }).success, true);
    });
    it('rejects duplicate attachments and negative share values', () => {
        assert.ok('attachmentIds' in fieldErrors(CreateExpense, { ...valid, attachmentIds: [ID, ID] }));
        assert.equal(CreateExpense.safeParse({ ...valid, shares: [{ userId: ID, value: -1 }] }).success, false);
    });
    it('RecordSharePayment amount is optional but must be positive', () => {
        assert.equal(RecordSharePayment.safeParse({ userId: ID }).success, true);
        assert.equal(RecordSharePayment.safeParse({ userId: ID, amount: 0 }).success, false);
    });
    it('NudgeUnpaid needs 1-2 valid channels', () => {
        assert.equal(NudgeUnpaid.safeParse({ channels: ['PUSH'] }).success, true);
        assert.equal(NudgeUnpaid.safeParse({ channels: [] }).success, false);
        assert.equal(NudgeUnpaid.safeParse({ channels: ['SMS'] }).success, false);
    });
});

describe('settlement validator', () => {
    it('validates amount, ids and currency', () => {
        const ok = { groupId: ID, payeeId: ID2, amount: '10.50', currency: 'inr' };
        assert.equal(CreateSettlement.safeParse(ok).success, true);
        assert.equal(CreateSettlement.safeParse({ ...ok, amount: '0.001' }).success, false);
        assert.equal(CreateSettlement.safeParse({ ...ok, payeeId: 'x' }).success, false);
    });
});
