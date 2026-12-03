import type { APIRoute } from 'astro';

export const prerender = false;

function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/';
  return value;
}

/** The login worker sets the shared cookie; the editor just returns home. */
export const GET: APIRoute = ({ redirect, url }) =>
  redirect(safeReturnTo(url.searchParams.get('returnTo')));
