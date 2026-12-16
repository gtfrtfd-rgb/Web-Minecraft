// Loads vanilla blockstates and block models, producing face templates
// for the chunk mesher and icon data for the HUD.

import * as THREE from 'three';
import type { AtlasRect, TextureAtlas } from './atlas.ts';
import type { FaceTemplate } from './mesherCore.ts';
import type { Block, BlockState } from '../world/blocks.ts';

const ASSET_ROOT = 'assets/minecraft/';
const FACE_NAMES = ['down', 'up', 'north', 'south', 'west', 'east'] as const;

type FaceName = (typeof FACE_NAMES)[number];
type Point3 = [number, number, number];

const FACE_DIR: Record<FaceName, Point3> = {
  down: [0, -1, 0],
  up: [0, 1, 0],
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
};

const SHADE: Record<string, number> = {
  down: 0.55, up: 1, north: 0.8, south: 0.8, west: 0.65, east: 0.65,
};

interface ModelFaceJson {
  texture: string;
  uv?: number[];
  rotation?: number;
  cullface?: FaceName;
  tintindex?: number;
}

interface ModelElementJson {
  from?: number[];
  to?: number[];
  faces?: Partial<Record<FaceName, ModelFaceJson>>;
  rotation?: { origin?: number[]; axis?: string; angle?: number };
  shade_direction_override?: string;
}

interface ModelJson {
  parent?: string;
  textures?: Record<string, string | { sprite?: string }>;
  elements?: ModelElementJson[];
  ambientocclusion?: boolean;
  display?: Record<string, { rotation?: number[] }>;
}

interface VariantJson {
  model?: string;
  x?: number;
  y?: number;
  z?: number;
}

interface BlockStateJson {
  variants?: Record<string, VariantJson | VariantJson[]>;
  multipart?: Array<{ when?: Record<string, string>; apply: VariantJson | VariantJson[] }>;
}

interface ResolvedModel {
  textures: Record<string, string | { sprite?: string }>;
  elements: ModelElementJson[];
  ambientocclusion: boolean;
  display: Record<string, { rotation?: number[] }>;
}

export interface IconTexture {
  key: string;
  tint: number | null;
}

export interface IsoQuad {
  key: string;
  tint: number | null;
  brightness: number;
  matrix: number[];
  uv: number[];
  depth: number;
}

export type BlockIcon =
  | { type: 'cube'; top: IconTexture; north: IconTexture; east: IconTexture }
  | { type: 'iso'; faces: IsoQuad[] }
  | { type: 'flat'; tex: IconTexture };

const stripNamespace = (name: string): string => name.replace(/^minecraft:/, '');

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: 'force-cache' });
  if (!response.ok) throw new Error(`Not found: ${path}`);
  return response.json() as Promise<T>;
}

function matchesKey(key: string, props: BlockState): boolean {
  if (key === '') return Object.keys(props).length === 0;
  return key.split(',').every((pair) => {
    const [name, value] = pair.split('=');
    return String(props[name]) === value;
  });
}

function pickVariant(
  blockState: BlockStateJson, props: BlockState,
): VariantJson | VariantJson[] | null {
  if (blockState.variants) {
    let fallback: VariantJson | null = null;
    for (const [key, value] of Object.entries(blockState.variants)) {
      const applied = Array.isArray(value) ? value[0] : value;
      if (!fallback) fallback = applied;
      if (matchesKey(key, props)) return applied;
    }
    return fallback;
  }

  if (blockState.multipart) {
    const applied: VariantJson[] = [];
    for (const part of blockState.multipart) {
      if (part.when && !matchesKey(
        Object.entries(part.when).map(([k, v]) => `${k}=${v}`).join(','), props,
      )) {
        continue;
      }
      if (Array.isArray(part.apply)) applied.push(part.apply[0]);
      else applied.push(part.apply);
    }
    return applied.length ? applied : null;
  }
  return null;
}

