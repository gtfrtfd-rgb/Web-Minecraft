// Game-wide constants and small pure helpers shared by the boot flow.

import { BLOCK_BY_ID, ID } from '../world/blocks.ts';
import { SEA_LEVEL } from '../world/terrain.ts';
import type { Biome, Terrain } from '../world/terrain.ts';

export const RENDER_RADIUS = 6;
export const SAVE_INTERVAL = 3;
export const DEFAULT_HOTBAR = [
  ID.grass_block, ID.dirt, ID.stone, ID.cobblestone, ID.oak_log,
  ID.oak_planks, ID.oak_leaves, ID.glass, ID.torch,
];

export interface HotbarState {
  ids: number[];
  selected: number;
}

export function normalizeHotbar(
  saved: number[] | undefined, savedSelected: number | undefined,
): HotbarState {
  const ids = Array.isArray(saved) ? saved.slice(0, 9) : [];
  while (ids.length < 9) ids.push(DEFAULT_HOTBAR[ids.length]);
  for (let i = 0; i < 9; i += 1) {
    if (!BLOCK_BY_ID[ids[i]]) ids[i] = DEFAULT_HOTBAR[i];
  }
  const selected = Number.isInteger(savedSelected)
    ? Math.max(0, Math.min(8, savedSelected as number))
    : 0;
  return { ids, selected };
}

// Fog span scales with render distance so small mobile radii never end up
// with near >= far (which turns every chunk into fog color).
export function fogRange(renderDistanceChunks: number): { near: number; far: number } {
  const far = Math.max(24, renderDistanceChunks * 16 - 6);
  const near = Math.max(4, Math.min(64, far - 26));
  return { near, far };
}

// Prefer open plains for a fresh world, then forest, instead of a random desert.
export function findSpawnArea(terrain: Terrain): { x: number; z: number } {
  let forest: { x: number; z: number } | null = null;
  let fallback: { x: number; z: number } | null = null;
  for (let radius = 0; radius <= 320; radius += 8) {
    const steps = Math.max(1, Math.round((radius * Math.PI * 2) / 8));
    for (let i = 0; i < steps; i += 1) {
      const angle = (i / steps) * Math.PI * 2;
      const x = Math.round((Math.cos(angle) * radius) / 8) * 8;
      const z = Math.round((Math.sin(angle) * radius) / 8) * 8;
      const h = terrain.height(x, z);
      if (h <= SEA_LEVEL + 2) continue;
      const biome: Biome = terrain.biomeAt(x, z, h);
      if (biome === 'plains') return { x, z };
      if (biome === 'forest' && !forest) forest = { x, z };
      if (!fallback) fallback = { x, z };
    }
  }
  return forest ?? fallback ?? { x: 8, z: 8 };
}
