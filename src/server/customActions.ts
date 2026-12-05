import type { CloudActionFactory } from './runActions';

/**
 * Cloud implementations for project-specific actions.
 *
 * Add an entry here when a custom action should run in Cloud mode. The key must
 * match the action `type` registered in `src/common/actions/custom.ts`.
 *
 * Example:
 *
 *   'my.echo': ({ definition, env }) => ({
 *     ...definition,
 *     async execute(context) {
 *       return { value: context.config.text };
 *     },
 *   }),
 */
export const customCloudActions: Record<string, CloudActionFactory> = {};
