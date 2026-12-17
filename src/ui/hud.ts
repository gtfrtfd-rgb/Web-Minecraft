// HUD: hotbar, block picker, loading/pause overlay and debug panel.

import { BLOCK_BY_ID } from '../world/blocks.ts';
import type { Block } from '../world/blocks.ts';
import type { TextureAtlas } from '../render/atlas.ts';
import type { BlockIcon } from '../render/models.ts';
import {
  DEFAULT_SETTINGS, normalizeSettings,
} from '../game/settings.ts';
import type { GameSettings } from '../game/settings.ts';

const ASSET_GUI = 'assets/minecraft/textures/gui/';

interface Crop {
  source: HTMLCanvasElement;
  x: number;
  y: number;
  width: number;
  height: number;
}

const opaqueCropCache = new WeakMap<HTMLCanvasElement, Crop>();

// Some block textures carry fully transparent border pixels (cactus, leaves,
// glass). Stretching the whole sprite onto an icon face would expose the dark
// slot background along those borders, so crop to the opaque bounding box.
function opaqueCrop(source: HTMLCanvasElement): Crop {
  const cached = opaqueCropCache.get(source);
  if (cached) return cached;
  const fallback: Crop = { source, x: 0, y: 0, width: source.width, height: source.height };
  const ctx = source.getContext?.('2d', { willReadFrequently: true });
  if (!ctx) {
    opaqueCropCache.set(source, fallback);
    return fallback;
  }
  const { width, height } = source;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const result: Crop = maxX < minX
    ? fallback
    : {
      source, x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1,
    };
  if (maxX >= minX) {
    // Drop sparse border lines too. Cactus side textures carry a few stray
    // opaque pixels in an otherwise transparent 1px border; leaving that
    // border in place draws a dark seam along the cube edges.
    const opaqueAt = (x: number, y: number): boolean => data[(y * width + x) * 4 + 3] > 0;
    const sparseColumn = (x: number): boolean => {
      let count = 0;
      for (let y = minY; y <= maxY; y += 1) if (opaqueAt(x, y)) count += 1;
      return count * 2 <= maxY - minY + 1;
    };
    const sparseRow = (y: number): boolean => {
      let count = 0;
      for (let x = minX; x <= maxX; x += 1) if (opaqueAt(x, y)) count += 1;
      return count * 2 <= maxX - minX + 1;
    };
    while (minX < maxX && sparseColumn(minX)) minX += 1;
    while (maxX > minX && sparseColumn(maxX)) maxX -= 1;
    while (minY < maxY && sparseRow(minY)) minY += 1;
    while (maxY > minY && sparseRow(maxY)) maxY -= 1;
    result.x = minX;
    result.y = minY;
    result.width = maxX - minX + 1;
    result.height = maxY - minY + 1;
  }
  opaqueCropCache.set(source, result);
  return result;
}

const notchCache = new Map<string, HTMLCanvasElement>();

function notchSource(
  atlas: TextureAtlas, key: string, tint: number | null | undefined,
): HTMLCanvasElement | null {
  const base = atlas.source(key) ?? atlas.source('block/stone');
  if (!base) return null;
  if (tint === null || tint === undefined) return base;
  const cacheKey = `${key}|${tint}`;
  const cached = notchCache.get(cacheKey);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = base.width;
  canvas.height = base.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return base;
  ctx.drawImage(base, 0, 0);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = `#${tint.toString(16).padStart(6, '0')}`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(base, 0, 0);
  notchCache.set(cacheKey, canvas);
  return canvas;
}

interface HudCallbacks {
  onPlay?: () => void;
  onReset?: () => void;
  onSelectBlock?: (id: number) => void;
  onPickerClose?: () => void;
  onHotbarSlot?: (index: number) => void;
  onToggleFullscreen?: () => void;
  onSettingsChange?: (settings: GameSettings) => void;
  onExitToMenu?: () => void;
}

interface HotbarSlot {
  root: HTMLDivElement;
  canvas: HTMLCanvasElement;
}

