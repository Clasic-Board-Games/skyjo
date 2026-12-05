import { describe, expect, it } from 'vitest';
import {
  BASE_RULES, DECK_SIZE, PRESETS, actor, apply, botAction, createGame, findWaves, ladderFor, nextRound, poolScore, rulesSummary,
  sanitizeRules, sanitizeTable, viewFor, waitingOn, type BotLevel, type GameState, type Rules,
} from '../src/index.js';

const players = (n: number, level: BotLevel = 1) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot: true, level }));

/** Plays bots until the game ends, starting each new round right away. */
function playOut(s: GameState, levels: BotLevel[], maxMoves = 20000) {
  let moves = 0;
  while (s.phase.k !== 'over' && moves++ < maxMoves) {
    if (s.phase.k === 'scored') { nextRound(s); continue; }
    for (const i of waitingOn(s)) {
      const a = botAction(s, levels[i % levels.length], i)!;
      const r = apply(s, i, a);
      if (!r.ok) throw new Error(`${r.error} in ${s.phase.k} for ${JSON.stringify(a)}`);
      if (s.phase.k !== 'reveal') break;
    }
  }
  return moves;
}

/** A game past the opening flips with hand-set pools, for scenarios. */
function setup(rules: Rules = BASE_RULES, n = 2): GameState {
  const s = createGame({ rules: { ...rules, flips: 0 }, ladder: null, players: players(n), seed: 3 });
  s.rules = rules;
  return s;
}

describe('settings', () => {
  it('ranks only exact preset matches', () => {
    expect(ladderFor(PRESETS.classic.rules)).toBe('classic');
    expect(ladderFor(PRESETS.quick.rules)).toBe('quick');
    expect(ladderFor(PRESETS.marathon.rules)).toBe('marathon');
    expect(ladderFor({ ...BASE_RULES, undertow: false })).toBeNull();
  });
  it('sanitizes hostile input', () => {
    const r = sanitizeRules({ endPoints: { on: 'yes', v: 1e9 }, waves: 'diagonal', flips: 7, timer: 30, extra: 1 });
    expect(r.endPoints).toEqual({ on: true, v: 500 });
    expect(r.waves).toBe('cols');
    expect(r.flips).toBe(2);
    expect('timer' in r).toBe(false);
    expect('extra' in r).toBe(false);
    const t = sanitizeTable({ name: '  \u0000Fri\u0007day ', players: 99 });
    expect(t.name).toBe('Friday');
    expect(t.players).toBe(8);
    expect(t.ranked).toBe(false);
  });
  it('summarizes rules without a turn timer', () => {
    expect(rulesSummary(BASE_RULES).join(' ')).toMatch(/100 points/);
    expect(rulesSummary(BASE_RULES)).toContain('No turn timer.');
  });
});

describe('deal', () => {
  it('uses the 150-card deck and deals 12 cards each', () => {
    const s = createGame({ rules: BASE_RULES, ladder: 'classic', players: players(4), seed: 9 });
    expect(DECK_SIZE).toBe(150);
    expect(s.players.every(p => p.cards.length === 12)).toBe(true);
    expect(s.deck.length + s.shore.length + 48).toBe(150);
    expect(s.phase.k).toBe('reveal');
    expect(waitingOn(s)).toEqual([0, 1, 2, 3]);
  });
  it('lets seats flip in any order, then the highest showing goes first', () => {
    const s = createGame({ rules: BASE_RULES, ladder: null, players: players(3), seed: 2 });
    s.players[0].cards[0] = 1; s.players[0].cards[1] = 1;
    s.players[1].cards[0] = 12; s.players[1].cards[1] = 11;
    s.players[2].cards[0] = 5; s.players[2].cards[1] = 5;
    expect(apply(s, 2, { type: 'flip', slot: 0 }).ok).toBe(true);
    expect(apply(s, 2, { type: 'draw' }).ok).toBe(false);
    expect(apply(s, 1, { type: 'flip', slot: 0 }).ok).toBe(true);
    expect(apply(s, 1, { type: 'flip', slot: 0 }).ok).toBe(false); // already up
    for (const [seat, slot] of [[1, 1], [2, 1], [0, 0], [0, 1]]) expect(apply(s, seat, { type: 'flip', slot }).ok).toBe(true);
    expect(apply(s, 0, { type: 'flip', slot: 2 }).ok).toBe(false);
    expect(s.phase.k).toBe('draw');
    expect(actor(s)).toBe(1);
  });
});

