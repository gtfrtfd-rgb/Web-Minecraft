// Local world persistence in localStorage.

const KEY = 'minecraft-js.save.v1';

export interface SavedPlayer {
  x: number;
  y: number;
  z: number;
  yaw?: number;
  pitch?: number;
  flying?: boolean;
}

export interface SavedGame {
  version?: number;
  seed?: number;
  edits?: Record<string, number>;
  player?: SavedPlayer;
  hotbar?: number[];
  selected?: number;
  time?: number;
}

export function loadGame(): SavedGame | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    return data as SavedGame;
  } catch {
    return null;
  }
}

export function saveGame(data: SavedGame): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch (error) {
    console.warn('Could not save world', error);
    return false;
  }
}

export function clearGame(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