function drawIcon(canvas: HTMLCanvasElement, icon: BlockIcon, atlas: TextureAtlas): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = false;
  ctx.scale(canvas.width / 32, canvas.height / 32);

  const drawFace = (
    source: HTMLCanvasElement | null,
    ax: number, ay: number,
    ux: number, uy: number,
    vx: number, vy: number,
    brightness: number,
  ): void => {
    if (!source) return;
    const crop = opaqueCrop(source);
    ctx.save();
    ctx.setTransform(
      canvas.width / 32 * (ux / 16), canvas.height / 32 * (uy / 16),
      canvas.width / 32 * (vx / 16), canvas.height / 32 * (vy / 16),
      canvas.width / 32 * ax, canvas.height / 32 * ay,
    );
    ctx.filter = `brightness(${brightness})`;
    ctx.drawImage(crop.source, crop.x, crop.y, crop.width, crop.height, 0, 0, 16, 16);
    ctx.restore();
    ctx.filter = 'none';
  };

  if (icon.type === 'cube') {
    const top = notchSource(atlas, icon.top.key, icon.top.tint);
    const north = notchSource(atlas, icon.north.key, icon.north.tint);
    const east = notchSource(atlas, icon.east.key, icon.east.tint);
    drawFace(top, 2, 8, 14, -7, 14, 7, 1);
    drawFace(north, 2, 8, 14, 7, 0, 14, 0.72);
    drawFace(east, 16, 15, 14, -7, 0, 14, 0.86);
  } else if (icon.type === 'iso') {
    const unit = canvas.width / 32;
    for (const face of icon.faces) {
      const source = notchSource(atlas, face.key, face.tint);
      if (!source) continue;
      const m = face.matrix;
      const uv = face.uv;
      const uSpan = uv[2] - uv[0];
      const vSpan = uv[3] - uv[1];
      if (!uSpan || !vSpan) continue;
      ctx.save();
      ctx.setTransform(unit * m[0], unit * m[1], unit * m[2], unit * m[3], unit * m[4], unit * m[5]);
      ctx.filter = `brightness(${face.brightness})`;
      ctx.drawImage(
        source,
        (uv[0] / 16) * source.width,
        (uv[1] / 16) * source.height,
        (uSpan / 16) * source.width,
        (vSpan / 16) * source.height,
        uv[0], uv[1], uSpan, vSpan,
      );
      ctx.restore();
    }
    ctx.filter = 'none';
  } else {
    const source = notchSource(atlas, icon.tex.key, icon.tex.tint);
    if (source) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(source, 0, 0, source.width, source.height, 5, 5, 22, 22);
    }
  }

  // Hard-cut the outline: transformed faces land on fractional pixels, and
  // the semi-transparent fringe reads as a dark border on the slot background.
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  for (let i = 3; i < data.length; i += 4) {
    data[i] = data[i] >= 128 ? 255 : 0;
  }
  ctx.putImageData(pixels, 0, 0);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function requireElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element: #${id}`);
  return element as T;
}

export class Hud {
  readonly root: HTMLElement;
  readonly hotbar: HTMLElement;
  readonly hotbarSlots: HTMLElement;
  readonly selection: HTMLElement;
  readonly toast: HTMLElement;
  readonly debug: HTMLElement;
  readonly waterTint: HTMLElement;
  readonly picker: HTMLElement;
  readonly pickerGrid: HTMLElement;
  readonly overlay: HTMLElement;
  readonly overlayStatus: HTMLElement;
  readonly progress: HTMLElement;
  readonly progressBar: HTMLElement;
  readonly playButton: HTMLButtonElement;
  readonly controlsList: HTMLElement;
  readonly controlsListTouch: HTMLElement;
  readonly resetButton: HTMLButtonElement;
  readonly loadingTitle: HTMLElement;
  readonly pickerClose: HTMLButtonElement;
  readonly fullscreenButton: HTMLButtonElement;
  readonly menuCard: HTMLElement;
  readonly pauseCard: HTMLElement;
  readonly resumeButton: HTMLButtonElement;
  readonly pauseSettingsButton: HTMLButtonElement;
  readonly pauseFullscreenButton: HTMLButtonElement;
  readonly exitMenuButton: HTMLButtonElement;
  readonly settingsButton: HTMLButtonElement;
  readonly settingsPanel: HTMLElement;
  readonly settingsBack: HTMLButtonElement;
  readonly settingsReset: HTMLButtonElement;
  readonly settingSensitivity: HTMLInputElement;
  readonly settingSensitivityValue: HTMLOutputElement;
  readonly settingFov: HTMLInputElement;
  readonly settingFovValue: HTMLOutputElement;
  readonly settingRenderDistance: HTMLInputElement;
  readonly settingRenderDistanceValue: HTMLOutputElement;
  readonly settingInvertY: HTMLInputElement;

