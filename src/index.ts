import { handle } from '@astrojs/cloudflare/handler'
import { FlowDurable } from '@/server/FlowDurable'

const entry: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    return handle(request, env, ctx)
  }
}

export { FlowDurable }
export default entry
