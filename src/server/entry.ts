import { handle } from '@astrojs/cloudflare/handler';
import { FlowDO } from './FlowDO';
import { RunDO } from './RunDO';

const entry: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    return handle(request, env, ctx);
  },
};

export { FlowDO, RunDO };
export default entry;