  readonly slots: HotbarSlot[];
  icons: Map<number, BlockIcon>;
  atlas: TextureAtlas | null;
  blocks: Block[];
  selected: number;
  hotbarIds: number[];
  toastTimer: ReturnType<typeof setTimeout> | number;
  onSelectBlock: ((id: number) => void) | null;
  onPlay: (() => void) | null = null;
  onReset: (() => void) | null = null;
  onPickerClose: (() => void) | null = null;
  onHotbarSlot: ((index: number) => void) | null = null;
  onToggleFullscreen: (() => void) | null = null;
  onSettingsChange: ((settings: GameSettings) => void) | null = null;
  onExitToMenu: (() => void) | null = null;
  defaultSettings: GameSettings;
  settingsReturn: 'menu' | 'pause';

  constructor() {
    this.root = requireElement('hud');
    this.hotbar = requireElement('hotbar');
    this.hotbarSlots = requireElement('hotbar-slots');
    this.selection = requireElement('hotbar-selection');
    this.toast = requireElement('toast');
    this.debug = requireElement('debug');
    this.waterTint = requireElement('water-tint');
    this.picker = requireElement('picker');
    this.pickerGrid = requireElement('picker-grid');
    this.overlay = requireElement('overlay');
    this.overlayStatus = requireElement('overlay-status');
    this.progress = requireElement('progress');
    this.progressBar = requireElement('progress-bar');
    this.playButton = requireElement<HTMLButtonElement>('play-button');
    this.controlsList = requireElement('overlay-controls');
    this.controlsListTouch = requireElement('overlay-controls-touch');
    this.resetButton = requireElement<HTMLButtonElement>('reset-button');
    this.loadingTitle = requireElement('overlay-title');
    this.pickerClose = requireElement<HTMLButtonElement>('picker-close');
    this.fullscreenButton = requireElement<HTMLButtonElement>('fullscreen-button');
    this.menuCard = requireElement('overlay-menu-card');
    this.pauseCard = requireElement('overlay-pause-card');
    this.resumeButton = requireElement<HTMLButtonElement>('resume-button');
    this.pauseSettingsButton = requireElement<HTMLButtonElement>('pause-settings-button');
    this.pauseFullscreenButton = requireElement<HTMLButtonElement>('pause-fullscreen-button');
    this.exitMenuButton = requireElement<HTMLButtonElement>('exit-menu-button');
    this.settingsButton = requireElement<HTMLButtonElement>('settings-button');
    this.settingsPanel = requireElement('settings-panel');
    this.settingsBack = requireElement<HTMLButtonElement>('settings-back');
    this.settingsReset = requireElement<HTMLButtonElement>('settings-reset');
    this.settingSensitivity = requireElement<HTMLInputElement>('setting-sensitivity');
    this.settingSensitivityValue = requireElement<HTMLOutputElement>('setting-sensitivity-value');
    this.settingFov = requireElement<HTMLInputElement>('setting-fov');
    this.settingFovValue = requireElement<HTMLOutputElement>('setting-fov-value');
    this.settingRenderDistance = requireElement<HTMLInputElement>('setting-render-distance');
    this.settingRenderDistanceValue = requireElement<HTMLOutputElement>('setting-render-distance-value');
    this.settingInvertY = requireElement<HTMLInputElement>('setting-invert-y');

    this.slots = [];
    this.icons = new Map();
    this.atlas = null;
    this.blocks = [];
    this.selected = 0;
    this.hotbarIds = [];
    this.toastTimer = 0;
    this.onSelectBlock = null;
    this.onHotbarSlot = null;
    this.onToggleFullscreen = null;
    this.onSettingsChange = null;
    this.onExitToMenu = null;
    this.defaultSettings = { ...DEFAULT_SETTINGS };
    this.settingsReturn = 'menu';
  }

