import test from 'node:test';
import assert from 'node:assert/strict';

import { SaveController } from '../src/game/saveController.ts';
import type { SavedGame } from '../src/world/save.ts';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function snapshot(seed: number): SavedGame {
  return {
    version: 1,
    seed,
    edits: {},
    player: { x: 0, y: 10, z: 0, yaw: 0, pitch: 0 },
    hotbar: [],
    selected: 0,
    time: 0.5,
  };
}

test('saveNow queues snapshots in order and never overlaps writes', async () => {
  const gates: Array<Deferred<boolean>> = [];
  const written: number[] = [];
  let snapshots = 0;
  const controller = new SaveController({
    interval: 3,
    snapshot: () => snapshot(++snapshots),
    save: (data) => {
      written.push(data.seed ?? -1);
      const gate = deferred<boolean>();
      gates.push(gate);
      return gate.promise;
    },
  });

  // Nothing is written before the game reports readiness.
  await controller.saveNow();
  assert.equal(controller.writeCount(), 0);
  assert.equal(snapshots, 0);

  controller.setReady(true);
  controller.markDirty();
  const first = controller.saveNow();
  controller.markDirty();
  const second = controller.saveNow();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(written.length, 1);
  assert.deepEqual(written, [1]);
  assert.equal(controller.isDirty(), false);
  assert.equal(controller.writeCount(), 2);

  gates[0].resolve(true);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(written.length, 2);
  assert.deepEqual(written, [1, 2]);
  gates[1].resolve(true);
  await Promise.all([first, second]);
  assert.equal(controller.writeCount(), 2);
});

test('failed writes mark dirty again and report the error without breaking the chain', async () => {
  const errors: unknown[] = [];
  let calls = 0;
  const controller = new SaveController({
    snapshot: () => snapshot(7),
    save: async () => {
      calls += 1;
      if (calls === 1) return false;
      if (calls === 2) throw new Error('disk full');
      return true;
    },
    onError: (error) => errors.push(error),
  });
  controller.setReady(true);

  await controller.saveNow();
  assert.equal(controller.isDirty(), true);
  assert.equal(errors.length, 0);

  await controller.saveNow();
  assert.equal(controller.isDirty(), true);
  assert.equal(errors.length, 1);
  assert.match(String(errors[0]), /disk full/);

  await controller.saveNow();
  assert.equal(controller.isDirty(), false);
  assert.equal(calls, 3);
  await controller.flush();
});

test('tick saves only after the interval when dirty and ready', async () => {
  let writes = 0;
  const controller = new SaveController({
    interval: 2,
    snapshot: () => snapshot(1),
    save: async () => {
      writes += 1;
      return true;
    },
  });

  controller.markDirty();
  controller.tick(10);
  assert.equal(writes, 0);

  controller.setReady(true);
  controller.markDirty();
  controller.tick(1);
  assert.equal(writes, 0);
  controller.tick(1.5);
  await controller.flush();
  assert.equal(writes, 1);
  assert.equal(controller.isDirty(), false);

  // Clean ticks do not write even when the timer keeps growing.
  controller.tick(10);
  await controller.flush();
  assert.equal(writes, 1);

  controller.markDirty();
  controller.tick(3);
  await controller.flush();
  assert.equal(writes, 2);
});
