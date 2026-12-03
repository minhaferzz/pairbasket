import { createRoute, z } from '@hono/zod-openapi';
import { Scalar } from '@scalar/hono-api-reference';
import { type App, type RouteContext } from './context.js';

/** The health check and the API document, both open to anyone. */
export function registerSystemRoutes(app: App, ctx: RouteContext): void {
  const { config, sqlite } = ctx;

  // Healthcheck (unauthenticated)
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/health',
      tags: ['System'],
      security: [],
      summary: 'Health check',
      responses: {
        200: {
          description: 'Service is healthy',
          content: {
            'application/json': {
              schema: z.object({
                status: z.literal('ok'),
                version: z.string(),
                timestamp: z.string(),
              }),
            },
          },
        },
      },
    }),
    (c) => {
      sqlite.prepare('SELECT 1').get();
      return c.json(
        {
          status: 'ok' as const,
          version: config.appVersion,
          timestamp: new Date().toISOString(),
        },
        200
      );
    }
  );

  // OpenAPI 3.1 Spec & Scalar API Reference (unauthenticated for tooling/docs)
  app.doc31('/api/v1/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'PairBasket API',
      version: config.appVersion,
      description:
        'Self-hosted store for Matter, HomeKit and Z-Wave pairing codes. Used by the PairBasket web app and the iPhone and Android app.',
    },
    servers: [{ url: '/', description: 'Current PairBasket instance' }],
    // Every /api/v1 route needs the key (or a session cookie) unless AUTH_MODE=none; the
    // few public routes override this with `security: []`.
    security: [{ BearerAuth: [] }],
  });

  app.get(
    '/api/docs',
    Scalar({
      url: '/api/v1/openapi.json',
      pageTitle: 'PairBasket API Docs',
    })
  );
}
