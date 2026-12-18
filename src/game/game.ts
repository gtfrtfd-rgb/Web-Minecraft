// Composition root: creates renderer, world, player, UI wiring and the frame
// loop. Asset loading and chunk generation live in their own modules.

import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { BLOCKS, BLOCK_BY_ID, ID, outlineBoxes } from '../world/blocks.ts';
import type { Block, BlockCollisionBox } from '../world/blocks.ts';
import { Terrain } from '../world/terrain.ts';
import { World } from '../world/world.ts';
import { TextureAtlas } from '../render/atlas.ts';
import { ModelRepository } from '../render/models.ts';
import { ChunkMesher } from '../render/mesher.ts';
import type { RenderTable } from '../render/mesherCore.ts';
import { ChunkRenderer } from '../render/chunkRenderer.ts';
import { SkySystem } from '../render/sky.ts';
import { Player } from '../player/player.ts';
import { Controls } from '../player/controls.ts';
import { TouchControls } from '../player/touch.ts';
import { EYE_HEIGHT } from '../player/constants.ts';
import { Hud } from '../ui/hud.ts';
import { isFullscreen, onFullscreenChange, toggleFullscreen } from '../ui/fullscreen.ts';
import { clearGame, loadGame, saveGame } from '../world/save.ts';
import type { SavedGame } from '../world/save.ts';
import { GameWorkers } from '../workers/gameWorkers.ts';
import {
  SAVE_INTERVAL, findSpawnArea, normalizeHotbar,
} from './config.ts';
import {
  DEFAULT_SETTINGS, TOUCH_DEFAULT_SETTINGS, loadSettings, saveSettings,
} from './settings.ts';
import type { GameSettings } from './settings.ts';
import { SaveController } from './saveController.ts';
import { BlockInteractions } from './interactions.ts';
import { ChunkStreamer } from './chunkStream.ts';
import { loadInitialWorld } from './initialWorld.ts';

declare global {
  interface Window {
    __mcjs?: Record<string, unknown>;
  }
}

function createWorkers(table: RenderTable): GameWorkers | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new GameWorkers({ table });
  } catch (error) {
    console.warn('Workers unavailable, running on main thread', error);
    return null;
  }
}

const OUTLINE_EDGES: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

// Builds block-local line segments for one or more boxes. The small outward
// offset keeps the wireframe from z-fighting with the block faces.
function buildOutlinePositions(boxes: readonly BlockCollisionBox[]): number[] {
  const positions: number[] = [];
  const grow = 0.001;
  for (const box of boxes) {
    const minX = box.minX - grow;
    const minY = box.minY - grow;
    const minZ = box.minZ - grow;
    const maxX = box.maxX + grow;
    const maxY = box.maxY + grow;
    const maxZ = box.maxZ + grow;
    const corners: Array<readonly [number, number, number]> = [
      [minX, minY, minZ],
      [maxX, minY, minZ],
      [maxX, minY, maxZ],
      [minX, minY, maxZ],
      [minX, maxY, minZ],
      [maxX, maxY, minZ],
      [maxX, maxY, maxZ],
      [minX, maxY, maxZ],
    ];
    for (const [from, to] of OUTLINE_EDGES) {
      positions.push(...corners[from], ...corners[to]);
    }
  }
  return positions;
}

