import { ReactFlowProvider } from '@xyflow/react';
import { Flow } from '@/containers/Flow';
import { EditorProvider } from '@/stores';

export function App() {
  return (
    <EditorProvider>
      <ReactFlowProvider>
        <Flow />
      </ReactFlowProvider>
    </EditorProvider>
  );
}
