import { describe, expect, it } from 'vitest';
import { ApiClientError, readApiResponse } from '../src/index.js';

const answer = (status: number, body: string) => new Response(status === 204 ? null : body, { status });

describe('readApiResponse', () => {
  it('reads JSON, and an empty answer as undefined', async () => {
    expect(await readApiResponse(answer(200, '{"ok":true}'))).toEqual({ ok: true });
    expect(await readApiResponse(answer(204, ''))).toBeUndefined();
  });

  it('throws the server’s code, message and details', async () => {
    const body = JSON.stringify({ error: { code: 'DUPLICATE', message: 'Already there', details: { id: 'a' } } });
    const err = await readApiResponse(answer(409, body)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err).toMatchObject({ status: 409, code: 'DUPLICATE', message: 'Already there', details: { id: 'a' } });
  });

  it('a non-API error page still throws, with the status and empty details', async () => {
    const err = await readApiResponse(answer(502, '<html>Bad gateway</html>')).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 502, code: 'HTTP_ERROR', message: 'Request failed (502)', details: {} });
  });
});
