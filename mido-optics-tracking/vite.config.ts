import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import 'dotenv/config';
import {
  authorizeTrackingSyncRequest,
  getTrackingHealthStatus,
  removeTrackingOrder,
  syncTrackingOrders,
  verifyTrackingOrder,
} from './server/trackingService.js';

function localTrackingApiPlugin(): Plugin {
  return {
    name: 'mido-tracking-local-api',
    configureServer(server) {
      server.middlewares.use('/api/track/health', (req, res, next) => {
        if (req.method !== 'GET') return next();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(getTrackingHealthStatus()));
      });

      server.middlewares.use('/api/track/verify', (req, res, next) => {
        if (req.method !== 'POST') return next();
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer | string) => {
          chunks.push(typeof c === 'string' ? Buffer.from(c, 'utf8') : c);
        });
        req.on('end', async () => {
          try {
            const raw = Buffer.concat(chunks).toString('utf8');
            const body = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
            const result = await verifyTrackingOrder({
              trackingCode: body.trackingCode,
              pin: body.pin,
              clientIp: req.socket.remoteAddress || '127.0.0.1',
            });
            res.statusCode = result.httpStatus;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            if (!result.body.ok && 'retryAfterSeconds' in result.body && result.body.retryAfterSeconds) {
              res.setHeader('Retry-After', String(result.body.retryAfterSeconds));
            }
            res.end(JSON.stringify(result.body));
          } catch {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'Invalid JSON request body' }));
          }
        });
      });

      server.middlewares.use('/api/track/sync', (req, res, next) => {
        if (req.method === 'OPTIONS') {
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
          res.setHeader(
            'Access-Control-Allow-Headers',
            'Content-Type, Authorization, x-mido-sync-secret'
          );
          res.statusCode = 204;
          res.end();
          return;
        }
        if (req.method !== 'POST' && req.method !== 'DELETE') return next();
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer | string) => {
          chunks.push(typeof c === 'string' ? Buffer.from(c, 'utf8') : c);
        });
        req.on('end', async () => {
          try {
            const authCheck = await authorizeTrackingSyncRequest({
              syncSecretHeader:
                typeof req.headers['x-mido-sync-secret'] === 'string'
                  ? req.headers['x-mido-sync-secret']
                  : undefined,
              authorizationHeader:
                typeof req.headers.authorization === 'string'
                  ? req.headers.authorization
                  : undefined,
              allowDevFallback: process.env.NODE_ENV !== 'production',
            });
            if (!authCheck.authorized) {
              res.statusCode = 401;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: false, error: 'Unauthorized tracking sync request' }));
              return;
            }
            const raw = Buffer.concat(chunks).toString('utf8');
            const body = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
            const result =
              req.method === 'DELETE' || body.action === 'delete'
                ? await removeTrackingOrder(body.trackingCode ?? body.orderNumber)
                : await syncTrackingOrders(
                    Array.isArray(body.orders)
                      ? body.orders
                      : 'order' in body && body.order
                        ? [body.order]
                        : [body]
                  );
            res.statusCode = result.httpStatus;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(JSON.stringify(result.body));
          } catch {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'Invalid JSON request body' }));
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localTrackingApiPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
