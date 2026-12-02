import { Flow } from "@/containers/Flow";
import { ReactFlowProvider } from "@xyflow/react";

export  function App() {
  return (
    <ReactFlowProvider>
      <Flow />
    </ReactFlowProvider>
  );
}