describe('turns', () => {
  it('swaps a drawn card in and puts the old one on the shore', () => {
    const s = setup();
    s.cur = 0; s.deck.push(-2);
    expect(apply(s, 1, { type: 'draw' }).ok).toBe(false);
    expect(apply(s, 0, { type: 'draw' }).ok).toBe(true);
    const old = s.players[0].cards[5];
    expect(apply(s, 0, { type: 'swap', slot: 5 }).ok).toBe(true);
    expect(s.players[0].cards[5]).toBe(-2);
    expect(s.players[0].up[5]).toBe(true);
    expect(s.shore[s.shore.length - 1]).toBe(old);
    expect(actor(s)).toBe(1);
  });
  it('allows a toss only for a card from the deck, then a flip', () => {
    const s = setup();
    s.cur = 0;
    apply(s, 0, { type: 'take' });
    expect(apply(s, 0, { type: 'toss' }).ok).toBe(false);
    expect(apply(s, 0, { type: 'swap', slot: 0 }).ok).toBe(true);
    apply(s, 1, { type: 'draw' });
    expect(apply(s, 1, { type: 'toss' }).ok).toBe(true);
    expect(s.phase.k).toBe('flip');
    expect(apply(s, 1, { type: 'flip', slot: 3 }).ok).toBe(true);
    expect(s.players[1].up[3]).toBe(true);
  });
  it('washes away three matching face-up cards in a column', () => {
    const s = setup();
    s.cur = 0;
    const p = s.players[0];
    p.cards[1] = 7; p.cards[5] = 7; p.cards[9] = 4; p.up[1] = p.up[5] = true;
    s.deck.push(7);
    apply(s, 0, { type: 'draw' });
    apply(s, 0, { type: 'swap', slot: 9 });
    expect([p.cards[1], p.cards[5], p.cards[9]]).toEqual([null, null, null]);
    expect(p.waves).toBe(1);
    expect(s.lastWave).toEqual([0, 1, 5, 9]);
    expect(s.shore.slice(-3)).toEqual([7, 7, 7]);
  });
  it('rows wash away only when the table uses rows', () => {
    const pool = { cards: [3, 3, 3, 3, 1, 2, 4, 5, 6, 7, 8, 9], up: Array(12).fill(true) };
    expect(findWaves(BASE_RULES, pool)).toEqual([]);
    expect(findWaves({ ...BASE_RULES, waves: 'both' }, pool)).toEqual([[0, 1, 2, 3]]);
    expect(findWaves({ ...BASE_RULES, waves: 'off' }, { cards: Array(12).fill(5), up: Array(12).fill(true) })).toEqual([]);
  });
  it('gives everyone one last turn, then doubles the ender with undertow', () => {
    const s = setup({ ...BASE_RULES, endPoints: { on: true, v: 500 } }, 3);
    s.cur = 0;
    const [a, b, c] = s.players;
    a.cards = [5, 6, 7, 8, 6, 7, 8, 9, 7, 8, 9, 1]; a.up = a.cards.map((_, i) => i !== 11);
    b.cards = Array(12).fill(0); c.cards = Array(12).fill(1);
    s.deck.push(2);
    apply(s, 0, { type: 'draw' });
    apply(s, 0, { type: 'swap', slot: 11 }); // all up: a ends the round
    expect(s.ender).toBe(0);
    for (const seat of [1, 2]) { apply(s, seat, { type: 'draw' }); apply(s, seat, { type: 'toss' }); apply(s, seat, { type: 'flip', slot: 0 }); }
    expect(s.phase.k).toBe('scored');
    const raw = 5 + 6 + 7 + 8 + 6 + 7 + 8 + 9 + 7 + 8 + 9 + 2;
    expect(a.rounds[0]).toBe(raw * 2);
    expect(a.undertows).toBe(1);
    expect(b.rounds[0]).toBe(poolScore(b));
    expect(s.history[0]).toMatchObject({ round: 1, ender: 0, doubled: true });
    expect(nextRound(s)).toBe(true);
    expect(s.round).toBe(2);
    expect(s.cur).toBe(0);
  });
  it('ends the game after the round where someone passes the point limit, lowest wins', () => {
    const s = setup({ ...BASE_RULES, endPoints: { on: true, v: 20 }, undertow: false, waves: 'off' }, 2);
    s.cur = 0;
    s.players[0].cards = Array(12).fill(1); s.players[0].up = s.players[0].cards.map((_, i) => i > 0);
    s.players[1].cards = Array(12).fill(3);
    s.deck.push(0);
    apply(s, 0, { type: 'draw' }); apply(s, 0, { type: 'swap', slot: 0 });
    apply(s, 1, { type: 'draw' }); apply(s, 1, { type: 'toss' }); apply(s, 1, { type: 'flip', slot: 0 });
    expect(s.phase.k).toBe('over');
    expect(s.final![0]).toMatchObject({ seat: 0, place: 1, score: 11 });
    expect(s.final![1]).toMatchObject({ seat: 1, place: 2 });
  });
  it('reshuffles the shore into the deck when the deck runs out', () => {
    const s = setup();
    s.cur = 0;
    s.shore = [1, 2, 3, 9];
    s.deck = [];
    expect(apply(s, 0, { type: 'draw' }).ok).toBe(true);
    expect(s.shore).toEqual([9]);
    expect(s.deck.length).toBe(2);
  });
});

