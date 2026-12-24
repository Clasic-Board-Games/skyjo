import type { Room } from 'colyseus.js';
import { BOT_LEVELS, CARD_VALUES, DECK_COUNTS, PRESETS, cardTier, type Action, type GameView, type LadderId } from '@lowtide/rules';
import { DEV } from './device.js';
import { forget, net, remember, type ChatLine, type TableInfo } from './net.js';
import { createScene, type Scene } from './scene.js';
import { app, layout, seatColors } from './state.js';
import { $, $$, ask, closeModal, drawAvatar, esc, toast } from './ui.js';
import { av } from './launcher-av.js';
import { voice } from './voice.js';
import { AvDock } from './av-dock.js';
import { bridge } from './launcher-bridge.js';
import { turnAlerts } from './launcher-turn.js';
import { cardBack, feltOf, gameLook, onLooksChange, theme, wantLooks } from './cosmetics.js';
import { rankDelta, rankPic, rankTag } from './rank-badge.js';

let room: Room | null = null;
let T: TableInfo | null = null;
let scene: Scene | null = null;
let chat: ChatLine[] = [];
let lastLog = 0;
let big = -1;
// Starts from the launcher's Audio & video settings; the table's own selector can change it for now.
let micMode: 'open' | 'ptt' = av.get().pushToTalk ? 'ptt' : 'open';
let ptt = false;
let ratings: any = null;
let result: any = null;
let voiceTried = '';
let scoredAt = 0;

const V = () => T?.view ?? null;
const you = () => T?.you ?? null;
const playing = () => T?.status === 'playing';
const colors = () => (V() ? seatColors(V()!.seats.length, you()) : []);
const ladderName = (l: string | null) => (l && l in PRESETS ? PRESETS[l as LadderId].label : null);

export const currentRoom = () => room;
export const inTable = () => !!room;

/* ------------------------------------------------------------------ what the local player may do */

/** Mirrors the rules engine so the table only offers legal moves. The server checks again. */
export function can(a: Action): boolean {
  const v = V(), me = you();
  if (!v || me === null || !playing() || !v.waiting.includes(me)) return false;
  const cards = v.seats[me].cards, ph = v.phase;
  const hidden = (i: number) => Number.isInteger(i) && cards[i] === null;
  switch (a.type) {
    case 'flip': return (ph.k === 'reveal' || ph.k === 'flip') && hidden(a.slot);
    case 'draw': return ph.k === 'draw';
    case 'take': return ph.k === 'draw' && v.shoreTop !== null;
    case 'swap': return ph.k === 'place' && cards[a.slot] !== undefined && cards[a.slot] !== 'x';
    case 'toss': return ph.k === 'place' && ph.from === 'deck';
  }
}

function act(a: Action) {
  if (!can(a)) return;
  room?.send('act', a);
}

/* ------------------------------------------------------------------ scene */

// Card backs (Low Tide deck, else the table card back) and the host's table theme from the launcher Locker.
type Back = { bg: string; fg: string; face: string } | { url: string } | null;
function backOf(id: string | undefined): Back {
  const deck = gameLook(id)?.a as string[] | undefined;
  if (deck) return { bg: deck[0], fg: deck[1], face: String(deck[3] ?? '') };
  const b = cardBack(id);
  return b ? { url: b.url } : null;
}
function applyLooks() {
  const v = V();
  if (!T || !v || !scene) return;
  const ids = T.seats.map(s => (s.bot ? undefined : s.id));
  const host = T.seats.find(s => s.host && !s.bot)?.id;
  wantLooks([...ids, host, app.me?.id]);
  const t = theme(host);
  scene.setLooks({ seats: v.seats.map((_, i) => backOf(ids[i])), mine: backOf(app.me?.id), table: t && { felt: feltOf(t), rim: t.rim, accent: t.accent } });
}
onLooksChange(() => applyLooks());

function ensureScene() {
  if (scene) return scene;
  scene = createScene($('#stage'), {
    can, act, colors, drawCard,
    showVideo: () => !T?.spectator && layout() !== 'phone',
    videoScale: () => ({ s: 0.7, m: 1, l: 1.3 } as Record<string, number>)[app.settings.game.videoSize] ?? 1,
    flash: text => { const f = $('#flash'); f.textContent = text; f.classList.add('on'); setTimeout(() => f.classList.remove('on'), 1300); },
  });
  scene.onCard((i, canvas, talk) => {
    const b = $$('#bubbles button')[i];
    if (b) { b.classList.toggle('talk', talk); (b.firstElementChild as HTMLCanvasElement).getContext('2d')!.drawImage(canvas, 72, 0, 240, 240, 0, 0, 96, 96); }
    if (big === i) ($('#bigVid canvas') as HTMLCanvasElement).getContext('2d')!.drawImage(canvas, 0, 0);
  });
  return scene;
}
export const getScene = () => scene;

