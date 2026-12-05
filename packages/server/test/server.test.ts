import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, type Room } from 'colyseus.js';
import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../src/config.js';

let port = 0;
let shutdown: () => Promise<void>;
let launcherHits: any[] = [];

beforeAll(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lowtide-'));
  // A fake launcher that records results.
  const fake = createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      launcherHits.push({ url: req.url, headers: req.headers, body: JSON.parse(body || '{}') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ratings: [] }));
    });
  });
  await new Promise<void>(r => fake.listen(0, r));
  Object.assign(config, { devAuth: true, dataDir: dir, botDelayMs: 0, roundPauseMs: 20 });
  Object.assign(config.launcher, { apiUrl: `http://127.0.0.1:${(fake.address() as any).port}`, resultSecret: 'test-secret' });
  const { Outbox } = await import('../src/outbox.js');
  const ob = await import('../src/outbox.js');
  // rebind the shared outbox to the test settings
  Object.assign((ob.outbox as any).opts, { dataDir: dir, apiUrl: config.launcher.apiUrl, secret: 'test-secret' });
  (ob.outbox as any).dir = path.join(dir, 'outbox');
  await ob.outbox.start(200);
  void Outbox;
  const { createApp } = await import('../src/app.js');
  const { gameServer } = createApp();
  port = 30000 + Math.floor(Math.random() * 20000);
  await gameServer.listen(port);
  shutdown = async () => { ob.outbox.stop(); await gameServer.gracefullyShutdown(false); fake.close(); };
});

afterAll(async () => { await shutdown?.(); });

function client(name: string) {
  const c = new Client(`ws://127.0.0.1:${port}`);
  c.auth.token = `dev:${name}`;
  return c;
}

/** Plays whatever is asked of this seat with the simplest legal move. */
function autoplay(room: Room) {
  room.onMessage('table', (t: any) => {
    const v = t.view;
    if (!v || t.status !== 'playing' || t.you === null || !v.waiting.includes(t.you)) return;
    const mine = v.seats[t.you].cards as (number | null | 'x')[];
    const hidden = mine.findIndex(c => c === null);
    const ph = v.phase;
    if (ph.k === 'reveal' || ph.k === 'flip') room.send('act', { type: 'flip', slot: hidden });
    else if (ph.k === 'draw') room.send('act', { type: 'draw' });
    else if (ph.k === 'place') room.send('act', ph.from === 'deck' && hidden >= 0 ? { type: 'toss' } : { type: 'swap', slot: mine.findIndex(c => c !== 'x') });
  });
}

const quiet = (r: Room, ...types: string[]) => types.forEach(t => r.onMessage(t, () => {}));
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('table room', () => {
  it('rejects players without a token', async () => {
    const c = new Client(`ws://127.0.0.1:${port}`);
    await expect(c.create('table', {})).rejects.toBeTruthy();
  });

  it('refuses ranked tables with custom rules', async () => {
    await expect(client('Una').create('table', { settings: { ranked: true, endPoints: { on: true, v: 75 } } })).rejects.toBeTruthy();
  });

  it('plays a full ranked game between two people with no bots, hides cards, and reports the result', async () => {
    const quick = { ranked: true, name: 'Ranked test', players: 4, endPoints: { on: true, v: 50 } };
    const a = await client('Ana').create('table', { settings: quick, botLevel: 2 });
    const errors: string[] = [];
    a.onMessage('error', (e: string) => errors.push(e));
    quiet(a, 'chat', 'chatHistory', 'ratings');
    let lastA: any = null;
    a.onMessage('table', (t: any) => (lastA = t));
    await wait(150);
    a.send('addBot', {});
    a.send('start'); // only one person: refused
    await wait(150);
    expect(errors.some(e => /people only/.test(e))).toBe(true);
    expect(errors.some(e => /at least 2 people/.test(e))).toBe(true);
    expect(lastA.status).toBe('waiting');
    expect(lastA.seats).toHaveLength(1);

    const b = await client('Ben').joinById(a.roomId);
    const spec = await client('Cy').joinById(a.roomId, { spectate: true });
    b.onMessage('error', (e: string) => errors.push(e));
    quiet(b, 'chat', 'chatHistory', 'ratings', 'result');
    quiet(spec, 'chat', 'chatHistory', 'result');
    let specView: any = null, firstPlay: any = null;
    spec.onMessage('table', (t: any) => { specView = t; if (t.status === 'playing' && !firstPlay) firstPlay = t; });
    autoplay(a);
    autoplay(b);
    const done = new Promise<any>(res => a.onMessage('result', res));
    await wait(300);
    expect(lastA.status).toBe('waiting'); // nothing starts on its own
    expect(lastA.hostId).toBe('dev-ana');
    b.send('start'); // not host: ignored
    await wait(100);
    expect(errors).toContain('Only the host can do that');
    a.send('start');
    await wait(150);
    // spectators never see face-down values
    expect(firstPlay.spectator).toBe(true);
    expect(firstPlay.view.seats[0].cards.every((c: any) => c === null)).toBe(true);
    expect(JSON.stringify(specView)).not.toContain('"deck"');
    const result = await done;
    expect(result.ranked).toBe(true);
    expect(result.ladder).toBe('quick');
    expect(result.seats).toHaveLength(2);
    expect(result.seats.some((s: any) => s.bot)).toBe(false);
    expect(result.seats[0].stats).toEqual({ finalScore: result.seats[0].finalScore, waves: result.seats[0].waves, undertows: result.seats[0].undertows, roundsWon: result.seats[0].roundsWon });
    expect(result.seats.find((s: any) => s.place === 1).finalScore).toBeLessThanOrEqual(result.seats.find((s: any) => s.place === 2).finalScore);
    // outbox delivered it, signed, with an idempotency key and the game id
    for (let i = 0; i < 50 && !launcherHits.length; i++) await wait(100);
    const hit = launcherHits.find(h => h.url === '/v1/matches');
    expect(hit.body.matchId).toBe(result.matchId);
    expect(hit.headers['idempotency-key']).toBe(result.matchId);
    expect(hit.headers['x-game-id']).toBe('low-tide');
    expect(hit.headers['x-game-signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    // rematch goes back to the waiting room; the host must press Start again
    a.send('rematch');
    await wait(200);
    expect(lastA.status).toBe('waiting');
    await Promise.all([a.leave(), b.leave(), spec.leave()]);
  }, 90000);

  it('casual tables fill empty seats with bots only when the host starts', async () => {
    const a = await client('Dee').create('table', { settings: { name: 'Casual', players: 4, endRounds: { on: true, v: 1 } }, botLevel: 'mix' });
    quiet(a, 'chat', 'chatHistory', 'ratings', 'error');
    let last: any = null;
    a.onMessage('table', (t: any) => (last = t));
    autoplay(a);
    const done = new Promise<any>(res => a.onMessage('result', res));
    await wait(300);
    expect(last.status).toBe('waiting');
    expect(last.seats).toHaveLength(1);
    a.send('start');
    const result = await done;
    expect(result.ranked).toBe(false);
    expect(result.seats).toHaveLength(4);
    expect(result.seats.filter((s: any) => s.bot)).toHaveLength(3);
    await a.leave();
  }, 60000);

  it('voice tokens are refused to non-seated players', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/voice-token`, { method: 'POST', headers: { authorization: 'Bearer dev:Zed', 'content-type': 'application/json' }, body: JSON.stringify({ room: 'table:nope' }) });
    expect([403, 503]).toContain(res.status);
  });
});
