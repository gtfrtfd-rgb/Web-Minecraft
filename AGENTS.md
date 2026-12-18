# AGENTS.md

Памятка для ии агентов. Здесь всё, что нужно,
чтобы поставить доску на место и ничего не сломать.

## Что это

Небольшой Minecraft на three.js с оригинальными ассетами из
`assets/minecraft`. Интерфейс на русском. Генерация мира детерминирована по сиду.

Стек:

- TypeScript 7.0, исходники в `src/**/*.ts`.
- Node.js 24 (нужен встроенный запуск `.ts` через type stripping).
- three.js r187 подключается в браузере через importmap с CDN.
- Своя статика без зависимостей: `serve.js`.
- Тесты на встроенном `node:test`.

## Команды

```bash
npm install          # один раз: типы и компилятор
npm run build        # tsc -> dist/ (то, что грузит браузер)
npm start            # build + статический сервер на http://localhost:8080
npm test             # 109 автотестов, node --test по tests/**/*.test.ts
npm run typecheck    # tsc --noEmit по src + tests
npm run check        # typecheck + test
```

Порядок перед сдачей: `npm run check`, затем `npm run build`.

CI/CD живёт в `.github/workflows`: `ci.yml` гоняет typecheck, тесты и сборку на
push/PR в `main` (и вручную), `deploy.yml` после `npm run check` и сборки
публикует сайт на GitHub Pages (`index.html`, `styles.css`, `dist/`, `assets/`).

## Документация

`AGENTS.md` и `README.md` обязательно должны
соответствовать коду.

## Структура

```
src/main.ts               вход: HUD, запуск игры, обработка ошибок загрузки
src/game/game.ts          сборка сцены, ввод, HUD, игровой цикл, debug API
src/game/config.ts        константы, хотбар, поиск места спавна
src/game/saveController.ts очередь сохранений без перезаписи старых снимков
src/game/interactions.ts  ломание/установка/выбор блоков через raycast
src/game/chunkStream.ts   подгрузка/выгрузка чанков вокруг игрока
src/game/settings.ts      настройки (localStorage minecraft-js.settings.v1, нормализация, дефолты ПК/тач)
src/game/initialWorld.ts  загрузка стартовых чанков (воркеры или запасной путь)
src/workers/protocol.ts   сообщения main↔worker и transferable-буферы
src/workers/workerCore.ts обработчик запросов: рельеф и меш без three
src/workers/gameWorker.ts вход module Web Worker
src/workers/gameWorkers.ts пул воркеров и балансировка задач
src/world/blocks.ts       реестр блоков, ID, флаги, emission, collisionBox и outlineBoxes
src/world/chunk.ts        Chunk, индексация y*256 + z*16 + x
src/world/world.ts        чанки, правки блоков, свет, spawn, экспорт сохранения
src/world/light.ts        распространение блочного света (факелы 14, светокамень 15)
src/world/terrain.ts      высоты, биомы, руды, деревья (ели только в снегу), растения
src/world/save.ts         IndexedDB (БД minecraft-js, store saves) + миграция старого ключа localStorage
src/util/async.ts         runConcurrent — ограниченный параллельный запуск
src/util/noise.ts         hash2i, mulberry32, noise2, fbm2, clamp, smoothstep
src/util/storage.ts       безопасный доступ к localStorage
src/player/constants.ts   PLAYER_WIDTH, PLAYER_HEIGHT, EYE_HEIGHT
src/player/player.ts      физика, коллизии AABB, плавание, полёт
src/player/controls.ts    клавиатура, мышь, pointer lock, touch-режим
src/player/touch.ts       сенсорное управление: стик, обзор, кнопки действий, ↓ в полёте, F3
src/player/raycast.ts     DDA-рейкаст по вокселям
src/render/atlas.ts       сборка атласа, подсветка прозрачных краёв кактуса
src/render/models.ts      blockstates/модели, грани для мешера, иконки GUI
src/render/mesherCore.ts  чистая геометрия чанка: solid/cutout/water, AO, небо и блочный свет (без three)
src/render/mesher.ts      обёртка three.js: снимок чанка с соседями и BufferGeometry
src/render/chunkRenderer.ts материалы, грязные чанки, воркеры/запасная сборка
src/render/texture.ts     общие настройки пиксельных текстур (Nearest, sRGB)
src/render/sky.ts         небо, солнце, луна, звёзды, облака, цикл дня
src/ui/hud.ts             хотбар, пикер, главное меню, пауза, настройки, оверлей, отладка, иконки
src/ui/fullscreen.ts      полноэкранный режим (Fullscreen API + webkit-фолбэк)
tests/*.test.ts           node:test, импортируют src напрямую через .ts
dist/                     сгенерированный JS + sourcemaps, руками не править
```

