import express from 'express';
import { authenticate } from './middlewares/authenticate';
import { cors } from './middlewares/cors';
import { authRateLimit, globalRateLimit } from './middlewares/rate-limit';
import { securityHeaders } from './middlewares/security-headers';
import { errorHandler, notFoundHandler } from './middlewares/error-handler';
import { requestLog } from './middlewares/request-log';
import { routes } from './routes';

export function createApp(): express.Express {
    const app = express();
    app.disable('x-powered-by');
    // nginx on this machine terminates TLS and sets X-Forwarded-For / -Proto: trust only that hop,
    // so req.ip is the real client and clients cannot forge it.
    app.set('trust proxy', 'loopback');

    app.use(requestLog);
    app.use(securityHeaders);
    app.use(globalRateLimit);
    app.use('/api/v1/auth', authRateLimit);
    app.use('/api/v1/admin/auth', authRateLimit);
    app.use(cors);
    app.use(express.json({ limit: '1mb' }));
    app.use(authenticate);

    app.use(routes);

    app.use(notFoundHandler);
    app.use(errorHandler);
    return app;
}
