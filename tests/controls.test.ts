import test from 'node:test';
import assert from 'node:assert/strict';

import { Controls } from '../src/player/controls.ts';

function mouse(button: number): MouseEvent {
  return { button, preventDefault() {} } as unknown as MouseEvent;
}

function makeControls() {
  const calls = { break: 0, place: 0, pick: 0 };
  const player = { yaw: 0, pitch: 0 };
  const controls = new Controls({} as unknown as HTMLElement, player, {
    onBreak: () => { calls.break += 1; },
    onPlace: () => { calls.place += 1; },
    onPick: () => { calls.pick += 1; },
  });
  controls.locked = true;
  controls.enabled = true;
  return { controls, calls };
}

test('a single left click breaks exactly one block', () => {
  const { controls, calls } = makeControls();
  controls.onMouseDown(mouse(0));
  for (let i = 0; i < 10; i += 1) controls.update(1 / 60);
  controls.onMouseUp(mouse(0));
  assert.equal(calls.break, 1);
});

test('a single right click places exactly one block', () => {
  const { controls, calls } = makeControls();
  controls.onMouseDown(mouse(2));
  for (let i = 0; i < 10; i += 1) controls.update(1 / 60);
  controls.onMouseUp(mouse(2));
  assert.equal(calls.place, 1);
});

test('holding a button repeats only after the delay', () => {
  const { controls, calls } = makeControls();
  controls.onMouseDown(mouse(0));
  assert.equal(calls.break, 1);
  controls.update(0.1);
  controls.update(0.1);
  assert.equal(calls.break, 1, 'must not repeat before BREAK_DELAY');
  controls.update(0.1);
  assert.equal(calls.break, 2, 'must repeat after BREAK_DELAY');
  controls.onMouseUp(mouse(0));
  controls.update(1);
  assert.equal(calls.break, 2, 'must stop after release');
});

test('holding place repeats on its own timer', () => {
  const { controls, calls } = makeControls();
  controls.onMouseDown(mouse(2));
  assert.equal(calls.place, 1);
  controls.update(0.2);
  assert.equal(calls.place, 1);
  controls.update(0.1);
  assert.equal(calls.place, 2);
  controls.onMouseUp(mouse(2));
  controls.update(1);
  assert.equal(calls.place, 2);
});

test('middle click picks once and does not touch break or place', () => {
  const { controls, calls } = makeControls();
  controls.onMouseDown(mouse(1));
  assert.equal(calls.pick, 1);
  assert.equal(calls.break, 0);
  assert.equal(calls.place, 0);
});
