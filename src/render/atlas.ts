// Builds a single texture atlas from the original Minecraft block textures.

import * as THREE from 'three';
import { runConcurrent } from '../util/async.ts';

const TEXTURE_ROOT = 'assets/minecraft/textures/';

export interface AtlasRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

// Cactus textures keep 1px transparent borders with black RGB. The cactus is
// meshed in the opaque layer here, where alpha is ignored, so those pixels
// would draw as dark seams along every edge. Spread the neighboring colors
// into the transparent pixels before the atlas is assembled.
function fillTransparent(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const { width, height } = canvas;
  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;
  for (let pass = 0; pass < 4; pass += 1) {
    const snapshot = new Uint8ClampedArray(data);
    let changed = false;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        if (snapshot[index + 3] !== 0) continue;
        let red = 0;
        let green = 0;
        let blue = 0;
        let count = 0;
        for (let oy = -1; oy <= 1; oy += 1) {
          for (let ox = -1; ox <= 1; ox += 1) {
            const nx = x + ox;
            const ny = y + oy;
            if ((!ox && !oy) || nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const neighbor = (ny * width + nx) * 4;
            if (snapshot[neighbor + 3] === 0) continue;
            red += snapshot[neighbor];
            green += snapshot[neighbor + 1];
            blue += snapshot[neighbor + 2];
            count += 1;
          }
        }
        if (!count) continue;
        data[index] = red / count;
        data[index + 1] = green / count;
        data[index + 2] = blue / count;
        data[index + 3] = 255;
        changed = true;
      }
    }
    if (!changed) break;
  }
  ctx.putImageData(image, 0, 0);
}

export class TextureAtlas {
  readonly tile: number;
  texture: THREE.CanvasTexture | null;
  readonly rects: Map<string, AtlasRect>;
  readonly sources: Map<string, HTMLCanvasElement>;
  canvas: HTMLCanvasElement | null = null;

  constructor() {
    this.tile = 16;
    this.texture = null;
    this.rects = new Map();
    this.sources = new Map();
  }

  async load(keys: string[], onProgress: (progress: number) => void = () => {}): Promise<void> {
    const unique = [...new Set(keys.filter(Boolean))];
    const entries = unique.map((key) => ({
      key,
      source: null as HTMLCanvasElement | null,
    }));
    let loaded = 0;

    // Fetch textures in parallel. Sequential loading stretched startup to one
    // round trip per texture; a small pool keeps memory bounded while the
    // browser overlaps requests and decodes.
    await runConcurrent(unique, 8, async (key, index) => {
      const url = `${TEXTURE_ROOT}${key}.png`;
      const image = await loadImage(url);
      loaded += 1;
      onProgress(loaded / unique.length);

      if (!image) {
        console.warn(`Texture missing: ${key}`);
        return;
      }

      const width = image.naturalWidth;
      const height = image.naturalHeight;
      // Animated textures arrive as a vertical strip of square frames.
      const frameHeight = height > width ? width : height;
      const source = document.createElement('canvas');
      source.width = width;
      source.height = Math.min(frameHeight, height);
      const ctx = source.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        image, 0, 0, width, Math.min(frameHeight, height), 0, 0, width, Math.min(frameHeight, height),
      );
      if (key.startsWith('block/cactus')) fillTransparent(source);
      entries[index].source = source;
      this.sources.set(key, source);
    });

    const tile = this.tile;
    const columns = Math.max(1, Math.ceil(Math.sqrt(entries.length)));
    const rows = Math.ceil(entries.length / columns);
    const canvas = document.createElement('canvas');
    canvas.width = columns * tile;
    canvas.height = rows * tile;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    entries.forEach((entry, index) => {
      const x = index % columns;
      const y = Math.floor(index / columns);
      if (entry.source) {
        ctx.drawImage(
          entry.source,
          0, 0, entry.source.width, entry.source.height,
          x * tile, y * tile, tile, tile,
        );
      } else {
        ctx.fillStyle = '#ff00ff';
        ctx.fillRect(x * tile, y * tile, tile, tile);
        ctx.fillStyle = '#000000';
        ctx.fillRect(x * tile, y * tile, tile, 1);
        ctx.fillRect(x * tile, y * tile, 1, tile);
      }
      const inset = 0.35 / canvas.width;
      this.rects.set(entry.key, {
        u0: (x * tile) / canvas.width + inset,
        v0: (y * tile) / canvas.height + inset,
        u1: ((x + 1) * tile) / canvas.width - inset,
        v1: ((y + 1) * tile) / canvas.height - inset,
      });
    });

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.flipY = false;
    texture.needsUpdate = true;
    this.texture = texture;
    this.canvas = canvas;
  }

  rect(key: string): AtlasRect {
    return this.rects.get(key) ?? this.rects.get('block/stone') ?? {
      u0: 0, v0: 0, u1: 1, v1: 1,
    };
  }

  source(key: string): HTMLCanvasElement | null {
    return this.sources.get(key) ?? null;
  }
}
