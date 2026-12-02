import type { Node } from '@xyflow/react'

export type TextNodeData = { label?: string };
export type TextNode = Node<TextNodeData, 'text'>;

export type OrNodeData = {}
export type OrNode = Node<OrNodeData, 'logic-or'>

export type AppNode = TextNode | OrNode | Node