function drawCard(x: CanvasRenderingContext2D, i: number, W: number, H: number): boolean {
  const v = V();
  if (!v) return false;
  const p = v.seats[i], self = i === v.you, col = colors()[i], r = 18;
  const blocked = voice.blocked.has(p.id), muted = voice.mutedByMe.has(p.id);
  const vid = blocked ? null : self ? voice.localVideo : voice.videos.get(p.id) ?? null;
  const talk = !blocked && voice.isTalking(p.id, self);
  x.clearRect(0, 0, W, H);
  x.fillStyle = '#1b1d22'; x.beginPath(); x.moveTo(r, 0); x.arcTo(W, 0, W, H, r); x.arcTo(W, H, 0, H, r); x.arcTo(0, H, 0, 0, r); x.arcTo(0, 0, W, 0, r); x.fill();
  if (blocked) { x.fillStyle = '#8a8d94'; x.font = '600 22px Inter,sans-serif'; x.textAlign = 'center'; x.fillText('Blocked', W / 2, H / 2 - 6); }
  else if (vid && vid.readyState >= 2 && vid.videoWidth) {
    const vw = vid.videoWidth, vh = vid.videoHeight, bw = W - 12, bh = H - 46, s = Math.max(bw / vw, bh / vh);
    const sw = bw / s, sh = bh / s;
    x.save(); if (self) { x.translate(W, 0); x.scale(-1, 1); }
    x.drawImage(vid, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 6, 6, bw, bh); x.restore();
    if (vid.paused) void vid.play().catch(() => {});
  } else {
    drawAvatar(x, W / 2, 80, 44, self ? app.settings.game.avatar : 'initials', col, p.name);
    x.textAlign = 'center'; x.fillStyle = '#8a8d94'; x.font = '500 13px Inter,sans-serif';
    const si = T?.seats[i];
    x.fillText(p.bot ? `${BOT_LEVELS[p.level]} bot` : si?.autopilot ? 'left the game' : 'camera off', W / 2, 142);
  }
  x.fillStyle = 'rgba(0,0,0,.6)'; x.fillRect(0, H - 36, W, 36);
  x.fillStyle = '#fff'; x.font = '600 18px Inter,sans-serif'; x.textAlign = 'left';
  const pic = p.bot ? null : rankPic(p.id);
  if (pic) x.drawImage(pic, 8, H - 33, 30, 30);
  x.fillText((self ? 'You' : p.name).slice(0, pic ? 13 : 16), pic ? 42 : 14, H - 12);
  if (!p.bot) {
    const off = muted || (self && (micMode === 'ptt' ? !ptt : !voice.micOn)) || !voice.room;
    x.fillStyle = off ? '#ff5a36' : '#7be0a2'; x.font = '700 13px Inter,sans-serif'; x.textAlign = 'right';
    x.fillText(muted ? 'muted by you' : !voice.room ? 'no voice' : off ? 'mic off' : 'mic on', W - 12, H - 13);
  }
  x.lineWidth = talk ? 10 : 4; x.strokeStyle = talk ? '#2e9b5b' : col;
  x.beginPath(); x.moveTo(r, 2); x.arcTo(W - 2, 2, W - 2, H - 2, r); x.arcTo(W - 2, H - 2, 2, H - 2, r); x.arcTo(2, H - 2, 2, 2, r); x.arcTo(2, 2, W - 2, 2, r); x.stroke();
  return talk;
}

/* ------------------------------------------------------------------ joining */

export async function enter(r: Room) {
  if (room && room !== r) await leave(false);
  room = r; T = null; chat = []; ratings = null; result = null; lastLog = 0; voiceTried = '';
  remember(r);
  r.onMessage('table', (t: TableInfo) => { T = t; render(); });
  r.onMessage('chat', (l: ChatLine) => { chat.push(l); chat = chat.slice(-200); renderChat(); });
  r.onMessage('chatHistory', (ls: ChatLine[]) => { chat = ls; renderChat(); });
  r.onMessage('error', (m: string) => toast(m));
  r.onMessage('notice', (m: string) => toast(m));
  r.onMessage('result', (res: any) => { result = res; setTimeout(showResult, 1800); });
  r.onMessage('ratings', (rr: any) => { ratings = rr; if (result) showResult(); });
  r.onMessage('pong', () => {});
  r.onLeave(code => {
    if (room !== r) return;
    room = null; T = null; forget(); bridge.setTable(null); void voice.leave();
    if (code === 4001) toast('The host removed you from the table.');
    else if (code > 1000) toast('Disconnected from the table.');
    renderEmpty();
  });
  location.hash = 'play';
}

