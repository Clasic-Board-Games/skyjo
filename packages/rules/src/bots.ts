import { COLS, DECK_COUNTS, type BotLevel } from './constants.js';
import { colSlots, findWaves, hiddenSlots, liveSlots, shoreTop, type Action, type GameState, type PlayerState } from './engine.js';

/**
 * Bots, from Easy to Expert:
 *  Easy    plays mostly at random, but never makes an illegal move.
 *  Normal  keeps low cards and dumps high ones.
 *  Hard    also builds and completes Waves, and avoids ending a round it would lose (undertow).
 *  Expert  also counts every card it has seen to judge hidden cards, and watches what rivals want from the Shore.
 */

const pick = <T>(a: T[]): T => a[Math.floor(Math.random() * a.length)];

/** Average value of a card the bot cannot see. Expert counts the cards on display; the rest use the deck average. */
function hiddenValue(s: GameState, level: BotLevel): number {
  const counts: Record<number, number> = { ...DECK_COUNTS };
  let total = 0, n = 0;
  if (level >= 3) {
    for (const p of s.players) p.cards.forEach((v, i) => { if (v !== null && p.up[i]) counts[v]--; });
    for (const v of s.shore) counts[v]--;
  }
  for (const [v, c] of Object.entries(counts)) { total += Number(v) * Math.max(0, c); n += Math.max(0, c); }
  return n ? total / n : 5;
}

interface Pool { cards: (number | null)[]; up: boolean[] }

/** Expected points left in a pool, after washing away any Waves. Pairs that could still become Waves count a little less (Hard+). */
function judge(s: GameState, pool: Pool, E: number, level: BotLevel): number {
  const p = { cards: pool.cards.slice(), up: pool.up.slice() };
  for (const line of findWaves(s.rules, p)) for (const i of line) p.cards[i] = null;
  let score = 0;
  p.cards.forEach((v, i) => { if (v !== null) score += p.up[i] ? v : E; });
  if (level >= 2 && s.rules.waves !== 'off') {
    for (let c = 0; c < COLS; c++) {
      const sl = colSlots(c).filter(i => p.cards[i] !== null);
      if (sl.length !== 3) continue;
      const vis = sl.filter(i => p.up[i]).map(i => p.cards[i]!);
      if (vis.length === 2 && vis[0] === vis[1] && vis[0] > 2) score -= vis[0] * 0.35;
    }
  }
  return score;
}

const after = (me: PlayerState, slot: number, card: number): Pool => {
  const cards = me.cards.slice(), up = me.up.slice();
  cards[slot] = card; up[slot] = true;
  return { cards, up };
};

/** Best guess at each rival's round score. */
const rivalGuess = (s: GameState, seat: number, E: number) =>
  s.players.filter((_, i) => i !== seat).map(p => p.cards.reduce<number>((a, v, i) => a + (v === null ? 0 : p.up[i] ? v : E), 0));

/** Extra cost of a move that ends the round. Hard+ avoid ending when a rival is likely lower (undertow doubles you). */
function endingCost(s: GameState, seat: number, pool: Pool, E: number, level: BotLevel): number {
  if (level < 2 || s.ender !== null) return 0;
  if (pool.cards.some((v, i) => v !== null && !pool.up[i])) return 0;
  const mine = pool.cards.reduce<number>((a, v) => a + (v ?? 0), 0);
  const best = Math.min(...rivalGuess(s, seat, E));
  if (mine < best - 2) return -4; // ending while ahead is good
  return s.rules.undertow && mine > 0 ? mine + 4 : 3;
}

/** Best place for a card in this seat's pool: [slot, gain]. Gain is how many expected points it saves. */
function bestSwap(s: GameState, seat: number, card: number, E: number, level: BotLevel): [number, number] {
  const me = s.players[seat];
  const base = judge(s, me, E, level);
  let best: [number, number] = [-1, -Infinity];
  for (const i of liveSlots(me)) {
    const pool = after(me, i, card);
    const g = base - judge(s, pool, E, level) - endingCost(s, seat, pool, E, level);
    if (g > best[1]) best = [i, g];
  }
  return best;
}

/** Which hidden card to flip. Normal and up prefer a column that already shows a pair. */
function chooseFlip(s: GameState, seat: number, level: BotLevel): number {
  const me = s.players[seat], hid = hiddenSlots(me);
  if (level < 2 || hid.length > 1) {
    if (level >= 1) {
      // flip in a column that already shows a pair: a chance at a Wave
      const pairCol = hid.find(i => { const vis = colSlots(i % COLS).filter(k => k !== i && me.up[k] && me.cards[k] !== null).map(k => me.cards[k]); return vis.length === 2 && vis[0] === vis[1]; });
      if (pairCol !== undefined) return pairCol;
    }
    return pick(hid);
  }
  return hid[0];
}

export function botAction(s: GameState, level: BotLevel, seat = -1): Action | null {
  const ph = s.phase;
  const who = seat >= 0 ? seat : ph.k === 'reveal' ? s.waiting[0] : s.cur;
  const me = s.players[who];
  if (!me) return null;
  const E = hiddenValue(s, level);

  switch (ph.k) {
    case 'reveal': {
      const hid = hiddenSlots(me);
      if (level >= 2) {
        // two cards in the same column first, so a Wave can be spotted early
        const col = me.up.findIndex(u => u);
        if (col >= 0) { const same = colSlots(col % COLS).find(i => !me.up[i]); if (same !== undefined) return { type: 'flip', slot: same }; }
      }
      return { type: 'flip', slot: pick(hid) };
    }
    case 'draw': {
      const top = shoreTop(s);
      if (top === null) return { type: 'draw' };
      if (level === 0) return Math.random() < (top <= 3 ? 0.6 : 0.2) ? { type: 'take' } : { type: 'draw' };
      const [, gain] = bestSwap(s, who, top, E, level);
      const want = level === 1 ? 2.5 : level === 2 ? 1.5 : 1.1;
      return gain >= want ? { type: 'take' } : { type: 'draw' };
    }
    case 'place': {
      const card = ph.card;
      if (level === 0) {
        if (ph.from === 'deck' && (card >= 7 || Math.random() < 0.3) && hiddenSlots(me).length) return { type: 'toss' };
        const up = liveSlots(me).filter(i => me.up[i] && me.cards[i]! > card);
        return { type: 'swap', slot: up.length ? pick(up) : pick(liveSlots(me)) };
      }
      const [slot, gain] = bestSwap(s, who, card, E, level);
      if (ph.from === 'shore') return { type: 'swap', slot };
      // Tossing reveals a random hidden card (worth 0 on average) but hands the card to the next player.
      let tossValue = 0.4;
      if (level >= 3) {
        const nextSeat = (who + 1) % s.players.length;
        const [, theirs] = bestSwap(s, nextSeat, card, E, 2);
        tossValue -= Math.max(0, theirs) * 0.1;
      }
      if (!hiddenSlots(me).length) return { type: 'swap', slot };
      const hid = hiddenSlots(me);
      if (hid.length === 1 && level >= 2) {
        // tossing would force flipping the last card, which ends the round
        const pool = { cards: me.cards, up: me.up.map((u, i) => u || i === hid[0]) };
        tossValue -= endingCost(s, who, pool, E, level);
      }
      return gain > tossValue ? { type: 'swap', slot } : { type: 'toss' };
    }
    case 'flip':
      return { type: 'flip', slot: chooseFlip(s, who, level) };
    default:
      return null;
  }
}

