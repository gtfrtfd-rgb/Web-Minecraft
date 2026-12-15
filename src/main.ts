// Entry point: loads original assets, generates terrain, wires input and UI.

import * as THREE from 'three';
import { BLOCKS, BLOCK_BY_ID, ID } from './world/blocks.ts';
import type { Block } from './world/blocks.ts';
import { Terrain, SEA_LEVEL } from './world/terrain.ts';
import type { Biome } from './world/terrain.ts';
import { World } from './world/world.ts';
import { TextureAtlas } from './render/atlas.ts';
import { ModelRepository } from './render/models.ts';
import type { BlockIcon } from './render/models.ts';
import { ChunkMesher } from './render/mesher.ts';
import { ChunkRenderer } from './render/chunkRenderer.ts';
import { SkySystem } from './render/sky.ts';
import { Player } from './player/player.ts';
import type { Player as PlayerType } from './player/player.ts';
import { Controls } from './player/controls.ts';
import { raycast } from './player/raycast.ts';
import type { RayHit } from './player/raycast.ts';
import { Hud } from './ui/hud.ts';
import { clearGame, loadGame, saveGame } from './world/save.ts';
import type { SavedGame } from './world/save.ts';

declare global {
  interface Window {
    __mcjs?: Record<string, unknown>;
  }
}

const RENDER_RADIUS = 6;
const DEFAULT_HOTBAR = [
  ID.grass_block, ID.dirt, ID.stone, ID.cobblestone, ID.oak_log,
  ID.oak_planks, ID.oak_leaves, ID.glass, ID.torch,
];
const SAVE_INTERVAL = 3;

const app = document.getElementById('app');
if (!app) throw new Error('Missing #app container');
const hud = new Hud();
hud.showLoading('Загрузка моделей...', 0.03);

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => resolve()));

function normalizeHotbar(
  saved: number[] | undefined, savedSelected: number | undefined,
): { ids: number[]; selected: number } {
  const ids = Array.isArray(saved) ? saved.slice(0, 9) : [];
  while (ids.length < 9) ids.push(DEFAULT_HOTBAR[ids.length]);
  for (let i = 0; i < 9; i += 1) {
    if (!BLOCK_BY_ID[ids[i]]) ids[i] = DEFAULT_HOTBAR[i];
  }
  const selected = Number.isInteger(savedSelected)
    ? Math.max(0, Math.min(8, savedSelected as number))
    : 0;
  return { ids, selected };
}

// Prefer open plains for a fresh world, then forest, instead of a random desert.
function findSpawnArea(terrain: Terrain): { x: number; z: number } {
  let forest: { x: number; z: number } | null = null;
  let fallback: { x: number; z: number } | null = null;
  for (let radius = 0; radius <= 320; radius += 8) {
    const steps = Math.max(1, Math.round((radius * Math.PI * 2) / 8));
    for (let i = 0; i < steps; i += 1) {
      const angle = (i / steps) * Math.PI * 2;
      const x = Math.round((Math.cos(angle) * radius) / 8) * 8;
      const z = Math.round((Math.sin(angle) * radius) / 8) * 8;
      const h = terrain.height(x, z);
      if (h <= SEA_LEVEL + 2) continue;
      const biome: Biome = terrain.biomeAt(x, z, h);
      if (biome === 'plains') return { x, z };
      if (biome === 'forest' && !forest) forest = { x, z };
      if (!fallback) fallback = { x, z };
    }
  }
  return forest ?? fallback ?? { x: 8, z: 8 };
}

