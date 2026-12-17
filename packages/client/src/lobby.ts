import type { Room } from 'colyseus.js';
import { PRESETS, tierFor, type LadderId } from '@lowtide/rules';
import { loadStats } from './launcher.js';
import { net, type BotChoice, type ChatLine, type RoomListing } from './net.js';
import { casualDefaults } from './setup.js';
import { enter, inTable } from './table.js';
import { app } from './state.js';
import { $, $$, ask, esc, initials, toast } from './ui.js';
import { av } from './launcher-av.js';
import { voice } from './voice.js';
import { bridge } from './launcher-bridge.js';

let lobby: Room | null = null;
let rooms: RoomListing[] = [];
let chat: ChatLine[] = [];
let retry = 0;
let ladder: LadderId = 'classic';
let filter: 'all' | 'ranked' | 'casual' = 'all';

const ladderLabel = (l: string | null) => (l && l in PRESETS ? PRESETS[l as LadderId].label : null);

export async function connectLobby() {
  if (lobby) return;
  try {
    lobby = await net.joinLobby();
    retry = 0;
    $('#lobbyState').textContent = 'Connected. Everyone signed in through the launcher shows up here.';
  } catch (e: any) {
    $('#lobbyState').textContent = `Can't reach the game server (${e.message ?? e}). Retrying…`;
    setTimeout(connectLobby, Math.min(30000, 2000 * 2 ** retry++));
    return;
  }
  lobby.onMessage('rooms', (rs: RoomListing[]) => { rooms = rs; renderRooms(); });
  lobby.onMessage('+', ([id, r]: [string, RoomListing]) => { const i = rooms.findIndex(x => x.roomId === id); if (i >= 0) rooms[i] = r; else rooms.push(r); renderRooms(); });
  lobby.onMessage('-', (id: string) => { rooms = rooms.filter(r => r.roomId !== id); renderRooms(); });
  lobby.onMessage('chat', (l: ChatLine) => { chat.push(l); chat = chat.slice(-200); renderChat(); });
  lobby.onMessage('chatHistory', (ls: ChatLine[]) => { chat = ls; renderChat(); });
  lobby.onMessage('online', (ps: { id: string; name: string }[]) => { $('#online').textContent = `${ps.length} online: ${ps.map(p => p.name).join(', ')}`; });
  lobby.onMessage('me', () => {});
  // Opened from a friend's invite: go straight to their table.
  const invitedTo = bridge.takeJoin();
  if (invitedTo) void joinRoom(() => net.joinTable(invitedTo));
  // A friend's Watch button or a paired TV: watch that table from a spectator seat (no hand).
  const watchTable = bridge.takeWatch();
  if (watchTable && !invitedTo) void joinRoom(() => net.joinTable(watchTable, true));
  lobby.onLeave(() => { lobby = null; $('#lobbyState').textContent = 'Lost connection to the lobby. Reconnecting…'; setTimeout(connectLobby, 2000); });
}

const tag = (m: any) => (m.ranked ? `<span class="tag">Ranked · ${esc(ladderLabel(m.ladder))}</span>` : '<span class="tag">Casual</span>');

function openRow(r: RoomListing) {
  const m = r.metadata, taken = m.seated.length, people = m.seated.filter((s: any) => !s.bot).length;
  return `<div class="tbl"><div><b>${esc(m.name)}</b>${tag(m)}<small>${taken} of ${m.players} seats taken${people < taken ? ` (${taken - people} bot${taken - people > 1 ? 's' : ''})` : ''} · host ${esc(m.host)}</small></div><div class="row"><button data-rules="${r.roomId}">Rules</button><button class="pri" data-join="${r.roomId}" ${taken >= m.players && people >= m.players ? 'disabled' : ''}>Join</button></div></div>`;
}

function renderRooms() {
  const open = rooms.filter(r => r.metadata?.status === 'waiting');
  const live = rooms.filter(r => r.metadata?.status === 'playing');
  const ranked = open.filter(r => r.metadata.ranked);
  $('#rOpen').innerHTML = ranked.length ? ranked.map(openRow).join('') : '<p class="note" style="margin:0">No open ranked tables. Create one and invite the family.</p>';
  const shown = open.filter(r => filter === 'all' || (filter === 'ranked') === !!r.metadata.ranked);
  $('#openTables').innerHTML = shown.length ? shown.map(openRow).join('') : `<p class="note" style="margin:0">No open ${filter === 'all' ? '' : filter + ' '}tables right now. Nothing starts on its own: create one and press Start when everyone is in.</p>`;
  $('#liveTables').innerHTML = live.length ? live.map(r => {
    const m = r.metadata;
    return `<div class="tbl"><div><span class="live"></span><b>${esc(m.name)}</b>${tag(m)}<small>Round ${m.round} · ${m.seated.map((s: any) => esc(s.name) + (s.bot ? ' (bot)' : '')).join(', ')}</small></div><button data-watch="${r.roomId}">Watch</button></div>`;
  }).join('') : '<p class="note" style="margin:0">No games in progress.</p>';
}

function renderLadders() {
  $('#rLadder').innerHTML = (Object.keys(PRESETS) as LadderId[]).map(k => `<button data-l="${k}" class="${k === ladder ? 'on' : ''}"><b>${PRESETS[k].label}</b><small>${PRESETS[k].desc}</small></button>`).join('');
}

