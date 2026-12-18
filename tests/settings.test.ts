import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS, TOUCH_DEFAULT_SETTINGS, loadSettings, normalizeSettings, saveSettings,
} from '../src/game/settings.ts';

test('settings normalize clamps ranges and falls back on junk', () => {
  assert.deepEqual(normalizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings('nope'), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings({
    sensitivity: 99,
    fov: 10,
    renderDistance: 2,
    invertY: 'yes',
  }), {
    sensitivity: 2.5,
    fov: 60,
    renderDistance: 3,
    invertY: false,
  });
  assert.deepEqual(normalizeSettings({
    sensitivity: 1.234,
    fov: 90,
    renderDistance: 10,
    invertY: true,
  }), {
    sensitivity: 1.2,
    fov: 90,
    renderDistance: 10,
    invertY: true,
  });
  assert.equal(normalizeSettings({ renderDistance: 99 }).renderDistance, 10);
});

test('touch defaults use higher look sensitivity and shorter view distance', () => {
  assert.ok(TOUCH_DEFAULT_SETTINGS.sensitivity > DEFAULT_SETTINGS.sensitivity);
  assert.equal(TOUCH_DEFAULT_SETTINGS.sensitivity, 1.6);
  assert.equal(TOUCH_DEFAULT_SETTINGS.renderDistance, 4);
  assert.deepEqual(
    loadSettings(TOUCH_DEFAULT_SETTINGS),
    TOUCH_DEFAULT_SETTINGS,
  );
});

test('settings load and save round-trip through storage', () => {
  const store = new Map<string, string>();
  const fake = {
    getItem: (key: string) => (store.has(key) ? store.get(key) as string : null),
    setItem: (key: string, value: string) => { store.set(key, value); },
  };
  const globalWithStorage = globalThis as { localStorage?: unknown };
  const previous = globalWithStorage.localStorage;
  globalWithStorage.localStorage = fake;
  try {
    assert.deepEqual(loadSettings(), DEFAULT_SETTINGS);
    saveSettings({ sensitivity: 1.6, fov: 88, renderDistance: 5, invertY: true });
    assert.deepEqual(loadSettings(), {
      sensitivity: 1.6,
      fov: 88,
      renderDistance: 5,
      invertY: true,
    });
    assert.deepEqual(loadSettings({ ...DEFAULT_SETTINGS, renderDistance: 4 }), {
      sensitivity: 1.6,
      fov: 88,
      renderDistance: 5,
      invertY: true,
    });
  } finally {
    if (previous === undefined) delete globalWithStorage.localStorage;
    else globalWithStorage.localStorage = previous;
  }
});
