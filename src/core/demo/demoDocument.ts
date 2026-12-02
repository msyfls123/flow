import {
  createDefaultDocument,
  DEMO_FLOW_ID,
  type FlowDocument,
  type FlowEdge,
  type FlowNode,
  type FlowNodeData,
  type FlowNodeType,
} from '@/core/model';
import { layoutFlow } from '@/core/layout';

export interface CreateDemoDocumentOptions {
  id?: string;
  version?: number;
  now?: number;
  title?: string;
}

function node(
  id: string,
  type: FlowNodeType,
  label: string,
  data: Partial<FlowNodeData> = {},
  parentId?: string,
): FlowNode {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    parentId,
    data: { label, ...data },
  };
}

function edge(
  id: string,
  source: string,
  target: string,
  sourceHandle = 'out',
  condition?: string,
  priority = 0,
): FlowEdge {
  return {
    id,
    source,
    target,
    sourceHandle,
    targetHandle: 'in',
    type: 'custom',
    ...(condition
      ? { data: { condition, priority } }
      : priority
        ? { data: { priority } }
        : {}),
  };
}

/**
 * A runnable showcase of every feature implemented so far:
 * variables, instant/invoke tasks, subflow, fork + AND join, XOR routing,
 * OR join, NOT, conditions, demo actions and terminal outcomes.
 */
