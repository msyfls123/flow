import {
  createAuth,
  resolveSessionCookie,
  type Auth,
  type ResolvedSessionCookie,
} from '@ebichu-cc/auth';
import {
  createD1SessionRepository,
  createD1UserRepository,
} from '@ebichu-cc/auth/d1';

export interface FlowUser {
  id: string;
  email: string;
}

interface AuthEnv extends Env {
  /** Optional cookie-name override for unusual local setups. */
  AUTH_COOKIE_NAME?: string;
  /** Optional prod domain override; an empty string makes the cookie host-only. */
  AUTH_COOKIE_DOMAIN?: string;
  /** Login worker address, defaults to http://localhost:4321/login in dev and https://login.ebichu.cc/login in production. */
  LOGIN_URL?: string;
}

export function createAuthService(env: Env): Auth {
  return createAuth({
    users: createD1UserRepository(env.AUTH_DB),
    sessions: createD1SessionRepository(env.AUTH_DB),
  });
}

/**
 * `astro dev` uses a host-only `ebichu_session` cookie so every localhost port
 * shares the same login session; production uses the `__Secure-` cookie scoped
 * to `ebichu.cc`. Keep this in sync with the login worker.
 */
export function getSessionCookie(env: Env): ResolvedSessionCookie {
  const overrides = env as AuthEnv;
  const domain = overrides.AUTH_COOKIE_DOMAIN;
  const resolved = resolveSessionCookie({
    dev: import.meta.env.DEV,
    ...(domain === undefined ? {} : { domain }),
  });
  return overrides.AUTH_COOKIE_NAME
    ? { ...resolved, name: overrides.AUTH_COOKIE_NAME }
    : resolved;
}

export function sessionCookieName(env: Env): string {
  return getSessionCookie(env).name;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    return decodeURIComponent(part.slice(separator + 1).trim()) || null;
  }
  return null;
}

export async function getSessionUser(
  request: Request,
  env: Env,
): Promise<FlowUser | null> {
  const token = readCookie(request, sessionCookieName(env));
  if (!token) return null;

  try {
    const verified = await createAuthService(env).verify(token);
    if (!verified) return null;
    return { id: verified.user.id, email: verified.user.email };
  } catch (error) {
    console.error('flow: session verification failed', error);
    return null;
  }
}

export async function revokeSession(
  request: Request,
  env: Env,
): Promise<void> {
  const token = readCookie(request, sessionCookieName(env));
  if (!token) return;
  try {
    await createAuthService(env).logout(token);
  } catch (error) {
    console.error('flow: session revocation failed', error);
  }
}

function loginPageUrl(env: Env): string {
  const configured = (env as AuthEnv).LOGIN_URL;
  if (!configured) {
    return import.meta.env.DEV
      ? 'http://localhost:4321/login'
      : 'https://login.ebichu.cc/login';
  }
  try {
    const url = new URL(configured);
    if (url.pathname === '/' || url.pathname === '') {
      url.pathname = '/login';
    }
    return url.toString().replace(/\/$/, '');
  } catch {
    return configured.replace(/\/$/, '');
  }
}

export function loginUrl(
  env: Env,
  returnTo: string,
  requestOrigin?: string,
): string {
  const loginPage = loginPageUrl(env);

  // The login worker only accepts absolute allow-listed origins (or any
  // localhost origin under `astro dev`), so build an absolute return target.
  let target = returnTo;
  if (requestOrigin) {
    try {
      target = new URL(returnTo, requestOrigin).toString();
    } catch {
      target = returnTo;
    }
  }

  const separator = loginPage.includes('?') ? '&' : '?';
  return `${loginPage}${separator}return_to=${encodeURIComponent(target)}`;
}
