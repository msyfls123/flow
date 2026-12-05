import { useMemo } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import {
  demoFlowRepository,
  RemoteFlowRepository,
  setFlowRepository,
} from '@/client/persistence';
import { Flow } from '@/client/containers/Flow';
import { EditorProvider } from '@/client/stores';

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
