import { handle } from '@astrojs/cloudflare/handler';
import { FlowDO } from '@/server/FlowDO';

const entry: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    return handle(request, env, ctx);
  },
};

export { FlowDO };
export default entry;
