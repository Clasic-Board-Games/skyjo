import { loadBoard, loadStats } from './launcher.js';
import { app } from './state.js';
import { $, $$, esc } from './ui.js';
import { tierFor } from '@lowtide/rules';

let LAD = 'classic';
const LABEL: Record<string, string> = { classic: 'Classic', quick: 'Quick', marathon: 'Marathon', overall: 'Family overall' };

export async function renderRanks() {
  $$('#ladTabs button').forEach(b => b.classList.toggle('on', b.dataset.l === LAD));
  $('#lb').innerHTML = '<tr><td class="note">Loading…</td></tr>';
  try {
    const [rows, st] = await Promise.all([loadBoard(LAD), loadStats()]);
    const mine = LAD === 'overall' ? st.overall : st.ladders[LAD];
    const rank = rows.findIndex(r => r.playerId === app.me?.id) + 1;
    $('#profile').innerHTML = `<h3>${esc(app.me?.name ?? '')}</h3><div class="row" style="gap:20px"><div class="big">${mine?.rating ?? 1200}</div><div class="note"><b>${tierFor(mine?.rating ?? 1200)}</b> · ${LABEL[LAD]} rating${rank ? ` · #${rank} in the family` : ''}<br>${mine ? `${mine.wins} wins, ${mine.losses} losses` : 'No ranked games yet'}</div></div>
      <div class="stats"><div><span>Casual record</span><b>${st.casual.wins}–${st.casual.losses}</b></div><div><span>Games played</span><b>${(mine?.games ?? 0)}</b></div></div>`;
    $('#lb').innerHTML = '<tr><th>#</th><th>Player</th><th class="num">Rating</th><th>Tier</th><th class="num">W</th><th class="num">L</th></tr>' + (rows.length ? rows.map((r, i) =>
      `<tr class="${r.playerId === app.me?.id ? 'me' : ''}"><td>${i + 1}</td><td>${esc(r.displayName)}</td><td class="num">${r.rating}</td><td>${tierFor(r.rating)}</td><td class="num">${r.wins}</td><td class="num">${r.losses}</td></tr>`).join('') : '<tr><td colspan="6" class="note">No ranked games on this ladder yet. Ratings need at least two people at a ranked table.</td></tr>');
    $('#recent').innerHTML = '<tr><th>When</th><th>Mode</th><th class="num">Place</th><th class="num">Points</th><th class="num">Rating</th></tr>' + (st.recent.length ? st.recent.map(g =>
      `<tr><td>${esc(new Date(g.at).toLocaleDateString())}</td><td>${g.ladder ? esc(LABEL[g.ladder] ?? g.ladder) + ' ladder' : 'Casual'}</td><td class="num">${g.place} of ${g.players}</td><td class="num">${g.score ?? '–'}</td><td class="num ${g.delta === null ? '' : g.delta >= 0 ? 'pos' : 'neg'}">${g.delta === null ? '–' : (g.delta >= 0 ? '+' : '') + g.delta}</td></tr>`).join('') : '<tr><td colspan="5" class="note">No games yet.</td></tr>');
    $('#lbNote').textContent = 'Ratings are kept by your game launcher (OpenSkill). New players start at 1200. Tiers: Minnow, Diver from 1300, Navigator from 1450, Captain from 1600.';
  } catch {
    $('#profile').innerHTML = `<h3>${esc(app.me?.name ?? '')}</h3><p class="note">Could not load rankings from the launcher.</p>`;
    $('#lb').innerHTML = '';
    $('#recent').innerHTML = '';
  }
}

export function initRanks() {
  $('#ladTabs').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-l]'); if (b) { LAD = b.dataset.l!; void renderRanks(); } });
}
