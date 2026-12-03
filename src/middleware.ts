import { env } from 'cloudflare:workers';
import { defineMiddleware } from 'astro:middleware';
import { getSessionUser } from '@/server/auth';
import { apiError } from '@/server/http';

function needsAuthentication(pathname: string): boolean {
  return (
    pathname.startsWith('/flow/') ||
    pathname.startsWith('/api/flows') ||
    pathname.startsWith('/api/assets') ||
    pathname.startsWith('/api/runs') ||
    pathname.startsWith('/api/me')
  );
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { locals, request, url } = context;
  const user = await getSessionUser(request, env);
  locals.user = user;

  if (needsAuthentication(url.pathname) && !user) {
    if (url.pathname.startsWith('/api/')) {
      return apiError(401, 'UNAUTHORIZED', '请先登录');
    }
    return context.redirect(
      `/auth/login?returnTo=${encodeURIComponent(url.pathname + url.search)}`,
    );
  }

  return next();
});
