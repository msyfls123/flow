import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getSessionCookie, revokeSession } from '@/server/auth';
import { json } from '@/server/http';

export const prerender = false;

export const POST: APIRoute = async ({ cookies, request }) => {
  await revokeSession(request, env);

  const cookie = getSessionCookie(env);
  cookies.delete(cookie.name, { path: cookie.path });
  if (cookie.domain) {
    cookies.delete(cookie.name, { path: cookie.path, domain: cookie.domain });
  }

  return json({ ok: true });
};
