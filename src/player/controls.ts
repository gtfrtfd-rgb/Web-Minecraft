// Keyboard, mouse and pointer-lock controls.

const SENSITIVITY = 0.0022;
const BREAK_DELAY = 0.22;
const PLACE_DELAY = 0.24;

export interface ControlsPlayer {
  yaw: number;
  pitch: number;
}

export interface ControlsCallbacks {
  onLockChange?: (locked: boolean) => void;
  onBreak?: () => void;
  onPlace?: () => void;
  onPick?: () => void;
  onSelectSlot?: (index: number) => void;
  onScroll?: (direction: number) => void;
  onToggleFly?: () => void;
  onToggleDebug?: () => void;
  onTogglePicker?: () => void;
  onRespawn?: () => void;
}

export class Controls {
  readonly canvas: HTMLElement;
  readonly player: ControlsPlayer;
  readonly callbacks: ControlsCallbacks;
  readonly keys: Set<string>;
  locked: boolean;
  breakHeld: boolean;
  placeHeld: boolean;
  breakTimer: number;
  placeTimer: number;
  enabled: boolean;

  onContextMenu: (event: Event) => void;
  onBlur: () => void;

  constructor(canvas: HTMLElement, player: ControlsPlayer, callbacks: ControlsCallbacks) {
    this.canvas = canvas;
    this.player = player;
    this.callbacks = callbacks;
    this.keys = new Set();
    this.locked = false;
    this.breakHeld = false;
    this.placeHeld = false;
    this.breakTimer = 0;
    this.placeTimer = 0;
    this.enabled = true;

    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    this.onMouseMove = this.onMouseMove.bind(this);
    this.onMouseDown = this.onMouseDown.bind(this);
    this.onMouseUp = this.onMouseUp.bind(this);
    this.onWheel = this.onWheel.bind(this);
    this.onLockChange = this.onLockChange.bind(this);
    this.onContextMenu = (event) => event.preventDefault();
    this.onBlur = () => this.clearKeys();
  }

  attach(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('pointerlockchange', this.onLockChange);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  requestPointerLock(): void {
    const canvas = this.canvas as HTMLElement & {
      requestPointerLock?: (options?: { unadjustedMovement?: boolean }) => Promise<void> | undefined;
    };
    if (document.pointerLockElement === canvas) {
      this.locked = true;
      return;
    }
    const promise = canvas.requestPointerLock?.({ unadjustedMovement: true });
    if (promise?.catch) {
      promise.catch(() => {
        try {
          const fallback = canvas.requestPointerLock?.();
          fallback?.catch?.(() => {
            /* pointer lock unavailable */
          });
        } catch {
          /* pointer lock unavailable */
        }
      });
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  clearKeys(): void {
    this.keys.clear();
    this.breakHeld = false;
    this.placeHeld = false;
  }

  onLockChange(): void {
    this.locked = document.pointerLockElement === this.canvas;
    if (!this.locked) this.clearKeys();
    this.callbacks.onLockChange?.(this.locked);
  }

  onKeyDown(event: KeyboardEvent): void {
    if (event.code === 'F3') event.preventDefault();
    if (event.code === 'Space') event.preventDefault();
    if (event.code.startsWith('Arrow')) event.preventDefault();
    if (event.repeat) {
      this.keys.add(event.code);
      return;
    }
    this.keys.add(event.code);

    if (event.code === 'KeyF') this.callbacks.onToggleFly?.();
    if (event.code === 'F3') this.callbacks.onToggleDebug?.();
    if (event.code === 'KeyE') this.callbacks.onTogglePicker?.();
    if (event.code === 'KeyR' && !this.locked) this.callbacks.onRespawn?.();
    if (event.code.startsWith('Digit')) {
      const value = Number(event.code.slice(5));
      if (value >= 1 && value <= 9) this.callbacks.onSelectSlot?.(value - 1);
    }
  }

  onKeyUp(event: KeyboardEvent): void {
    this.keys.delete(event.code);
  }

  onMouseMove(event: MouseEvent): void {
    if (!this.locked || !this.enabled) return;
    this.player.yaw -= event.movementX * SENSITIVITY;
    this.player.pitch -= event.movementY * SENSITIVITY;
    const limit = Math.PI / 2 - 0.01;
    this.player.pitch = Math.max(-limit, Math.min(limit, this.player.pitch));
  }

  onMouseDown(event: MouseEvent): void {
    if (!this.locked || !this.enabled) return;
    if (event.button === 0) {
      this.breakHeld = true;
      this.breakTimer = BREAK_DELAY;
      this.callbacks.onBreak?.();
    } else if (event.button === 2) {
      this.placeHeld = true;
      this.placeTimer = PLACE_DELAY;
      this.callbacks.onPlace?.();
    } else if (event.button === 1) {
      event.preventDefault();
      this.callbacks.onPick?.();
    }
  }

  onMouseUp(event: MouseEvent): void {
    if (event.button === 0) this.breakHeld = false;
    if (event.button === 2) this.placeHeld = false;
  }

  onWheel(event: WheelEvent): void {
    if (!this.locked) return;
    event.preventDefault();
    this.callbacks.onScroll?.(event.deltaY > 0 ? 1 : -1);
  }

  update(dt: number): void {
    if (!this.locked || !this.enabled) return;
    if (this.breakHeld) {
      this.breakTimer -= dt;
      if (this.breakTimer <= 0) {
        this.breakTimer = BREAK_DELAY;
        this.callbacks.onBreak?.();
      }
    }
    if (this.placeHeld) {
      this.placeTimer -= dt;
      if (this.placeTimer <= 0) {
        this.placeTimer = PLACE_DELAY;
        this.callbacks.onPlace?.();
      }
    }
  }
}
