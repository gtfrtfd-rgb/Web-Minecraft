// Loads the chunks around the starting position before the first frame.
// Terrain generation and meshing are spread across workers when available.

import { runConcurrent } from '../util/async.ts';
import { chunkOrder } from './chunkStream.ts';
import type { ChunkOrderEntry } from './chunkStream.ts';
import type { World } from '../world/world.ts';

export interface InitialGenerator {
  readonly workerCount: number;
  generate(seed: number, cx: number, cz: number): Promise<Uint16Array>;
}

export interface InitialRenderer {
  buildAsync(cx: number, cz: number): Promise<void>;
  buildNow(cx: number, cz: number): void;
}

export interface InitialWorldOptions {
  world: World;
  seed: number;
  centerCx: number;
  centerCz: number;
  radius: number;
  renderer: InitialRenderer;
  generator?: InitialGenerator | null;
  report: (text: string, progress: number) => void;
  nextFrame?: () => Promise<void>;
}

const defaultNextFrame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => resolve()));

export async function loadInitialWorld(options: InitialWorldOptions): Promise<void> {
  const { world, seed, centerCx, centerCz, radius, renderer, report } = options;
  const generator = options.generator ?? null;
  const yieldFrame = options.nextFrame ?? defaultNextFrame;
  const order = chunkOrder(centerCx, centerCz, radius);

  if (generator) {
    let done = 0;
    report('Генерация мира...', 0.82);
    await runConcurrent(order, generator.workerCount, async (entry) => {
      try {
        const data = await generator.generate(seed, entry.cx, entry.cz);
        world.insertGeneratedChunk(entry.cx, entry.cz, data);
      } catch (error) {
        console.warn('Terrain worker failed, generating chunk on main thread', error);
        world.ensureChunk(entry.cx, entry.cz);
      }
      done += 1;
      report('Генерация мира...', 0.82 + (done / order.length) * 0.08);
    });

    done = 0;
    report('Построение чанков...', 0.9);
    await runConcurrent(order, generator.workerCount, async (entry: ChunkOrderEntry) => {
      await renderer.buildAsync(entry.cx, entry.cz);
      done += 1;
      report('Построение чанков...', 0.9 + (done / order.length) * 0.09);
    });
    return;
  }

  report('Генерация мира...', 0.82);
  for (let i = 0; i < order.length; i += 1) {
    const { cx, cz } = order[i];
    world.ensureChunk(cx, cz);
    if (i % 12 === 0) {
      report('Генерация мира...', 0.82 + ((i + 1) / order.length) * 0.08);
      await yieldFrame();
    }
  }
  report('Генерация мира...', 0.9);

  report('Построение чанков...', 0.9);
  for (let i = 0; i < order.length; i += 1) {
    const { cx, cz } = order[i];
    renderer.buildNow(cx, cz);
    if (i % 3 === 0) {
      report('Построение чанков...', 0.9 + ((i + 1) / order.length) * 0.09);
      await yieldFrame();
    }
  }
  report('Построение чанков...', 0.99);
}
