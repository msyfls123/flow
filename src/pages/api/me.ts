import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { resolveEmailRouting } from '@/server/runActions';
import { apiError, currentUser, json } from '@/server/http';

export const prerender = false;

export const GET: APIRoute = ({ locals }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');
  const routing = resolveEmailRouting(env);
  return json({
    user,
    email: {
      from: routing.from,
      allowedRecipients: routing.allowedRecipients,
    },
  });
};
