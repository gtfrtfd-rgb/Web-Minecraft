import test from 'node:test';
import assert from 'node:assert/strict';

import { ID } from '../src/world/blocks.ts';
import { Chunk } from '../src/world/chunk.ts';
import { Terrain } from '../src/world/terrain.ts';
import {
  PADDED_COLUMN, PADDED_SIZE, PADDED_VOLUME,
  buildChunkGeometry, compileRenderTable, createRenderTable,
} from '../src/render/mesherCore.ts';
import type {
  FaceTemplate, Point3, RenderTable,
} from '../src/render/mesherCore.ts';
import { collectGeometryBuffers } from '../src/workers/protocol.ts';
import type { WorkerRequest, WorkerResponse } from '../src/workers/protocol.ts';
import { WorkerCore } from '../src/workers/workerCore.ts';
import { GameWorkers } from '../src/workers/gameWorkers.ts';
import type { WorkerChannel } from '../src/workers/gameWorkers.ts';

const WATER_RECT = { u0: 0.25, v0: 0.5, u1: 0.375, v1: 0.625 };

function face(corners: number[][], normal: Point3, cull: Point3 | null): FaceTemplate {
  return {
    positions: new Float32Array(corners.flat()),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    rect: { u0: 0, v0: 0, u1: 1, v1: 1 },
    normal,
    cull,
    tint: null,
    ao: true,
    shade: 1,
  };
}

