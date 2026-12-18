import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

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

function useStorage(storage: Storage | null): void {
  if (storage) {
    (globalThis as { localStorage?: Storage }).localStorage = storage;
  } else {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  }
}

function openRaw(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('minecraft-js', 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('saves')) {
        request.result.createObjectStore('saves');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function putRaw(value: unknown): Promise<void> {
  const db = await openRaw();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('saves', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.objectStore('saves').put(value, 'world');
    });
  } finally {
    db.close();
  }
}

test('loadGame returns null on an empty store', async () => {
  useStorage(new MemoryStorage());
  await clearGame();
  assert.equal(await loadGame(), null);
});

test('saveGame and loadGame round-trip a save object', async () => {
  useStorage(new MemoryStorage());
  await clearGame();
  const save = {
    seed: 42,
    edits: { '1,2,3': 5 },
    player: { x: 1.5, y: 60, z: 2.5, yaw: 0.5, pitch: -0.25, flying: true },
    hotbar: [1, 2, 3],
    selected: 2,
    time: 0.75,
  };
  assert.equal(await saveGame(save), true);
  assert.deepEqual(await loadGame(), save);
});

test('loadGame rejects corrupted data and migrates legacy saves', async () => {
  const storage = new MemoryStorage();
  useStorage(storage);
  await clearGame();

  await putRaw('not-an-object');
  assert.equal(await loadGame(), null);

  storage.setItem('minecraft-js.save.v1', '{not valid json');
  assert.equal(await loadGame(), null);

  const legacy = { seed: 99, edits: { '0,1,0': 3 } };
  storage.setItem('minecraft-js.save.v1', JSON.stringify(legacy));
  assert.deepEqual(await loadGame(), legacy);
  assert.equal(storage.getItem('minecraft-js.save.v1'), null);
  assert.deepEqual(await loadGame(), legacy);
});

test('loadGame filters malformed fields from stored saves', async () => {
  useStorage(new MemoryStorage());
  await clearGame();
  await putRaw({
    version: 'v1',
    seed: 42,
    edits: { '0,4,0': 3, '1,4,1': 1.5, '2,4,2': '4', '3,4,3': Number.NaN },
    player: { x: 1, y: 2, z: 3, yaw: 'north', pitch: Infinity, flying: 'yes' },
    hotbar: [1, 'x', 2.5, null, 3],
    selected: '2',
    time: 0.25,
  });
  assert.deepEqual(await loadGame(), {
    seed: 42,
    edits: { '0,4,0': 3 },
    player: { x: 1, y: 2, z: 3 },
    hotbar: [1, 0, 0, 0, 3],
    time: 0.25,
  });

  await putRaw({ player: { x: 1, y: 2 } });
  assert.deepEqual(await loadGame(), {});
});

test('clearGame removes the stored save and any legacy copy', async () => {
  const storage = new MemoryStorage();
  useStorage(storage);
  assert.equal(await saveGame({ seed: 7 }), true);
  storage.setItem('minecraft-js.save.v1', JSON.stringify({ seed: 7 }));
  await clearGame();
  assert.equal(await loadGame(), null);
  assert.equal(storage.getItem('minecraft-js.save.v1'), null);
});

test('saveGame reports storage failures without throwing', async () => {
  useStorage(new MemoryStorage());
  await clearGame();
  const originalWarn = console.warn;
  console.warn = () => {};
  const storeProto = globalThis.IDBObjectStore.prototype as unknown as {
    put: typeof IDBObjectStore.prototype.put;
    delete: typeof IDBObjectStore.prototype.delete;
  };
  const originalPut = storeProto.put;
  const originalDelete = storeProto.delete;
  try {
    storeProto.put = (() => { throw new Error('quota exceeded'); }) as typeof storeProto.put;
    assert.equal(await saveGame({ seed: 1 }), false);
    storeProto.delete = (() => { throw new Error('denied'); }) as typeof storeProto.delete;
    await assert.doesNotReject(() => clearGame());
  } finally {
    storeProto.put = originalPut;
    storeProto.delete = originalDelete;
    console.warn = originalWarn;
  }
});
