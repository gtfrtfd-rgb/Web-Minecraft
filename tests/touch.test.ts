import test from 'node:test';
import assert from 'node:assert/strict';

import { STICK_RADIUS, stickVector } from '../src/player/touch.ts';

test('stick vector normalizes and clamps to the stick radius', () => {
  const center = stickVector(0, 0, STICK_RADIUS);
  assert.deepEqual(center, { x: 0, y: 0, distance: 0 });

  const half = stickVector(STICK_RADIUS / 2, 0, STICK_RADIUS);
  assert.equal(half.x, 0.5);
  assert.equal(half.y, 0);
  assert.equal(half.distance, 0.5);

  const edge = stickVector(0, STICK_RADIUS, STICK_RADIUS);
  assert.equal(edge.x, 0);
  assert.equal(edge.y, 1);
  assert.equal(edge.distance, 1);

  const beyond = stickVector(STICK_RADIUS * 3, -STICK_RADIUS * 4, STICK_RADIUS);
  assert.ok(Math.abs(Math.hypot(beyond.x, beyond.y) - 1) < 1e-9);
  assert.equal(beyond.distance, 1);
  assert.ok(beyond.x > 0 && beyond.y < 0);
});
