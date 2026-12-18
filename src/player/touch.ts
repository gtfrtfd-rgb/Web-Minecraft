// Touch controls for phones and tablets: virtual stick, look pad, action buttons.

import type { Controls } from './controls.ts';

export const STICK_RADIUS = 54;
const DEAD_ZONE = 0.24;

export interface StickVector {
  x: number;
  y: number;
  distance: number;
}

// Clamp a pointer offset to a circular stick and report normalized axes.
// x grows to the right, y grows downward, matching screen coordinates.
export function stickVector(dx: number, dy: number, radius = STICK_RADIUS): StickVector {
  const length = Math.sqrt(dx * dx + dy * dy);
  if (length === 0) return { x: 0, y: 0, distance: 0 };
  const scale = length > radius ? radius / length : 1;
  return { x: (dx * scale) / radius, y: (dy * scale) / radius, distance: Math.min(1, length / radius) };
}

export interface TouchCallbacks {
  onPause?: () => void;
  onToggleFullscreen?: () => void;
}

export class TouchControls {
  readonly controls: Controls;
  readonly root: HTMLDivElement;
  readonly look: HTMLDivElement;
  readonly stick: HTMLDivElement;
  readonly knob: HTMLDivElement;

  visible: boolean;
  stickPointer: number | null;
  lookPointer: number | null;
  lookX: number;
  lookY: number;
  stickCenterX: number;
  stickCenterY: number;
  sprint: boolean;

  constructor(controls: Controls, callbacks: TouchCallbacks) {
    this.controls = controls;
    this.visible = false;
    this.stickPointer = null;
    this.lookPointer = null;
    this.lookX = 0;
    this.lookY = 0;
    this.stickCenterX = 0;
    this.stickCenterY = 0;
    this.sprint = false;

    this.root = document.createElement('div');
    this.root.id = 'touch-ui';
    this.root.className = 'touch-ui hidden';

    this.look = document.createElement('div');
    this.look.id = 'touch-look';
    this.look.className = 'touch-look';
    this.root.appendChild(this.look);

    this.stick = document.createElement('div');
    this.stick.id = 'touch-stick';
    this.stick.className = 'touch-stick';
    this.knob = document.createElement('div');
    this.knob.id = 'touch-knob';
    this.knob.className = 'touch-knob';
    this.stick.appendChild(this.knob);
    this.root.appendChild(this.stick);

    const actions = document.createElement('div');
    actions.id = 'touch-actions';
    actions.className = 'touch-actions';
    this.root.appendChild(actions);

    const button = (
      label: string, id: string, extraClass = '',
    ): HTMLButtonElement => {
      const el = document.createElement('button');
      el.type = 'button';
      el.id = id;
      el.className = `touch-btn ${extraClass}`.trim();
      el.textContent = label;
      actions.appendChild(el);
      return el;
    };

    const pause = button('II', 'touch-pause', 'touch-small touch-corner');
    const picker = button('Блоки', 'touch-picker', 'touch-small touch-picker');
    const fullscreen = button('Экран', 'touch-fullscreen', 'touch-small touch-fullscreen');
    const debug = button('F3', 'touch-debug', 'touch-small touch-debug');
    const fly = button('Полёт', 'touch-fly', 'touch-small touch-fly');
    const sprint = button('Бег', 'touch-sprint', 'touch-small touch-sprint');
    const jump = button('↑', 'touch-jump', 'touch-jump');
    const down = button('↓', 'touch-down', 'touch-down');
    const place = button('Ставить', 'touch-place', 'touch-place');
    const breakBtn = button('Копать', 'touch-break', 'touch-break');

    const bindHold = (el: HTMLElement, down: () => void, up: () => void): void => {
      let active: number | null = null;
      const finish = (event: PointerEvent): void => {
        if (active !== event.pointerId) return;
        active = null;
        el.classList.remove('pressed');
        up();
      };
      el.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (active !== null) return;
        active = event.pointerId;
        try { el.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
        el.classList.add('pressed');
        down();
      });
      el.addEventListener('pointerup', finish);
      el.addEventListener('pointercancel', finish);
      el.addEventListener('lostpointercapture', (event) => {
        if (active === event.pointerId) finish(event);
      });
    };

