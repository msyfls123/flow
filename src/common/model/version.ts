/** A saved snapshot in a flow's version history. */
export interface FlowVersionSummary {
  version: number;
  createdAt: number;
  createdBy?: string;
  nodeCount: number;
  edgeCount: number;
}
