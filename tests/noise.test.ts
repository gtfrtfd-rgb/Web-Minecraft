import test from 'node:test';
import assert from 'node:assert/strict';

import {
  hash2i, hashString, mulberry32, noise2, fbm2, smoothstep, clamp,
} from '../src/util/noise.ts';

test('hash2i is deterministic and stays in [0, 1)', () => {
  for (let x = -8; x <= 8; x += 1) {
    for (let z = -8; z <= 8; z += 1) {
      const a = hash2i(x, z, 42);
      const b = hash2i(x, z, 42);
      assert.equal(a, b);
      assert.ok(a >= 0 && a < 1, `hash2i(${x}, ${z}) = ${a}`);
    }
  }
  assert.notEqual(hash2i(3, 5, 1), hash2i(3, 5, 2));
  assert.notEqual(hash2i(3, 5, 1), hash2i(5, 3, 1));
});

test('mulberry32 reproduces the same sequence for the same seed', () => {
  const first = mulberry32(123456);
  const second = mulberry32(123456);
  const values = [];
  for (let i = 0; i < 64; i += 1) {
    const value = first();
    assert.equal(value, second());
    assert.ok(value >= 0 && value < 1);
    values.push(value);
  }
  assert.ok(new Set(values).size > 60);
});

test('hashString is stable and distinguishes text', () => {
  assert.equal(hashString('minecraft'), hashString('minecraft'));
  assert.notEqual(hashString('stone'), hashString('dirt'));
  assert.ok(Number.isInteger(hashString('grass_block')));
});

test('noise2 is deterministic, bounded and continuous', () => {
  for (let i = 0; i < 32; i += 1) {
    const x = i * 0.37 - 5;
    const z = i * -0.21 + 2;
    const value = noise2(x, z, 9);
    assert.equal(value, noise2(x, z, 9));
    assert.ok(value >= -1 && value <= 1, `noise2 out of range: ${value}`);
    const nearby = noise2(x + 1e-4, z, 9);
    assert.ok(Math.abs(value - nearby) < 0.01);
  }
  // Lattice points land exactly on corners.
  assert.equal(noise2(0, 0, 0), hash2i(0, 0, 0) * 2 - 1);
});

test('fbm2 is deterministic and bounded for several octave counts', () => {
  for (const octaves of [1, 2, 4, 6]) {
    for (let i = 0; i < 24; i += 1) {
      const value = fbm2(i * 0.13, i * -0.07, octaves, 77);
      assert.equal(value, fbm2(i * 0.13, i * -0.07, octaves, 77));
      assert.ok(value >= -1 && value <= 1, `fbm2 out of range: ${value}`);
    }
  }
});

test('smoothstep clamps and is monotonic', () => {
  assert.equal(smoothstep(0, 1, -1), 0);
  assert.equal(smoothstep(0, 1, 0), 0);
  assert.equal(smoothstep(0, 1, 1), 1);
  assert.equal(smoothstep(0, 1, 2), 1);
  assert.equal(smoothstep(0, 1, 0.5), 0.5);
  let previous = -Infinity;
  for (let t = -0.5; t <= 1.5; t += 0.05) {
    const value = smoothstep(0, 1, t);
    assert.ok(value >= previous);
    previous = value;
  }
});

test('clamp bounds values on both sides', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-3, 0, 10), 0);
  assert.equal(clamp(42, 0, 10), 10);
  assert.equal(clamp(0, 0, 0), 0);
});