export async function leave(goLobby = true) {
  turnAlerts.report(null);
  const r = room;
  room = null; T = null; forget(); bridge.setTable(null);
  await voice.leave();
  closeModal();
  if (r) await r.leave(true).catch(() => {});
  renderEmpty();
  if (goLobby) location.hash = 'lobby';
}

function renderEmpty() {
  $('#empty').hidden = false; $('#waiting').hidden = true; $('#scores').hidden = true; $('#prompt').hidden = true;
  $('#turnPill').textContent = 'Not at a table'; $('#turnPill').className = 'pill';
  turnAlerts.report(null);
  ['#roundPill', '#rulePill'].forEach(s => ($(s).hidden = true));
  $('#mini').innerHTML = ''; $('#phonePool').innerHTML = ''; $('#bubbles').innerHTML = '';
}

/* ------------------------------------------------------------------ voice at the table */

async function syncVoice() {
  if (!T || T.spectator || T.you === null) { if (voice.key.startsWith('table:')) await voice.leave(); return; }
  const key = `table:${T.roomId}`;
  if (T.status === 'playing' && voice.key !== key && voiceTried !== key) {
    voiceTried = key; // one attempt per table, so a server without voice isn't asked on every move
    await dock?.connect(false); // the MIC and CAM buttons try again
  }
  syncAV();
}

/** The table's voice key while this player is seated at a game in progress. */
const voiceSeat = () => (T && !T.spectator && T.you !== null && T.status === 'playing' ? `table:${T.roomId}` : null);
let dock: AvDock | null = null;

function syncAV() {
  dock?.render();
  $('#avState').textContent = dock?.error ? `(${dock.error})` : '';
  $<HTMLSelectElement>('#micMode').value = micMode;
  $('#micBtn').hidden = micMode === 'ptt';
  $('#pttBtn').hidden = micMode !== 'ptt';
  $('#micBtn').textContent = voice.micOn ? 'Mute me' : 'Unmute me';
  $('#micBtn').classList.toggle('on', !voice.micOn);
  $('#camBtn').textContent = voice.camOn ? 'Turn camera off' : 'Turn camera on';
  $('#camBtn').classList.toggle('on', voice.camOn);
  const noVoice = !voice.room;
  ['#micBtn', '#pttBtn', '#camBtn'].forEach(s => (($(s) as HTMLButtonElement).disabled = noVoice));
}

/* ------------------------------------------------------------------ render */

let bubblesFor = '';

function render() {
  if (!T) return;
  const v = T.view;
  $('#empty').hidden = true;
  $('#specBar').hidden = !T.spectator;
  $('#specTitle').textContent = `Watching ${T.settings.name}`;
  $('#poolBox').hidden = !!T.spectator;
  $('#avBox').hidden = !!T.spectator;
  $('#rematchBtn').hidden = !(T.status === 'over' && T.seats[T.you ?? -1]?.host);
  const lad = ladderName(T.ladder);
  $('#rulePill').hidden = false;
  $('#rulePill').textContent = T.spectator ? `Watching · ${lad ? lad + ' ladder' : 'casual'}` : lad ? `Ranked · ${lad}` : 'Casual';
  $('#rulePill').className = 'pill' + (T.spectator ? ' watch' : '');
  renderWaiting();
  void syncVoice();
  if (!v) {
    $('#prompt').hidden = true; $('#scores').hidden = true; $('#roundPill').hidden = true;
    $('#turnPill').textContent = 'Waiting room'; $('#turnPill').className = 'pill';
    turnAlerts.report(null);
    return;
  }
  const sc = ensureScene();
  sc.sync(v);
  applyLooks();
  const bk = v.seats.map(s => s.id).join(',') + T.spectator;
  if (bk !== bubblesFor) { bubblesFor = bk; renderBubbles(); sc.setVideo(); }
  const lim = v.rules.endPoints.on ? ` · to ${v.rules.endPoints.v}` : v.rules.endRounds.on ? ` of ${v.rules.endRounds.v}` : '';
  $('#roundPill').hidden = false;
  $('#roundPill').textContent = `Round ${v.round}${lim} · deck ${v.deckCount}`;
  renderPrompt(v);
  renderMini(v);
  renderPlayers(v);
  renderRounds(v);
  renderScores(v);
  renderLog(v);
}

