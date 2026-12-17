import { Room, updateLobby, type Client, type AuthContext } from '@colyseus/core';
import {
  BOT_LEVELS, actor, apply, botAction, createGame, hiddenSlots, ladderFor, nextRound, rulesSummary, sanitizeTable, viewFor, waitingOn,
  type Action, type BotLevel, type GameState, type TableSettings,
} from '@lowtide/rules';
import { randomUUID } from 'node:crypto';
import { verifyPlayerToken, type Player } from '../auth.js';
import { config } from '../config.js';
import { outbox, type DeliveryReply } from '../outbox.js';
import { seatRegistry } from '../registry.js';
import { buildResult } from '../results.js';

const BOT_NAMES = ['Marisol', 'Teo', 'Aiko', 'Ruth', 'Dev', 'Lars', 'Noor', 'Quinn', 'Bea', 'Sam', 'Iris', 'Otto'];
const MAX_SPECTATORS = 30;
// A dropped player's seat waits 5 minutes before a bot covers it (Cade, 2026-12-17; Game-Launcher docs/COUCH.md).
const RECONNECT_SECONDS = 300;

interface Seat {
  id: string;
  name: string;
  bot: boolean;
  level: BotLevel;
  sessionId: string | null;
  connected: boolean;
  /** Auto-play is moving for this person (they left or were removed). */
  autopilot: boolean;
  left: boolean;
}

interface ChatLine { at: number; id: string; name: string; text: string; spectator?: boolean; sys?: boolean }

export interface TableMeta {
  name: string;
  ladder: string | null;
  ranked: boolean;
  status: 'waiting' | 'playing' | 'over';
  players: number;
  seated: { name: string; bot: boolean }[];
  host: string;
  summary: string[];
  round: number;
  bots: boolean;
}

/** botLevel: level of bots that fill empty seats when a casual game starts. 'none' leaves seats empty. Ranked never has bots. */
export type BotChoice = BotLevel | 'mix' | 'none';
export interface CreateOptions { settings?: Partial<TableSettings>; botLevel?: BotChoice }

/** The simplest legal move. Used for people who left a ranked game: no strategy, so it never helps or hurts on purpose. */
export function autoMove(g: GameState, seat: number): Action | null {
  const ph = g.phase, p = g.players[seat], hid = hiddenSlots(p);
  if (ph.k === 'reveal' || ph.k === 'flip') return hid.length ? { type: 'flip', slot: hid[0] } : null;
  if (ph.k === 'draw') return { type: 'draw' };
  if (ph.k === 'place') {
    if (ph.from === 'deck' && hid.length) return { type: 'toss' };
    let worst = -1;
    p.cards.forEach((v, i) => { if (v !== null && (worst < 0 || v > p.cards[worst]!)) worst = i; });
    return { type: 'swap', slot: worst };
  }
  return null;
}

export class TableRoom extends Room {
  settings!: TableSettings;
  seats: Seat[] = [];
  hostId = '';
  status: TableMeta['status'] = 'waiting';
  game: GameState | null = null;
  matchId = '';
  chat: ChatLine[] = [];
  spectators = new Map<string, Player>();
  kicked = new Set<string>();
  private lastMeta = '';
  botLevel: BotChoice = 1;
  private turnTimer: { clear(): void } | null = null;
  private lastChat = new Map<string, number>();
  private onDelivered = (r: DeliveryReply) => { if (r.matchId === this.matchId) this.broadcast('ratings', r); };

  onCreate(options: CreateOptions) {
    this.settings = sanitizeTable(options.settings ?? {});
    // Ranked tables play a ladder preset exactly, and only people sit at them.
    if (this.settings.ranked && !ladderFor(this.settings)) throw new Error('Ranked tables must use the Classic, Quick or Marathon rules');
    const b = options.botLevel;
    this.botLevel = this.settings.ranked || b === 'none' ? 'none' : b === 'mix' ? 'mix' : [0, 1, 2, 3].includes(Number(b)) ? (Number(b) as BotLevel) : 1;
    this.maxClients = this.settings.players + MAX_SPECTATORS;
    this.autoDispose = true;
    outbox.on('delivered', this.onDelivered);

    this.onMessage('start', client => this.hostOnly(client, () => this.start()));
    this.onMessage('addBot', (client, m: { level?: number }) => this.hostOnly(client, () => this.addBot(m?.level)));
    this.onMessage('removeSeat', (client, m: { seat: number }) => this.hostOnly(client, () => this.removeSeat(m?.seat)));
    this.onMessage('kick', (client, m: { playerId: string }) => this.hostOnly(client, () => this.kick(m?.playerId)));
    this.onMessage('rematch', client => this.hostOnly(client, () => this.rematch()));
    this.onMessage('act', (client, a: Action) => this.act(client, a));
    this.onMessage('chat', (client, m: { text: string }) => this.say(client, m?.text));
    this.onMessage('report', (client, m: { playerId: string; reason?: string }) => this.report(client, m));
    this.onMessage('ping', client => client.send('pong', Date.now()));

    void this.publishMeta();
  }

