// Entry point: creates the HUD, starts the game and reports boot failures.

import { startGame } from './game/game.ts';
import { Hud } from './ui/hud.ts';

const hud = new Hud();

startGame(hud).catch((error: unknown) => {
  console.error(error);
  const message = error instanceof Error ? error.message : String(error);
  hud.showLoading(`Ошибка загрузки: ${message}`, 0);
});
