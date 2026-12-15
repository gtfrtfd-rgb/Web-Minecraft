// Chunk storage. Index layout: y * 256 + z * 16 + x.

export const CHUNK_SIZE = 16;
export const WORLD_HEIGHT = 128;

export const chunkKey = (cx: number, cz: number): string => `${cx},${cz}`;
export const blockIndex = (x: number, y: number, z: number): number => (y << 8) | (z << 4) | x;

export class Chunk {
  readonly cx: number;
  readonly cz: number;
  readonly data: Uint16Array;
  generated: boolean;

  constructor(cx: number, cz: number, data?: Uint16Array) {
    this.cx = cx;
    this.cz = cz;
    const cells = CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT;
    this.data = data && data.length === cells ? data : new Uint16Array(cells);
    this.generated = false;
  }

  get(x: number, y: number, z: number): number {
    if (x < 0 || x > 15 || z < 0 || z > 15 || y < 0 || y >= WORLD_HEIGHT) return 0;
    return this.data[blockIndex(x, y, z)];
  }

  set(x: number, y: number, z: number, id: number): boolean {
    if (x < 0 || x > 15 || z < 0 || z > 15 || y < 0 || y >= WORLD_HEIGHT) return false;
    this.data[blockIndex(x, y, z)] = id;
    return true;
  }
}