  async onAuth(_client: Client, _options: any, context: AuthContext): Promise<Player> {
    const player = await verifyPlayerToken(context.token);
    if (this.kicked.has(player.id)) throw new Error('The host removed you from this table');
    return player;
  }

  onJoin(client: Client, options: { spectate?: boolean }, player: Player) {
    const existing = this.seats.find(s => s.id === player.id && !s.bot);
    if (existing && (!existing.left || this.status !== 'over')) {
      // Same person rejoining (new tab, or after a drop): take the seat back from autopilot.
      existing.sessionId = client.sessionId;
      existing.connected = true;
      existing.autopilot = false;
      existing.left = false;
      this.system(`${existing.name} is back at the table.`);
    } else if (options?.spectate || this.status !== 'waiting') {
      if (this.spectators.size >= MAX_SPECTATORS) throw new Error('Too many spectators');
      this.spectators.set(client.sessionId, player);
    } else {
      if (this.seats.filter(s => !s.bot).length >= this.settings.players) throw new Error('This table is full');
      if (this.seats.length >= this.settings.players) this.seats.splice(this.seats.findIndex(s => s.bot), 1);
      this.seats.push({ id: player.id, name: this.uniqueName(player.name), bot: false, level: 0, sessionId: client.sessionId, connected: true, autopilot: false, left: false });
      if (!this.hostId) this.hostId = player.id;
      this.system(`${player.name} sat down.`);
    }
    client.send('chatHistory', this.chat.slice(-100));
    this.changed();
  }

  async onLeave(client: Client, consented: boolean) {
    if (this.spectators.delete(client.sessionId)) return this.changed();
    const seat = this.seats.find(s => s.sessionId === client.sessionId);
    if (!seat) return;
    seat.connected = false;
    if (this.status === 'waiting') {
      this.seats.splice(this.seats.indexOf(seat), 1);
      this.system(`${seat.name} left.`);
      if (seat.id === this.hostId) this.hostId = this.seats.find(s => !s.bot)?.id ?? '';
      return this.changed();
    }
    if (this.status === 'playing' && !consented) {
      this.system(`${seat.name} lost connection. Saving the seat for ${RECONNECT_SECONDS / 60} minutes.`);
      this.changed();
      try {
        const back = await this.allowReconnection(client, RECONNECT_SECONDS);
        seat.sessionId = back.sessionId;
        seat.connected = true;
        this.system(`${seat.name} reconnected.`);
        return this.changed();
      } catch { /* timed out */ }
    }
    if (this.status === 'playing') {
      seat.autopilot = true;
      seat.left = true;
      this.system(`${seat.name} left. ${this.leaverNote()}`);
    }
    if (seat.id === this.hostId) this.hostId = this.seats.find(s => !s.bot && s.connected)?.id ?? this.hostId;
    this.changed();
  }

  onDispose() {
    outbox.off('delivered', this.onDelivered);
    seatRegistry.remove(this.roomId);
    this.turnTimer?.clear();
  }

  /* ---------------------------------------------------------------- host actions */

  private hostOnly(client: Client, fn: () => void) {
    const seat = this.seats.find(s => s.sessionId === client.sessionId);
    if (!seat || seat.id !== this.hostId) return client.send('error', 'Only the host can do that');
    fn();
  }

  private uniqueName(name: string) {
    let n = name, k = 2;
    while (this.seats.some(s => s.name === n)) n = `${name} ${k++}`;
    return n;
  }

  private leaverNote() {
    return this.settings.ranked ? 'Their turns are auto-played (draw and toss) and they are rated last.' : 'An Easy bot finishes the game for them.';
  }

  private nextBotLevel(): BotLevel {
    if (this.botLevel === 'none') return 1;
    if (this.botLevel !== 'mix') return this.botLevel;
    return ([3, 2, 1, 0] as BotLevel[])[this.seats.filter(s => s.bot).length % 4];
  }