function cubeFaces(): FaceTemplate[] {
  return [
    face([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [0, -1, 0], [0, -1, 0]),
    face([[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], [0, 1, 0], [0, 1, 0]),
    face([[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], [0, 0, -1], [0, 0, -1]),
    face([[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], [0, 0, 1], [0, 0, 1]),
    face([[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], [-1, 0, 0], [-1, 0, 0]),
    face([[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], [1, 0, 0], [1, 0, 0]),
  ];
}

function makeTable(): RenderTable {
  const faces = new Map<number, FaceTemplate[]>([
    [ID.stone, cubeFaces()],
    [ID.dirt, cubeFaces()],
  ]);
  return createRenderTable(faces, WATER_RECT);
}

interface FakeChannel extends WorkerChannel {
  posted: Array<{ message: WorkerRequest; transfer: Transferable[] }>;
  terminated: boolean;
  emit(response: WorkerResponse): void;
  fail(error: unknown): void;
}

function fakeChannel(): FakeChannel {
  let onMessage: ((response: WorkerResponse) => void) | null = null;
  let onError: ((error: unknown) => void) | null = null;
  const channel: FakeChannel = {
    posted: [],
    terminated: false,
    post(message, transfer) {
      channel.posted.push({ message, transfer });
    },
    setHandlers(message, error) {
      onMessage = message;
      onError = error;
    },
    emit(response) {
      onMessage?.(response);
    },
    fail(error) {
      onError?.(error);
    },
    terminate() {
      channel.terminated = true;
    },
  };
  return channel;
}

test('WorkerCore terrain output matches deterministic Terrain generation', () => {
  const core = new WorkerCore();
  const seed = 424242;
  const cx = -2;
  const cz = 3;
  const result = core.handle({ id: 1, type: 'terrain', seed, cx, cz });
  assert.ok(result);
  assert.equal(result.response.type, 'terrain');
  if (result.response.type !== 'terrain') return;

  const expected = new Chunk(cx, cz);
  new Terrain(seed).generate(expected);
  assert.deepEqual(result.response.data, expected.data);
  assert.equal(result.transfer.length, 1);
  assert.equal(result.transfer[0], result.response.data.buffer);

  // Asking with another seed rebuilds the cached generator.
  const other = core.handle({ id: 2, type: 'terrain', seed: seed + 1, cx: 0, cz: 0 });
  assert.ok(other && other.response.type === 'terrain');
  const expectedOther = new Chunk(0, 0);
  new Terrain(seed + 1).generate(expectedOther);
  if (other.response.type === 'terrain') {
    assert.deepEqual(other.response.data, expectedOther.data);
  }
});

test('WorkerCore mesh matches the pure mesher and rejects malformed requests', () => {
  const core = new WorkerCore();
  assert.throws(() => core.handle({
    id: 1,
    type: 'mesh',
    input: { blocks: new Uint16Array(PADDED_VOLUME), neighborMask: 1 << 4 },
  }));
  assert.equal(core.handle({ id: 0, type: 'init', table: makeTable() }), null);

  const blocks = new Uint16Array(PADDED_VOLUME);
  blocks[10 * PADDED_COLUMN + (5 + 1) * PADDED_SIZE + (5 + 1)] = ID.stone;
  blocks[10 * PADDED_COLUMN + (6 + 1) * PADDED_SIZE + (5 + 1)] = ID.dirt;
  const light = new Uint8Array(PADDED_VOLUME);
  light[11 * PADDED_COLUMN + (5 + 1) * PADDED_SIZE + (5 + 1)] = 14;
  const input = { blocks, neighborMask: 1 << 4, light };
  const direct = buildChunkGeometry(
    { blocks: blocks.slice(), neighborMask: input.neighborMask, light: light.slice() },
    compileRenderTable(makeTable()),
  );
  const result = core.handle({ id: 7, type: 'mesh', input });
  assert.ok(result && result.response.type === 'mesh');
  if (!result || result.response.type !== 'mesh') return;
  assert.deepEqual(result.response.geometry, direct);
  assert.ok(result.response.geometry.solid);
  assert.ok(result.response.geometry.solid.lights.some((value, index) => index % 2 === 1 && value > 0));
  assert.equal(result.transfer.length, collectGeometryBuffers(direct).length);
  assert.equal(result.transfer.length, 7);

  assert.throws(() => core.handle({
    id: 8,
    type: 'mesh',
    input: { blocks: new Uint16Array(10), neighborMask: 0 },
  }));
  assert.throws(() => core.handle({
    id: 9,
    type: 'mesh',
    input: { blocks: new Uint16Array(PADDED_VOLUME), neighborMask: 0, light: new Uint8Array(10) },
  }));
});

test('collectGeometryBuffers lists buffers of present layers only', () => {
  const full = {
    positions: new Float32Array(3),
    normals: new Float32Array(3),
    uvs: new Float32Array(2),
    rect: new Float32Array(4),
    colors: new Float32Array(3),
    lights: new Float32Array(2),
    indices: new Uint32Array(1),
  };
  assert.equal(collectGeometryBuffers({ solid: full, cutout: null, water: full }).length, 14);
  assert.equal(collectGeometryBuffers({ solid: null, cutout: null, water: null }).length, 0);
});

test('GameWorkers initialises every channel and balances jobs by load', async () => {
  const table = makeTable();
  const channels: FakeChannel[] = [];
  const pool = new GameWorkers({
    table,
    count: 2,
    createChannel: () => {
      const channel = fakeChannel();
      channels.push(channel);
      return channel;
    },
  });
  assert.equal(pool.workerCount, 2);
  assert.equal(channels.length, 2);
  for (const channel of channels) {
    assert.equal(channel.posted.length, 1);
    assert.equal(channel.posted[0].message.type, 'init');
    if (channel.posted[0].message.type === 'init') {
      assert.deepEqual(channel.posted[0].message.table.waterRect, WATER_RECT);
    }
  }

  const first = pool.generate(99, 1, 2);
  const second = pool.generate(99, 3, 4);
  const third = pool.generate(99, 5, 6);
  assert.equal(channels[0].posted.length, 3);
  assert.equal(channels[1].posted.length, 2);
  assert.equal(pool.pendingCount(), 3);

  const terrainPosted = (channel: FakeChannel, offset: number) =>
    channel.posted[offset].message;
  const job1 = terrainPosted(channels[0], 1);
  const job2 = terrainPosted(channels[1], 1);
  const job3 = terrainPosted(channels[0], 2);
  assert.equal(job1.type, 'terrain');
  assert.equal(job2.type, 'terrain');
  assert.equal(job3.type, 'terrain');
  if (job1.type !== 'terrain' || job2.type !== 'terrain' || job3.type !== 'terrain') return;
  assert.deepEqual([job1.cx, job3.cx], [1, 5]);

  channels[0].emit({ id: job3.id, type: 'terrain', data: new Uint16Array([5, 6]) });
  channels[0].emit({ id: job1.id, type: 'terrain', data: new Uint16Array([1, 2]) });
  channels[1].emit({ id: job2.id, type: 'terrain', data: new Uint16Array([3, 4]) });

  assert.deepEqual(await first, new Uint16Array([1, 2]));
  assert.deepEqual(await second, new Uint16Array([3, 4]));
  assert.deepEqual(await third, new Uint16Array([5, 6]));
  assert.equal(pool.pendingCount(), 0);
  pool.terminate();
  assert.equal(channels[0].terminated, true);
  assert.equal(channels[1].terminated, true);
});

test('GameWorkers transfers padded blocks and resolves mesh results', async () => {
  const table = makeTable();
  const channel = fakeChannel();
  const pool = new GameWorkers({ table, count: 1, createChannel: () => channel });
  const blocks = new Uint16Array(PADDED_VOLUME);
  blocks[6 * PADDED_COLUMN + (2 + 1) * PADDED_SIZE + (2 + 1)] = ID.stone;
  const light = new Uint8Array(PADDED_VOLUME);
  light[6 * PADDED_COLUMN + (2 + 1) * PADDED_SIZE + (2 + 1)] = 14;
  const input = { blocks, neighborMask: 1 << 4, light };
  const promise = pool.mesh(input);
  const meshPost = channel.posted[1];
  assert.equal(meshPost.message.type, 'mesh');
  assert.equal(meshPost.transfer.length, 2);
  assert.equal(meshPost.transfer[0], blocks.buffer);
  assert.equal(meshPost.transfer[1], light.buffer);

  const geometry = { solid: null, cutout: null, water: null };
  channel.emit({ id: meshPost.message.id, type: 'mesh', geometry });
  assert.deepEqual(await promise, geometry);
  assert.equal(pool.pendingCount(), 0);
  pool.terminate();
});

test('GameWorkers rejects error responses and fails over after a worker error', async () => {
  const table = makeTable();
  const channels: FakeChannel[] = [];
  const pool = new GameWorkers({
    table,
    count: 2,
    createChannel: () => {
      const channel = fakeChannel();
      channels.push(channel);
      return channel;
    },
  });

  const failing = pool.generate(1, 0, 0);
  const firstJob = channels[0].posted[1].message;
  channels[0].emit({ id: firstJob.id, type: 'error', message: 'boom' });
  await assert.rejects(failing, /boom/);

  const pending = pool.generate(1, 1, 1);
  channels[0].fail(new Error('channel died'));
  await assert.rejects(pending, /Worker failed/);
  assert.equal(channels[0].terminated, true);

  // The dead channel is skipped for later work.
  const healthy = pool.generate(1, 2, 2);
  assert.equal(channels[0].posted.length, 3);
  const healthyJob = channels[1].posted[channels[1].posted.length - 1].message;
  channels[1].emit({ id: healthyJob.id, type: 'terrain', data: new Uint16Array([9]) });
  assert.deepEqual(await healthy, new Uint16Array([9]));

  const terminated = pool.generate(1, 3, 3);
  pool.terminate();
  await assert.rejects(terminated, /terminated/);
  assert.equal(pool.pendingCount(), 0);
});

test('GameWorkers rejects when no live workers remain', async () => {
  const channels: FakeChannel[] = [];
  const pool = new GameWorkers({
    table: makeTable(),
    count: 1,
    createChannel: () => {
      const channel = fakeChannel();
      channels.push(channel);
      return channel;
    },
  });
  channels[0].fail('gone');
  await assert.rejects(pool.generate(1, 0, 0), /No workers available/);
  pool.terminate();
});

test('GameWorkers clears pending work when post throws and stays usable', async () => {
  const channels: FakeChannel[] = [];
  const pool = new GameWorkers({
    table: makeTable(),
    count: 1,
    createChannel: () => {
      const channel = fakeChannel();
      channels.push(channel);
      return channel;
    },
  });
  const channel = channels[0];
  const post = channel.post;
  channel.post = () => { throw new Error('detached buffer'); };
  await assert.rejects(pool.generate(1, 0, 0), /detached buffer/);
  assert.equal(pool.pendingCount(), 0);

  channel.post = post;
  const next = pool.generate(1, 0, 0);
  const job = channel.posted[1].message;
  channel.emit({ id: job.id, type: 'terrain', data: new Uint16Array([7]) });
  assert.deepEqual(await next, new Uint16Array([7]));
  assert.equal(pool.pendingCount(), 0);
  pool.terminate();
});

test('GameWorkers terminates channels when init post fails', () => {
  const channel = fakeChannel();
  channel.post = () => { throw new Error('init failed'); };
  assert.throws(
    () => new GameWorkers({
      table: makeTable(),
      count: 1,
      createChannel: () => channel,
    }),
    /init failed/,
  );
  assert.equal(channel.terminated, true);
});
