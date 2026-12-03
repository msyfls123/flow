import type { APIRoute } from 'astro';
import { apiError, currentUser, json } from '@/server/http';

export const prerender = false;

export const GET: APIRoute = ({ locals }) => {
  const user = currentUser(locals);
  if (!user) return apiError(401, 'UNAUTHORIZED', '请先登录');
  return json({ user });
};
