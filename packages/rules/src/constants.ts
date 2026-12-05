/**
 * Low Tide: an original draw-and-swap card game. Every player has a pool of 12 cards (3 rows of 4), mostly face down.
 * On your turn you draw from the deck ("the Deep") or take the top of the discard pile ("the Shore"), then swap the
 * card into your pool or toss it and flip a hidden card. Three matching face-up cards in a column wash away (a "Wave").
 * When someone has every card face up, everyone else gets one last turn. Lowest total at the end of the game wins.
 */

/** How many copies of each value are in the 150-card deck. */
export const DECK_COUNTS: Readonly<Record<number, number>> = {
  [-2]: 5, [-1]: 10, 0: 15, 1: 10, 2: 10, 3: 10, 4: 10, 5: 10, 6: 10, 7: 10, 8: 10, 9: 10, 10: 10, 11: 10, 12: 10,
};
export const CARD_VALUES = Object.keys(DECK_COUNTS).map(Number).sort((a, b) => a - b);
export const DECK_SIZE = Object.values(DECK_COUNTS).reduce((a, b) => a + b, 0);

/** Pool layout: 3 rows of 4 columns. Slot i is row floor(i / 4), column i % 4. */
export const ROWS = 3;
export const COLS = 4;
export const POOL = ROWS * COLS;

/** Colour band for a card value, used by the client and the card chart. */
export function cardTier(v: number): { name: string; color: string } {
  if (v < 0) return { name: 'Negative', color: '#3a5bd5' };
  if (v === 0) return { name: 'Zero', color: '#3a9bd5' };
  if (v <= 4) return { name: 'Low', color: '#2e9b5b' };
  if (v <= 8) return { name: 'Middle', color: '#e8a91c' };
  return { name: 'High', color: '#ff5a36' };
}

export interface Toggle { on: boolean }
export interface ToggleValue { on: boolean; v: number }

/** Every rule the host can change. Only these keys decide whether a table matches a ranked preset. */
export interface Rules {
  /** The game ends after the round in which anyone reaches this many points. */
  endPoints: ToggleValue;
  /** The game ends after this many rounds. */
  endRounds: ToggleValue;
  /** The game ends after the round in progress when this many minutes have passed. */
  endMinutes: ToggleValue;
  /** Which lines of matching cards wash away. */
  waves: 'cols' | 'both' | 'off';
  /** Points doubled for the player who ends the round without the lowest score. */
  undertow: boolean;
  /** Cards each player turns face up before the first turn of a round. */
  flips: 0 | 2 | 3;
}

/** Table options that are not rules: they never affect ranking eligibility. */
export interface TableOptions { name: string; players: number; ranked: boolean }
export type TableSettings = Rules & TableOptions;

export const BASE_RULES: Rules = {
  endPoints: { on: true, v: 100 }, endRounds: { on: false, v: 8 }, endMinutes: { on: false, v: 45 },
  waves: 'cols', undertow: true, flips: 2,
};

export type LadderId = 'classic' | 'quick' | 'marathon';
export interface Preset { label: string; desc: string; rules: Rules }

export const PRESETS: Record<LadderId, Preset> = {
  classic: { label: 'Classic', desc: 'Play to 100 points', rules: { ...BASE_RULES } },
  quick: { label: 'Quick', desc: 'Play to 50, about 15 min', rules: { ...BASE_RULES, endPoints: { on: true, v: 50 } } },
  marathon: { label: 'Marathon', desc: 'Play to 200, a long night', rules: { ...BASE_RULES, endPoints: { on: true, v: 200 } } },
};

export const RULE_KEYS = Object.keys(BASE_RULES) as (keyof Rules)[];

/** Rating tiers shown next to ratings (the launcher manifest uses the same names). */
export const TIERS = [
  { min: 0, name: 'Minnow' },
  { min: 1300, name: 'Diver' },
  { min: 1450, name: 'Navigator' },
  { min: 1600, name: 'Captain' },
] as const;
export const tierFor = (rating: number) => [...TIERS].reverse().find(t => rating >= t.min)!.name;

export const BOT_LEVELS = ['Easy', 'Normal', 'Hard', 'Expert'] as const;
export type BotLevel = 0 | 1 | 2 | 3;

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
