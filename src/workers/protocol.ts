// Message contract between the main thread and game workers.

import type {
  ChunkGeometryData,
  ChunkMeshInput,
  RenderTable,
} from '../render/mesherCore.ts';

export type { ChunkGeometryData, ChunkMeshInput, RenderTable };

export interface InitMessage {
  id: number;
  type: 'init';
  table: RenderTable;
}

export interface TerrainMessage {
  id: number;
  type: 'terrain';
  seed: number;
  cx: number;
  cz: number;
}

export interface MeshMessage {
  id: number;
  type: 'mesh';
  input: ChunkMeshInput;
}

export type WorkerRequest = InitMessage | TerrainMessage | MeshMessage;

export interface TerrainDone {
  id: number;
  type: 'terrain';
  data: Uint16Array;
}

export interface MeshDone {
  id: number;
  type: 'mesh';
  geometry: ChunkGeometryData;
}

export interface WorkerError {
  id: number;
  type: 'error';
  message: string;
}

export type WorkerResponse = TerrainDone | MeshDone | WorkerError;

export function collectGeometryBuffers(geometry: ChunkGeometryData): Transferable[] {
  const buffers: Transferable[] = [];
  for (const layer of [geometry.solid, geometry.cutout, geometry.water]) {
    if (!layer) continue;
    buffers.push(
      layer.positions.buffer as ArrayBuffer,
      layer.normals.buffer as ArrayBuffer,
      layer.uvs.buffer as ArrayBuffer,
      layer.rect.buffer as ArrayBuffer,
      layer.colors.buffer as ArrayBuffer,
      layer.lights.buffer as ArrayBuffer,
      layer.indices.buffer as ArrayBuffer,
    );
  }
  return buffers;
}