  init(
    atlas: TextureAtlas, blocks: Block[], icons: Map<number, BlockIcon>, initialHotbar: number[],
  ): void {
    this.atlas = atlas;
    this.blocks = blocks;
    this.icons = icons;
    this.hotbarSlots.innerHTML = '';
    for (let i = 0; i < 9; i += 1) {
      const slot = document.createElement('div');
      slot.className = 'hotbar-slot';
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      slot.appendChild(canvas);
      const index = document.createElement('span');
      index.className = 'slot-index';
      index.textContent = String(i + 1);
      slot.appendChild(index);
      slot.addEventListener('click', (event) => {
        event.stopPropagation();
        this.onHotbarSlot?.(i);
      });
      this.hotbarSlots.appendChild(slot);
      this.slots.push({ root: slot, canvas });
    }
    this.setHotbar(initialHotbar, 0);
    this.buildPicker();
    this.playButton.addEventListener('click', () => this.onPlay?.());
    this.pickerClose.addEventListener('click', (event) => {
      event.stopPropagation();
      this.onPickerClose?.();
    });
    this.fullscreenButton.addEventListener('click', (event) => {
      event.stopPropagation();
      this.onToggleFullscreen?.();
    });
    this.resetButton.addEventListener('click', () => {
      if (window.confirm('Удалить сохранение и начать новый мир?')) this.onReset?.();
    });
    this.settingsButton.addEventListener('click', () => this.openSettings('menu'));
    this.pauseSettingsButton.addEventListener('click', () => this.openSettings('pause'));
    this.settingsBack.addEventListener('click', () => this.closeSettings());
    this.resumeButton.addEventListener('click', () => this.onPlay?.());
    this.pauseFullscreenButton.addEventListener('click', (event) => {
      event.stopPropagation();
      this.onToggleFullscreen?.();
    });
    this.exitMenuButton.addEventListener('click', () => this.onExitToMenu?.());
    const emitSettings = (): void => {
      this.updateSettingsOutputs();
      this.onSettingsChange?.(this.readSettings());
    };
    for (const input of [this.settingSensitivity, this.settingFov, this.settingRenderDistance]) {
      input.addEventListener('input', emitSettings);
    }
    this.settingInvertY.addEventListener('change', emitSettings);
    this.settingsReset.addEventListener('click', () => {
      this.applySettings(this.defaultSettings);
      this.onSettingsChange?.({ ...this.defaultSettings });
    });
    this.picker.addEventListener('click', (event) => {
      if (event.target === this.picker) this.onPickerClose?.();
    });
  }

  setCallbacks(callbacks: HudCallbacks): void {
    this.onPlay = callbacks.onPlay ?? null;
    this.onReset = callbacks.onReset ?? null;
    this.onSelectBlock = callbacks.onSelectBlock ?? null;
    this.onPickerClose = callbacks.onPickerClose ?? null;
    this.onHotbarSlot = callbacks.onHotbarSlot ?? null;
    this.onToggleFullscreen = callbacks.onToggleFullscreen ?? null;
    this.onSettingsChange = callbacks.onSettingsChange ?? null;
    this.onExitToMenu = callbacks.onExitToMenu ?? null;
  }

  setDefaultSettings(settings: GameSettings): void {
    this.defaultSettings = { ...settings };
  }

  applySettings(settings: GameSettings): void {
    this.settingSensitivity.value = String(settings.sensitivity);
    this.settingFov.value = String(settings.fov);
    this.settingRenderDistance.value = String(settings.renderDistance);
    this.settingInvertY.checked = settings.invertY;
    this.updateSettingsOutputs();
  }

  updateSettingsOutputs(): void {
    this.settingSensitivityValue.textContent = `${Number(this.settingSensitivity.value).toFixed(1)}×`;
    this.settingFovValue.textContent = `${Math.round(Number(this.settingFov.value))}°`;
    this.settingRenderDistanceValue.textContent = `${Math.round(Number(this.settingRenderDistance.value))} чанк.`;
  }

  readSettings(): GameSettings {
    return normalizeSettings({
      sensitivity: Number(this.settingSensitivity.value),
      fov: Number(this.settingFov.value),
      renderDistance: Number(this.settingRenderDistance.value),
      invertY: this.settingInvertY.checked,
    });
  }

  openSettings(from: 'menu' | 'pause'): void {
    this.settingsReturn = from;
    this.menuCard.classList.add('hidden');
    this.pauseCard.classList.add('hidden');
    this.settingsPanel.classList.remove('hidden');
  }

  closeSettings(): void {
    this.settingsPanel.classList.add('hidden');
    if (this.settingsReturn === 'pause') this.pauseCard.classList.remove('hidden');
    else this.menuCard.classList.remove('hidden');
  }

  isSettingsOpen(): boolean {
    return !this.settingsPanel.classList.contains('hidden');
  }

  setFullscreen(active: boolean): void {
    const label = active ? 'Выйти из полного экрана' : 'Во весь экран';
    this.fullscreenButton.textContent = label;
    this.pauseFullscreenButton.textContent = label;
  }

  setHotbar(ids: number[], selected = this.selected): void {
    this.hotbarIds = ids.slice();
    this.selected = selected;
    this.redrawHotbar();
  }

