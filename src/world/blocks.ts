// Block registry: numeric ids, visual flags and default blockstate properties.
// Textures and models are resolved from assets/minecraft by render/models.ts.

export type BlockState = Record<string, string | number | boolean>;

interface BlockDef {
  name: string;
  ru: string;
  tint?: number;
  state?: BlockState;
  opaque?: boolean;
  solid?: boolean;
  cutout?: boolean;
  liquid?: boolean;
  cullSame?: boolean;
  unbreakable?: boolean;
  targetable?: boolean;
  replaceable?: boolean;
  emission?: number;
}

export interface Block {
  readonly id: number;
  readonly name: string;
  readonly ru: string;
  readonly tint: number | null;
  readonly state: BlockState;
  readonly opaque: boolean;
  readonly solid: boolean;
  readonly cutout: boolean;
  readonly liquid: boolean;
  readonly cullSame: boolean;
  readonly unbreakable: boolean;
  readonly targetable: boolean;
  readonly replaceable: boolean;
  readonly emission: number;
}

const DEFS: BlockDef[] = [
  { name: 'grass_block', ru: 'Трава', tint: 0x91bd59, cutout: true, state: { snowy: 'false' } },
  { name: 'dirt', ru: 'Земля' },
  { name: 'coarse_dirt', ru: 'Грубая земля' },
  { name: 'stone', ru: 'Камень' },
  { name: 'cobblestone', ru: 'Булыжник' },
  { name: 'mossy_cobblestone', ru: 'Мшистый булыжник' },
  { name: 'stone_bricks', ru: 'Каменный кирпич' },
  { name: 'bricks', ru: 'Кирпич' },
  { name: 'sand', ru: 'Песок' },
  { name: 'red_sand', ru: 'Рыжий песок' },
  { name: 'sandstone', ru: 'Песчаник' },
  { name: 'red_sandstone', ru: 'Рыжий песчаник' },
  { name: 'gravel', ru: 'Гравий' },
  { name: 'clay', ru: 'Глина' },
  { name: 'bedrock', ru: 'Бедрок', unbreakable: true },
  { name: 'deepslate', ru: 'Глубинный сланец', state: { axis: 'y' } },
  { name: 'tuff', ru: 'Туф' },
  { name: 'andesite', ru: 'Андезит' },
  { name: 'granite', ru: 'Гранит' },
  { name: 'diorite', ru: 'Диорит' },
  { name: 'coal_ore', ru: 'Угольная руда' },
  { name: 'iron_ore', ru: 'Железная руда' },
  { name: 'copper_ore', ru: 'Медная руда' },
  { name: 'gold_ore', ru: 'Золотая руда' },
  { name: 'redstone_ore', ru: 'Редстоуновая руда' },
  { name: 'lapis_ore', ru: 'Лазуритовая руда' },
  { name: 'diamond_ore', ru: 'Алмазная руда' },
  { name: 'emerald_ore', ru: 'Изумрудная руда' },
  { name: 'oak_log', ru: 'Дубовое бревно', state: { axis: 'y' } },
  { name: 'birch_log', ru: 'Берёзовое бревно', state: { axis: 'y' } },
  { name: 'spruce_log', ru: 'Еловое бревно', state: { axis: 'y' } },
  { name: 'oak_planks', ru: 'Дубовые доски' },
  { name: 'birch_planks', ru: 'Берёзовые доски' },
  { name: 'spruce_planks', ru: 'Еловые доски' },
  { name: 'oak_leaves', ru: 'Дубовая листва', tint: 0x77ab2f, opaque: false, cutout: true },
  { name: 'birch_leaves', ru: 'Берёзовая листва', tint: 0x80a755, opaque: false, cutout: true },
  { name: 'spruce_leaves', ru: 'Еловая листва', tint: 0x619961, opaque: false, cutout: true },
  { name: 'glass', ru: 'Стекло', opaque: false, cutout: true, cullSame: true },
  { name: 'oak_slab', ru: 'Дубовая плита', opaque: false, state: { type: 'bottom' } },
  {
    name: 'oak_stairs', ru: 'Дубовые ступени', opaque: false,
    state: { facing: 'east', half: 'bottom', shape: 'straight' },
  },
  { name: 'crafting_table', ru: 'Верстак' },
  { name: 'furnace', ru: 'Печь', state: { facing: 'north', lit: 'false' } },
  { name: 'bookshelf', ru: 'Книжная полка' },
  { name: 'pumpkin', ru: 'Тыква' },
  { name: 'melon', ru: 'Арбуз' },
  { name: 'hay_block', ru: 'Сноп сена', state: { axis: 'y' } },
  { name: 'glowstone', ru: 'Светокамень', emission: 15 },
  { name: 'obsidian', ru: 'Обсидиан' },
  { name: 'snow_block', ru: 'Снег' },
  { name: 'moss_block', ru: 'Блок мха' },
  { name: 'mud', ru: 'Грязь' },
  { name: 'torch', ru: 'Факел', opaque: false, solid: false, cutout: true, emission: 14 },
  { name: 'short_grass', ru: 'Трава', tint: 0x91bd59, opaque: false, solid: false, cutout: true },
  { name: 'fern', ru: 'Папоротник', tint: 0x77ab2f, opaque: false, solid: false, cutout: true },
  { name: 'dandelion', ru: 'Одуванчик', opaque: false, solid: false, cutout: true },
  { name: 'poppy', ru: 'Мак', opaque: false, solid: false, cutout: true },
  { name: 'cornflower', ru: 'Василёк', opaque: false, solid: false, cutout: true },
  { name: 'azure_bluet', ru: 'Лазоревый цветок', opaque: false, solid: false, cutout: true },
  { name: 'oxeye_daisy', ru: 'Ромашка', opaque: false, solid: false, cutout: true },
  { name: 'allium', ru: 'Декоративный лук', opaque: false, solid: false, cutout: true },
  { name: 'cactus', ru: 'Кактус', opaque: false, cullSame: true },
  { name: 'water', ru: 'Вода', tint: 0x3f76e4, liquid: true, opaque: false, solid: false, targetable: false, replaceable: true },
];

