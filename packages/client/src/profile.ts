import { DEV, KIND_LABEL } from './device.js';
import { av } from './launcher-av.js';
import { loadStats, type Stats } from './launcher.js';
import { PCOL, app, layout, setSetting, tier } from './state.js';
import { $, $$, drawAvatar, esc } from './ui.js';

function renderStats(st: Stats | null) {
  if (!st) { $('#pStats').innerHTML = '<p class="note" style="margin:0">Stats load from your launcher.</p>'; return; }
  const cell = (label: string, l?: { rating: number; wins: number; losses: number } | null) => `<div><span>${label}</span><b>${l ? l.rating : 1200}</b><span>${l ? `${l.wins} W · ${l.losses} L` : 'no games yet'}</span></div>`;
  $('#pStats').innerHTML = cell('Classic', st.ladders.classic) + cell('Quick', st.ladders.quick) + cell('Marathon', st.ladders.marathon) + cell('Family overall', st.overall) + `<div><span>Casual</span><b>${st.casual.wins}–${st.casual.losses}</b><span>wins–losses</span></div>`;
}

export function fillProfile() {
  const g = app.settings.game;
  $('#pName').textContent = app.me?.name ?? '';
  const x = ($('#avPrev') as HTMLCanvasElement).getContext('2d')!;
  x.clearRect(0, 0, 192, 192);
  drawAvatar(x, 96, 96, 96, g.avatar, g.seatColor, app.me?.name ?? '?');
  $$('#avSeg button').forEach(b => b.classList.toggle('on', b.dataset.a === g.avatar));
  $('#colSeg').innerHTML = PCOL.map(c => `<button class="swatch ${c === g.seatColor ? 'on' : ''}" data-c="${c}" style="background:${c}" aria-label="Seat color ${c}"></button>`).join('');
  $<HTMLSelectElement>('#selLay').value = g.layout;
  $<HTMLSelectElement>('#selGfx').value = g.graphics;
  $<HTMLSelectElement>('#selVid').value = g.videoSize;
  $('#devInfo').textContent = `Detected: ${KIND_LABEL[DEV.kind]} with ${DEV.input === 'touch' ? 'touch screen' : 'mouse'}. Using ${KIND_LABEL[layout() as keyof typeof KIND_LABEL]} layout, ${tier()} graphics.`;
  $('#saveState').textContent = app.offline ? 'The launcher could not be reached, so changes last until you close the game.' : 'Saved to your launcher account.';
}

export async function enterProfile() {
  fillProfile();
  try { renderStats(await loadStats()); } catch { renderStats(null); }
}

export function leaveProfile() { /* nothing running: tests live on the launcher's Audio & video page */ }

export function initProfile(onDisplay: () => void) {
  $('#avSeg').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]'); if (b) { setSetting('game', 'avatar', b.dataset.a); fillProfile(); } });
  $('#colSeg').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-c]'); if (b) { setSetting('game', 'seatColor', b.dataset.c); fillProfile(); } });
  $('#selLay').addEventListener('change', e => { setSetting('game', 'layout', (e.target as HTMLSelectElement).value); onDisplay(); fillProfile(); });
  $('#selGfx').addEventListener('change', e => { setSetting('game', 'graphics', (e.target as HTMLSelectElement).value); onDisplay(); fillProfile(); });
  $('#selVid').addEventListener('change', e => { setSetting('game', 'videoSize', (e.target as HTMLSelectElement).value); onDisplay(); });
  av.showSummary($('#avSum'));
  $('#avOpen').addEventListener('click', () => av.open());
  document.addEventListener('settings-saved', (e: Event) => { $('#saveState').textContent = (e as CustomEvent).detail ? 'Saved to your launcher account.' : 'Could not save to the launcher. Will try again on your next change.'; });
}
