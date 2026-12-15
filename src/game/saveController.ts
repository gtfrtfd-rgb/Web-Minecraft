// Serialises world saves: snapshots are queued in order so an older write
// can never finish after a newer one and overwrite it.

import type { SavedGame } from '../world/save.ts';

export interface SaveControllerOptions {
  snapshot: () => SavedGame;
  save: (data: SavedGame) => Promise<boolean>;
  interval?: number;
  onError?: (error: unknown) => void;
}

export class SaveController {
  private readonly snapshot: () => SavedGame;
  private readonly save: (data: SavedGame) => Promise<boolean>;
  private readonly interval: number;
  private readonly onError: (error: unknown) => void;
  private ready: boolean;
  private dirty: boolean;
  private timer: number;
  private chain: Promise<void>;
  private writes: number;

  constructor(options: SaveControllerOptions) {
    this.snapshot = options.snapshot;
    this.save = options.save;
    this.interval = options.interval ?? 3;
    this.onError = options.onError ?? (() => {});
    this.ready = false;
    this.dirty = false;
    this.timer = 0;
    this.chain = Promise.resolve();
    this.writes = 0;
  }

  setReady(value: boolean): void {
    this.ready = value;
  }

  markDirty(): void {
    this.dirty = true;
  }

  isDirty(): boolean {
    return this.dirty;
  }

  writeCount(): number {
    return this.writes;
  }

  // Queues a snapshot right now, even while another write is still running.
  saveNow(): Promise<void> {
    if (!this.ready) return this.chain;
    const data = this.snapshot();
    this.dirty = false;
    this.timer = 0;
    this.writes += 1;
    const run = this.chain.then(async () => {
      const ok = await this.save(data);
      if (!ok) this.dirty = true;
    });
    this.chain = run.catch((error: unknown) => {
      this.onError(error);
      this.dirty = true;
    });
    return this.chain;
  }

  // Called once per frame while the game is running.
  tick(dt: number): void {
    if (!this.ready) return;
    this.timer += dt;
    if (this.dirty && this.timer > this.interval) void this.saveNow();
  }

  flush(): Promise<void> {
    return this.chain;
  }
}