export const AIR = 0;

export const BLOCKS: Block[] = DEFS.map((def, index) => ({
  id: index + 1,
  name: def.name,
  ru: def.ru,
  tint: def.tint ?? null,
  state: def.state ?? {},
  opaque: def.opaque !== false,
  solid: def.solid !== false,
  cutout: def.cutout === true,
  liquid: def.liquid === true,
  cullSame: def.cullSame === true,
  unbreakable: def.unbreakable === true,
  targetable: def.targetable !== false,
  replaceable: def.replaceable === true,
  emission: def.emission ?? 0,
}));

export const BLOCK_COUNT = BLOCKS.length;

export const BY_NAME = new Map(BLOCKS.map((block) => [block.name, block]));

export const ID: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(BLOCKS.map((block) => [block.name, block.id])),
);

export const BLOCK_BY_ID: ReadonlyArray<Block | null> = [null, ...BLOCKS];

const OPAQUE = new Uint8Array(BLOCK_COUNT + 1);
const SOLID = new Uint8Array(BLOCK_COUNT + 1);
const LIQUID = new Uint8Array(BLOCK_COUNT + 1);
const EMISSION = new Uint8Array(BLOCK_COUNT + 1);
for (const block of BLOCKS) {
  OPAQUE[block.id] = block.opaque ? 1 : 0;
  SOLID[block.id] = block.solid ? 1 : 0;
  LIQUID[block.id] = block.liquid ? 1 : 0;
  EMISSION[block.id] = block.emission;
}

export const isOpaque = (id: number): boolean => OPAQUE[id] === 1;
export const isSolid = (id: number): boolean => SOLID[id] === 1;
export const isLiquid = (id: number): boolean => LIQUID[id] === 1;
export const isAir = (id: number): boolean => id === AIR;
export const lightEmission = (id: number): number => EMISSION[id] ?? 0;