  redrawHotbar(): void {
    if (!this.atlas) return;
    this.hotbarIds.forEach((id, index) => {
      const icon = this.icons.get(id);
      if (icon) drawIcon(this.slots[index].canvas, icon, this.atlas as TextureAtlas);
    });
    this.updateSelection();
  }

  updateSelection(): void {
    const offset = this.selected * 40;
    this.selection.style.left = `${offset - 2}px`;
    this.slots.forEach((slot, index) => slot.root.classList.toggle('selected', index === this.selected));
  }

  setSelected(index: number): void {
    this.selected = (index + 9) % 9;
    this.updateSelection();
    const id = this.hotbarIds[this.selected];
    this.showBlockName(id);
  }

  cycle(delta: number): void {
    this.setSelected((this.selected + delta + 9) % 9);
  }

  setSlotBlock(index: number, id: number): void {
    this.hotbarIds[index] = id;
    const icon = this.icons.get(id);
    if (icon && this.atlas) drawIcon(this.slots[index].canvas, icon, this.atlas);
    this.updateSelection();
    this.showBlockName(id);
  }

  currentBlock(): number {
    return this.hotbarIds[this.selected];
  }

  showBlockName(id: number): void {
    const block = BLOCK_BY_ID[id];
    if (!block) return;
    this.toast.textContent = block.ru;
    this.toast.classList.add('visible');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.classList.remove('visible'), 1400);
  }

  buildPicker(): void {
    this.pickerGrid.innerHTML = '';
    for (const block of this.blocks) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'picker-item';
      button.title = block.ru;
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const icon = this.icons.get(block.id);
      if (icon && this.atlas) drawIcon(canvas, icon, this.atlas);
      button.appendChild(canvas);
      const label = document.createElement('span');
      label.textContent = block.ru;
      button.appendChild(label);
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        this.onSelectBlock?.(block.id);
      });
      this.pickerGrid.appendChild(button);
    }
  }

  showLoading(text: string, progress: number): void {
    this.overlay.classList.remove('hidden');
    this.loadingTitle.textContent = 'Web-Minecraft';
    this.overlayStatus.textContent = text;
    this.progress.classList.remove('hidden');
    this.progressBar.style.width = `${Math.round(progress * 100)}%`;
    this.playButton.classList.add('hidden');
    this.fullscreenButton.classList.add('hidden');
    this.settingsButton.classList.add('hidden');
    this.controlsList.classList.add('hidden');
    this.controlsListTouch.classList.add('hidden');
    this.resetButton.classList.add('hidden');
    this.settingsPanel.classList.add('hidden');
    this.pauseCard.classList.add('hidden');
    this.menuCard.classList.remove('hidden');
  }

  showStart(paused: boolean): void {
    this.overlay.classList.remove('hidden');
    this.progress.classList.add('hidden');
    this.settingsPanel.classList.add('hidden');
    if (paused) {
      this.menuCard.classList.add('hidden');
      this.pauseCard.classList.remove('hidden');
      return;
    }
    this.pauseCard.classList.add('hidden');
    this.menuCard.classList.remove('hidden');
    this.loadingTitle.textContent = 'Web-Minecraft';
    this.overlayStatus.textContent = 'Выживи, построй, накопай.';
    this.playButton.classList.remove('hidden');
    this.playButton.textContent = 'Играть';
    this.fullscreenButton.classList.remove('hidden');
    this.settingsButton.classList.remove('hidden');
    this.controlsList.classList.remove('hidden');
    this.controlsListTouch.classList.remove('hidden');
    this.resetButton.classList.remove('hidden');
  }

  hideOverlay(): void {
    this.overlay.classList.add('hidden');
    this.settingsPanel.classList.add('hidden');
    this.pauseCard.classList.add('hidden');
    this.menuCard.classList.remove('hidden');
  }

  togglePicker(force?: boolean): boolean {
    const visible = force ?? this.picker.classList.contains('hidden');
    this.picker.classList.toggle('hidden', !visible);
    return visible;
  }

  setPickerVisible(visible: boolean): void {
    this.picker.classList.toggle('hidden', !visible);
  }

  setDebugVisible(visible: boolean): void {
    this.debug.classList.toggle('hidden', !visible);
  }

  setDebug(lines: string[]): void {
    this.debug.textContent = lines.join('\n');
  }

  setUnderwater(value: boolean): void {
    this.waterTint.classList.toggle('hidden', !value);
  }

  setCameraOverlay(blocked: boolean): void {
    this.hotbar.style.opacity = blocked ? '0.35' : '1';
  }
}

export { drawIcon };