function rotationMatrix(
  rotation: { x?: number; y?: number; z?: number } | null | undefined,
  origin: Point3 = [8, 8, 8],
): THREE.Matrix4 {
  const rx = THREE.MathUtils.degToRad(rotation?.x ?? 0);
  const ry = THREE.MathUtils.degToRad(rotation?.y ?? 0);
  const rz = THREE.MathUtils.degToRad(rotation?.z ?? 0);
  const matrix = new THREE.Matrix4().makeTranslation(origin[0], origin[1], origin[2]);
  if (rz) matrix.multiply(new THREE.Matrix4().makeRotationZ(rz));
  if (ry) matrix.multiply(new THREE.Matrix4().makeRotationY(ry));
  if (rx) matrix.multiply(new THREE.Matrix4().makeRotationX(rx));
  matrix.multiply(new THREE.Matrix4().makeTranslation(-origin[0], -origin[1], -origin[2]));
  return matrix;
}

function elementMatrix(element: ModelElementJson): THREE.Matrix4 | null {
  if (!element.rotation) return null;
  const { origin = [8, 8, 8], axis, angle = 0 } = element.rotation;
  const radians = THREE.MathUtils.degToRad(angle);
  const matrix = new THREE.Matrix4().makeTranslation(origin[0], origin[1], origin[2]);
  if (axis === 'x') matrix.multiply(new THREE.Matrix4().makeRotationX(radians));
  else if (axis === 'y') matrix.multiply(new THREE.Matrix4().makeRotationY(radians));
  else if (axis === 'z') matrix.multiply(new THREE.Matrix4().makeRotationZ(radians));
  matrix.multiply(new THREE.Matrix4().makeTranslation(-origin[0], -origin[1], -origin[2]));
  return matrix;
}

// Texture coordinates are proportional to the face corners, as in vanilla.
function facePoint(
  face: FaceName, u: number, v: number, from: number[], to: number[],
): Point3 {
  const ur = u / 16;
  const vr = v / 16;
  const [x1, y1, z1] = from;
  const [x2, y2, z2] = to;
  switch (face) {
    case 'up':
      return [x1 + (x2 - x1) * ur, y2, z1 + (z2 - z1) * vr];
    case 'down':
      return [x1 + (x2 - x1) * ur, y1, z2 - (z2 - z1) * vr];
    case 'north':
      return [x2 - (x2 - x1) * ur, y2 - (y2 - y1) * vr, z1];
    case 'south':
      return [x1 + (x2 - x1) * ur, y2 - (y2 - y1) * vr, z2];
    case 'west':
      return [x1, y2 - (y2 - y1) * vr, z1 + (z2 - z1) * ur];
    case 'east':
      return [x2, y2 - (y2 - y1) * vr, z2 - (z2 - z1) * ur];
    default:
      return [x1, y1, z1];
  }
}

function faceUv(face: ModelFaceJson, atlasRect: AtlasRect): Array<[number, number]> {
  const uv = face.uv ?? [0, 0, 16, 16];
  const rotation = ((face.rotation ?? 0) % 360 + 360) % 360;
  const corners: Array<[number, number]> = [
    [uv[0], uv[1]],
    [uv[2], uv[1]],
    [uv[2], uv[3]],
    [uv[0], uv[3]],
  ];
  const width = atlasRect.u1 - atlasRect.u0;
  const height = atlasRect.v1 - atlasRect.v0;
  const uSpan = uv[2] - uv[0] || 1;
  const vSpan = uv[3] - uv[1] || 1;
  const out: Array<[number, number]> = [];
  for (const [u, v] of corners) {
    let nu = (u - uv[0]) / uSpan;
    let nv = (v - uv[1]) / vSpan;
    if (rotation === 90) {
      const t = nu;
      nu = 1 - nv;
      nv = t;
    } else if (rotation === 180) {
      nu = 1 - nu;
      nv = 1 - nv;
    } else if (rotation === 270) {
      const t = nu;
      nu = nv;
      nv = 1 - t;
    }
    // Map the face's UV subrect (not the whole sprite) onto the atlas tile.
    const texU = uv[0] + nu * uSpan;
    const texV = uv[1] + nv * vSpan;
    out.push([
      atlasRect.u0 + (texU / 16) * width,
      atlasRect.v0 + (texV / 16) * height,
    ]);
  }
  return out;
}

