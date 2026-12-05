import type { ActionDefinition } from './types';

/**
 * Project-specific actions. Add definitions here to make them available in the
 * Inspector and in Demo mode. To run one in Cloud mode, add a matching factory
 * in `src/server/customActions.ts`.
 *
 * Example:
 *
 *   {
 *     type: 'my.echo',
 *     label: 'Echo',
 *     category: 'data',
 *     availability: 'both',
 *     schema: z.object({ text: z.string().default('') }),
 *     fields: [{ key: 'text', label: 'Text', type: 'text' }],
 *     async execute({ config }) {
 *       return { value: config.text };
 *     },
 *   }
 */
export const customActions: ActionDefinition<any>[] = [];