## Правила TypeScript

- Относительные импорты пишутся с расширением `.ts`:
  `import { ID } from './blocks.ts';`. Сборка переписывает их в `.js`.
- `dist/` — артефакт `npm run build`. Не редактируй и не коммить правки в нём.
- `tsconfig.json` — проверка типов (`noEmit`, включает `src` и `tests`).
- `tsconfig.build.json` — сборка (`rootDir: src`, `outDir: dist`,
  `rewriteRelativeImportExtensions`).
- Строгий режим включён. Избегай `any`; для внешних JSON используй локальные
  интерфейсы и `unknown` + проверки. Публичные поля классов объявляй явно.
- Node запускает `.ts` без сборки, но только type stripping: без `enum`,
  `namespace` и parameter properties.

## Конвенции кода

- Модули маленькие, экспорт по делу: классы — `export class`, утилиты —
  `export function`.
- Мир: состояние мира — сид и правки блоков (свет и меши производные);
  сохранение также хранит позицию игрока, хотбар, выбранный слот и время.
  Никаких скрытых глобалов, кроме `window.__mcjs` при `?debug`.
- Настройки (чувствительность обзора, FOV, дальность прорисовки, инверсия Y)
  живут отдельно от сохранения мира в `localStorage`
  (`minecraft-js.settings.v1`) и нормализуются `normalizeSettings`; дефолты
  зависят от устройства (`TOUCH_DEFAULT_SETTINGS`: чувствительность 1.6,
  дальность 4; ПК: 1.0 и 6). «Новый мир» настройки не стирает.
- Сенсорный режим включается по `?touch` или `pointer: coarse`; кнопка «↓»
  держит `ShiftLeft` (снижение в полёте), «Бег» переключает `ControlLeft`.
- Детерминизм: любые случайности — через `mulberry32`/`hash2i` от сида.
  Не зови `Math.random()` в генерации мира (только выбор нового сида при
  старте без сохранения в `game.ts` и звёзды неба в `sky.ts`).
- Блоки: новый блок — строка в `DEFS` в `src/world/blocks.ts`; текстуры и
  модели берутся из `assets/minecraft` по имени.
- Мешер читает только уже загруженные чанки через `packChunkBlocks` и
  `packChunkLight` (никогда не генерирует чанки). `mesherCore.ts` не импортирует
  `three` и выполняется в воркере; `mesher.ts` — только main-thread адаптер.
- Воркеры: `gameWorker.ts` — module worker, собирается в `dist/workers/`.
  Тяжёлые данные передаются через `Transferable` (буферы чанка и геометрии).
  При отсутствии `Worker` или ошибке — синхронный fallback на главном потоке.
- Физика игрока — `EPS = 1e-3`, коллизии по осям через `collisionBox` из
  `blocks.ts` (плиты занимают полблока, остальные твёрдые блоки — куб), не по
  диагонали. Бег на `Ctrl`, снижение в полёте на `Shift`.

## Тесты

- `npm test` должен давать 109/109.
- Тесты импортируют `../src/...( .ts )` и используют `node:assert/strict`.
- Фиктивные миры/террейны делаются структурно: `raycast` принимает
  `RaycastWorld` (только `getBlockFast`), `World` принимает `TerrainLike`
  (только `generate`). Не тяни в тест весь класс.
- `save.ts` асинхронный (Promise); тесты сохранения используют dev-зависимость
  `fake-indexeddb` через `import 'fake-indexeddb/auto'` и подменяют `localStorage`
  для проверки миграции.