function rotateArray(matrix: THREE.Matrix4, point: Point3): Point3 {
  const vector = new THREE.Vector3(point[0], point[1], point[2]).applyMatrix4(matrix);
  return [vector.x, vector.y, vector.z];
}

// GUI projection: screen space of the vanilla gui transform [30, 225, 0].
// Model vertices are first brought into that reference frame (iconGuiMatrix)
// and then orthographically projected by the rotation rows. Vanilla applies
// display rotations as X first, then Y, then Z.
const ICON_GUI_ROTATION = [30, 225, 0];

function displayMatrix(rotation: number[]): THREE.Matrix4 {
  const matrix = new THREE.Matrix4().makeRotationX(THREE.MathUtils.degToRad(rotation[0] ?? 0));
  matrix.multiply(new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(rotation[1] ?? 0)));
  matrix.multiply(new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(rotation[2] ?? 0)));
  return matrix;
}

const iconRefMatrix = displayMatrix(ICON_GUI_ROTATION);
const iconRefInverse = iconRefMatrix.clone().invert();
const iconRefRows = iconRefMatrix.elements;

// Camera direction in block space: the third row of the reference rotation.
const ISO_VIEW = new THREE.Vector3(iconRefRows[2], iconRefRows[6], iconRefRows[10]).normalize();

// Extra rotation that turns another model's gui rotation into the reference
// gui frame (the cube icon view).
function iconGuiMatrix(model: ResolvedModel): THREE.Matrix4 | null {
  const rotation = model?.display?.gui?.rotation ?? ICON_GUI_ROTATION;
  const matrix = displayMatrix(rotation);
  if (matrix.equals(iconRefMatrix)) return null;
  return iconRefInverse.clone().multiply(matrix);
}

// Canvas y grows down, so the vertical screen component is negated.
function projectIso(point: Point3): [number, number] {
  const [x, y, z] = point;
  return [
    iconRefRows[0] * x + iconRefRows[4] * y + iconRefRows[8] * z,
    -(iconRefRows[1] * x + iconRefRows[5] * y + iconRefRows[9] * z),
  ];
}

// Vanilla draws gui icons at a fixed zoom, centered on the block center, not
// on the model bounds. That is why a bottom slab sits low in the slot. A full
// block spans 28 icon units.
const ISO_SCALE = (() => {
  const corners = ([[0, 0, 0], [16, 0, 0], [0, 0, 16], [16, 0, 16]] as Point3[]).map(
    (point) => projectIso(point),
  );
  const minX = Math.min(...corners.map((point) => point[0]));
  const maxX = Math.max(...corners.map((point) => point[0]));
  return 28 / (maxX - minX);
})();

function fitIsoQuads(quads: IsoQuad[], pivot: [number, number]): void {
  if (!Number.isFinite(pivot[0]) || !Number.isFinite(pivot[1])) return;
  for (const quad of quads) {
    const m = quad.matrix;
    m[0] *= ISO_SCALE;
    m[1] *= ISO_SCALE;
    m[2] *= ISO_SCALE;
    m[3] *= ISO_SCALE;
    m[4] = (m[4] - pivot[0]) * ISO_SCALE + 16;
    m[5] = (m[5] - pivot[1]) * ISO_SCALE + 16;
  }
}

function isoBrightness(normal: THREE.Vector3): number {
  if (normal.y > 0.5) return 1;
  if (normal.y < -0.5) return 0.5;
  if (normal.z < -0.5) return 0.84;
  if (normal.z > 0.5) return 0.66;
  if (normal.x > 0.5) return 0.72;
  return 0.6;
}