    const bindTap = (el: HTMLElement, run: () => void): void => {
      el.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        el.classList.add('pressed');
      });
      const release = (event: PointerEvent): void => {
        event.preventDefault();
        el.classList.remove('pressed');
      };
      el.addEventListener('pointerup', (event) => {
        release(event);
        run();
      });
      el.addEventListener('pointercancel', release);
      el.addEventListener('contextmenu', (event) => event.preventDefault());
    };

    bindHold(breakBtn, () => controls.pressBreak(), () => controls.releaseBreak());
    bindHold(place, () => controls.pressPlace(), () => controls.releasePlace());
    bindHold(jump, () => controls.keys.add('Space'), () => controls.keys.delete('Space'));
    bindHold(down, () => controls.keys.add('ShiftLeft'), () => controls.keys.delete('ShiftLeft'));

    bindTap(pause, () => callbacks.onPause?.());
    bindTap(picker, () => controls.callbacks.onTogglePicker?.());
    bindTap(fullscreen, () => callbacks.onToggleFullscreen?.());
    bindTap(debug, () => {
      debug.classList.toggle('active');
      controls.callbacks.onToggleDebug?.();
    });
    bindTap(fly, () => controls.callbacks.onToggleFly?.());
    bindTap(sprint, () => {
      this.sprint = !this.sprint;
      sprint.classList.toggle('active', this.sprint);
      if (this.sprint) controls.keys.add('ControlLeft');
      else controls.keys.delete('ControlLeft');
    });

    this.bindLook();
    this.bindStick();
    document.body.appendChild(this.root);
  }

  bindLook(): void {
    const controls = this.controls;
    this.look.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (this.lookPointer !== null) return;
      this.lookPointer = event.pointerId;
      this.lookX = event.clientX;
      this.lookY = event.clientY;
      try { this.look.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
    });
    this.look.addEventListener('pointermove', (event) => {
      if (event.pointerId !== this.lookPointer) return;
      event.preventDefault();
      const dx = event.clientX - this.lookX;
      const dy = event.clientY - this.lookY;
      this.lookX = event.clientX;
      this.lookY = event.clientY;
      controls.applyLook(dx, dy, 0.0042);
    });
    const endLook = (event: PointerEvent): void => {
      if (event.pointerId !== this.lookPointer) return;
      this.lookPointer = null;
    };
    this.look.addEventListener('pointerup', endLook);
    this.look.addEventListener('pointercancel', endLook);
    this.look.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  bindStick(): void {
    const controls = this.controls;
    const keys = controls.keys;
    const releaseKeys = (): void => {
      keys.delete('KeyW');
      keys.delete('KeyA');
      keys.delete('KeyS');
      keys.delete('KeyD');
    };
    this.stick.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.stickPointer !== null) return;
      this.stickPointer = event.pointerId;
      const rect = this.stick.getBoundingClientRect();
      // Re-center on the base; fixed center keeps quick taps predictable.
      this.stickCenterX = rect.left + rect.width / 2;
      this.stickCenterY = rect.top + rect.height / 2;
      try { this.stick.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
      this.updateStick(event.clientX, event.clientY);
    });
    this.stick.addEventListener('pointermove', (event) => {
      if (event.pointerId !== this.stickPointer) return;
      event.preventDefault();
      this.updateStick(event.clientX, event.clientY);
    });
    const end = (event: PointerEvent): void => {
      if (event.pointerId !== this.stickPointer) return;
      this.stickPointer = null;
      this.knob.style.transform = 'translate(-50%, -50%)';
      releaseKeys();
    };
    this.stick.addEventListener('pointerup', end);
    this.stick.addEventListener('pointercancel', end);
    this.stick.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  updateStick(clientX: number, clientY: number): void {
    const v = stickVector(
      clientX - this.stickCenterX,
      clientY - this.stickCenterY,
      STICK_RADIUS,
    );
    this.knob.style.transform = `translate(calc(-50% + ${v.x * STICK_RADIUS}px), calc(-50% + ${v.y * STICK_RADIUS}px))`;

    const keys = this.controls.keys;
    const set = (code: string, active: boolean): void => {
      if (active) keys.add(code);
      else keys.delete(code);
    };
    set('KeyW', -v.y > DEAD_ZONE);
    set('KeyS', v.y > DEAD_ZONE);
    set('KeyD', v.x > DEAD_ZONE);
    set('KeyA', -v.x > DEAD_ZONE);
  }

  setFullscreen(active: boolean): void {
    const el = this.root.querySelector<HTMLButtonElement>('#touch-fullscreen');
    if (!el) return;
    el.textContent = active ? 'Выйти' : 'Экран';
    el.classList.toggle('active', active);
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.root.classList.toggle('hidden', !visible);
    document.body.classList.toggle('touch-playing', visible);
    if (!visible) {
      if (this.stickPointer !== null) {
        try { this.stick.releasePointerCapture(this.stickPointer); } catch { /* not captured */ }
      }
      if (this.lookPointer !== null) {
        try { this.look.releasePointerCapture(this.lookPointer); } catch { /* not captured */ }
      }
      this.stickPointer = null;
      this.lookPointer = null;
      this.knob.style.transform = 'translate(-50%, -50%)';
      this.controls.releaseBreak();
      this.controls.releasePlace();
      this.controls.keys.delete('Space');
      this.controls.keys.delete('ShiftLeft');
      this.controls.keys.delete('KeyW');
      this.controls.keys.delete('KeyA');
      this.controls.keys.delete('KeyS');
      this.controls.keys.delete('KeyD');
      if (this.sprint) {
        this.sprint = false;
        this.controls.keys.delete('ControlLeft');
        this.root.querySelector('#touch-sprint')?.classList.remove('active');
      }
    }
  }
}