/** Tell the launcher which table you sit at, so friends you invite land here and show up in the waiting room. */
function reportTable() {
  const t = T;
  if (!t || t.spectator || t.you === null) { bridge.setTable(null); return; }
  const people = t.seats.filter(s => !s.bot).length;
  bridge.setTable({ id: t.roomId, name: t.settings.name, status: t.status === 'waiting' ? 'waiting' : t.status === 'over' ? 'over' : 'playing', host: !!t.seats[t.you]?.host, openSeats: Math.max(0, t.settings.players - people) });
}

function renderWaiting() {
  const t = T!;
  reportTable();
  const w = $('#waiting');
  w.hidden = t.status !== 'waiting';
  if (w.hidden) return;
  const invited = bridge.invited(t.roomId, t.seats.map(s => s.id)).filter(i => i.status !== 'declined').length;
  const host = t.seats[t.you ?? -1]?.host;
  const ranked = t.settings.ranked;
  const people = t.seats.filter(s => !s.bot).length;
  $('#wTitle').textContent = t.spectator ? `${t.settings.name}: waiting to start` : `${t.settings.name}: waiting for players`;
  $('#wType').textContent = ranked ? `ranked · ${ladderName(t.ladder)}` : 'casual';
  const empty = Math.max(0, t.settings.players - t.seats.length - invited);
  const emptyNote = ranked ? 'Empty seat: waiting for a player' : t.botLevel === 'none' ? 'Empty seat: stays empty unless someone joins' : 'Empty seat: a bot takes it when the host starts';
  $('#wSeats').innerHTML = t.seats.map((s, i) => `<div class="seatrow"><span class="lb-who"><span class="dot ${s.connected ? '' : 'off'}"></span>${s.bot ? '' : bridge.avatarImg(s.id, s.name) + rankTag(s.id)}${esc(s.name)}${s.bot ? ` <span class="note">${s.level} bot</span>` : ''}${s.host ? ' <span class="tag">host</span>' : ''}</span>${host && s.bot ? `<button class="pm" data-rm="${i}">Remove</button>` : ''}</div>`).join('') +
    bridge.invitedHtml(t.roomId, t.seats.map(s => s.id)) +
    Array.from({ length: empty }, () => `<div class="seatrow note">${emptyNote}</div>`).join('');
  $('#wRules').innerHTML = t.summary.slice(0, 3).map(x => `<li>${esc(x)}</li>`).join('');
  $('#wHost').hidden = !host;
  $('#wInvite').innerHTML = (t.spectator ? '' : bridge.inviteButtonHtml('Invite friends'));
  $('#wBot').hidden = ranked;
  const canStart = ranked ? people >= 2 : t.seats.length >= 2 || (t.botLevel !== 'none' && t.settings.players >= 2);
  ($('#wStart') as HTMLButtonElement).disabled = !canStart;
  $('#wNote').textContent = !host ? (t.spectator ? 'You will watch once the host starts.' : 'Waiting for the host to press Start.')
    : ranked ? (people >= 2 ? 'Everyone in? Press Start. Ranked games are people only.' : 'A ranked game needs at least 2 people. Share this table from the lobby.')
    : canStart ? 'Press Start when everyone is in.' : 'Add a bot or wait for someone to join. A game needs at least 2 players.';
}

const TAP = () => (DEV.input === 'touch' ? 'Tap' : 'Click');
function heldChip(v: number) { return `<span class="held" style="background:${cardTier(v).color}">${v}</span>`; }