async function boot(): Promise<void> {
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.id = 'game-canvas';
  app!.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9ec7ff);
  const camera = new THREE.PerspectiveCamera(
    74, window.innerWidth / window.innerHeight, 0.06, 1000,
  );
  camera.rotation.order = 'YXZ';

  const save = await loadGame();
  const seed = Number.isFinite(save?.seed) ? (save!.seed as number) | 0 : (Math.random() * 0x7fffffff) | 0;
  const terrain = new Terrain(seed);
  const world = new World(seed, terrain, save?.edits ?? {});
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

  const sky = new SkySystem(scene, RENDER_RADIUS);
  const skyReady = sky.load();
  const mesher = new ChunkMesher(world, repository, atlas);
  const chunkRenderer = new ChunkRenderer(scene, world, mesher, atlas);

  const savedPlayer = save?.player;
  const freshArea = Number.isFinite(savedPlayer?.x) ? null : findSpawnArea(terrain);
  const startX = Number.isFinite(savedPlayer?.x) ? (savedPlayer!.x as number) : (freshArea?.x ?? 8);
  const startZ = Number.isFinite(savedPlayer?.z) ? (savedPlayer!.z as number) : (freshArea?.z ?? 8);
  const centerCx = Math.floor(startX / 16);
  const centerCz = Math.floor(startZ / 16);

  const initial: Array<{ cx: number; cz: number; dist: number }> = [];
  for (let dz = -RENDER_RADIUS; dz <= RENDER_RADIUS; dz += 1) {
    for (let dx = -RENDER_RADIUS; dx <= RENDER_RADIUS; dx += 1) {
      initial.push({ cx: centerCx + dx, cz: centerCz + dz, dist: dx * dx + dz * dz });
    }
  }
  initial.sort((a, b) => a.dist - b.dist);

  hud.showLoading('Генерация мира...', 0.82);
  for (let i = 0; i < initial.length; i += 1) {
    const { cx, cz } = initial[i];
    world.ensureChunk(cx, cz);
    if (i % 12 === 0) {
      hud.showLoading('Генерация мира...', 0.82 + (i / initial.length) * 0.08);
      await nextFrame();
    }
  }

  hud.showLoading('Построение чанков...', 0.9);
  for (let i = 0; i < initial.length; i += 1) {
    const { cx, cz } = initial[i];
    chunkRenderer.buildNow(cx, cz);
    if (i % 3 === 0) {
      hud.showLoading('Построение чанков...', 0.9 + (i / initial.length) * 0.09);
      await nextFrame();
    }
  }

  await skyReady;

  let spawn: { x: number; y: number; z: number };
  if (savedPlayer && Number.isFinite(savedPlayer.y)) {
    spawn = { x: savedPlayer.x, y: savedPlayer.y, z: savedPlayer.z };
  } else {
    spawn = world.findSpawn(centerCx * 16 + 8, centerCz * 16 + 8);
  }
  const player: PlayerType = new Player(world, spawn);
  if (savedPlayer) {
    if (Number.isFinite(savedPlayer.yaw)) player.yaw = savedPlayer.yaw as number;
    if (Number.isFinite(savedPlayer.pitch)) player.pitch = savedPlayer.pitch as number;
    player.flying = Boolean(savedPlayer.flying);
  }

  camera.position.copy(player.eyePosition);
  camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');

  if (Number.isFinite(save?.time)) sky.time = save!.time as number;

  const hotbar = normalizeHotbar(save?.hotbar, save?.selected);
  hud.init(atlas, BLOCKS as Block[], repository.icons as Map<number, BlockIcon>, hotbar.ids);
  hud.setSelected(hotbar.selected);

  const highlight = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
    new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4 }),
  );
  highlight.visible = false;
  scene.add(highlight);

  let pickerOpen = false;
  let debugVisible = false;
  let ready = false;
  let saveDirty = false;
  let saveTimer = 0;
  let streamTimer = 0;
  let hudTimer = 0;
  let fpsFrames = 0;
  let fpsTime = 0;
  let fps = 0;
  let targetBlock: RayHit | null = null;

  let saveChain: Promise<void> = Promise.resolve();

  const saveNow = (): Promise<void> => {
    if (!ready) return saveChain;
    const data: SavedGame = {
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
      hotbar: hud.hotbarIds,
      selected: hud.selected,
      time: sky.time,
    };
    saveDirty = false;
    saveTimer = 0;
    const run = saveChain.then(async () => {
      const ok = await saveGame(data);
      if (!ok) saveDirty = true;
    });
    saveChain = run.catch((error: unknown) => {
      console.warn('Could not save world', error);
      saveDirty = true;
    });
    return saveChain;
  };
  const scheduleSave = (): void => {
    saveDirty = true;
  };

  const markDirty = (x: number, y: number, z: number): void => {
    const cx = Math.floor(x / 16);
    const cz = Math.floor(z / 16);
    const lx = ((x % 16) + 16) % 16;
    const lz = ((z % 16) + 16) % 16;
    const xs = [0];
    const zs = [0];
    if (lx === 0) xs.push(-1);
    if (lx === 15) xs.push(1);
    if (lz === 0) zs.push(-1);
    if (lz === 15) zs.push(1);
    for (const dx of xs) for (const dz of zs) chunkRenderer.request(cx + dx, cz + dz);
  };

  const lookDirection = (): THREE.Vector3 => {
    const cp = Math.cos(player.pitch);
    return new THREE.Vector3(
      -Math.sin(player.yaw) * cp,
      Math.sin(player.pitch),
      -Math.cos(player.yaw) * cp,
    );
  };

  const breakBlock = (): void => {
    if (!controls.locked) return;
    const hit = raycast(world, player.eyePosition, lookDirection(), 6);
    if (!hit) return;
    const block = BLOCK_BY_ID[hit.id];
    if (!block || block.unbreakable) return;
    if (world.setBlock(hit.x, hit.y, hit.z, 0)) {
      markDirty(hit.x, hit.y, hit.z);
      scheduleSave();
    }
  };

  const placeBlock = (): void => {
    if (!controls.locked) return;
    const id = hud.currentBlock();
    if (!id) return;
    const hit = raycast(world, player.eyePosition, lookDirection(), 6);
    if (!hit) return;
    const tx = hit.x + hit.normal[0];
    const ty = hit.y + hit.normal[1];
    const tz = hit.z + hit.normal[2];
    if (ty < 1 || ty >= 127) return;
    const existing = world.getBlockFast(tx, ty, tz);
    const existingBlock = BLOCK_BY_ID[existing];
    if (existing !== 0 && !existingBlock?.replaceable) return;
    if (player.intersectsBlock(tx, ty, tz)) return;
    if (id === ID.torch) {
      const below = world.getBlockFast(tx, ty - 1, tz);
      if (!BLOCK_BY_ID[below]?.solid) return;
    }
    if (world.setBlock(tx, ty, tz, id)) {
      markDirty(tx, ty, tz);
      scheduleSave();
    }
  };

  const pickBlock = (): void => {
    if (!controls.locked) return;
    const hit = raycast(world, player.eyePosition, lookDirection(), 6);
    if (!hit) return;
    hud.setSlotBlock(hud.selected, hit.id);
    scheduleSave();
  };

  const openPicker = (): void => {
    pickerOpen = true;
    hud.setPickerVisible(true);
    hud.hideOverlay();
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
      saveNow();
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
        saveNow();
      }
    },
    onBreak: breakBlock,
    onPlace: placeBlock,
    onPick: pickBlock,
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
      debugVisible = !debugVisible;
      hud.setDebugVisible(debugVisible);
    },
    onTogglePicker: () => {
      if (pickerOpen) closePicker(true);
      else if (controls.locked) openPicker();
    },
    onRespawn: () => {
      player.position.set(spawn.x, spawn.y + 1, spawn.z);
      player.velocity.set(0, 0, 0);
      scheduleSave();
    },
  });
  controls.attach();

  hud.setCallbacks({
    onPlay: () => {
      hud.hideOverlay();
      controls.requestPointerLock();
      window.setTimeout(() => {
        if (!controls.locked) hud.showStart(true);
      }, 800);
    },
    onReset: () => {
      ready = false;
      void (async () => {
        await saveChain;
        await clearGame();
        window.location.reload();
      })();
    },
    onSelectBlock: (id) => {
      hud.setSlotBlock(hud.selected, id);
      scheduleSave();
      closePicker(true);
    },
    onPickerClose: () => closePicker(true),
  });

  const streamChunks = (dt: number): void => {
    streamTimer -= dt;
    if (streamTimer > 0) return;
    streamTimer = 0.35;

    const pcx = Math.floor(player.position.x / 16);
    const pcz = Math.floor(player.position.z / 16);

    for (const key of [...world.chunks.keys()]) {
      const [cx, cz] = key.split(',').map(Number);
      if (Math.abs(cx - pcx) > RENDER_RADIUS + 2 || Math.abs(cz - pcz) > RENDER_RADIUS + 2) {
        chunkRenderer.dispose(cx, cz);
        world.unloadChunk(cx, cz);
      }
    }

    const missing: Array<{ cx: number; cz: number; dist: number }> = [];
    for (let dz = -RENDER_RADIUS; dz <= RENDER_RADIUS; dz += 1) {
      for (let dx = -RENDER_RADIUS; dx <= RENDER_RADIUS; dx += 1) {
        const cx = pcx + dx;
        const cz = pcz + dz;
        if (!world.hasChunk(cx, cz)) missing.push({ cx, cz, dist: dx * dx + dz * dz });
      }
    }
    missing.sort((a, b) => a.dist - b.dist);
    for (const { cx, cz } of missing.slice(0, 2)) {
      world.ensureChunk(cx, cz);
      chunkRenderer.requestWithNeighbors(cx, cz);
    }
  };

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
  const saveOnHide = (): void => {
    if (ready) void saveNow();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveOnHide();
  });
  window.addEventListener('pagehide', saveOnHide);

  const direction = new THREE.Vector3();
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
      streamChunks(dt);
    }

    camera.position.copy(player.eyePosition);
    camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');

    const light = sky.update(dt, camera);
    chunkRenderer.setLight(light);

    const underwater = player.isInsideLiquid();
    sky.setUnderwater(underwater);
    hud.setUnderwater(underwater);

    targetBlock = null;
    if (running) {
      direction.copy(lookDirection());
      targetBlock = raycast(world, player.eyePosition, direction, 6);
    }
    if (targetBlock) {
      highlight.visible = true;
      highlight.position.set(targetBlock.x + 0.5, targetBlock.y + 0.5, targetBlock.z + 0.5);
    } else {
      highlight.visible = false;
    }

    chunkRenderer.process(
      Math.floor(player.position.x / 16),
      Math.floor(player.position.z / 16),
      6,
    );

    if (running) {
      saveTimer += dt;
      if (saveDirty && saveTimer > SAVE_INTERVAL) saveNow();
    }

    if (debugVisible) {
      hudTimer -= dt;
      if (hudTimer <= 0) {
        hudTimer = 0.25;
        const px = player.position;
        hud.setDebug([
          'Minecraft JS · F3',
          `XYZ: ${px.x.toFixed(1)} / ${px.y.toFixed(1)} / ${px.z.toFixed(1)}`,
          `Чанк: ${Math.floor(px.x / 16)}, ${Math.floor(px.z / 16)}`,
          `FPS: ${fps}`,
          `Сид: ${seed}`,
          `Время: ${(sky.time * 24).toFixed(2)} ч`,
          `Режим: ${player.flying ? 'полёт' : 'ходьба'}${player.inWater ? ' · вода' : ''}`,
          `Чанки: ${chunkRenderer.count()} / данных ${world.chunks.size}`,
          `Вызовы: ${renderer.info.render.calls}`,
          `Цель: ${targetBlock ? `${BLOCK_BY_ID[targetBlock.id]?.ru} ${targetBlock.x},${targetBlock.y},${targetBlock.z}` : '—'}`,
        ]);
      }
    }

    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  };

  ready = true;
  if (new URLSearchParams(window.location.search).has('debug')) {
    window.__mcjs = {
      THREE, scene, camera, renderer, world, terrain, player, controls, hud,
      sky, chunkRenderer, mesher, atlas, repository, seed, markDirty, saveNow,
      ID, BLOCKS,
    };
  }
  hud.showStart(false);
  requestAnimationFrame(frame);
}

boot().catch((error: unknown) => {
  console.error(error);
  const message = error instanceof Error ? error.message : String(error);
  hud.showLoading(`Ошибка загрузки: ${message}`, 0);
});