  private addBot(level?: number): boolean {
    if (this.settings.ranked) { this.broadcastError('Ranked tables are for people only. Bots can play at casual tables.'); return false; }
    if (this.status !== 'waiting' || this.seats.length >= this.settings.players) return false;
    const lv = ([0, 1, 2, 3].includes(Number(level)) ? Number(level) : this.nextBotLevel()) as BotLevel;
    const used = new Set(this.seats.map(s => s.name));
    const base = BOT_NAMES.find(n => !used.has(n)) ?? 'Bot';
    this.seats.push({ id: `bot-${randomUUID().slice(0, 8)}`, name: this.uniqueName(base), bot: true, level: lv, sessionId: null, connected: true, autopilot: false, left: false });
    this.changed();
    return true;
  }

  private broadcastError(msg: string) {
    const host = this.seats.find(s => s.id === this.hostId);
    this.clients.find(c => c.sessionId === host?.sessionId)?.send('error', msg);
  }

  private removeSeat(i: number) {
    const s = this.seats[i];
    if (this.status !== 'waiting' || !s || !s.bot) return;
    this.seats.splice(i, 1);
    this.changed();
  }

  private kick(playerId: string) {
    const seat = this.seats.find(s => s.id === playerId && !s.bot);
    if (!seat || seat.id === this.hostId) return;
    this.kicked.add(playerId);
    const client = this.clients.find(c => c.sessionId === seat.sessionId);
    if (this.status === 'waiting') this.seats.splice(this.seats.indexOf(seat), 1);
    else { seat.autopilot = true; seat.left = true; seat.sessionId = null; seat.connected = false; }
    this.system(`The host removed ${seat.name}.${this.status === 'playing' ? ' ' + this.leaverNote() : ''}`);
    client?.leave(4001, 'The host removed you from this table');
    this.changed();
  }