function renderPrompt(v: GameView) {
  const me = you(), ph = v.phase, p = $('#prompt');
  const show = (b: string, on: boolean) => ($(b).hidden = !on);
  let text = '';
  const mine = me !== null && v.waiting.includes(me);
  const actor = v.actor >= 0 ? v.seats[v.actor] : null;
  if (ph.k === 'over') text = 'Game over.';
  else if (ph.k === 'scored') text = `Round ${v.round} is over.`;
  else if (ph.k === 'reveal') {
    const left = me !== null ? v.rules.flips - v.seats[me].cards.filter(c => typeof c === 'number').length : 0;
    text = mine ? `${TAP()} ${left} face-down card${left > 1 ? 's' : ''} to flip ${left > 1 ? 'them' : 'it'} and start the round.` : `Waiting for ${v.waiting.map(i => v.seats[i].name).join(', ')} to flip their cards.`;
  } else if (!mine) {
    const who = actor ? esc(actor.name) : '';
    text = ph.k === 'place' ? `${who} is holding ${heldChip(ph.card)}` : `${who} is playing…`;
    if (v.ender !== null) text += ` · Last turns: ${esc(v.seats[v.ender].name)} has every card face up.`;
  } else if (ph.k === 'draw') {
    text = v.shoreTop !== null ? `Your turn. ${TAP()} the deck to draw, or take the ${heldChip(v.shoreTop)} from the shore.` : `Your turn. ${TAP()} the deck to draw.`;
    if (v.ender !== null) text += ' This is your last turn of the round.';
  } else if (ph.k === 'place') {
    text = ph.from === 'deck'
      ? `You drew ${heldChip(ph.card)}. ${TAP()} a pool card to swap it in, or toss it on the shore and flip a hidden card.`
      : `You took ${heldChip(ph.card)}. ${TAP()} a pool card to swap it in.`;
  } else if (ph.k === 'flip') text = `Now ${TAP().toLowerCase()} one of your face-down cards to flip it.`;
  $('#promptText').innerHTML = text;
  show('#tossBtn', mine && can({ type: 'toss' }));
  show('#drawBtn', mine && can({ type: 'draw' }));
  show('#takeBtn', mine && can({ type: 'take' }));
  p.hidden = T!.status === 'waiting';
  p.classList.toggle('go', mine);
  const pill = $('#turnPill');
  pill.textContent = ph.k === 'over' ? 'Game over' : ph.k === 'scored' ? 'Round over' : mine ? (ph.k === 'reveal' ? 'Flip your cards' : 'Your turn') : actor ? `${actor.name}'s turn` : '';
  pill.className = 'pill' + (mine ? ' go' : '');
  turnAlerts.report(T!.status === 'playing' && actor && (ph.k === 'draw' || ph.k === 'place' || ph.k === 'flip') ? { key: `${v.round}:${v.actor}`, isMe: mine, name: actor.name } : null);
}

function renderMini(v: GameView) {
  const me = you();
  if (me === null) { $('#mini').innerHTML = ''; $('#phonePool').innerHTML = ''; return; }
  const p = v.seats[me];
  $('#mini').innerHTML = p.cards.map((c, i) => {
    const ok = can({ type: 'swap', slot: i }) || can({ type: 'flip', slot: i });
    if (c === 'x') return `<button class="x" disabled aria-label="Washed away"></button>`;
    if (c === null) return `<button class="b ${ok ? 'ok' : ''}" data-slot="${i}" aria-label="Face-down card, row ${Math.floor(i / 4) + 1} column ${(i % 4) + 1}">?</button>`;
    return `<button class="${ok ? 'ok' : ''}" data-slot="${i}" style="background:${cardTier(c).color}" aria-label="${c}, row ${Math.floor(i / 4) + 1} column ${(i % 4) + 1}">${c}</button>`;
  }).join('');
  $('#phonePool').innerHTML = $('#mini').innerHTML;
  const hidden = p.cards.filter(c => c === null).length;
  $('#poolSum').textContent = `Showing ${p.showing}${hidden ? ` · ${hidden} face down` : ''} · total ${p.total}`;
}

function renderPlayers(v: GameView) {
  const cols = colors(), me = v.you, over = v.phase.k === 'over';
  $('#ptab').innerHTML = '<tr><th>Player</th><th class="num">Showing</th><th class="num">Total</th><th class="num">Waves</th></tr>' + v.seats.map((x, i) => {
    const si = T!.seats[i];
    const flags = voice.blocked.has(x.id) ? ' <span class="note">blocked</span>' : voice.mutedByMe.has(x.id) ? ' <span class="note">muted</span>' : '';
    const status = si && !si.bot && (!si.connected || si.autopilot) ? ` <span class="note">${si.autopilot ? 'auto-play' : 'reconnecting'}</span>` : '';
    return `<tr class="${i === me ? 'me' : ''} ${i === v.actor && !over ? 'cur' : ''}"><td><span class="sw" style="background:${cols[i]};border-radius:50%"></span>${rankTag(x.bot ? null : x.id)}${esc(i === me ? 'You' : x.name)}${x.bot ? ` <span class="note">${BOT_LEVELS[x.level]} bot</span>` : ''}${v.ender === i ? ' <span class="tag">all up</span>' : ''}${flags}${status}${i !== me && !x.bot ? ` <button class="pm" data-pm="${i}" aria-label="Options for ${esc(x.name)}">⋯</button>` : ''}</td><td class="num">${x.showing}</td><td class="num"><b>${x.total}</b></td><td class="num">${x.waves}</td></tr>`;
  }).join('');
}

