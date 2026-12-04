import { handle } from '@astrojs/cloudflare/handler';
import { FlowDO } from '@/server/FlowDO';
import { RunDO } from '@/server/RunDO';

const entry: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    return handle(request, env, ctx);
  },
};

export { FlowDO, RunDO };
export default entry;
