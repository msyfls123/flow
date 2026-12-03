import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { loginUrl } from '@/server/auth';

export const prerender = false;

function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/';
  return value;
}

/**
 * Sends the browser to the shared ebichu login worker, which owns the session
 * cookie, and asks it to come back to this app afterwards.
 */
export const GET: APIRoute = ({ locals, redirect, url }) => {
  const returnTo = safeReturnTo(url.searchParams.get('returnTo'));
  if (locals.user) return redirect(returnTo);
  return redirect(loginUrl(env, returnTo, url.origin));
};
