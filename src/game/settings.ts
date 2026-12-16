// Player settings persisted separately from the world save.

export interface GameSettings {
  sensitivity: number;
  fov: number;
  renderDistance: number;
  invertY: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  sensitivity: 1,
  fov: 74,
  renderDistance: 6,
  invertY: false,
};

// Touch look covers more screen per swipe, so phones start more sensitive and
// with a shorter default view distance.
export const TOUCH_DEFAULT_SETTINGS: GameSettings = {
  ...DEFAULT_SETTINGS,
  sensitivity: 1.6,
  renderDistance: 4,
};

export const SETTINGS_KEY = 'minecraft-js.settings.v1';

export const SENSITIVITY_MIN = 0.4;
export const SENSITIVITY_MAX = 2.5;
export const FOV_MIN = 60;
export const FOV_MAX = 100;
export const RENDER_DISTANCE_MIN = 3;
export const RENDER_DISTANCE_MAX = 8;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function normalizeSettings(
  value: unknown, fallback: GameSettings = DEFAULT_SETTINGS,
): GameSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...fallback };
  const raw = value as Record<string, unknown>;
  return {
    sensitivity: Math.round(clampNumber(
      raw.sensitivity, SENSITIVITY_MIN, SENSITIVITY_MAX, fallback.sensitivity,
    ) * 10) / 10,
    fov: Math.round(clampNumber(raw.fov, FOV_MIN, FOV_MAX, fallback.fov)),
    renderDistance: Math.round(clampNumber(
      raw.renderDistance, RENDER_DISTANCE_MIN, RENDER_DISTANCE_MAX, fallback.renderDistance,
    )),
    invertY: typeof raw.invertY === 'boolean' ? raw.invertY : fallback.invertY,
  };
}

function settingsStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSettings(fallback: GameSettings = DEFAULT_SETTINGS): GameSettings {
  const storage = settingsStorage();
  if (!storage) return { ...fallback };
  try {
    const raw = storage.getItem(SETTINGS_KEY);
    if (!raw) return { ...fallback };
    return normalizeSettings(JSON.parse(raw), fallback);
  } catch {
    return { ...fallback };
  }
}

export function saveSettings(settings: GameSettings): void {
  const storage = settingsStorage();
  if (!storage) return;
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* storage may be unavailable in private mode */
  }
}
