// Pure request handler used by the worker entry point and by tests.

import type { CompiledRenderTable } from '../render/mesherCore.ts';
import {
  PADDED_VOLUME,
  buildChunkGeometry,
  compileRenderTable,
} from '../render/mesherCore.ts';
import { Chunk } from '../world/chunk.ts';
import { Terrain } from '../world/terrain.ts';
import { collectGeometryBuffers } from './protocol.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

export interface WorkerResult {
  response: WorkerResponse;
  transfer: Transferable[];
}

export class WorkerCore {
  private table: CompiledRenderTable | null;
  private terrain: Terrain | null;
  private terrainSeed: number;

  constructor() {
    this.table = null;
    this.terrain = null;
    this.terrainSeed = 0;
  }

  handle(request: WorkerRequest): WorkerResult | null {
    if (request.type === 'init') {
      this.table = compileRenderTable(request.table);
      return null;
    }

    if (request.type === 'terrain') {
      if (!this.terrain || this.terrainSeed !== request.seed) {
        this.terrain = new Terrain(request.seed);
        this.terrainSeed = request.seed;
      }
      const chunk = new Chunk(request.cx, request.cz);
      this.terrain.generate(chunk);
      return {
        response: { id: request.id, type: 'terrain', data: chunk.data },
        transfer: [chunk.data.buffer as ArrayBuffer],
      };
    }

    if (request.type === 'mesh') {
      if (!this.table) throw new Error('Mesh table is not initialized');
      const input = request.input;
      if (!(input.blocks instanceof Uint16Array) || input.blocks.length !== PADDED_VOLUME) {
        throw new Error('Invalid padded chunk payload');
      }
      if (input.light !== undefined
        && (!(input.light instanceof Uint8Array) || input.light.length !== PADDED_VOLUME)) {
        throw new Error('Invalid padded light payload');
      }
      const geometry = buildChunkGeometry(input, this.table);
      return {
        response: { id: request.id, type: 'mesh', geometry },
        transfer: collectGeometryBuffers(geometry),
      };
    }

    throw new Error('Unknown worker request');
  }
}