// Builds an affine matrix mapping texture pixel space to icon space for one face.
function isoFaceMatrix(
  points: Array<[number, number]>, tex: Array<[number, number]>,
): number[] | null {
  const du = tex[1][0] - tex[0][0];
  const dv = tex[3][1] - tex[0][1];
  if (!du || !dv) return null;
  const a = (points[1][0] - points[0][0]) / du;
  const b = (points[1][1] - points[0][1]) / du;
  const c = (points[3][0] - points[0][0]) / dv;
  const d = (points[3][1] - points[0][1]) / dv;
  const e = points[0][0] - a * tex[0][0] - c * tex[0][1];
  const f = points[0][1] - b * tex[0][0] - d * tex[0][1];
  return [a, b, c, d, e, f];
}

export class ModelRepository {
  readonly atlas: TextureAtlas;
  readonly modelCache: Map<string, Promise<ResolvedModel>>;
  readonly syncModels: Map<string, ResolvedModel>;
  readonly stateCache: Map<number, VariantJson[]>;
  readonly textureKeys: Set<string>;
  readonly faces: Map<number, FaceTemplate[]>;
  readonly icons: Map<number, BlockIcon>;

  constructor(atlas: TextureAtlas) {
    this.atlas = atlas;
    this.modelCache = new Map();
    this.syncModels = new Map();
    this.stateCache = new Map();
    this.textureKeys = new Set();
    this.faces = new Map();
    this.icons = new Map();
  }

  async loadModelJson(path: string): Promise<ResolvedModel> {
    const normalized = stripNamespace(path);
    const cached = this.modelCache.get(normalized);
    if (cached) return cached;

    const promise = (async (): Promise<ResolvedModel> => {
      const json = await fetchJson<ModelJson>(`${ASSET_ROOT}models/${normalized}.json`);
      const parent = json.parent ? await this.loadModelJson(json.parent) : null;
      const textures = { ...(parent?.textures ?? {}), ...(json.textures ?? {}) };
      const model: ResolvedModel = {
        textures,
        elements: json.elements ?? parent?.elements ?? [],
        ambientocclusion: json.ambientocclusion ?? parent?.ambientocclusion ?? true,
        display: { ...(parent?.display ?? {}), ...(json.display ?? {}) },
      };
      for (const value of Object.values(textures)) {
        const ref = typeof value === 'string' ? value : value?.sprite;
        if (typeof ref !== 'string' || ref.startsWith('#')) continue;
        this.textureKeys.add(stripNamespace(ref));
      }
      this.syncModels.set(normalized, model);
      return model;
    })();

    this.modelCache.set(normalized, promise);
    return promise;
  }

  async loadBlockState(block: Block): Promise<VariantJson[] | null> {
    let state: BlockStateJson;
    try {
      state = await fetchJson<BlockStateJson>(`${ASSET_ROOT}blockstates/${block.name}.json`);
    } catch (error) {
      console.warn(`Blockstate missing for ${block.name}`, error);
      return null;
    }
    const applied = pickVariant(state, block.state ?? {});
    const list = Array.isArray(applied) ? applied : applied ? [applied] : [];
    const variants: VariantJson[] = [];
    for (const entry of list) {
      if (!entry?.model) continue;
      await this.loadModelJson(entry.model);
      variants.push(entry);
    }
    if (!variants.length) console.warn(`No usable variant for ${block.name}`);
    return variants;
  }

  async prepare(blocks: Block[]): Promise<string[]> {
    const states = await Promise.all(blocks.map(async (block) => {
      const variants = await this.loadBlockState(block);
      return { id: block.id, variants };
    }));
    for (const entry of states) this.stateCache.set(entry.id, entry.variants ?? []);
    return [...this.textureKeys];
  }

  resolveTexture(
    model: { textures: Record<string, string | { sprite?: string }> },
    reference: string,
  ): string | null {
    let value: string | { sprite?: string } | undefined = reference;
    let guard = 0;
    while (typeof value === 'string' && value.startsWith('#') && guard < 8) {
      value = model.textures[value.slice(1)];
      guard += 1;
    }
    if (value && typeof value === 'object' && typeof value.sprite === 'string') {
      value = value.sprite;
    }
    if (typeof value !== 'string' || value.startsWith('#')) return null;
    return stripNamespace(value);
  }

