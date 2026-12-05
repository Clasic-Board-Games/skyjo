import { actor, shoreTop, visibleScore, waitingOn, type GameState, type Phase } from './engine.js';

export interface SeatView {
  id: string;
  name: string;
  bot: boolean;
  level: number;
  /** Per slot: the value when face up, null when face down, or 'x' when washed away. */
  cards: (number | null | 'x')[];
  /** Sum of the face-up cards. */
  showing: number;
  total: number;
  rounds: number[];
  waves: number;
}

export interface GameView {
  rules: GameState['rules'];
  ladder: GameState['ladder'];
  seats: SeatView[];
  deckCount: number;
  shoreCount: number;
  shoreTop: number | null;
  /** The card the current player is holding (everyone sees it, like a card held up at the table). */
  held: number | null;
  heldFrom: 'deck' | 'shore' | null;
  cur: number;
  round: number;
  turn: number;
  ender: number | null;
  waiting: number[];
  history: GameState['history'];
  startedAt: number;
  phase: Phase;
  actor: number;
  lastWave: number[] | null;
  last: GameState['last'];
  log: GameState['log'];
  final: GameState['final'];
  /** Your seat, or null for spectators. */
  you: number | null;
}

/** What one seat (or a spectator, seat null) may see. Never includes the deck order or face-down values. */
export function viewFor(s: GameState, seat: number | null): GameView {
  const ph = s.phase;
  return {
    rules: s.rules, ladder: s.ladder,
    seats: s.players.map(p => ({
      id: p.id, name: p.name, bot: p.bot, level: p.level,
      cards: p.cards.map((v, i) => (v === null ? 'x' : p.up[i] ? v : null)),
      showing: visibleScore(p), total: p.total, rounds: p.rounds.slice(), waves: p.waves,
    })),
    deckCount: s.deck.length, shoreCount: s.shore.length, shoreTop: shoreTop(s),
    held: ph.k === 'place' ? ph.card : null, heldFrom: ph.k === 'place' ? ph.from : null,
    cur: s.cur, round: s.round, turn: s.turn, ender: s.ender, waiting: waitingOn(s), history: s.history,
    startedAt: s.startedAt, phase: ph, actor: actor(s), lastWave: s.lastWave, last: s.last,
    log: s.log.slice(-80), final: s.final, you: seat,
  };
}
