import { COLS, DECK_COUNTS, POOL, ROWS, type BotLevel, type LadderId, type Rules } from './constants.js';
import { endless } from './settings.js';

/* ------------------------------------------------------------------ types */

export interface PlayerState {
  id: string;
  name: string;
  bot: boolean;
  /** Bot level. For people it is only used if auto-play takes over their seat. */
  level: BotLevel;
  /** Card value per pool slot, or null once the slot was washed away by a Wave. */
  cards: (number | null)[];
  up: boolean[];
  /** Running total over finished rounds. */
  total: number;
  /** Points scored each finished round (after any undertow doubling). */
  rounds: number[];
  waves: number;
  undertows: number;
}

export type Phase =
  /** Start of a round: everyone in `waiting` still has to flip cards. Seats act in any order. */
  | { k: 'reveal' }
  /** Current player draws from the deck or takes the top of the shore. */
  | { k: 'draw' }
  /** Current player holds a card and must swap it into the pool (or toss it, if it came from the deck). */
  | { k: 'place'; card: number; from: 'deck' | 'shore' }
  /** Current player tossed the drawn card and must flip a hidden card. */
  | { k: 'flip' }
  /** Round finished; scores are shown until the next round starts. */
  | { k: 'scored'; round: number }
  | { k: 'over'; reason: string };

export interface LogEntry { n: number; text: string }

export interface RoundRecord { round: number; ender: number; scores: number[]; doubled: boolean }

/** The latest move, so clients can animate it. `old` is the card a swap pushed out of the pool. */
export interface LastMove { n: number; seat: number; k: Action['type']; slot?: number; card?: number; old?: number; wasUp?: boolean }

export interface FinalStanding { seat: number; id: string; name: string; bot: boolean; score: number; place: number }

export interface GameState {
  v: 1;
  rules: Rules;
  ladder: LadderId | null;
  deck: number[];
  shore: number[];
  players: PlayerState[];
  cur: number;
  round: number;
  turn: number;
  /** Seat that turned its last card face up this round, or null. Everyone else gets one more turn. */
  ender: number | null;
  /** Seats that still have to flip their opening cards (reveal phase). */
  waiting: number[];
  history: RoundRecord[];
  startedAt: number;
  endedAt: number | null;
  phase: Phase;
  /** Slots of the last Wave, for the client's animation: [seat, ...slots]. */
  lastWave: number[] | null;
  last: LastMove | null;
  moveN: number;
  log: LogEntry[];
  logN: number;
  seed: number;
  rng: number;
  final: FinalStanding[] | null;
}

export type Action =
  | { type: 'flip'; slot: number }
  | { type: 'draw' }
  | { type: 'take' }
  | { type: 'swap'; slot: number }
  | { type: 'toss' };

export type Result = { ok: true } | { ok: false; error: string };

export interface NewPlayer { id: string; name: string; bot: boolean; level?: BotLevel }

/* ------------------------------------------------------------------ helpers */

/** Small seeded generator. The state keeps its position so a saved game reshuffles the same way. */
function next(s: GameState): number {
  let a = (s.rng = (s.rng + 0x6d2b79f5) >>> 0);
  a = Math.imul(a ^ (a >>> 15), a | 1);
  a ^= a + Math.imul(a ^ (a >>> 7), a | 61);
  return ((a ^ (a >>> 14)) >>> 0) / 4294967296;
}

