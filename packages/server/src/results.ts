import type { GameState, LadderId, Rules } from '@lowtide/rules';

/** One finished match, as sent to the launcher. Schema documented in docs/launcher-sync.md. */
export interface MatchResult {
  schema: 1;
  matchId: string;
  game: string;
  ranked: boolean;
  ladder: LadderId | null;
  tableName: string;
  rules: Rules;
  startedAt: string;
  endedAt: string;
  endReason: string;
  rounds: number;
  seed: number;
  /** Lower is better in Low Tide: place already accounts for that. */
  lowWins: true;
  seats: SeatResult[];
}

export interface SeatResult {
  seat: number;
  /** Launcher player id, or null for a bot seat. */
  playerId: string | null;
  displayName: string;
  bot: boolean;
  botLevel: number | null;
  /** 1 = winner (lowest total). Equal totals share a place. */
  place: number;
  /** Total points at the end. Lower is better. */
  finalScore: number;
  /** Lines of matching cards this player washed away. */
  waves: number;
  /** Rounds this player ended without the lowest score (points doubled). */
  undertows: number;
  /** Rounds where this player scored the lowest (ties count). */
  roundsWon: number;
  /** The player left or dropped and auto-play finished the game for them. */
  leftEarly: boolean;
  /** The same numbers again in the Game Launcher's generic per-seat stats object (what its manifest shows). */
  stats: { finalScore: number; waves: number; undertows: number; roundsWon: number };
}

export interface SeatMeta { left: boolean }

export function buildResult(opts: { matchId: string; game: string; tableName: string; state: GameState; seats: SeatMeta[] }): MatchResult {
  const { state: s } = opts;
  if (s.phase.k !== 'over' || !s.final) throw new Error('Game is not over');
  const best = s.history.map(h => Math.min(...h.scores));
  return {
    schema: 1,
    matchId: opts.matchId,
    game: opts.game,
    ranked: s.ladder !== null,
    ladder: s.ladder,
    tableName: opts.tableName,
    rules: s.rules,
    startedAt: new Date(s.startedAt).toISOString(),
    endedAt: new Date(s.endedAt ?? Date.now()).toISOString(),
    endReason: s.phase.reason,
    rounds: s.round,
    seed: s.seed,
    lowWins: true,
    seats: s.final.map(f => {
      const p = s.players[f.seat], m = opts.seats[f.seat];
      const roundsWon = s.history.filter((h, r) => h.scores[f.seat] === best[r]).length;
      return {
        seat: f.seat, playerId: p.bot ? null : p.id, displayName: p.name, bot: p.bot, botLevel: p.bot ? p.level : null,
        place: f.place, finalScore: f.score, waves: p.waves, undertows: p.undertows, roundsWon, leftEarly: m?.left ?? false,
        stats: { finalScore: f.score, waves: p.waves, undertows: p.undertows, roundsWon },
      };
    }).sort((a, b) => a.seat - b.seat),
  };
}
