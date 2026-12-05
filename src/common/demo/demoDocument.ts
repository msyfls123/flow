import {
  createDefaultDocument,
  DEMO_FLOW_ID,
  type FlowDocument,
  type FlowEdge,
  type FlowNode,
  type FlowNodeData,
  type FlowNodeType,
} from '@/common/model';
import { layoutFlow } from '@/common/layout';

export interface CreateDemoDocumentOptions {
  id?: string;
  version?: number;
  now?: number;
  title?: string;
}

/** A brand-new flow: a single `start` node and nothing else. */
export function createBlankDocument(
  options: CreateDemoDocumentOptions = {},
): FlowDocument {
  const {
    id = DEMO_FLOW_ID,
    version = 0,
    now = Date.now(),
    title = '空白流程',
  } = options;

  const base = createDefaultDocument({ id, version, title, now });
  const start: FlowNode = {
    id: 'start',
    type: 'start',
    position: { x: 0, y: 0 },
    data: { label: '开始' },
  };

  return {
    ...base,
    variables: [],
    nodes: [start],
    edges: [],
    meta: {
      ...base.meta,
      title,
      description: '全新流程：从 start 节点开始搭建。',
      tags: ['blank'],
    },
  };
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

function setStep(
  id: string,
  assignTo: string,
  value: unknown,
): NonNullable<FlowNodeData['execution']> {
  return {
    kind: 'instant',
    steps: [
      {
        id,
        type: 'data.set',
        config: { value },
        assignTo,
      },
    ],
  };
}

/**
 * A runnable showcase of every feature implemented so far:
 * - 高分（>=0.8）直接发布并发邮件
 * - 低分（<0.5）标记不通过并发站内通知
 * - 0.5~0.8 进入人工复核，通过走发布+邮件，驳回走站内通知
 * - 通知分支经 OR 合并后按 approved 决定成功/失败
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
    node('start', 'start', '开始'),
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
        execution: setStep('collect', 'materials', ['用户访谈', '数据看板']),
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
        description:
          'XOR：>=0.8 直接发布；0.5~0.8 人工复核；<0.5 直接不通过。',
        gate: {
          operands: [],
          branches: [
            { key: 'publish', label: '直接发布' },
            { key: 'review', label: '人工复核' },
          ],
        },
      },
    ),
    node(
      'publish',
      'task',
      '发布',
      {
        description: '高分直接发布：写入 approved=true、published=true。',
        execution: {
          kind: 'instant',
          steps: [
            {
              id: 'approved',
              type: 'data.set',
              config: { value: true },
              assignTo: 'approved',
            },
            {
              id: 'published',
              type: 'data.set',
              config: { value: true },
              assignTo: 'published',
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
          '0.5~0.8 进入人工复核；内部等待 APPROVED / REJECTED。',
      },
    ),
    node('review-start', 'start', '开始', {}, 'review'),
    node(
      'review-wait',
      'task',
      '人工复核',
      {
        description:
          'wait.human：运行会停在这里，可在 RunPanel 发送 APPROVED / REJECTED。',
        execution: {
          kind: 'wait',
          wait: {
            kind: 'human',
            prompt: '请复核生成内容',
            assignee: 'reviewer@example.com',
            events: [
              { name: 'APPROVED', label: '通过', assignTo: 'reviewDecision' },
              { name: 'REJECTED', label: '驳回', assignTo: 'reviewDecision' },
            ],
            timeoutMs: 86_400_000,
          },
        },
      },
      'review',
    ),
    node(
      'review-pass',
      'task',
      '审核通过',
      {
        description: '审核通过：写入 approved=true、published=true。',
        execution: {
          kind: 'instant',
          steps: [
            {
              id: 'approved',
              type: 'data.set',
              config: { value: true },
              assignTo: 'approved',
            },
            {
              id: 'published',
              type: 'data.set',
              config: { value: true },
              assignTo: 'published',
            },
            {
              id: 'reviewed',
              type: 'data.set',
              config: { value: true },
              assignTo: 'reviewed',
            },
          ],
        },
      },
      'review',
    ),
    node(
      'review-reject',
      'task',
      '审核驳回',
      {
        description: '审核驳回：写入 approved=false、reviewed=true。',
        execution: {
          kind: 'instant',
          steps: [
            {
              id: 'approved',
              type: 'data.set',
              config: { value: false },
              assignTo: 'approved',
            },
            {
              id: 'reviewed',
              type: 'data.set',
              config: { value: true },
              assignTo: 'reviewed',
            },
          ],
        },
      },
      'review',
    ),
    node(
      'review-end',
      'end',
      '结束',
      { execution: { kind: 'final', outcome: 'success' } },
      'review',
    ),
    node(
      'mark-failed',
      'task',
      '标记不通过',
      {
        description: '<0.5 分：写入 approved=false，走站内通知。',
        execution: {
          kind: 'instant',
          steps: [
            {
              id: 'approved',
              type: 'data.set',
              config: { value: false },
              assignTo: 'approved',
            },
          ],
        },
      },
    ),
    node(
      'notify-email',
      'task',
      '邮件通知',
      {
        description: '通过路径：invoke.email.send。',
        execution: {
          kind: 'invoke',
          invoke: {
            id: 'email',
            type: 'email.send',
            config: {
              to: 'team@example.com',
              subject: '发布通过：{{ vars.topic }}',
            },
            assignTo: 'emailResult',
          },
        },
      },
    ),
    node(
      'notify-inapp',
      'task',
      '站内通知',
      {
        description: '不通过路径：写入 notified=true。',
        execution: setStep('notify', 'notified', true),
      },
    ),
    node(
      'review-notify',
      'logic-and',
      '审核结果分流',
      {
        description:
          '条件组合器：approved=true 走邮件，否则走站内通知。',
        gate: { operands: ['vars.approved', 'true'] },
      },
    ),
    node(
      'join-notify',
      'logic-or',
      'OR 汇合',
      {
        description:
          '只有一条通知路径会执行，OR 作为合并点：任一入边到达即继续。',
        gate: { operands: [] },
      },
    ),
    node(
      'finalize',
      'task',
      '汇总结果',
      {
        description: '通知完成后汇总，写入 finalized=true。',
        execution: setStep('finalize', 'finalized', true),
      },
    ),
    node(
      'approved-check',
      'logic-and',
      '是否通过',
      {
        description: '按 approved 决定结束成功或失败。',
        gate: { operands: ['vars.approved', 'true'] },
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
      'out:branch:publish',
      'vars.score >= 0.8',
      0,
    ),
    edge(
      'e-check-review',
      'check',
      'review',
      'out:branch:review',
      'vars.score >= 0.5',
      1,
    ),
    edge('e-check-failed', 'check', 'mark-failed', 'out:else', undefined, 2),

    edge('e-publish-email', 'publish', 'notify-email'),
    edge('e-review-notify', 'review', 'review-notify'),
    edge('e-review-notify-email', 'review-notify', 'notify-email', 'out:true'),
    edge('e-review-notify-inapp', 'review-notify', 'notify-inapp', 'out:false'),
    edge('e-failed-inapp', 'mark-failed', 'notify-inapp'),

    edge('e-email-or', 'notify-email', 'join-notify'),
    edge('e-inapp-or', 'notify-inapp', 'join-notify'),
    edge('e-or-finalize', 'join-notify', 'finalize', 'out:true'),
    edge('e-finalize-check', 'finalize', 'approved-check'),
    edge('e-check-ok', 'approved-check', 'end-ok', 'out:true'),
    edge('e-check-fail', 'approved-check', 'end-fail', 'out:false'),

    edge('e-review-start-wait', 'review-start', 'review-wait'),
    edge(
      'e-review-wait-approve',
      'review-wait',
      'review-pass',
      'out:event:APPROVED',
    ),
    edge(
      'e-review-wait-reject',
      'review-wait',
      'review-reject',
      'out:event:REJECTED',
    ),
    edge('e-review-pass-end', 'review-pass', 'review-end'),
    edge('e-review-reject-end', 'review-reject', 'review-end'),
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
        description: '>=0.8 直接发布；0.5~0.8 人工复核；<0.5 直接不通过',
      },
      {
        key: 'approved',
        type: 'boolean',
        defaultValue: false,
        description: '由评分/审核结果写入；决定最终成功或失败',
      },
    ],
    meta: {
      ...base.meta,
      title,
      description:
        '演示：评分分流、发布/人工复核/不通过、邮件/站内通知、OR 合并、fork/AND join、Demo 动作与变量。',
      tags: ['demo', 'and-join'],
    },
    nodes,
    edges,
  };

  return layoutFlow(doc);
}