- Новое поведение мира/генерации проверяй тестом на детерминизм и границы.
- three.js-зависимые модули (рендер, HUD, `game.ts`, `player.ts`) в Node не
  тестируются: их логику выносите в чистые модули и проверяйте отдельно.

## Проверка в браузере

```bash
npm start
```

- Игра: `http://localhost:8080`.
- Отладка: `http://localhost:8080/?debug` — появляется `window.__mcjs`
  (`THREE, scene, camera, renderer, world, terrain, player, controls, hud, sky,
  chunkRenderer, mesher, atlas, repository, seed, markDirty, saveNow, ID, BLOCKS`,
  а также `workers, streamer, interactions, saveController, touchControls`).
- Главное меню, пауза и настройки — отдельные экраны; из паузы можно выйти в
  главное меню с сохранением прогресса, настройки применяются сразу.
- Сохранение мира живёт в `IndexedDB`, настройки — в `localStorage` конкретного
  origin. Не проверяй правки на origin с пользовательским сохранением:
  используй `http://127.0.0.1:8080`, он считается отдельным origin от
  `localhost`.
- «Новый мир» на стартовом экране чистит сохранение мира, но не настройки.

## Ассеты и рендер

- `assets/minecraft` — оригинальные blockstates, модели и текстуры. Не
  переименовывай и не оптимизируй их без нужды.
- Иконки инвентаря: куб — три грани; iso — аффинные матрицы граней,
  `ISO_SCALE = 28 / projected 16³ width`, центр проекции — `(8,8,8)`;
  плоская — одна текстура. Изменение проекции ломает совпадение с ванильными
  спрайтами.
- Прозрачные края кактуса заливаются цветом соседей в `atlas.ts`
  (`fillTransparent`), а `cullSame` убирает общие грани между кактусами.
- Обводка цели строится по `outlineBoxes` из `blocks.ts`: плиты, ступени,
  факелы, кактус и растения выделяются по своей форме, остальные блоки — кубом.
  Для нескольких коробок (ступени) рисуются рёбра каждой. Толщина 2 CSS px
  задаётся `LineSegments2`/`LineMaterial` из `three/addons` (обычный
  `LineBasicMaterial.linewidth` в WebGL на Windows игнорируется).
- Оттенок блока применяется по грани: только грани с `tintindex` получают
  `block.tint`, иначе дёрн красил бы земляные бока в зелёный. Смотри
  `CompiledFace.color` в `mesherCore.ts`.
- Жадный мешер склеивает соседние копланарные грани в прямоугольники, но только
  когда небесный и блочный свет по всем четырём углам одинаков; иначе остаются
  обычные квады. UV хранятся локально в тайле атласа, повтор тайла делает
  атрибут `atlasRect` в `chunkRenderer.ts`.
- Атлас: каждый ключ — путь без `.png`, например `block/stone`. Текстуры
  грузятся параллельно небольшим пулом (`runConcurrent`, 8), чтобы старт не
  ждал по одному запросу на текстуру.
- Вода: `water_still` — серая текстура, цвет задаётся `tint: 0x3f76e4`.
- Свет: у блока есть `emission` (факел 14, светокамень 15). `BlockLight`
  хранит уровни 0..15 по чанкам, непрозрачные блоки его гасят, прозрачные
  пропускают с затуханием 1; при правках и выгрузке пересчитывается область 3×3
  чанков. В атрибуте `light` (`vLight`) лежат небесный и блочный каналы с учётом
  грани и AO; `vLight.x` умножается на `uDayLight`, а `vLight.y` даёт тёплый
  свет `uTorchColor`, ослабленный при ярком небе. Цвет вершины содержит только
  оттенок блока (и цвет воды).

## Чего не делать

- Не добавлять зависимости в рантайм: всё, что нужно игре, — three.js с CDN.
- Не ломать сохранение: формат `minecraft-js.save.v1`, поля
  `seed/edits/player/hotbar/selected/time` и старый ключ `localStorage`
  должны читаться и переноситься в `IndexedDB`. Записи сериализуются в
  `game/saveController.ts` (`SaveController`), чтобы старый снимок не перезаписал
  новый.
