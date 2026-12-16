// First-person player: movement, gravity, swimming, flying and AABB collision.

import * as THREE from 'three';
import { collisionBox, isLiquid } from '../world/blocks.ts';
import { EYE_HEIGHT, PLAYER_HEIGHT, PLAYER_WIDTH } from './constants.ts';
import type { Vec3 } from '../world/world.ts';
import type { World } from '../world/world.ts';

export { EYE_HEIGHT, PLAYER_HEIGHT, PLAYER_WIDTH } from './constants.ts';
const GRAVITY = 32;
const JUMP_SPEED = 8.96;
const WALK_SPEED = 4.4;
const SPRINT_SPEED = 6;
const FLY_SPEED = 11;
const SWIM_SPEED = 3;
const COYOTE_TIME = 0.1;
const JUMP_BUFFER = 0.14;

const EPS = 1e-3;

export interface PlayerBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

type Axis = 'x' | 'y' | 'z';

export class Player {
  readonly world: World;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  yaw: number;
  pitch: number;
  flying: boolean;
  onGround: boolean;
  inWater: boolean;
  sprinting: boolean;
  readonly spawn: Vec3;
  coyote: number;
  jumpBuffer: number;
  jumpWasHeld: boolean;

  constructor(world: World, spawn: Vec3) {
    this.world = world;
    this.position = new THREE.Vector3(spawn.x, spawn.y + 0.01, spawn.z);
    this.velocity = new THREE.Vector3();
    this.yaw = 0.35;
    this.pitch = -0.08;
    this.flying = false;
    this.onGround = false;
    this.inWater = false;
    this.sprinting = false;
    this.spawn = { ...spawn };
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.jumpWasHeld = false;
  }

  get eyePosition(): THREE.Vector3 {
    return new THREE.Vector3(
      this.position.x,
      this.position.y + EYE_HEIGHT,
      this.position.z,
    );
  }

  get r(): number {
    return PLAYER_WIDTH;
  }

  toggleFly(): void {
    this.flying = !this.flying;
    this.velocity.y = 0;
  }

