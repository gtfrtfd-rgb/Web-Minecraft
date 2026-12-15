import test from 'node:test';
import assert from 'node:assert/strict';

import { loadGame, saveGame, clearGame } from '../src/world/save.ts';

class MemoryStorage implements Storage {
  readonly data = new Map<string, string>();

  get length(): number {
    return this.data.size;
  }

  clear(): void {
    this.data.clear();
  }

  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }
}

function useStorage(storage: Storage): void {
  (globalThis as { localStorage?: Storage }).localStorage = storage;
}

test('loadGame returns null on an empty store', () => {
  useStorage(new MemoryStorage());
  assert.equal(loadGame(), null);
});

test('saveGame and loadGame round-trip a save object', () => {
  const storage = new MemoryStorage();
  useStorage(storage);
  const save = { seed: 42, edits: { '1,2,3': 5 }, position: { x: 1.5, y: 60, z: 2.5 } };
  assert.equal(saveGame(save), true);
  assert.deepEqual(loadGame(), save);
  assert.equal(storage.data.size, 1);
});

test('loadGame rejects corrupted json', () => {
  const storage = new MemoryStorage();
  useStorage(storage);
  storage.setItem('minecraft-js.save.v1', '{not valid json');
  assert.equal(loadGame(), null);
  storage.setItem('minecraft-js.save.v1', 'null');
  assert.equal(loadGame(), null);
});

test('clearGame removes the stored save', () => {
  useStorage(new MemoryStorage());
  saveGame({ seed: 7 });
  clearGame();
  assert.equal(loadGame(), null);
});

test('saveGame reports storage failures without throwing', () => {
  const failing: Storage = {
    length: 0,
    clear: () => {},
    key: () => null,
    getItem: () => null,
    setItem: () => { throw new Error('quota exceeded'); },
    removeItem: () => { throw new Error('denied'); },
  };
  useStorage(failing);
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(saveGame({ seed: 1 }), false);
    assert.doesNotThrow(() => clearGame());
  } finally {
    console.warn = originalWarn;
  }
});
