// Worker pool client. Dispatches terrain and mesh jobs to the least busy
// worker and resolves typed promises when the worker responds.

import type {
  ChunkGeometryData,
  ChunkMeshInput,
  RenderTable,
} from '../render/mesherCore.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

export const MAX_WORKERS = 4;

export interface WorkerChannel {
  post(message: WorkerRequest, transfer: Transferable[]): void;
  setHandlers(
    onMessage: (response: WorkerResponse) => void,
    onError: (error: unknown) => void,
  ): void;
  terminate(): void;
}

class BrowserWorkerChannel implements WorkerChannel {
  private readonly worker: Worker;

  constructor() {
    this.worker = new Worker(new URL('./gameWorker.js', import.meta.url), { type: 'module' });
  }

  post(message: WorkerRequest, transfer: Transferable[]): void {
    this.worker.postMessage(message, transfer);
  }

  setHandlers(
    onMessage: (response: WorkerResponse) => void,
    onError: (error: unknown) => void,
  ): void {
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => onMessage(event.data);
    this.worker.onerror = (event: ErrorEvent) => onError(event);
  }

  terminate(): void {
    this.worker.terminate();
  }
}

export function defaultWorkerCount(): number {
  const cores = typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
    ? navigator.hardwareConcurrency
    : 4;
  return Math.max(1, Math.min(MAX_WORKERS, cores - 1));
}

interface PendingJob {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  read: (response: WorkerResponse) => unknown;
}

interface WorkerSlot {
  channel: WorkerChannel;
  inFlight: number;
  alive: boolean;
  pending: Map<number, PendingJob>;
}

export interface GameWorkersOptions {
  table: RenderTable;
  count?: number;
  createChannel?: () => WorkerChannel;
}

export class GameWorkers {
  readonly workerCount: number;
  private readonly slots: WorkerSlot[];
  private readonly table: RenderTable;
  private nextId: number;

  constructor(options: GameWorkersOptions) {
    this.workerCount = Math.max(1, options.count ?? defaultWorkerCount());
    this.table = options.table;
    this.nextId = 1;
    const createChannel = options.createChannel ?? (() => new BrowserWorkerChannel());
    this.slots = [];
    for (let i = 0; i < this.workerCount; i += 1) {
      const channel = createChannel();
      const slot: WorkerSlot = {
        channel,
        inFlight: 0,
        alive: true,
        pending: new Map(),
      };
      channel.setHandlers(
        (response) => this.handleResponse(slot, response),
        (error) => this.handleFailure(slot, error),
      );
      this.slots.push(slot);
    }
    try {
      for (const slot of this.slots) {
        slot.channel.post({ id: 0, type: 'init', table: this.table }, []);
      }
    } catch (error) {
      this.terminate();
      throw error;
    }
  }

  generate(seed: number, cx: number, cz: number): Promise<Uint16Array> {
    return this.submit<Uint16Array>(
      (id) => ({ id, type: 'terrain', seed, cx, cz }),
      [],
      (response) => (response.type === 'terrain' ? response.data : null),
    );
  }

  mesh(input: ChunkMeshInput): Promise<ChunkGeometryData> {
    const transfer: Transferable[] = [input.blocks.buffer as ArrayBuffer];
    if (input.light) transfer.push(input.light.buffer as ArrayBuffer);
    return this.submit<ChunkGeometryData>(
      (id) => ({ id, type: 'mesh', input }),
      transfer,
      (response) => (response.type === 'mesh' ? response.geometry : null),
    );
  }

  pendingCount(): number {
    let count = 0;
    for (const slot of this.slots) count += slot.pending.size;
    return count;
  }

  terminate(): void {
    for (const slot of this.slots) {
      slot.alive = false;
      const error = new Error('Workers terminated');
      for (const job of slot.pending.values()) job.reject(error);
      slot.pending.clear();
      slot.inFlight = 0;
      slot.channel.terminate();
    }
  }

  private submit<T>(
    build: (id: number) => WorkerRequest,
    transfer: Transferable[],
    read: (response: WorkerResponse) => unknown,
  ): Promise<T> {
    let target: WorkerSlot | null = null;
    for (const slot of this.slots) {
      if (!slot.alive) continue;
      if (!target || slot.inFlight < target.inFlight) target = slot;
    }
    if (!target) return Promise.reject(new Error('No workers available'));
    const slot = target;
    const id = this.nextId;
    this.nextId += 1;
    const request = build(id);
    return new Promise<T>((resolve, reject) => {
      slot.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        read,
      });
      slot.inFlight += 1;
      try {
        slot.channel.post(request, transfer);
      } catch (error) {
        slot.pending.delete(id);
        slot.inFlight = Math.max(0, slot.inFlight - 1);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private handleResponse(slot: WorkerSlot, response: WorkerResponse): void {
    if (response.id === 0) return;
    const job = slot.pending.get(response.id);
    if (!job) return;
    slot.pending.delete(response.id);
    slot.inFlight = Math.max(0, slot.inFlight - 1);
    if (response.type === 'error') {
      job.reject(new Error(response.message));
      return;
    }
    const value = job.read(response);
    if (value === null || value === undefined) {
      job.reject(new Error('Unexpected worker response'));
      return;
    }
    job.resolve(value);
  }

  private handleFailure(slot: WorkerSlot, error: unknown): void {
    if (!slot.alive) return;
    slot.alive = false;
    slot.inFlight = 0;
    const message = error instanceof Error ? error.message : String(error);
    const failure = new Error(`Worker failed: ${message}`);
    for (const job of slot.pending.values()) job.reject(failure);
    slot.pending.clear();
    try {
      slot.channel.terminate();
    } catch {
      /* worker may already be gone */
    }
  }
}
