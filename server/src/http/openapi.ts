import { z } from '@hono/zod-openapi';
import { ApiErrorSchema } from '@pairbasket/shared';

/** The API's error answer: `{ error: { code, message, details? } }`. */
export const jsonError = (code: string, message: string, details?: Record<string, unknown>) => ({
  error: {
    code,
    message,
    ...(details ? { details } : {}),
  },
});

/** An error answer in a route's OpenAPI description. */
export const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: ApiErrorSchema } },
});

/** A JSON answer in a route's OpenAPI description. */
export const jsonResponse = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { 'application/json': { schema } },
});

/** A JSON request body in a route's OpenAPI description. */
export const jsonBody = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });

/** The `{ id }` path parameter most routes take. */
export const IdParams = z.object({ id: z.string() });

/** `{ ok: true }`, what a route answers when there's nothing else to say. */
export const OkSchema = z.object({ ok: z.literal(true) });