  /** Only the host's Start button begins a game. Nothing starts on its own. */
  private start() {
    if (this.status !== 'waiting') return;
    const people = this.seats.filter(s => !s.bot).length;
    if (this.settings.ranked) {
      if (people < 2) return this.broadcastError('A ranked game needs at least 2 people.');
    } else {
      if (this.botLevel !== 'none') while (this.seats.length < this.settings.players && this.addBot());
      if (this.seats.length < 2) return this.broadcastError('Add a bot or wait for someone to join: a game needs at least 2 players.');
    }
    const ladder = this.settings.ranked ? ladderFor(this.settings) : null;
    this.matchId = randomUUID();
    this.game = createGame({
      rules: this.settings, ladder,
      players: this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, level: s.level })),
    });
    this.status = 'playing';
    seatRegistry.set(this.roomId, this.seats.filter(s => !s.bot).map(s => s.id));
    this.system(`Game on. ${rulesSummary(this.settings).slice(0, 2).join(' ')}`);
    this.changed();
  }

  private rematch() {
    if (this.status !== 'over') return;
    this.seats = this.seats.filter(s => s.bot || (s.connected && !s.left));
    this.seats.forEach(s => { s.autopilot = false; });
    this.game = null;
    this.status = 'waiting';
    this.system('The host set up a rematch. It starts when the host presses Start.');
    this.changed();
  }

  /* ---------------------------------------------------------------- play */

  private seatOf(client: Client) {
    const i = this.seats.findIndex(s => s.sessionId === client.sessionId);
    return i;
  }

  private act(client: Client, a: Action) {
    if (!this.game || this.status !== 'playing') return client.send('error', 'The game has not started');
    const seat = this.seatOf(client);
    if (seat < 0) return client.send('error', 'Spectators cannot move');
    const r = apply(this.game, seat, a, Date.now());
    if (!r.ok) return client.send('error', r.error);
    this.changed();
  }

  /** Move for one bot or auto-played seat. */
  private botMove(i: number) {
    const g = this.game;
    if (!g || this.status !== 'playing' || !waitingOn(g).includes(i)) return this.changed();
    const seat = this.seats[i];
    const a = seat.bot ? botAction(g, seat.level, i) : this.settings.ranked ? autoMove(g, i) : botAction(g, 0, i);
    if (a) {
      const r = apply(g, i, a, Date.now());
      if (!r.ok) {
        console.error(`[table ${this.roomId}] bot move rejected: ${r.error}`, a);
        const b = autoMove(g, i);
        if (b) apply(g, i, b, Date.now());
      }
    }
    this.changed();
  }

  /** Called after every change: schedule the next bot move or round, finish the game, push views. */
  private changed() {
    this.turnTimer?.clear();
    this.turnTimer = null;
    const g = this.game;
    if (g && this.status === 'playing') {
      if (g.phase.k === 'over') this.finish();
      else if (g.phase.k === 'scored') this.turnTimer = this.clock.setTimeout(() => { if (this.game && nextRound(this.game)) this.changed(); }, config.roundPauseMs);
      else {
        const i = waitingOn(g).find(k => this.seats[k].bot || this.seats[k].autopilot);
        if (i !== undefined) {
          const bot = this.seats[i].bot;
          this.turnTimer = this.clock.setTimeout(() => this.botMove(i), bot ? config.botDelayMs * (1 + Math.random()) : config.botDelayMs / 2);
        }
      }
    }
    this.pushViews();
    void this.publishMeta();
  }

  private finish() {
    this.status = 'over';
    const result = buildResult({ matchId: this.matchId, game: config.gameId, tableName: this.settings.name, state: this.game!, seats: this.seats });
    void outbox.enqueue(result).catch(err => console.error('[outbox] enqueue failed', err));
    this.broadcast('result', result);
    seatRegistry.remove(this.roomId);
  }

  private tableInfo() {
    return {
      roomId: this.roomId, matchId: this.matchId, status: this.status, hostId: this.hostId, settings: this.settings,
      ladder: this.settings.ranked ? ladderFor(this.settings) : null, summary: rulesSummary(this.settings),
      botLevel: this.botLevel, spectators: this.spectators.size, roundPauseMs: config.roundPauseMs,
      seats: this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, level: s.bot ? BOT_LEVELS[s.level] : null, connected: s.connected, autopilot: s.autopilot, host: s.id === this.hostId })),
    };
  }

  private pushViews() {
    const info = this.tableInfo();
    for (const c of this.clients) {
      const seat = this.seatOf(c);
      c.send('table', { ...info, you: seat >= 0 ? seat : null, spectator: seat < 0, view: this.game ? viewFor(this.game, seat >= 0 ? seat : null) : null });
    }
  }

  private async publishMeta() {
    const meta: TableMeta = {
      name: this.settings.name, ladder: this.settings.ranked ? ladderFor(this.settings) : null, ranked: this.settings.ranked, status: this.status,
      players: this.settings.players, seated: this.seats.map(s => ({ name: s.name, bot: s.bot })),
      host: this.seats.find(s => s.id === this.hostId)?.name ?? '', summary: rulesSummary(this.settings), round: this.game?.round ?? 0,
      bots: !this.settings.ranked,
    };
    const key = JSON.stringify(meta);
    if (key === this.lastMeta) return;
    this.lastMeta = key;
    await this.setMetadata(meta);
    updateLobby(this); // setMetadata alone does not refresh the lobby list
  }

  /* ---------------------------------------------------------------- chat and safety */

  private system(text: string) {
    const line: ChatLine = { at: Date.now(), id: '', name: '', text, sys: true };
    this.chat.push(line);
    if (this.chat.length > 300) this.chat.shift();
    this.broadcast('chat', line);
  }

  private say(client: Client, raw: unknown) {
    const text = String(raw ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300);
    if (!text) return;
    const now = Date.now();
    if (now - (this.lastChat.get(client.sessionId) ?? 0) < 700) return client.send('error', 'Slow down a little');
    this.lastChat.set(client.sessionId, now);
    const seat = this.seats.find(s => s.sessionId === client.sessionId);
    const spec = this.spectators.get(client.sessionId);
    const who = seat ? { id: seat.id, name: seat.name } : spec ? { id: spec.id, name: spec.name } : null;
    if (!who) return;
    const line: ChatLine = { at: now, id: who.id, name: who.name, text, spectator: !seat || undefined };
    this.chat.push(line);
    if (this.chat.length > 300) this.chat.shift();
    this.broadcast('chat', line);
  }

  private report(client: Client, m: { playerId: string; reason?: string }) {
    const from = this.seats.find(s => s.sessionId === client.sessionId) ?? this.spectators.get(client.sessionId);
    if (!from || !m?.playerId) return;
    const entry = { at: new Date().toISOString(), room: this.roomId, matchId: this.matchId, from: from.id, about: m.playerId, reason: String(m.reason ?? '').slice(0, 500), recentChat: this.chat.filter(c => c.id === m.playerId).slice(-20) };
    console.warn('[report]', JSON.stringify(entry));
    void reportToLauncher(entry);
    client.send('notice', 'Thanks. The report was sent to the family admins.');
  }
}

async function reportToLauncher(entry: object) {
  const { apiUrl, resultSecret } = config.launcher;
  const fs = await import('node:fs/promises');
  await fs.mkdir(config.dataDir, { recursive: true });
  await fs.appendFile(`${config.dataDir}/reports.jsonl`, JSON.stringify(entry) + '\n');
  if (!apiUrl || !resultSecret) return;
  const { signBody } = await import('../outbox.js');
  const body = JSON.stringify(entry);
  await fetch(`${apiUrl.replace(/\/$/, '')}/v1/reports`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-game-id': config.gameId, 'x-game-signature': signBody(body, resultSecret) }, body }).catch(() => {});
}