function renderRounds(v: GameView) {
  const h = v.history;
  if (!h.length) { $('#rtab').innerHTML = '<tr><td class="note">Scores appear here after each round. Lowest total wins.</td></tr>'; return; }
  $('#rtab').innerHTML = `<tr><th>Player</th>${h.map(r => `<th>R${r.round}</th>`).join('')}<th>Total</th></tr>` + v.seats.map((x, i) =>
    `<tr class="${i === v.you ? 'me' : ''}"><td>${esc(i === v.you ? 'You' : x.name)}</td>${h.map(r => `<td class="${r.doubled && r.ender === i ? 'dbl' : ''}" title="${r.doubled && r.ender === i ? 'Undertow: doubled' : ''}">${r.scores[i]}${r.doubled && r.ender === i ? '×2' : ''}</td>`).join('')}<td><b>${x.total}</b></td></tr>`).join('');
}

function renderScores(v: GameView) {
  const box = $('#scores');
  if (v.phase.k !== 'scored') { box.hidden = true; scoredAt = 0; return; }
  if (!scoredAt) scoredAt = Date.now();
  const r = v.history[v.history.length - 1];
  const order = v.seats.map((s, i) => ({ s, i })).sort((a, b) => a.s.total - b.s.total);
  $('#sTitle').textContent = `Round ${r.round} scores`;
  $('#sTab').innerHTML = '<tr><th>Player</th><th class="num">This round</th><th class="num">Total</th></tr>' + order.map(({ s, i }) =>
    `<tr class="${i === v.you ? 'me' : ''}"><td>${esc(i === v.you ? 'You' : s.name)}${r.ender === i ? ' <span class="note">ended the round</span>' : ''}</td><td class="num ${r.doubled && r.ender === i ? 'dbl' : ''}">${r.scores[i]}${r.doubled && r.ender === i ? ' (undertow ×2)' : ''}</td><td class="num"><b>${s.total}</b></td></tr>`).join('');
  box.hidden = false;
  tickScores();
}
function tickScores() {
  if (!scoredAt || !T) return;
  const left = Math.max(0, Math.ceil((scoredAt + T.roundPauseMs - Date.now()) / 1000));
  $('#sNote').textContent = left ? `Next round deals in ${left} s. Lowest total wins.` : 'Dealing…';
}

function renderLog(v: GameView) {
  const last = v.log[v.log.length - 1]?.n ?? 0;
  if (last === lastLog) return;
  lastLog = last;
  $('#log').innerHTML = v.log.map(l => `<div>${esc(l.text)}</div>`).join('');
  $('#log').scrollTop = 1e6;
}

function renderChat() {
  const f = $('#gchat');
  f.innerHTML = chat.map(m => m.sys ? `<div class="sys">${esc(m.text)}</div>` : voice.blocked.has(m.id) ? '<div class="sys">Message from a blocked player hidden.</div>' : `<div><b>${esc(m.name)}${m.spectator ? ' (watching)' : ''}</b> ${esc(m.text)}</div>`).join('');
  f.scrollTop = f.scrollHeight;
}

function renderBubbles() {
  const v = V();
  $('#bubbles').innerHTML = !v || T!.spectator ? '' : v.seats.map((p, i) => `<button data-b="${i}" aria-label="Video of ${esc(i === v.you ? 'you' : p.name)}"><canvas width="96" height="96"></canvas></button>`).join('');
}

