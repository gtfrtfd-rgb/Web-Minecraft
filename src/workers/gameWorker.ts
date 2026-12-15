// Dedicated worker entry: one worker handles both terrain generation and
// chunk meshing, reusing its terrain cache and compiled render table.

import { WorkerCore } from './workerCore.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse, transfer: Transferable[]): void;
}

const scope = globalThis as unknown as WorkerScope;
const core = new WorkerCore();

scope.onmessage = (event) => {
  const request = event.data;
  try {
    const result = core.handle(request);
    if (result) scope.postMessage(result.response, result.transfer);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scope.postMessage({ id: request.id, type: 'error', message }, []);
  }
};
