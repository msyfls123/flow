// Astro requires the middleware entry at `src/middleware.ts`. The
// implementation lives under `src/server/` with the rest of the Worker code.
export { onRequest } from './server/middleware';