function shuffle(s: GameState, a: number[]) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(next(s) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function freshDeck(): number[] {
  const d: number[] = [];
  for (const [v, n] of Object.entries(DECK_COUNTS)) for (let i = 0; i < n; i++) d.push(Number(v));
  return d;
}

export const colSlots = (c: number) => [c, c + COLS, c + 2 * COLS];
export const rowSlots = (r: number) => [r * COLS, r * COLS + 1, r * COLS + 2, r * COLS + 3];

/** Sum of a player's cards that are still in the pool, counting hidden ones too. */
export const poolScore = (p: PlayerState) => p.cards.reduce<number>((a, v) => a + (v ?? 0), 0);
/** Sum of the face-up cards only (what everyone can see). */
export const visibleScore = (p: PlayerState) => p.cards.reduce<number>((a, v, i) => a + (v !== null && p.up[i] ? v : 0), 0);
export const hiddenSlots = (p: PlayerState) => p.cards.map((v, i) => (v !== null && !p.up[i] ? i : -1)).filter(i => i >= 0);
export const liveSlots = (p: PlayerState) => p.cards.map((v, i) => (v !== null ? i : -1)).filter(i => i >= 0);
export const allUp = (p: PlayerState) => hiddenSlots(p).length === 0;
export const shoreTop = (s: GameState) => (s.shore.length ? s.shore[s.shore.length - 1] : null);

function log(s: GameState, text: string) {
  s.log.push({ n: ++s.logN, text });
  if (s.log.length > 200) s.log.shift();
}

/** Draw from the deck, reshuffling the shore (all but its top card) when the deck runs out. */
function drawCard(s: GameState): number {
  if (!s.deck.length) {
    const top = s.shore.pop();
    s.deck = shuffle(s, s.shore);
    s.shore = top === undefined ? [] : [top];
    log(s, 'The Deep ran dry. The Shore was shuffled back in.');
    if (!s.deck.length) s.deck = shuffle(s, freshDeck());
  }
  return s.deck.pop()!;
}

/** Seat expected to act now, or -1 when nobody (round break or game over). In the reveal phase, the first waiting seat. */
export function actor(s: GameState): number {
  const k = s.phase.k;
  if (k === 'over' || k === 'scored') return -1;
  if (k === 'reveal') return s.waiting[0] ?? -1;
  return s.cur;
}

/** Every seat the game is waiting on right now. */
export function waitingOn(s: GameState): number[] {
  if (s.phase.k === 'reveal') return s.waiting.slice();
  const a = actor(s);
  return a >= 0 ? [a] : [];
}

/** Lines that would wash away in this pool: each is a list of slots. */
export function findWaves(rules: Rules, p: Pick<PlayerState, 'cards' | 'up'>): number[][] {
  if (rules.waves === 'off') return [];
  const out: number[][] = [];
  const same = (slots: number[]) => {
    const v = p.cards[slots[0]];
    return v !== null && slots.every(i => p.up[i] && p.cards[i] === v);
  };
  for (let c = 0; c < COLS; c++) if (same(colSlots(c))) out.push(colSlots(c));
  if (rules.waves === 'both') for (let r = 0; r < ROWS; r++) if (same(rowSlots(r))) out.push(rowSlots(r));
  return out;
}

/** Wash away every complete line in a seat's pool. The cards go to the shore. */
function applyWaves(s: GameState, seat: number) {
  const p = s.players[seat];
  let lines: number[][];
  const gone: number[] = [];
  while ((lines = findWaves(s.rules, p)).length) {
    for (const line of lines) {
      const v = p.cards[line[0]]!;
      for (const i of line) { if (p.cards[i] === null) continue; s.shore.push(p.cards[i]!); p.cards[i] = null; gone.push(i); }
      p.waves++;
      log(s, `${p.name} made a Wave: ${line.length} × ${v} washed away.`);
    }
  }
  if (gone.length) s.lastWave = [seat, ...gone];
}

/* ------------------------------------------------------------------ setup */

export function createGame(opts: { rules: Rules; ladder: LadderId | null; players: NewPlayer[]; seed?: number; now?: number }): GameState {
  const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
  const s: GameState = {
    v: 1, rules: opts.rules, ladder: opts.ladder, deck: [], shore: [],
    players: opts.players.map(p => ({ id: p.id, name: p.name, bot: p.bot, level: p.level ?? 0, cards: [], up: [], total: 0, rounds: [], waves: 0, undertows: 0 })),
    cur: 0, round: 0, turn: 0, ender: null, waiting: [], history: [], startedAt: opts.now ?? Date.now(), endedAt: null,
    phase: { k: 'reveal' }, lastWave: null, last: null, moveN: 0, log: [], logN: 0, seed, rng: seed >>> 0, final: null,
  };
  log(s, `New ${opts.ladder ? 'ranked' : 'casual'} game with ${s.players.length} players.`);
  startRound(s, 0);
  return s;
}

function startRound(s: GameState, starter: number) {
  s.round++;
  s.deck = shuffle(s, freshDeck());
  s.ender = null;
  s.lastWave = null;
  for (const p of s.players) {
    p.cards = Array.from({ length: POOL }, () => s.deck.pop()!);
    p.up = Array(POOL).fill(false);
  }
  s.shore = [s.deck.pop()!];
  s.cur = starter;
  log(s, `Round ${s.round}. The Shore opens with a ${shoreTop(s)}.`);
  if (s.rules.flips) {
    s.waiting = s.players.map((_, i) => i);
    s.phase = { k: 'reveal' };
  } else {
    s.waiting = [];
    beginTurn(s);
  }
}

/** After the opening flips: round 1 starts with the highest face-up total; later rounds with whoever ended the last one. */
function afterReveal(s: GameState) {
  if (s.round === 1) {
    let best = 0;
    s.players.forEach((p, i) => { if (visibleScore(p) > visibleScore(s.players[best])) best = i; });
    s.cur = best;
    log(s, `${s.players[best].name} shows the highest cards and goes first.`);
  }
  beginTurn(s);
}

function beginTurn(s: GameState) {
  s.turn++;
  s.phase = { k: 'draw' };
}

/* ------------------------------------------------------------------ flow */

function endTurn(s: GameState, now: number) {
  const seat = s.cur, p = s.players[seat];
  applyWaves(s, seat);
  if (s.ender === null && allUp(p)) {
    s.ender = seat;
    log(s, `${p.name} has every card face up. Everyone else gets one last turn.`);
  }
  s.cur = (s.cur + 1) % s.players.length;
  if (s.ender !== null && s.cur === s.ender) return endRound(s, now);
  beginTurn(s);
}

function endRound(s: GameState, now: number) {
  const ender = s.ender ?? s.cur;
  s.players.forEach((p, i) => {
    p.up = p.up.map((u, k) => u || p.cards[k] !== null);
    applyWaves(s, i);
  });
  const raw = s.players.map(poolScore);
  const scores = raw.slice();
  let doubled = false;
  if (s.rules.undertow && raw[ender] > 0 && raw.some((v, i) => i !== ender && v <= raw[ender])) {
    scores[ender] = raw[ender] * 2;
    doubled = true;
    s.players[ender].undertows++;
  }
  s.players.forEach((p, i) => { p.rounds.push(scores[i]); p.total += scores[i]; });
  s.history.push({ round: s.round, ender, scores, doubled });
  log(s, `Round ${s.round} over: ` + s.players.map((p, i) => `${p.name} ${scores[i]}`).join(', ') + '.');
  if (doubled) log(s, `Undertow! ${s.players[ender].name} ended the round without the lowest score: ${raw[ender]} doubled to ${scores[ender]}.`);
  const why = endReason(s, now);
  if (why) return endGame(s, why, now);
  s.cur = ender;
  s.phase = { k: 'scored', round: s.round };
}

/** Whether the game should end now that a round finished. */
export function endReason(s: GameState, now: number): string | null {
  const R = s.rules;
  if (R.endPoints.on) { const p = s.players.find(p => p.total >= R.endPoints.v); if (p) return `${p.name} reached ${R.endPoints.v} points`; }
  if (R.endRounds.on && s.round >= R.endRounds.v) return `${R.endRounds.v} round${R.endRounds.v > 1 ? 's' : ''} played`;
  if (R.endMinutes.on && now - s.startedAt >= R.endMinutes.v * 60000) return `The ${R.endMinutes.v}-minute limit passed`;
  if (endless(R)) return 'Single round played';
  return null;
}

/** Called by the server after the round-end pause. The player who ended the last round starts. */
export function nextRound(s: GameState): boolean {
  if (s.phase.k !== 'scored') return false;
  startRound(s, s.cur);
  return true;
}

export function endGame(s: GameState, reason: string, now = Date.now()) {
  const order = s.players.map((p, seat) => ({ seat, p })).sort((a, b) => a.p.total - b.p.total);
  s.final = order.map(({ seat, p }) => ({ seat, id: p.id, name: p.name, bot: p.bot, score: p.total, place: order.findIndex(x => x.p.total === p.total) + 1 }));
  s.phase = { k: 'over', reason };
  s.endedAt = now;
  log(s, `Game over: ${reason}. ${s.final[0].name} wins with ${s.final[0].score} points.`);
}

/* ------------------------------------------------------------------ actions */

function moved(s: GameState, seat: number, k: Action['type'], extra: Partial<LastMove> = {}) {
  s.last = { n: ++s.moveN, seat, k, ...extra };
}

const isSlot = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < POOL;

export function apply(s: GameState, seat: number, a: Action, now = Date.now()): Result {
  const ph = s.phase;
  if (ph.k === 'over') return { ok: false, error: 'The game is over' };
  if (ph.k === 'scored') return { ok: false, error: 'The next round is about to start' };
  const p = s.players[seat];
  if (!p) return { ok: false, error: 'No such seat' };

  if (ph.k === 'reveal') {
    if (a?.type !== 'flip') return { ok: false, error: 'Flip your opening cards first' };
    if (!s.waiting.includes(seat)) return { ok: false, error: 'You already flipped your cards' };
    if (!isSlot(a.slot) || p.up[a.slot] || p.cards[a.slot] === null) return { ok: false, error: 'Pick a face-down card' };
    p.up[a.slot] = true;
    moved(s, seat, 'flip', { slot: a.slot, card: p.cards[a.slot]! });
    if (p.up.filter(Boolean).length >= s.rules.flips) {
      s.waiting = s.waiting.filter(i => i !== seat);
      log(s, `${p.name} flipped ${p.cards.filter((_, i) => p.up[i]).join(' and ')}.`);
      if (!s.waiting.length) afterReveal(s);
    }
    return { ok: true };
  }

  if (seat !== s.cur) return { ok: false, error: 'It is not your turn' };
  switch (a?.type) {
    case 'draw': {
      if (ph.k !== 'draw') return { ok: false, error: 'You already have a card' };
      const card = drawCard(s);
      s.phase = { k: 'place', card, from: 'deck' };
      moved(s, seat, 'draw', { card });
      log(s, `${p.name} drew a ${card} from the Deep.`);
      return { ok: true };
    }
    case 'take': {
      if (ph.k !== 'draw') return { ok: false, error: 'You already have a card' };
      if (!s.shore.length) return { ok: false, error: 'The Shore is empty' };
      const card = s.shore.pop()!;
      s.phase = { k: 'place', card, from: 'shore' };
      moved(s, seat, 'take', { card });
      log(s, `${p.name} took the ${card} from the Shore.`);
      return { ok: true };
    }
    case 'swap': {
      if (ph.k !== 'place') return { ok: false, error: 'Draw a card first' };
      if (!isSlot(a.slot) || p.cards[a.slot] === null) return { ok: false, error: 'Pick a card in your pool' };
      const old = p.cards[a.slot]!, wasUp = p.up[a.slot];
      p.cards[a.slot] = ph.card;
      p.up[a.slot] = true;
      s.shore.push(old);
      s.lastWave = null;
      moved(s, seat, 'swap', { slot: a.slot, card: ph.card, old, wasUp });
      log(s, `${p.name} swapped the ${ph.card} for ${wasUp ? 'a' : 'a hidden'} ${old}.`);
      endTurn(s, now);
      return { ok: true };
    }
    case 'toss': {
      if (ph.k !== 'place') return { ok: false, error: 'Draw a card first' };
      if (ph.from !== 'deck') return { ok: false, error: 'A card taken from the Shore must be swapped in' };
      s.shore.push(ph.card);
      s.lastWave = null;
      moved(s, seat, 'toss', { card: ph.card });
      log(s, `${p.name} tossed the ${ph.card} onto the Shore.`);
      if (hiddenSlots(p).length) s.phase = { k: 'flip' };
      else endTurn(s, now);
      return { ok: true };
    }
    case 'flip': {
      if (ph.k !== 'flip') return { ok: false, error: 'You can only flip after tossing a card' };
      if (!isSlot(a.slot) || p.up[a.slot] || p.cards[a.slot] === null) return { ok: false, error: 'Pick a face-down card' };
      p.up[a.slot] = true;
      moved(s, seat, 'flip', { slot: a.slot, card: p.cards[a.slot]! });
      log(s, `${p.name} flipped a ${p.cards[a.slot]}.`);
      endTurn(s, now);
      return { ok: true };
    }
    default:
      return { ok: false, error: 'Unknown action' };
  }
}
