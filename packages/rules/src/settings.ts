import { BASE_RULES, MAX_PLAYERS, MIN_PLAYERS, PRESETS, RULE_KEYS, type LadderId, type Rules, type TableSettings } from './constants.js';

const clamp = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d;
};
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const tv = (v: any, d: { on: boolean; v: number }, lo: number, hi: number) => ({ on: bool(v?.on, d.on), v: clamp(v?.v, lo, hi, d.v) });

/** Turn untrusted input (from a host's browser) into valid rules. Unknown keys are dropped. */
export function sanitizeRules(input: any): Rules {
  const i = input ?? {};
  const b = BASE_RULES;
  return {
    endPoints: tv(i.endPoints, b.endPoints, 20, 500),
    endRounds: tv(i.endRounds, b.endRounds, 1, 30),
    endMinutes: tv(i.endMinutes, b.endMinutes, 5, 240),
    waves: (['cols', 'both', 'off'].includes(i.waves) ? i.waves : b.waves) as Rules['waves'],
    undertow: bool(i.undertow, b.undertow),
    flips: ([0, 2, 3].includes(Number(i.flips)) ? Number(i.flips) : b.flips) as Rules['flips'],
  };
}

export function sanitizeTable(input: any): TableSettings {
  const name = String(input?.name ?? 'My table').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) || 'My table';
  return { ...sanitizeRules(input), name, players: clamp(input?.players, MIN_PLAYERS, MAX_PLAYERS, 4), ranked: input?.ranked === true };
}

const rulesKey = (r: Rules) => JSON.stringify(RULE_KEYS.map(k => r[k]));

/** A table can be ranked only when its rules exactly match an approved preset. Returns that preset's ladder. */
export function ladderFor(r: Rules): LadderId | null {
  const k = rulesKey(r);
  return (Object.keys(PRESETS) as LadderId[]).find(id => rulesKey(PRESETS[id].rules) === k) ?? null;
}

/** True when no rule ends the game, so it would never finish. */
export const endless = (r: Rules) => !r.endPoints.on && !r.endRounds.on && !r.endMinutes.on;

/** Plain-language summary of the rules, shown before joining a table. */
export function rulesSummary(S: Rules): string[] {
  const out: string[] = [];
  const e: string[] = [];
  if (S.endPoints.on) e.push(`someone reaches ${S.endPoints.v} points`);
  if (S.endRounds.on) e.push(`${S.endRounds.v} round${S.endRounds.v > 1 ? 's' : ''} have been played`);
  if (S.endMinutes.on) e.push(`${S.endMinutes.v} minutes have passed`);
  out.push(e.length ? `The game ends after the round in which ${e.join(', or ')}. Lowest total wins.` : 'No end condition: the game ends after one round. Lowest total wins.');
  out.push(S.waves === 'off' ? 'No Waves: matching cards stay in your pool.'
    : S.waves === 'both' ? 'Three matching face-up cards in a column, or four in a row, wash away (a Wave).'
    : 'Three matching face-up cards in a column wash away (a Wave).');
  out.push(S.undertow ? 'Undertow: if you end the round without the lowest score, your round points are doubled.' : 'No penalty for ending the round without the lowest score.');
  out.push(S.flips ? `Everyone flips ${S.flips} cards before the first turn of each round.` : 'All cards start face down.');
  out.push('No turn timer.');
  return out;
}
