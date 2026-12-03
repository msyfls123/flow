import { useMemo } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import {
  demoFlowRepository,
  RemoteFlowRepository,
  setFlowRepository,
} from '@/core/persistence';
import { Flow } from '@/containers/Flow';
import { EditorProvider } from '@/stores';

export function App({
  mode = 'demo',
  flowId,
}: {
  mode?: 'demo' | 'cloud';
  flowId?: string;
}) {
  useMemo(() => {
    setFlowRepository(
      mode === 'cloud' ? new RemoteFlowRepository() : demoFlowRepository,
    );
  }, [mode]);

  return (
    <EditorProvider>
      <ReactFlowProvider>
        <Flow mode={mode} flowId={flowId} />
      </ReactFlowProvider>
    </EditorProvider>
  );
}