function showResult() {
  if (!result || !T) return;
  const order = [...result.seats].sort((a: any, b: any) => a.place - b.place);
  const mine = order.find((s: any) => s.seat === T!.you);
  const delta = (s: any) => { const r = ratings?.ratings?.find((x: any) => x.playerId === s.playerId); return rankDelta(r); };
  const ord = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
  const title = T.spectator ? `${esc(order[0].displayName)} wins ${esc(result.tableName)}` : mine?.place === 1 ? 'You win the table' : `You finished ${ord[mine?.place ?? 0] ?? ''}`;
  const host = T.seats[T.you ?? -1]?.host;
  const note = T.spectator ? 'You watched as a spectator, so your record does not change.' : result.ranked ? (ratings ? 'Ranks updated by your launcher.' : 'Sending the result to your launcher…') : 'Casual game: wins and losses count, ranks do not change.';
  void ask(title, `<p>${esc(result.endReason)}. Lowest total wins.</p><table><tr><th>Player</th><th class="num">Points</th><th class="num">Waves</th>${result.ranked ? '<th class="num">Rank</th>' : ''}</tr>${order.map((s: any) => { const d = delta(s); return `<tr class="${s.seat === T!.you ? 'me' : ''}"><td>${s.place}. ${rankTag(s.bot ? null : s.playerId)}${esc(s.displayName)}${s.bot ? ' <span class="note">bot</span>' : ''}${s.leftEarly ? ' <span class="note">left</span>' : ''}</td><td class="num">${s.finalScore}</td><td class="num">${s.waves}</td>${result.ranked ? `<td class="num ${d === null ? '' : d >= 0 ? 'pos' : 'neg'}">${d === null ? '' : (d >= 0 ? '+' : '') + d}</td>` : ''}</tr>`; }).join('')}</table><p>${note}</p>
    <div class="row">${host ? '<button class="pri" data-v="again">Rematch</button>' : ''}<button data-v="ranks">See rankings</button><button data-v="lobby">Back to lobby</button><button data-v="stay">Look at the table</button></div>${host ? '<p class="note">Rematch reopens the waiting room. The game starts when you press Start.</p>' : ''}`)
    .then(r => { if (r === 'again') room?.send('rematch'); else if (r === 'ranks') location.hash = 'ranks'; else if (r === 'lobby') void leave(); });
}

/* ------------------------------------------------------------------ player menu */

async function playerMenu(i: number) {
  const v = V(); if (!v || !T) return;
  const p = v.seats[i], host = T.seats[T.you ?? -1]?.host;
  const after = T.settings.ranked ? 'Removing someone mid-game auto-plays their turns and rates them last.' : 'Removing someone mid-game hands their seat to an Easy bot.';
  const r = await ask(esc(p.name), `<div class="row"><button data-v="mute">${voice.mutedByMe.has(p.id) ? 'Unmute' : 'Mute'} for me</button><button data-v="block">${voice.blocked.has(p.id) ? 'Unblock' : 'Block'}</button><button data-v="report">Report</button>${host ? '<button data-v="kick">Remove from table</button>' : ''}<button data-v="x">Close</button></div><p class="note">Mute and block only change what you hear and see. ${after}</p>`);
  if (r === 'mute') voice.setMuted(p.id, !voice.mutedByMe.has(p.id));
  else if (r === 'block') { voice.setBlocked(p.id, !voice.blocked.has(p.id)); toast(voice.blocked.has(p.id) ? `You blocked ${p.name}. You won't see their video or messages.` : `You unblocked ${p.name}.`); }
  else if (r === 'report') {
    const why = await ask(`Report ${esc(p.name)}`, '<p>What happened? The family admins see reports.</p><div class="row"><button data-v="Rude or abusive talk">Rude or abusive talk</button><button data-v="Inappropriate video">Inappropriate video</button><button data-v="Cheating or stalling">Cheating or stalling</button><button data-v="x">Cancel</button></div>');
    if (why !== 'x' && why !== 'closed' && why !== 'replaced') room?.send('report', { playerId: p.id, reason: why });
  } else if (r === 'kick') room?.send('kick', { playerId: p.id });
  renderPlayers(v); renderChat();
}

/* ------------------------------------------------------------------ wiring */

function cardChart() {
  const bands = [[-2, -1], [0], [1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]];
  return `<div class="chart">${bands.map(b => `<div style="background:${cardTier(b[0]).color}"><b>${b.length > 1 ? `${b[0]} to ${b[b.length - 1]}` : b[0]}</b>${b.map(v => `${v}: ${DECK_COUNTS[v]} cards`).join('<br>')}</div>`).join('')}</div>
    <p class="note">${CARD_VALUES.length} values, 150 cards. A hidden card is worth about 5 on average. Three matching face-up cards in a column wash away (a Wave), even three 12s.</p>`;
}