async function renderRating() {
  try {
    const st = await loadStats();
    const r = st.ladders[ladder];
    $('#myRating').innerHTML = r ? `Your ${esc(PRESETS[ladder].label)} rating: <b>${r.rating}</b> · ${esc(tierFor(r.rating))}` : `No ${esc(PRESETS[ladder].label)} games yet. Everyone starts at 1200 (${tierFor(1200)}).`;
  } catch { $('#myRating').textContent = ''; }
}

function renderChat() {
  const f = $('#lchat');
  f.innerHTML = chat.map(m => voice.blocked.has(m.id) ? '<div class="sys">Message from a blocked player hidden.</div>' : `<div><b>${esc(m.name)}</b> ${esc(m.text)}</div>`).join('');
  f.scrollTop = f.scrollHeight;
}

function renderVoice() {
  const inLobby = voice.key === 'lobby';
  $('#vjoin').textContent = inLobby ? 'Leave voice' : 'Join voice';
  $('#lptt').hidden = !inLobby;
  $('#vc').innerHTML = inLobby ? voice.people.map(p => {
    const talking = voice.isTalking(p.id, p.id === app.me?.id);
    return `<div class="av"><i class="${talking ? 'talk' : ''}" style="background:#5a5f78">${esc(initials(p.name))}</i>${esc(p.name)}</div>`;
  }).join('') : '<p class="note" style="margin:0">Not in voice.</p>';
}

async function joinRoom(p: () => Promise<Room>) {
  if (inTable()) {
    const ok = await ask('Leave your current table?', '<p>You are already at a table. Joining another one leaves it.</p><div class="row"><button class="pri" data-v="go">Leave and join</button><button data-v="x">Stay</button></div>');
    if (ok !== 'go') return;
  }
  try {
    if (voice.key === 'lobby') await voice.leave();
    await enter(await p());
  } catch (e: any) { toast(e.message ?? 'Could not join that table'); }
}

export function initLobby() {
  $<HTMLInputElement>('#rName').value = `${app.me?.name ?? 'My'}'s ranked table`;
  renderLadders();
  void renderRating();
  $('#rLadder').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-l]'); if (!b) return; ladder = b.dataset.l as LadderId; renderLadders(); void renderRating(); });
  $('#rCreate').addEventListener('click', () => {
    const settings = { ...structuredClone(PRESETS[ladder].rules), name: $<HTMLInputElement>('#rName').value.trim() || 'Ranked table', players: +$<HTMLSelectElement>('#rSeats').value, ranked: true };
    void joinRoom(() => net.createTable(settings, 'none'));
  });
  $('#rFind').addEventListener('click', () => {
    const r = net.findRanked(ladder, rooms);
    if (!r) { $('#rNote').textContent = `No open ${PRESETS[ladder].label} ranked table right now. Create one, and it shows up here for everyone.`; return; }
    void joinRoom(() => net.joinTable(r.roomId));
  });
  $('#practice').addEventListener('click', () => {
    const v = $<HTMLSelectElement>('#pdiff').value;
    casualDefaults(+$<HTMLSelectElement>('#pcount').value, (v === 'mix' ? 'mix' : +v) as BotChoice);
    location.hash = 'setup';
  });
  $('#tFilter').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-f]'); if (!b) return;
    filter = b.dataset.f as typeof filter;
    $$('#tFilter button').forEach(x => x.classList.toggle('on', x === b));
    renderRooms();
  });
  $('#lobby').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-join],[data-watch],[data-rules]');
    if (!b) return;
    if (b.dataset.join) void joinRoom(() => net.joinTable(b.dataset.join!));
    else if (b.dataset.watch) void joinRoom(() => net.joinTable(b.dataset.watch!, true));
    else {
      const r = rooms.find(x => x.roomId === b.dataset.rules);
      if (r) void ask(`Rules for ${esc(r.metadata.name)}`, `<ul>${r.metadata.summary.map((x: string) => `<li>${esc(x)}</li>`).join('')}${r.metadata.ranked ? '<li>Ranked: people only, no AI bots.</li>' : ''}</ul><div class="row"><button class="pri" data-v="join">Join</button><button data-v="x">Close</button></div>`)
        .then(v => { if (v === 'join') void joinRoom(() => net.joinTable(r.roomId)); });
    }
  });
  $('#lsay').addEventListener('submit', e => { e.preventDefault(); const i = $<HTMLInputElement>('#lmsg'); if (i.value.trim()) lobby?.send('chat', { text: i.value }); i.value = ''; });
  $('#vjoin').addEventListener('click', async () => {
    try {
      if (voice.key === 'lobby') await voice.leave();
      else if (inTable()) toast('You are at a table. Table voice is on the Play screen.');
      else await voice.join('lobby', { mic: false });
    } catch (e: any) { $('#vnote').textContent = e.message; }
    renderVoice();
  });
  const ptt = (on: boolean) => { if (voice.key !== 'lobby') return; $('#lptt').classList.toggle('hold', on); void voice.setMic(on); };
  (['pointerdown', 'pointerup', 'pointerleave'] as const).forEach(ev => $('#lptt').addEventListener(ev, () => ptt(ev === 'pointerdown')));
  document.addEventListener('keydown', e => { if (e.code === av.get().pttKey && !e.repeat && $('#lobby').classList.contains('on') && !/INPUT|SELECT|TEXTAREA|BUTTON/.test((document.activeElement as HTMLElement)?.tagName)) { e.preventDefault(); ptt(true); } });
  document.addEventListener('keyup', e => { if (e.code === av.get().pttKey) ptt(false); });
  voice.onChange(renderVoice);
  renderVoice();
  renderRooms();
}