export function createDemoDocument(
  options: CreateDemoDocumentOptions = {},
): FlowDocument {
  const {
    id = DEMO_FLOW_ID,
    version = 0,
    now = Date.now(),
    title = 'flow 功能演示',
  } = options;

  const base = createDefaultDocument({ id, version, title, now });

  const nodes: FlowNode[] = [
    node('start', 'start', '开始', {}, undefined),
    node(
      'prepare',
      'task',
      '准备主题',
      {
        description: '模板动作：把变量拼成议程。',
        execution: {
          kind: 'instant',
          steps: [
            {
              id: 'agenda',
              type: 'data.template',
              config: { template: '{{ vars.topic }} · 自动生成议程' },
              assignTo: 'agenda',
            },
          ],
        },
      },
    ),
    node(
      'fork-prep',
      'task',
      '并行准备',
      {
        description:
          '两条无条件出边 = fork。左边调用 Demo 大模型，右边写入素材。',
        execution: { kind: 'instant', steps: [] },
      },
    ),
    node(
      'draft',
      'task',
      '生成草稿',
      {
        description: 'invoke 动作：Demo 大模型返回 { text, model }。',
        execution: {
          kind: 'invoke',
          invoke: {
            id: 'draft',
            type: 'ai.complete',
            config: { prompt: '为 {{ vars.topic }} 起草提纲' },
            assignTo: 'draft',
          },
        },
      },
    ),
    node(
      'materials',
      'task',
      '收集素材',
      {
        description: '即时动作：写入 vars.materials。',
        execution: {
          kind: 'instant',
          steps: [
            {
              id: 'collect',
              type: 'data.set',
              config: { value: ['用户访谈', '数据看板'] },
              assignTo: 'materials',
            },
          ],
        },
      },
    ),
    node(
      'join-prep',
      'logic-and',
      'AND 汇合',
      {
        description:
          '多入边 = join。AND 会等“生成草稿”和“收集素材”都完成后继续。',
        gate: { operands: [] },
      },
    ),
    node(
      'check',
      'logic-xor',
      '评分分流',
      {
        description: 'XOR 按条件优先级选择一条分支，out:else 兜底。',
        gate: {
          operands: [],
          branches: [
            { key: 'pass', label: '高分' },
            { key: 'revise', label: '待修订' },
          ],
        },
      },
    ),
    node(
      'publish',
      'task',
      '发布',
      {
        description: 'XOR 高分分支。',
        execution: {
          kind: 'instant',
          steps: [
            {
              id: 'publish',
              type: 'data.set',
              config: { value: true },
              assignTo: 'published',
            },
          ],
        },
      },
    ),
    node(
      'revise',
      'task',
      '修订',
      {
        description: 'XOR 中等分支。',
        execution: {
          kind: 'instant',
          steps: [
            {
              id: 'revise',
              type: 'data.set',
              config: { value: true },
              assignTo: 'revised',
            },
          ],
        },
      },
    ),
    node(
      'review',
      'subflow',
      '人工复核子流程',
      {
        description:
          '子流程编译为 XState 复合状态；内部 start → 复核任务 → end。',
      },
    ),
    node('review-start', 'start', '开始', {}, 'review'),
    node(
      'review-task',
      'task',
      '复核任务',
      {
        description: '子流程内部任务，结束后触发 subflow.onDone。',
        execution: {
          kind: 'instant',
          steps: [
            {
              id: 'review',
              type: 'data.set',
              config: { value: true },
              assignTo: 'reviewed',
            },
          ],
        },
      },
      'review',
    ),
    node('review-end', 'end', '结束', {
      execution: { kind: 'final', outcome: 'success' },
    }, 'review'),
    node(
      'finalize',
      'task',
      '汇总结果',
      {
        description: '三条上游路径的 merge 点；入边没有数量限制。',
        execution: {
          kind: 'instant',
          steps: [
            {
              id: 'finalize',
              type: 'data.set',
              config: { value: true },
              assignTo: 'finalized',
            },
          ],
        },
      },
    ),
    node(
      'fork-notify',
      'task',
      '通知分发',
      {
        description:
          '另一个 fork：邮件通知 + 站内通知，汇合到 OR join。',
        execution: { kind: 'instant', steps: [] },
      },
    ),
    node(
      'notify-email',
      'task',
      '邮件通知',
      {
        description: 'invoke 动作：Demo 邮件发送。',
        execution: {
          kind: 'invoke',
          invoke: {
            id: 'email',
            type: 'email.send',
            config: { to: 'team@example.com' },
            assignTo: 'emailResult',
          },
        },
      },
    ),
    node(
      'notify-app',
      'task',
      '站内通知',
      {
        description: 'OR join 会跳过这条分支（只执行优先级最高的分支）。',
        execution: {
          kind: 'instant',
          steps: [
            {
              id: 'notify',
              type: 'data.set',
              config: { value: true },
              assignTo: 'notified',
            },
          ],
        },
      },
    ),
    node(
      'join-notify',
      'logic-or',
      'OR 汇合',
      {
        description:
          '多入边 = join。OR 在当前串行调度中执行第一条分支后立即继续。',
        gate: { operands: [] },
      },
    ),
    node(
      'approved',
      'logic-not',
      '是否未通过',
      {
        description:
          'NOT 取反 vars.approved。示例默认 approved=true，因此走 out:false → 成功。',
        gate: { operands: ['vars.approved'] },
      },
    ),
    node('end-ok', 'end', '结束 · 成功', {
      execution: { kind: 'final', outcome: 'success' },
    }),
    node('end-fail', 'end', '结束 · 失败', {
      execution: { kind: 'final', outcome: 'failure' },
    }),
  ];

  const edges: FlowEdge[] = [
    edge('e-start-prepare', 'start', 'prepare'),
    edge('e-prepare-fork', 'prepare', 'fork-prep'),
    edge('e-fork-draft', 'fork-prep', 'draft'),
    edge('e-fork-materials', 'fork-prep', 'materials'),
    edge('e-draft-join', 'draft', 'join-prep'),
    edge('e-materials-join', 'materials', 'join-prep'),
    edge('e-join-check', 'join-prep', 'check', 'out:true'),

    edge(
      'e-check-publish',
      'check',
      'publish',
      'out:branch:pass',
      'vars.score >= 0.8',
      0,
    ),
    edge(
      'e-check-revise',
      'check',
      'revise',
      'out:branch:revise',
      'vars.score >= 0.5',
      1,
    ),
    edge('e-check-review', 'check', 'review', 'out:else', undefined, 2),

    edge('e-publish-finalize', 'publish', 'finalize'),
    edge('e-revise-finalize', 'revise', 'finalize'),
    edge('e-review-finalize', 'review', 'finalize'),
    edge('e-finalize-notify', 'finalize', 'fork-notify'),
    edge('e-notify-email', 'fork-notify', 'notify-email', 'out', undefined, 0),
    edge('e-notify-app', 'fork-notify', 'notify-app', 'out', undefined, 1),
    edge('e-email-join', 'notify-email', 'join-notify'),
    edge('e-app-join', 'notify-app', 'join-notify'),
    edge('e-join-approved', 'join-notify', 'approved', 'out:true'),
    edge('e-approved-fail', 'approved', 'end-fail', 'out:true'),
    edge('e-approved-ok', 'approved', 'end-ok', 'out:false'),

    edge('e-review-start-task', 'review-start', 'review-task'),
    edge('e-review-task-end', 'review-task', 'review-end'),
  ];

  const doc: FlowDocument = {
    ...base,
    variables: [
      {
        key: 'topic',
        type: 'string',
        defaultValue: '季度复盘',
        description: '演示用主题',
      },
      {
        key: 'score',
        type: 'number',
        defaultValue: 0.9,
        description: 'XOR 分流使用；>=0.8 走高分分支',
      },
      {
        key: 'approved',
        type: 'boolean',
        defaultValue: true,
        description: 'NOT 节点取反；true 时走成功出口',
      },
    ],
    meta: {
      ...base.meta,
      title,
      description:
        '演示：fork/AND join、XOR、OR join、NOT、子流程、Demo 动作与变量。',
      tags: ['demo', 'and-join'],
    },
    nodes,
    edges,
  };

  return layoutFlow(doc);
}