export interface BlockCollisionBox {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

const FULL_BLOCK_BOX: BlockCollisionBox = {
  minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 1,
};
const BOTTOM_SLAB_BOX: BlockCollisionBox = {
  minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 0.5, maxZ: 1,
};
const TOP_SLAB_BOX: BlockCollisionBox = {
  minX: 0, minY: 0.5, minZ: 0, maxX: 1, maxY: 1, maxZ: 1,
};
const TORCH_BOX: BlockCollisionBox = {
  minX: 6 / 16, minY: 0, minZ: 6 / 16,
  maxX: 10 / 16, maxY: 10 / 16, maxZ: 10 / 16,
};
const GRASS_BOX: BlockCollisionBox = {
  minX: 2 / 16, minY: 0, minZ: 2 / 16,
  maxX: 14 / 16, maxY: 13 / 16, maxZ: 14 / 16,
};
const FLOWER_BOX: BlockCollisionBox = {
  minX: 5 / 16, minY: 0, minZ: 5 / 16,
  maxX: 11 / 16, maxY: 10 / 16, maxZ: 11 / 16,
};
const CACTUS_BOX: BlockCollisionBox = {
  minX: 1 / 16, minY: 0, minZ: 1 / 16,
  maxX: 15 / 16, maxY: 1, maxZ: 15 / 16,
};
const NO_BOXES: readonly BlockCollisionBox[] = [];
const FULL_BOXES: readonly BlockCollisionBox[] = [FULL_BLOCK_BOX];

// Collision shape in block-local coordinates. Slabs occupy half a block;
// everything else that is solid uses the full cube.
export function collisionBox(id: number): BlockCollisionBox | null {
  if (!isSolid(id)) return null;
  const block = BLOCK_BY_ID[id];
  if (block && block.name.endsWith('_slab')) {
    return block.state.type === 'top' ? TOP_SLAB_BOX : BOTTOM_SLAB_BOX;
  }
  return FULL_BLOCK_BOX;
}

function stairsOutline(state: BlockState): BlockCollisionBox[] {
  const top = state.half === 'top';
  const minY = top ? 0 : 0.5;
  const maxY = top ? 0.5 : 1;
  let step: BlockCollisionBox;
  switch (state.facing) {
    case 'west':
      step = { minX: 0, minY, minZ: 0, maxX: 0.5, maxY, maxZ: 1 };
      break;
    case 'north':
      step = { minX: 0, minY, minZ: 0, maxX: 1, maxY, maxZ: 0.5 };
      break;
    case 'south':
      step = { minX: 0, minY, minZ: 0.5, maxX: 1, maxY, maxZ: 1 };
      break;
    default:
      step = { minX: 0.5, minY, minZ: 0, maxX: 1, maxY, maxZ: 1 };
      break;
  }
  return [top ? TOP_SLAB_BOX : BOTTOM_SLAB_BOX, step];
}

// Selection outline shape in block-local coordinates. Unlike collisionBox this
// also describes non-solid blocks (torch, plants) and partial models such as
// stairs, so the wireframe hugs what is actually visible.
export function outlineBoxes(id: number): readonly BlockCollisionBox[] {
  const block = BLOCK_BY_ID[id];
  if (!block) return NO_BOXES;

  switch (block.name) {
    case 'torch':
      return [TORCH_BOX];
    case 'short_grass':
    case 'fern':
      return [GRASS_BOX];
    case 'dandelion':
    case 'poppy':
    case 'cornflower':
    case 'azure_bluet':
    case 'oxeye_daisy':
    case 'allium':
      return [FLOWER_BOX];
    case 'cactus':
      return [CACTUS_BOX];
    default:
      break;
  }

  if (block.name.endsWith('_slab')) {
    if (block.state.type === 'top') return [TOP_SLAB_BOX];
    if (block.state.type === 'double') return [FULL_BLOCK_BOX];
    return [BOTTOM_SLAB_BOX];
  }
  if (block.name.endsWith('_stairs')) {
    return stairsOutline(block.state);
  }

  const collision = collisionBox(id);
  return collision ? [collision] : FULL_BOXES;
}