  update(dt: number, keys: ReadonlySet<string>): void {
    const forwardInput = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0)
      - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const strafeInput = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0)
      - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const jump = keys.has('Space');
    const descend = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const sprint = keys.has('ControlLeft') || keys.has('ControlRight');

    this.inWater = isLiquid(this.world.getBlockFast(
      Math.floor(this.position.x),
      Math.floor(this.position.y + 0.25),
      Math.floor(this.position.z),
    ));

    this.sprinting = !this.flying && sprint && (forwardInput !== 0 || strafeInput !== 0);
    let speed = this.flying ? FLY_SPEED : this.sprinting ? SPRINT_SPEED : WALK_SPEED;
    if (this.inWater && !this.flying) speed = SWIM_SPEED;

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const fx = -sin * forwardInput + cos * strafeInput;
    const fz = -cos * forwardInput - sin * strafeInput;
    const length = Math.hypot(fx, fz);
    const targetX = length > 0 ? (fx / length) * speed : 0;
    const targetZ = length > 0 ? (fz / length) * speed : 0;

    const accel = this.flying ? 14 : this.onGround ? 24 : this.inWater ? 12 : 8;
    const blend = Math.min(1, accel * dt);
    this.velocity.x += (targetX - this.velocity.x) * blend;
    this.velocity.z += (targetZ - this.velocity.z) * blend;

    const jumpPressed = jump && !this.jumpWasHeld;
    this.jumpWasHeld = jump;
    if (jumpPressed) this.jumpBuffer = JUMP_BUFFER;
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    const canJump = this.onGround || this.coyote > 0;

    if (this.flying) {
      const vertical = (jump ? 1 : 0) - (descend ? 1 : 0);
      this.velocity.y += (vertical * FLY_SPEED - this.velocity.y) * Math.min(1, 12 * dt);
    } else if (this.inWater) {
      this.velocity.y -= 6 * dt;
      if (jump) this.velocity.y = Math.max(this.velocity.y, 4.4);
      this.velocity.y = Math.max(this.velocity.y, -3);
    } else {
      this.velocity.y -= GRAVITY * dt;
      if ((jump || this.jumpBuffer > 0) && canJump) {
        this.velocity.y = JUMP_SPEED;
        this.onGround = false;
        this.coyote = 0;
        this.jumpBuffer = 0;
      }
    }

    this.onGround = false;
    this.moveAxis('x', this.velocity.x * dt);
    this.moveAxis('z', this.velocity.z * dt);
    this.moveAxis('y', this.velocity.y * dt);

    if (this.onGround) this.coyote = COYOTE_TIME;
    else this.coyote = Math.max(0, this.coyote - dt);

    if (this.position.y < -12) {
      this.position.set(this.spawn.x, this.spawn.y + 2, this.spawn.z);
      this.velocity.set(0, 0, 0);
    }
  }

  boxAt(position: THREE.Vector3 = this.position): PlayerBox {
    return {
      minX: position.x - PLAYER_WIDTH,
      maxX: position.x + PLAYER_WIDTH,
      minY: position.y,
      maxY: position.y + PLAYER_HEIGHT,
      minZ: position.z - PLAYER_WIDTH,
      maxZ: position.z + PLAYER_WIDTH,
    };
  }

  moveAxis(axis: Axis, delta: number): void {
    if (delta === 0) return;
    this.position[axis] += delta;
    const box = this.boxAt();
    const minX = Math.floor(box.minX - EPS);
    const maxX = Math.floor(box.maxX + EPS);
    const minY = Math.floor(box.minY - EPS);
    const maxY = Math.floor(box.maxY + EPS);
    const minZ = Math.floor(box.minZ - EPS);
    const maxZ = Math.floor(box.maxZ + EPS);

    let boundary: number | null = null;
    for (let y = minY; y <= maxY; y += 1) {
      for (let z = minZ; z <= maxZ; z += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          const shape = collisionBox(this.world.getBlockFast(x, y, z));
          if (!shape) continue;
          const blockMinX = x + shape.minX;
          const blockMaxX = x + shape.maxX;
          const blockMinY = y + shape.minY;
          const blockMaxY = y + shape.maxY;
          const blockMinZ = z + shape.minZ;
          const blockMaxZ = z + shape.maxZ;
          if (box.maxX <= blockMinX || box.minX >= blockMaxX) continue;
          if (box.maxY <= blockMinY || box.minY >= blockMaxY) continue;
          if (box.maxZ <= blockMinZ || box.minZ >= blockMaxZ) continue;
          if (axis === 'x') {
            if (delta > 0) boundary = boundary === null ? blockMinX : Math.min(boundary, blockMinX);
            else boundary = boundary === null ? blockMaxX : Math.max(boundary, blockMaxX);
          } else if (axis === 'y') {
            if (delta > 0) boundary = boundary === null ? blockMinY : Math.min(boundary, blockMinY);
            else boundary = boundary === null ? blockMaxY : Math.max(boundary, blockMaxY);
          } else if (delta > 0) {
            boundary = boundary === null ? blockMinZ : Math.min(boundary, blockMinZ);
          } else {
            boundary = boundary === null ? blockMaxZ : Math.max(boundary, blockMaxZ);
          }
        }
      }
    }

    if (boundary === null) return;

    if (axis === 'x') {
      this.position.x = delta > 0 ? boundary - PLAYER_WIDTH - EPS : boundary + PLAYER_WIDTH + EPS;
      this.velocity.x = 0;
    } else if (axis === 'z') {
      this.position.z = delta > 0 ? boundary - PLAYER_WIDTH - EPS : boundary + PLAYER_WIDTH + EPS;
      this.velocity.z = 0;
    } else if (delta > 0) {
      this.position.y = boundary - PLAYER_HEIGHT - EPS;
      this.velocity.y = 0;
    } else {
      this.position.y = boundary + EPS;
      this.velocity.y = 0;
      this.onGround = true;
    }
  }

  intersectsBlock(x: number, y: number, z: number): boolean {
    const box = this.boxAt();
    return box.maxX > x && box.minX < x + 1
      && box.maxY > y && box.minY < y + 1
      && box.maxZ > z && box.minZ < z + 1;
  }

  isInsideLiquid(): boolean {
    return isLiquid(this.world.getBlockFast(
      Math.floor(this.position.x),
      Math.floor(this.position.y + EYE_HEIGHT),
      Math.floor(this.position.z),
    ));
  }
}