export async function startGame(hud: Hud): Promise<void> {
  const app = document.getElementById('app');
  if (!app) throw new Error('Missing #app container');
  hud.showLoading('Загрузка моделей...', 0.03);

  const isTouch = new URLSearchParams(window.location.search).has('touch')
    || Controls.isTouchDevice();
  document.body.classList.toggle('touch-mode', isTouch);
  const defaultSettings = isTouch ? TOUCH_DEFAULT_SETTINGS : DEFAULT_SETTINGS;
  let settings = loadSettings(defaultSettings);
  const renderRadius = settings.renderDistance;

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouch ? 1.5 : 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.id = 'game-canvas';
  app.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9ec7ff);
  const camera = new THREE.PerspectiveCamera(
    settings.fov, window.innerWidth / window.innerHeight, 0.06, 1000,
  );
  camera.rotation.order = 'YXZ';

  const savedGame = await loadGame();
  const seed = Number.isFinite(savedGame?.seed)
    ? (savedGame!.seed as number) | 0
    : (Math.random() * 0x7fffffff) | 0;
  const terrain = new Terrain(seed);
  const world = new World(seed, terrain, savedGame?.edits ?? {});
  const atlas = new TextureAtlas();
  const repository = new ModelRepository(atlas);

  hud.showLoading('Загрузка моделей...', 0.05);
  const textureKeys = await repository.prepare(BLOCKS);
  textureKeys.push('block/water_still');
  textureKeys.push('block/stone');

  hud.showLoading('Сборка атласа...', 0.5);
  await atlas.load(textureKeys, (progress) => {
    hud.showLoading('Сборка атласа...', 0.5 + progress * 0.3);
  });
  repository.build(BLOCKS);

  const sky = new SkySystem(scene, renderRadius);
  const skyReady = sky.load();
  const mesher = new ChunkMesher(world, repository, atlas);
  const workers = createWorkers(mesher.table);

  try {
    const chunkRenderer = new ChunkRenderer(scene, world, mesher, atlas, workers);

    const savedPlayer = savedGame?.player;
    const hasSavedPos = Number.isFinite(savedPlayer?.x) && Number.isFinite(savedPlayer?.z);
    const freshArea = hasSavedPos ? null : findSpawnArea(terrain);
    const startX = hasSavedPos ? (savedPlayer!.x as number) : (freshArea?.x ?? 8);
    const startZ = hasSavedPos ? (savedPlayer!.z as number) : (freshArea?.z ?? 8);
    const centerCx = Math.floor(startX / 16);
    const centerCz = Math.floor(startZ / 16);

    await loadInitialWorld({
      world,
      seed,
      centerCx,
      centerCz,
      radius: renderRadius,
      renderer: chunkRenderer,
      generator: workers
        ? { workerCount: workers.workerCount, generate: (s, cx, cz) => workers.generate(s, cx, cz) }
        : null,
      report: (text, progress) => hud.showLoading(text, progress),
    });

    await skyReady;

    let spawn: { x: number; y: number; z: number };
    if (savedPlayer && Number.isFinite(savedPlayer.x)
      && Number.isFinite(savedPlayer.y) && Number.isFinite(savedPlayer.z)) {
      spawn = { x: savedPlayer.x, y: savedPlayer.y, z: savedPlayer.z };
    } else {
      spawn = world.findSpawn(centerCx * 16 + 8, centerCz * 16 + 8);
    }
    const player = new Player(world, spawn);
    if (savedPlayer) {
      if (Number.isFinite(savedPlayer.yaw)) player.yaw = savedPlayer.yaw as number;
      if (Number.isFinite(savedPlayer.pitch)) player.pitch = savedPlayer.pitch as number;
      player.flying = Boolean(savedPlayer.flying);
    }

    camera.position.set(player.position.x, player.position.y + EYE_HEIGHT, player.position.z);
    camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');

    if (Number.isFinite(savedGame?.time)) sky.time = savedGame!.time as number;

    const hotbar = normalizeHotbar(savedGame?.hotbar, savedGame?.selected);
    hud.init(atlas, BLOCKS as Block[], repository.icons, hotbar.ids);
    hud.setSelected(hotbar.selected);
    hud.setDefaultSettings(defaultSettings);
    hud.applySettings(settings);

    const outlineCache = new Map<number, LineSegmentsGeometry>();
    const outlineGeometry = (id: number): LineSegmentsGeometry => {
      let geometry = outlineCache.get(id);
      if (!geometry) {
        geometry = new LineSegmentsGeometry().setPositions(buildOutlinePositions(outlineBoxes(id)));
        outlineCache.set(id, geometry);
      }
      return geometry;
    };
    const highlight = new LineSegments2(
      new LineSegmentsGeometry(),
      new LineMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.4,
        linewidth: 2,
      }),
    );
    highlight.visible = false;
    scene.add(highlight);

    let pickerOpen = false;
    let debugVisible = false;
    let ready = false;
    let atMainMenu = true;
    let hudTimer = 0;
    let fpsFrames = 0;
    let fpsTime = 0;
    let fps = 0;
    let targetBlock: ReturnType<BlockInteractions['target']> = null;

    const saveController = new SaveController({
      interval: SAVE_INTERVAL,
      save: saveGame,
      onError: (error) => console.warn('Could not save world', error),
      snapshot: (): SavedGame => ({
        version: 1,
        seed,
        edits: world.exportEdits(),
        player: {
          x: player.position.x,
          y: player.position.y,
          z: player.position.z,
          yaw: player.yaw,
          pitch: player.pitch,
          flying: player.flying,
        },
        hotbar: hud.hotbarIds.slice(),
        selected: hud.selected,
        time: sky.time,
      }),
    });
    const saveNow = (): Promise<void> => saveController.saveNow();
    const markDirty = (x: number, _y: number, z: number): void => {
      const cx = Math.floor(x / 16);
      const cz = Math.floor(z / 16);
      // Geometry changes touch the nearest chunks; light from a placed or
      // removed torch can reach all eight surrounding chunks.
      chunkRenderer.requestWithNeighbors(cx, cz);
    };

    const interactions = new BlockInteractions({
      world,
      player,
      hud,
      canAct: () => controls.locked,
      onEdit: markDirty,
      onSave: () => saveController.markDirty(),
    });

    const toggleFullscreenMode = (): void => {
      void toggleFullscreen(document.documentElement);
    };

    let touchControls: TouchControls | null = null;
    const openPicker = (): void => {
      pickerOpen = true;
      hud.setPickerVisible(true);
      hud.hideOverlay();
      touchControls?.setVisible(false);
      controls.exitPointerLock();
    };

    const closePicker = (relock: boolean): void => {
      pickerOpen = false;
      hud.setPickerVisible(false);
      if (relock) {
        hud.hideOverlay();
        controls.requestPointerLock();
        window.setTimeout(() => {
          if (!controls.locked && ready && !pickerOpen) hud.showStart(true);
        }, 800);
      } else {
        hud.showStart(true);
        void saveNow();
      }
    };

    const controls = new Controls(renderer.domElement, player, {
      onLockChange: (locked) => {
        if (locked) {
          hud.hideOverlay();
        } else if (pickerOpen) {
          hud.hideOverlay();
        } else if (ready) {
          hud.showStart(true);
          void saveNow();
        }
        touchControls?.setVisible(locked && !pickerOpen);
      },
      onBreak: () => { interactions.breakBlock(); },
      onPlace: () => { interactions.placeBlock(); },
      onPick: () => { interactions.pickBlock(); },
      onSelectSlot: (index) => {
        if (!controls.locked) return;
        hud.setSelected(index);
      },
      onScroll: (delta) => {
        if (!controls.locked) return;
        hud.cycle(delta);
      },
      onToggleFly: () => {
        if (!controls.locked) return;
        player.toggleFly();
        hud.showBlockName(hud.currentBlock());
      },
      onToggleDebug: () => {
        if (!controls.locked) return;
        debugVisible = !debugVisible;
        hud.setDebugVisible(debugVisible);
      },
      onTogglePicker: () => {
        if (pickerOpen) closePicker(true);
        else if (controls.locked) openPicker();
      },
      onRespawn: () => {
        if (!ready || pickerOpen || controls.locked || atMainMenu) return;
        player.position.set(spawn.x, spawn.y + 1, spawn.z);
        player.velocity.set(0, 0, 0);
        saveController.markDirty();
      },
    }, isTouch);
    controls.sensitivity = settings.sensitivity;
    controls.invertY = settings.invertY;
    controls.attach();
    if (isTouch) {
      touchControls = new TouchControls(controls, {
        onPause: () => { controls.stopTouch(); },
        onToggleFullscreen: toggleFullscreenMode,
      });
    }

    const streamer = new ChunkStreamer({
      world,
      renderer: chunkRenderer,
      radius: renderRadius,
      generator: workers
        ? { generate: (cx, cz) => workers.generate(seed, cx, cz) }
        : null,
      batchSize: workers ? Math.max(4, workers.workerCount * 2) : 2,
    });

    const applySettings = (next: GameSettings): void => {
      settings = next;
      controls.sensitivity = next.sensitivity;
      controls.invertY = next.invertY;
      camera.fov = next.fov;
      camera.updateProjectionMatrix();
      streamer.setRadius(next.renderDistance);
      sky.setRenderDistance(next.renderDistance);
      saveSettings(next);
    };

    hud.setCallbacks({
      onPlay: () => {
        atMainMenu = false;
        hud.hideOverlay();
        if (isTouch) {
          controls.startTouch();
          return;
        }
        controls.requestPointerLock();
        window.setTimeout(() => {
          if (!controls.locked) hud.showStart(true);
        }, 800);
      },
      onReset: () => {
        ready = false;
        saveController.setReady(false);
        void (async () => {
          await saveController.flush();
          await clearGame();
          window.location.reload();
        })();
      },
      onSelectBlock: (id) => {
        hud.setSlotBlock(hud.selected, id);
        saveController.markDirty();
        closePicker(true);
      },
      onPickerClose: () => closePicker(true),
      onHotbarSlot: (index) => {
        if (!controls.locked) return;
        hud.setSelected(index);
      },
      onToggleFullscreen: toggleFullscreenMode,
      onSettingsChange: applySettings,
      onExitToMenu: () => {
        atMainMenu = true;
        hud.showStart(false);
        void saveNow();
      },
    });

    const onResize = (): void => {
      const width = Math.max(1, window.innerWidth);
      const height = Math.max(1, window.innerHeight);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouch ? 1.5 : 2));
      renderer.setSize(width, height);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', () => window.setTimeout(onResize, 120));
    window.visualViewport?.addEventListener('resize', onResize);
    const syncFullscreen = (): void => {
      const active = isFullscreen();
      hud.setFullscreen(active);
      touchControls?.setFullscreen(active);
      onResize();
    };
    onFullscreenChange(syncFullscreen);
    window.setTimeout(syncFullscreen, 0);
    const saveOnHide = (): void => {
      if (ready) void saveNow();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') saveOnHide();
    });
    window.addEventListener('pagehide', saveOnHide);

    let last = performance.now();
    const frame = (now: number): void => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      fpsFrames += 1;
      fpsTime += dt;
      if (fpsTime >= 0.5) {
        fps = Math.round(fpsFrames / fpsTime);
        fpsFrames = 0;
        fpsTime = 0;
      }

      const running = controls.locked && !pickerOpen;
      if (running) {
        controls.update(dt);
        player.update(dt, controls.keys);
        streamer.update(dt, player.position.x, player.position.z);
      }

      camera.position.set(player.position.x, player.position.y + EYE_HEIGHT, player.position.z);
      camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');

      const light = sky.update(dt, camera);
      chunkRenderer.setLight(light);

      const underwater = player.isInsideLiquid();
      sky.setUnderwater(underwater);
      hud.setUnderwater(underwater);

      targetBlock = running ? interactions.target() : null;
      if (targetBlock) {
        highlight.geometry = outlineGeometry(targetBlock.id);
        highlight.position.set(targetBlock.x, targetBlock.y, targetBlock.z);
        highlight.visible = true;
      } else {
        highlight.visible = false;
      }

      chunkRenderer.process(
        Math.floor(player.position.x / 16),
        Math.floor(player.position.z / 16),
        6,
      );

      if (running) saveController.tick(dt);

      if (debugVisible) {
        hudTimer -= dt;
        if (hudTimer <= 0) {
          hudTimer = 0.25;
          const px = player.position;
          hud.setDebug([
            'Web-Minecraft · F3',
            `XYZ: ${px.x.toFixed(1)} / ${px.y.toFixed(1)} / ${px.z.toFixed(1)}`,
            `Чанк: ${Math.floor(px.x / 16)}, ${Math.floor(px.z / 16)}`,
            `FPS: ${fps}`,
            `Сид: ${seed}`,
            `Время: ${(sky.time * 24).toFixed(2)} ч`,
            `Режим: ${player.flying ? 'полёт' : 'ходьба'}${player.inWater ? ' · вода' : ''}`,
            `Чанки: ${chunkRenderer.count()} / данных ${world.chunks.size}`,
            workers
              ? `Потоки: ${workers.workerCount} · задач ${workers.pendingCount()} · меш ${chunkRenderer.pendingCount()}`
              : 'Потоки: основной',
            `Вызовы: ${renderer.info.render.calls}`,
            `Цель: ${targetBlock ? `${BLOCK_BY_ID[targetBlock.id]?.ru} ${targetBlock.x},${targetBlock.y},${targetBlock.z}` : '—'}`,
          ]);
        }
      }

      renderer.render(scene, camera);
      requestAnimationFrame(frame);
    };

    ready = true;
    saveController.setReady(true);
    if (new URLSearchParams(window.location.search).has('debug')) {
      window.__mcjs = {
        THREE, scene, camera, renderer, world, terrain, player, controls, hud,
        sky, chunkRenderer, mesher, atlas, repository, seed, markDirty, saveNow,
        workers, streamer, interactions, saveController, touchControls, ID, BLOCKS,
      };
    }
    hud.showStart(false);
    requestAnimationFrame(frame);
  } catch (error) {
    workers?.terminate();
    throw error;
  }
}
