export const GAME_MODES = [{
  id: 'teddychess',
  name: 'TeddyChess',
  description: 'The original chess. Classic rules, all your favorite pieces.',
}] as const;

export type GameMode = typeof GAME_MODES[number]['id'];
export const DEFAULT_GAME_MODE: GameMode = 'teddychess';
export function isGameMode(value: unknown): value is GameMode {
  return GAME_MODES.some(mode => mode.id === value);
}
