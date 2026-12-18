// Block targeting and editing helpers, kept free of DOM and three.js so the
// rules can be tested directly.

import { BLOCK_BY_ID, ID } from '../world/blocks.ts';
import { WORLD_HEIGHT } from '../world/chunk.ts';
import { EYE_HEIGHT } from '../player/constants.ts';
import { raycast } from '../player/raycast.ts';
import type { RayHit } from '../player/raycast.ts';
import type { World } from '../world/world.ts';

export interface InteractionPlayer {
  readonly position: { x: number; y: number; z: number };
  yaw: number;
  pitch: number;
  intersectsBlock(x: number, y: number, z: number): boolean;
}

export interface InteractionHud {
  readonly selected: number;
  currentBlock(): number;
  setSlotBlock(index: number, id: number): void;
}

export interface BlockInteractionsOptions {
  world: World;
  player: InteractionPlayer;
  hud: InteractionHud;
  canAct: () => boolean;
  onEdit: (x: number, y: number, z: number) => void;
  onSave: () => void;
  reach?: number;
}

export class BlockInteractions {
  readonly world: World;
  readonly player: InteractionPlayer;
  readonly hud: InteractionHud;
  readonly canAct: () => boolean;
  readonly onEdit: (x: number, y: number, z: number) => void;
  readonly onSave: () => void;
  readonly reach: number;
  readonly eye: { x: number; y: number; z: number };
  readonly direction: { x: number; y: number; z: number };

  constructor(options: BlockInteractionsOptions) {
    this.world = options.world;
    this.player = options.player;
    this.hud = options.hud;
    this.canAct = options.canAct;
    this.onEdit = options.onEdit;
    this.onSave = options.onSave;
    this.reach = options.reach ?? 6;
    this.eye = { x: 0, y: 0, z: 0 };
    this.direction = { x: 0, y: 0, z: 0 };
  }

  updateEye(): void {
    const p = this.player.position;
    this.eye.x = p.x;
    this.eye.y = p.y + EYE_HEIGHT;
    this.eye.z = p.z;
  }

  updateDirection(): void {
    const cp = Math.cos(this.player.pitch);
    this.direction.x = -Math.sin(this.player.yaw) * cp;
    this.direction.y = Math.sin(this.player.pitch);
    this.direction.z = -Math.cos(this.player.yaw) * cp;
  }

  target(): RayHit | null {
    this.updateEye();
    this.updateDirection();
    return raycast(this.world, this.eye, this.direction, this.reach);
  }

  private activeTarget(): RayHit | null {
    return this.canAct() ? this.target() : null;
  }

  private applyEdit(x: number, y: number, z: number, id: number): boolean {
    if (!this.world.setBlock(x, y, z, id)) return false;
    this.onEdit(x, y, z);
    this.onSave();
    return true;
  }

  breakBlock(): boolean {
    const hit = this.activeTarget();
    if (!hit) return false;
    const block = BLOCK_BY_ID[hit.id];
    if (!block || block.unbreakable) return false;
    return this.applyEdit(hit.x, hit.y, hit.z, 0);
  }

  placeBlock(): boolean {
    const id = this.hud.currentBlock();
    if (!id) return false;
    const hit = this.activeTarget();
    if (!hit) return false;
    const tx = hit.x + hit.normal[0];
    const ty = hit.y + hit.normal[1];
    const tz = hit.z + hit.normal[2];
    if (ty < 1 || ty >= WORLD_HEIGHT) return false;
    const existing = this.world.getBlockFast(tx, ty, tz);
    const existingBlock = BLOCK_BY_ID[existing];
    if (existing !== 0 && !existingBlock?.replaceable) return false;
    if (this.player.intersectsBlock(tx, ty, tz)) return false;
    if (id === ID.torch) {
      const below = this.world.getBlockFast(tx, ty - 1, tz);
      if (!BLOCK_BY_ID[below]?.solid) return false;
    }
    return this.applyEdit(tx, ty, tz, id);
  }

  pickBlock(): boolean {
    const hit = this.activeTarget();
    if (!hit) return false;
    this.hud.setSlotBlock(this.hud.selected, hit.id);
    this.onSave();
    return true;
  }
}
