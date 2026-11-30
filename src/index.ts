import { handle } from '@astrojs/cloudflare/handler'

const entry: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    return handle(request, env, ctx)
  }
}

export default entry