export function initTable() {
  dock = new AvDock({
    game: 'skyjo', strip: false, toast,
    seat: voiceSeat,
    join: async () => { const k = voiceSeat(); if (k) await voice.join(k, { mic: micMode === 'open', cam: true }); },
    ptt: () => micMode === 'ptt',
    after: syncAV,
    corner: 'tr', offset: { x: 392, y: 58, px: 0, py: -6, lx: 0, ly: 100 },
  });
  bridge.onChange(() => { if (T && T.status === 'waiting') renderWaiting(); });
  ['#mini', '#phonePool'].forEach(id => $(id).addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-slot]'); if (!b) return;
    const slot = +b.dataset.slot!;
    if (can({ type: 'swap', slot })) act({ type: 'swap', slot }); else act({ type: 'flip', slot });
  }));
  $('#tossBtn').addEventListener('click', () => act({ type: 'toss' }));
  $('#drawBtn').addEventListener('click', () => act({ type: 'draw' }));
  $('#takeBtn').addEventListener('click', () => act({ type: 'take' }));
  $('#panelBtn').addEventListener('click', () => document.body.classList.add('panel'));
  $('#panelClose').addEventListener('click', () => document.body.classList.remove('panel'));
  $('#bubbles').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-b]'); if (!b) return; big = +b.dataset.b!; $('#bigVid').classList.add('on'); });
  $('#bigVid').addEventListener('click', () => { big = -1; $('#bigVid').classList.remove('on'); });
  $('#views').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-cam]'); if (b) scene?.view(b.dataset.cam!); });
  $('#ptab').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pm]'); if (b) void playerMenu(+b.dataset.pm!); });
  $('#gsay').addEventListener('submit', e => { e.preventDefault(); const i = $<HTMLInputElement>('#gmsg'); if (i.value.trim()) room?.send('chat', { text: i.value }); i.value = ''; });
  $('#gemo').addEventListener('click', e => { const b = e.target as HTMLElement; if (b.tagName === 'BUTTON') room?.send('chat', { text: b.textContent }); });
  document.querySelector('.tabs')!.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]'); if (!b) return;
    $$('.tabs button').forEach(x => x.classList.toggle('on', x === b));
    $('#chatPane').hidden = b.dataset.tab !== 'chat'; $('#logPane').hidden = b.dataset.tab !== 'log';
  });
  $('#rulesBtn').addEventListener('click', () => { if (T) void ask(`Rules for ${esc(T.settings.name)}`, `<ul>${T.summary.map(x => `<li>${esc(x)}</li>`).join('')}${T.settings.ranked ? '<li>Ranked: people only, no AI bots.</li>' : ''}</ul><button data-v="x">Close</button>`); });
  $('#cardsBtn').addEventListener('click', () => void ask('Card chart', cardChart() + '<button data-v="x">Close</button>'));
  $('#leaveBtn').addEventListener('click', () => void leave());
  $('#wLeave').addEventListener('click', () => void leave());
  $('#specLeave').addEventListener('click', () => void leave());
  $('#rematchBtn').addEventListener('click', () => room?.send('rematch'));
  $('#wStart').addEventListener('click', () => room?.send('start'));
  $('#wBot').addEventListener('click', () => room?.send('addBot', {}));
  $('#wSeats').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rm]'); if (b) room?.send('removeSeat', { seat: +b.dataset.rm! }); });
  $('#micMode').addEventListener('change', e => { micMode = (e.target as HTMLSelectElement).value as 'open' | 'ptt'; void voice.setMic(micMode === 'open'); syncAV(); });
  $('#micBtn').addEventListener('click', () => void voice.setMic(!voice.micOn).then(syncAV));
  $('#camBtn').addEventListener('click', () => void voice.setCamera(!voice.camOn).then(syncAV));
  const pttOn = (on: boolean) => { if (micMode !== 'ptt' || !voice.room || !voice.key.startsWith('table:')) return; ptt = on; $('#pttBtn').classList.toggle('hold', on); void voice.setMic(on); };
  (['pointerdown', 'pointerup', 'pointerleave'] as const).forEach(ev => $('#pttBtn').addEventListener(ev, () => pttOn(ev === 'pointerdown')));
  document.addEventListener('keydown', e => { if (e.code === av.get().pttKey && !e.repeat && !/INPUT|SELECT|TEXTAREA|BUTTON/.test((document.activeElement as HTMLElement)?.tagName) && $('#play').classList.contains('on')) { e.preventDefault(); pttOn(true); } });
  document.addEventListener('keyup', e => { if (e.code === av.get().pttKey) pttOn(false); });
  // This table runs its own push-to-talk (button and key), following the launcher's setting.
  voice.ownPushToTalk = true;
  av.onChange((now, before) => {
    if (now.pushToTalk === before.pushToTalk) return;
    micMode = now.pushToTalk ? 'ptt' : 'open';
    void voice.setMic(micMode === 'open' && !now.joinMuted);
    syncAV();
  });
  voice.onChange(() => { syncAV(); if (V()) renderPlayers(V()!); });
  setInterval(tickScores, 500);
}

export async function tryResume() {
  const r = await net.resume();
  if (r) await enter(r);
  return !!r;
}
