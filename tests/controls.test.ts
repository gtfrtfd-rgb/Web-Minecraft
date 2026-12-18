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

function keyEvent(
  code: string, target: EventTarget | null = null, repeat = false,
): { event: KeyboardEvent; prevented: boolean } {
  let prevented = false;
  const event = {
    code,
    target,
    repeat,
    preventDefault() { prevented = true; },
  } as unknown as KeyboardEvent;
  return {
    event,
    get prevented() { return prevented; },
  };
}

test('keyboard actions require pointer lock and respect form controls', () => {
  const calls = { respawn: 0, picker: 0, debug: 0, fly: 0, slot: -1 };
  const controls = new Controls({} as unknown as HTMLElement, { yaw: 0, pitch: 0 }, {
    onRespawn: () => { calls.respawn += 1; },
    onTogglePicker: () => { calls.picker += 1; },
    onToggleDebug: () => { calls.debug += 1; },
    onToggleFly: () => { calls.fly += 1; },
    onSelectSlot: (index) => { calls.slot = index; },
  });

  // Without pointer lock the pause-menu shortcuts work, but gameplay keys do not.
  const unlockedR = keyEvent('KeyR');
  controls.onKeyDown(unlockedR.event);
  assert.equal(calls.respawn, 1);
  assert.equal(unlockedR.prevented, false);
  const unlockedE = keyEvent('KeyE');
  controls.onKeyDown(unlockedE.event);
  assert.equal(calls.picker, 1);
  assert.equal(unlockedE.prevented, false);
  const unlockedSpace = keyEvent('Space');
  controls.onKeyDown(unlockedSpace.event);
  assert.equal(unlockedSpace.prevented, false);
  assert.equal(controls.keys.has('Space'), false);
  const unlockedF3 = keyEvent('F3');
  controls.onKeyDown(unlockedF3.event);
  assert.equal(calls.debug, 0);

  // Focused settings inputs/bound buttons keep native keyboard behaviour.
  const input = { tagName: 'INPUT' } as unknown as EventTarget;
  const arrow = keyEvent('ArrowLeft', input);
  controls.onKeyDown(arrow.event);
  assert.equal(arrow.prevented, false);
  const respawnInInput = keyEvent('KeyR', input);
  controls.onKeyDown(respawnInInput.event);
  assert.equal(calls.respawn, 1);
  const pickerInInput = keyEvent('KeyE', input);
  controls.onKeyDown(pickerInInput.event);
  assert.equal(calls.picker, 1);

  // Pointer lock enables gameplay keys even if a button kept focus.
  controls.locked = true;
  const button = { tagName: 'BUTTON' } as unknown as EventTarget;
  const lockedSpace = keyEvent('Space', button);
  controls.onKeyDown(lockedSpace.event);
  assert.equal(lockedSpace.prevented, true);
  assert.equal(controls.keys.has('Space'), true);
  const f3 = keyEvent('F3');
  controls.onKeyDown(f3.event);
  assert.equal(f3.prevented, true);
  assert.equal(calls.debug, 1);
  const keyF = keyEvent('KeyF');
  controls.onKeyDown(keyF.event);
  assert.equal(calls.fly, 1);
  const digit = keyEvent('Digit4');
  controls.onKeyDown(digit.event);
  assert.equal(calls.slot, 3);

  // Repeats add held movement keys but do not retrigger one-shot actions.
  const repeatE = keyEvent('KeyE', null, true);
  controls.onKeyDown(repeatE.event);
  assert.equal(calls.picker, 1);
  assert.equal(controls.keys.has('KeyE'), true);

  controls.enabled = false;
  const disabledF3 = keyEvent('F3');
  controls.onKeyDown(disabledF3.event);
  assert.equal(calls.debug, 1);
});

test('touch mode drives look, buttons and pause without pointer lock', () => {
  const events: boolean[] = [];
  const calls = { break: 0, place: 0 };
  const player = { yaw: 0, pitch: 0 };
  const controls = new Controls({} as unknown as HTMLElement, player, {
    onBreak: () => { calls.break += 1; },
    onPlace: () => { calls.place += 1; },
    onLockChange: (locked) => { events.push(locked); },
  }, true);

  controls.startTouch();
  assert.equal(controls.locked, true);
  assert.deepEqual(events, [true]);

  controls.applyLook(10, 5, 0.01);
  assert.ok(Math.abs(player.yaw + 0.1) < 1e-9);
  assert.ok(Math.abs(player.pitch + 0.05) < 1e-9);
  controls.applyLook(0, -100000, 0.01);
  assert.ok(player.pitch <= Math.PI / 2);

  controls.pressBreak();
  assert.equal(calls.break, 1);
  controls.update(0.3);
  assert.equal(calls.break, 2);
  controls.releaseBreak();
  controls.pressPlace();
  controls.releasePlace();
  assert.equal(calls.place, 1);

  controls.stopTouch();
  assert.equal(controls.locked, false);
  assert.deepEqual(events, [true, false]);
  controls.update(1);
  assert.equal(calls.break, 2);
});