describe('views', () => {
  it('hide face-down values and the deck from everyone', () => {
    const s = createGame({ rules: BASE_RULES, ladder: null, players: players(2), seed: 4 });
    apply(s, 0, { type: 'flip', slot: 0 });
    const v = viewFor(s, 1);
    expect(v.seats[0].cards[0]).toBe(s.players[0].cards[0]);
    expect(v.seats[0].cards.slice(1).every(c => c === null)).toBe(true);
    expect(v.seats[1].cards.every(c => c === null)).toBe(true);
    const json = JSON.stringify(viewFor(s, null));
    expect(json).not.toContain('"deck"');
    expect(json).not.toContain('"rng"');
    expect(v.deckCount).toBe(s.deck.length);
  });
});

describe('full games', () => {
  for (const id of ['classic', 'quick', 'marathon'] as const) {
    for (const n of [2, 4, 8]) {
      it(`${id} with ${n} mixed bots finishes`, () => {
        const s = createGame({ rules: PRESETS[id].rules, ladder: id, players: players(n), seed: n * 7 + id.length });
        playOut(s, [3, 2, 1, 0]);
        expect(s.phase.k).toBe('over');
        expect(s.final).toHaveLength(n);
        expect(s.final![0].place).toBe(1);
        expect(s.final![0].score).toBe(Math.min(...s.players.map(p => p.total)));
        expect(Math.max(...s.players.map(p => p.total))).toBeGreaterThanOrEqual(PRESETS[id].rules.endPoints.v);
      });
    }
  }
  it('custom limits: round limit, no flips, rows', () => {
    const s = createGame({ rules: { ...BASE_RULES, endPoints: { on: false, v: 100 }, endRounds: { on: true, v: 2 }, flips: 0, waves: 'both' }, ladder: null, players: players(3), seed: 5 });
    playOut(s, [1, 2]);
    expect(s.phase.k).toBe('over');
    expect(s.round).toBe(2);
  });

  it('stronger bots beat Easy bots over many games', () => {
    let wins = 0;
    for (let g = 0; g < 40; g++) {
      const s = createGame({ rules: PRESETS.quick.rules, ladder: null, players: players(2), seed: 100 + g });
      playOut(s, g % 2 ? [3, 0] : [0, 3]);
      const expert = g % 2 ? 0 : 1;
      if (s.final!.find(f => f.seat === expert)!.place === 1) wins++;
    }
    expect(wins).toBeGreaterThan(28);
  });
});