  build(blocks: Block[]): void {
    for (const block of blocks) {
      const variants = this.stateCache.get(block.id) ?? [];
      const templates: FaceTemplate[] = [];
      let iconTop: IconTexture | null = null;
      let iconNorth: IconTexture | null = null;
      let iconEast: IconTexture | null = null;
      let iconFlat: IconTexture | null = null;
      let isCube = false;
      let isoPivot: [number, number] | null = null;
      const isoQuads: IsoQuad[] = [];

      for (const variant of variants) {
        const model = this.syncModels.get(stripNamespace(variant.model ?? ''));
        if (!model) continue;
        const variantMatrix = rotationMatrix(variant as { x?: number; y?: number; z?: number });
        const variantRotation = new THREE.Matrix4().extractRotation(variantMatrix);
        const guiMatrix = iconGuiMatrix(model);
        const guiRotation = guiMatrix ? new THREE.Matrix4().extractRotation(guiMatrix) : null;
        if (!isoPivot) {
          const pivotPoint = guiMatrix ? rotateArray(guiMatrix, [8, 8, 8]) : [8, 8, 8];
          isoPivot = projectIso(pivotPoint as Point3);
        }

        for (const element of model.elements) {
          if (!element.from || !element.to || !element.faces) continue;
          const from = element.from;
          const to = element.to;
          const full = from[0] === 0 && from[1] === 0 && from[2] === 0
            && to[0] === 16 && to[1] === 16 && to[2] === 16;
          if (full) isCube = true;
          const localMatrix = elementMatrix(element);
          const matrix = variantMatrix.clone();
          if (localMatrix) matrix.multiply(localMatrix);

          for (const faceName of FACE_NAMES) {
            const face = element.faces[faceName];
            if (!face) continue;
            const textureKey = this.resolveTexture(model, face.texture);
            if (!textureKey) continue;
            const corners: Point3[] = [
              facePoint(faceName, 0, 0, from, to),
              facePoint(faceName, 16, 0, from, to),
              facePoint(faceName, 16, 16, from, to),
              facePoint(faceName, 0, 16, from, to),
            ].map((point) => rotateArray(matrix, point));

            const normal = new THREE.Vector3(...FACE_DIR[faceName])
              .applyMatrix4(variantRotation)
              .normalize();
            const edge1 = new THREE.Vector3(...corners[1]).sub(new THREE.Vector3(...corners[0]));
            const edge2 = new THREE.Vector3(...corners[2]).sub(new THREE.Vector3(...corners[0]));
            const flipped = edge1.clone().cross(edge2).dot(normal) < 0;
            if (flipped) corners.reverse();

            const rect = this.atlas.rect(textureKey);
            const uvs = faceUv(face, rect);
            if (flipped) uvs.reverse();

            if (!block.cutout) {
              const isoCorners = guiMatrix
                ? corners.map((point) => rotateArray(guiMatrix, point))
                : corners;
              const isoNormal = guiRotation
                ? normal.clone().applyMatrix4(guiRotation).normalize()
                : normal;
              if (isoNormal.dot(ISO_VIEW) > 0.05) {
                const texCorners = faceUv(face, {
                  u0: 0, v0: 0, u1: 16, v1: 16,
                });
                if (flipped) texCorners.reverse();
                const points = isoCorners.map(projectIso);
                const faceMatrix = isoFaceMatrix(points, texCorners);
                if (faceMatrix) {
                  // Sort by the face center, not the element center: models
                  // like cactus have a full-size element carrying only the up
                  // face, and its element center would tie with the side
                  // planes, painting the sides over the top.
                  const center: Point3 = [
                    (corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) / 4,
                    (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) / 4,
                    (corners[0][2] + corners[1][2] + corners[2][2] + corners[3][2]) / 4,
                  ];
                  if (guiMatrix) {
                    const moved = rotateArray(guiMatrix, center);
                    center[0] = moved[0];
                    center[1] = moved[1];
                    center[2] = moved[2];
                  }
                  const uv = face.uv ?? [0, 0, 16, 16];
                  isoQuads.push({
                    key: textureKey,
                    tint: face.tintindex !== undefined ? block.tint : null,
                    brightness: isoBrightness(isoNormal),
                    matrix: faceMatrix,
                    uv,
                    depth: center[0] * ISO_VIEW.x + center[1] * ISO_VIEW.y + center[2] * ISO_VIEW.z,
                  });
                }
              }
            }

            const scale = 1 / 16;
            const positions = new Float32Array(12);
            const uvArray = new Float32Array(8);
            for (let i = 0; i < 4; i += 1) {
              positions[i * 3] = corners[i][0] * scale;
              positions[i * 3 + 1] = corners[i][1] * scale;
              positions[i * 3 + 2] = corners[i][2] * scale;
              // Keep UVs local to the atlas tile so merged quads can repeat it.
              uvArray[i * 2] = (uvs[i][0] - rect.u0) / (rect.u1 - rect.u0);
              uvArray[i * 2 + 1] = (uvs[i][1] - rect.v0) / (rect.v1 - rect.v0);
            }

            const axisAligned = Math.abs(Math.abs(normal.x) + Math.abs(normal.y) + Math.abs(normal.z) - 1) < 1e-4;
            let cull: Point3 | null = null;
            if (face.cullface) {
              const cullVector = new THREE.Vector3(...FACE_DIR[face.cullface])
                .applyMatrix4(variantRotation)
                .normalize();
              if (Math.abs(cullVector.x) > 0.99) cull = [Math.sign(cullVector.x), 0, 0];
              else if (Math.abs(cullVector.y) > 0.99) cull = [0, Math.sign(cullVector.y), 0];
              else if (Math.abs(cullVector.z) > 0.99) cull = [0, 0, Math.sign(cullVector.z)];
            }

            templates.push({
              positions,
              uvs: uvArray,
              rect: { ...rect },
              normal: [normal.x, normal.y, normal.z],
              cull,
              tint: face.tintindex !== undefined ? block.tint : null,
              ao: (model.ambientocclusion !== false) && axisAligned,
              shade: SHADE[element.shade_direction_override ?? ''] ?? SHADE[faceName],
            });

            const iconTint = face.tintindex !== undefined ? block.tint : null;
            if (faceName === 'up' && !iconTop) iconTop = { key: textureKey, tint: iconTint };
            if (faceName === 'north' && !iconNorth) iconNorth = { key: textureKey, tint: iconTint };
            if (faceName === 'east' && !iconEast) iconEast = { key: textureKey, tint: iconTint };
            if (!iconFlat) iconFlat = { key: textureKey, tint: iconTint };
          }
        }
      }

      this.faces.set(block.id, templates);

      const firstModel = this.syncModels.get(stripNamespace(variants[0]?.model ?? ''));
      const particle = this.resolveTexture(firstModel ?? { textures: {} }, '#particle');
      let icon: BlockIcon;
      if (isCube && iconTop && iconNorth) {
        icon = {
          type: 'cube',
          top: iconTop,
          north: iconNorth,
          east: iconEast ?? iconNorth,
        };
      } else if (!block.cutout && isoQuads.length) {
        isoQuads.sort((a, b) => a.depth - b.depth);
        fitIsoQuads(isoQuads, isoPivot ?? projectIso([8, 8, 8]));
        icon = { type: 'iso', faces: isoQuads };
      } else {
        icon = {
          type: 'flat',
          tex: iconFlat ?? (particle ? { key: particle, tint: block.tint } : { key: 'block/stone', tint: null }),
        };
      }
      this.icons.set(block.id, icon);
    }
  }

  facesFor(id: number): FaceTemplate[] {
    return this.faces.get(id) ?? [];
  }

  iconFor(id: number): BlockIcon {
    return this.icons.get(id) ?? { type: 'flat', tex: { key: 'block/stone', tint: null } };
  }
}
