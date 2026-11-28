import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import { db } from '../database';
import { HttpError } from '../utils/errors';
import { logger } from '../utils/logger';
import { readPayLink } from './pay-link.service';

/**
 * Live updates for a pay link (Server-Sent Events). Everyone watching the same link shares ONE
 * watcher that re-reads the link every few seconds and pushes it only when it changed, so the cost
 * does not grow with the number of viewers. A payment action calls poke() to push immediately.
 */

interface Options {
    pollMs: number;
    heartbeatMs: number;
    maxStreamMs: number;
    maxPerCode: number;
    maxPerIp: number;
    maxTotal: number;
}

const DEFAULTS: Options = {
    pollMs: 2_000,
    heartbeatMs: 20_000,
    maxStreamMs: 5 * 60_000,
    maxPerCode: 50,
    maxPerIp: 10,
    maxTotal: 2_000,
};

type Reader = (code: string) => Promise<unknown>;

interface Subscriber {
    res: Response;
    ip: string;
}

interface Watcher {
    subscribers: Set<Subscriber>;
    timer: NodeJS.Timeout;
    last: string;
    busy: boolean;
}

export class PayLinkHub {
    private watchers = new Map<string, Watcher>();
    private perIp = new Map<string, number>();
    private total = 0;
    private options: Options;

    constructor(private read: Reader, options: Partial<Options> = {}) {
        this.options = { ...DEFAULTS, ...options };
    }

    /** Opens a stream for `code`. Throws HttpError when the link is missing or limits are hit. */
    async subscribe(code: string, ip: string, res: Response): Promise<void> {
        const o = this.options;
        if (this.total >= o.maxTotal || (this.perIp.get(ip) ?? 0) >= o.maxPerIp) throw tooMany();
        if ((this.watchers.get(code)?.subscribers.size ?? 0) >= o.maxPerCode) throw tooMany();

        // Reading first means a missing or expired link is an ordinary 404, before any stream starts.
        const initial = JSON.stringify(await this.read(code));

        res.status(200);
        res.set({
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            // Tells nginx not to buffer this response.
            'X-Accel-Buffering': 'no',
        });
        res.write(`retry: 1000\nevent: payment\ndata: ${initial}\n\n`);

        const subscriber: Subscriber = { res, ip };
        let watcher = this.watchers.get(code);
        if (!watcher) {
            watcher = {
                subscribers: new Set(),
                last: initial,
                busy: false,
                timer: setInterval(() => void this.check(code), o.pollMs),
            };
            watcher.timer.unref();
            this.watchers.set(code, watcher);
        }
        watcher.subscribers.add(subscriber);
        this.total++;
        this.perIp.set(ip, (this.perIp.get(ip) ?? 0) + 1);

        const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), o.heartbeatMs);
        // Bounded lifetime: the browser reconnects by itself, so a forgotten tab cannot hold a stream forever.
        const expiry = setTimeout(() => res.end(), o.maxStreamMs);
        heartbeat.unref();
        expiry.unref();

        res.on('close', () => {
            clearInterval(heartbeat);
            clearTimeout(expiry);
            this.remove(code, subscriber);
        });
    }

    /** Pushes the latest state now (call after a payment action instead of waiting for the next poll). */
    poke(code: string): void {
        if (this.watchers.has(code)) void this.check(code);
    }

    get streams(): number {
        return this.total;
    }

    private remove(code: string, subscriber: Subscriber): void {
        const watcher = this.watchers.get(code);
        if (!watcher || !watcher.subscribers.delete(subscriber)) return;
        this.total--;
        const remaining = (this.perIp.get(subscriber.ip) ?? 1) - 1;
        if (remaining <= 0) this.perIp.delete(subscriber.ip);
        else this.perIp.set(subscriber.ip, remaining);
        if (watcher.subscribers.size === 0) {
            clearInterval(watcher.timer);
            this.watchers.delete(code);
        }
    }

    private async check(code: string): Promise<void> {
        const watcher = this.watchers.get(code);
        if (!watcher || watcher.busy) return;
        watcher.busy = true;
        try {
            const next = JSON.stringify(await this.read(code));
            if (next !== watcher.last) {
                watcher.last = next;
                this.broadcast(watcher, `event: payment\ndata: ${next}\n\n`);
            }
        } catch (error) {
            if (error instanceof HttpError && error.status === 404) {
                // The link expired or was removed.
                this.broadcast(watcher, 'event: gone\ndata: {}\n\n');
                for (const subscriber of [...watcher.subscribers]) subscriber.res.end();
            } else {
                logger.warn(`Pay link stream check failed: ${(error as Error).message}`);
            }
        } finally {
            watcher.busy = false;
        }
    }

    private broadcast(watcher: Watcher, text: string): void {
        for (const subscriber of watcher.subscribers) subscriber.res.write(text);
    }
}

function tooMany(): HttpError {
    return new HttpError(429, 'TOO_MANY_REQUESTS', 'Too many open live connections. Please try again shortly.');
}

export const payLinkHub = new PayLinkHub((code) => readPayLink(db, code));

// Silence "possible EventEmitter memory leak" for many response close listeners (one per stream).
EventEmitter.defaultMaxListeners = Math.max(EventEmitter.defaultMaxListeners, 20);
