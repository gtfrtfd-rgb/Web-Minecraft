// Voxel DDA raycast for block targeting.

import { AIR, BLOCK_BY_ID } from '../world/blocks.ts';

// Only block lookup is needed, so tests and tooling can pass a light map.
export interface RaycastWorld {
  getBlockFast(x: number, y: number, z: number): number;
}

export interface RayOrigin {
  x: number;
  y: number;
  z: number;
}

export interface RayHit {
  x: number;
  y: number;
  z: number;
  id: number;
  normal: [number, number, number];
  distance: number;
}

export function raycast(
  world: RaycastWorld, origin: RayOrigin, direction: RayOrigin, maxDistance = 6,
): RayHit | null {
  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);
  const dirX = direction.x;
  const dirY = direction.y;
  const dirZ = direction.z;

  const stepX = dirX > 0 ? 1 : dirX < 0 ? -1 : 0;
  const stepY = dirY > 0 ? 1 : dirY < 0 ? -1 : 0;
  const stepZ = dirZ > 0 ? 1 : dirZ < 0 ? -1 : 0;

  const tDeltaX = stepX === 0 ? Infinity : Math.abs(1 / dirX);
  const tDeltaY = stepY === 0 ? Infinity : Math.abs(1 / dirY);
  const tDeltaZ = stepZ === 0 ? Infinity : Math.abs(1 / dirZ);

  let tMaxX = stepX === 0 ? Infinity
    : stepX > 0 ? (x + 1 - origin.x) / dirX : (origin.x - x) / -dirX;
  let tMaxY = stepY === 0 ? Infinity
    : stepY > 0 ? (y + 1 - origin.y) / dirY : (origin.y - y) / -dirY;
  let tMaxZ = stepZ === 0 ? Infinity
    : stepZ > 0 ? (z + 1 - origin.z) / dirZ : (origin.z - z) / -dirZ;

  let normal: [number, number, number] = [0, 0, 0];
  let distance = 0;

  for (let guard = 0; guard < 128; guard += 1) {
    const id = world.getBlockFast(x, y, z);
    const block = BLOCK_BY_ID[id];
    if (id !== AIR && block?.targetable) {
      return { x, y, z, id, normal, distance };
    }

    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX;
      distance = tMaxX;
      tMaxX += tDeltaX;
      normal = [-stepX, 0, 0];
    } else if (tMaxY < tMaxZ) {
      y += stepY;
      distance = tMaxY;
      tMaxY += tDeltaY;
      normal = [0, -stepY, 0];
    } else {
      z += stepZ;
      distance = tMaxZ;
      tMaxZ += tDeltaZ;
      normal = [0, 0, -stepZ];
    }
    if (distance > maxDistance) break;
  }
  return null;
}
