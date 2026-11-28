import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import type { Response } from 'express';
import { PayLinkHub } from '../../src/services/pay-link-stream.service';
import { HttpError, notFound } from '../../src/utils/errors';

function fakeRes() {
    const res: any = new EventEmitter();
    res.chunks = [] as string[];
    res.ended = false;
    res.status = () => res;
    res.set = () => res;
    res.write = (text: string) => { res.chunks.push(text); return true; };
    res.end = () => { res.ended = true; res.emit('close'); };
    return res as Response & { chunks: string[]; ended: boolean };
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('PayLinkHub', () => {
    it('sends the current state on connect', async () => {
        const hub = new PayLinkHub(async () => ({ a: 1 }), { pollMs: 10_000 });
        const res = fakeRes();
        await hub.subscribe('code1234', '1.1.1.1', res);
        assert.match(res.chunks[0], /event: payment\ndata: {"a":1}/);
        res.end();
    });

    it('pushes an update only when the state changed, to everyone watching', async () => {
        let state = 1;
        const hub = new PayLinkHub(async () => ({ state }), { pollMs: 10_000 });
        const a = fakeRes();
        const b = fakeRes();
        await hub.subscribe('code1234', '1.1.1.1', a);
        await hub.subscribe('code1234', '2.2.2.2', b);
        hub.poke('code1234');
        await sleep(20);
        assert.equal(a.chunks.length, 1, 'unchanged state sends nothing');
        state = 2;
        hub.poke('code1234');
        await sleep(20);
        assert.match(a.chunks.at(-1)!, /"state":2/);
        assert.match(b.chunks.at(-1)!, /"state":2/);
        a.end();
        b.end();
    });

    it('stops watching when the last viewer leaves', async () => {
        const hub = new PayLinkHub(async () => ({}), { pollMs: 10_000 });
        const res = fakeRes();
        await hub.subscribe('code1234', '1.1.1.1', res);
        assert.equal(hub.streams, 1);
        res.end();
        assert.equal(hub.streams, 0);
    });

    it('sends "gone" and closes when the link expires', async () => {
        let exists = true;
        const hub = new PayLinkHub(async () => { if (!exists) throw notFound('gone'); return {}; }, { pollMs: 10_000 });
        const res = fakeRes();
        await hub.subscribe('code1234', '1.1.1.1', res);
        exists = false;
        hub.poke('code1234');
        await sleep(20);
        assert.ok(res.chunks.some((c) => c.includes('event: gone')));
        assert.equal(res.ended, true);
    });

    it('rejects a missing link before streaming', async () => {
        const hub = new PayLinkHub(async () => { throw notFound('nope'); });
        await assert.rejects(hub.subscribe('code1234', '1.1.1.1', fakeRes()), HttpError);
    });

    it('limits streams per address and in total', async () => {
        const hub = new PayLinkHub(async () => ({}), { pollMs: 10_000, maxPerIp: 2, maxTotal: 3 });
        const open: ReturnType<typeof fakeRes>[] = [];
        for (const ip of ['1.1.1.1', '1.1.1.1', '2.2.2.2']) {
            const res = fakeRes();
            await hub.subscribe('code1234', ip, res);
            open.push(res);
        }
        await assert.rejects(hub.subscribe('code1234', '1.1.1.1', fakeRes()), (e: HttpError) => e.status === 429);
        await assert.rejects(hub.subscribe('code1234', '3.3.3.3', fakeRes()), (e: HttpError) => e.status === 429);
        open.forEach((res) => res.end());
    });
});
