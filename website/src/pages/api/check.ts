// GET /api/check?url=example.com, in development (astro dev). In production
// the same handler runs in server/api.mjs, behind Caddy. See lib/checker.mjs.
import type { APIRoute } from 'astro';
import { runCheck, visitor } from '../../lib/checker.mjs';

export const prerender = false;

export const GET: APIRoute = async ({ url, request, clientAddress }) => {
  const result = await runCheck(url.searchParams.get('url') ?? '', visitor(request.headers.get('x-forwarded-for'), clientAddress));
  return new Response(result.body, { status: result.status, headers: result.headers });
};
