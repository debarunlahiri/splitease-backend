import type { RequestHandler } from 'express';

/**
 * Response headers that stop browsers from sniffing, framing or caching API responses.
 * The /join landing page is HTML with its own inline script, so the strict CSP applies to /api only.
 */
export const securityHeaders: RequestHandler = (req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.set('Cross-Origin-Resource-Policy', 'same-site');
    // Only tell browsers to insist on HTTPS when this request really came over HTTPS (via nginx).
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (req.path.startsWith('/api/')) {
        res.set('Cache-Control', 'no-store');
        res.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    }
    next();
};
