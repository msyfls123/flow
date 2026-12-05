import type { NodeTypes } from '@xyflow/react';
import { EndNode } from './EndNode';
import { LogicNode } from './LogicNode';
import { StartNode } from './StartNode';
import { SubflowNode } from './SubflowNode';
import { TaskNode } from './TaskNode';

export const nodeTypes = {
  start: StartNode,
  end: EndNode,
  task: TaskNode,
  subflow: SubflowNode,
  'logic-and': LogicNode,
  'logic-or': LogicNode,
  'logic-xor': LogicNode,
  'logic-not': LogicNode,
} as NodeTypes satisfies NodeTypes;
