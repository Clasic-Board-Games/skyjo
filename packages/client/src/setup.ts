import { PRESETS, RULE_KEYS, endless, ladderFor, rulesSummary, type LadderId, type Rules, type TableSettings } from '@lowtide/rules';
import { net, type BotChoice } from './net.js';
import { app, setSetting } from './state.js';
import { enter, inTable } from './table.js';
import { $, $$, ask, esc, toast } from './ui.js';

/** The table being set up. `_p` is the preset it started from. */
let CUR: TableSettings & { _p?: string } = { ...structuredClone(PRESETS.classic.rules), name: 'My table', players: 4, ranked: true, _p: 'classic' };
let BOTS: BotChoice = 1;

const SEL = (k: string, lbl: string, opts: (string | number)[][]) => `<label class="field"><span>${lbl}</span><select data-s="${k}">${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`;
const ENDS: { k: 'endPoints' | 'endRounds' | 'endMinutes'; pre: string; suf: string; min: number; max: number; step: number }[] = [
  { k: 'endPoints', pre: 'When anyone reaches', suf: 'points', min: 20, max: 500, step: 10 },
  { k: 'endRounds', pre: 'After', suf: 'rounds', min: 1, max: 30, step: 1 },
  { k: 'endMinutes', pre: 'After', suf: 'minutes', min: 5, max: 240, step: 5 },
];
const saved = () => app.settings.game.savedPresets ?? [];

function buildForm() {
  $('#form').innerHTML = `
  <div class="card"><h3>Table</h3>
    <label class="field"><span>Table name</span><input data-s="name" maxlength="40"></label>
    ${SEL('players', 'Seats', [2, 3, 4, 5, 6, 7, 8].map(n => [n, n + ' players']))}
    <label class="field"><span>AI bots</span><select data-s="bots"><option value="none">No bots</option><option value="0">Easy</option><option value="1">Normal</option><option value="2">Hard</option><option value="3">Expert</option><option value="mix">Mixed levels</option></select></label>
    <p class="note" id="botNote" style="margin:0"></p>
  </div>
  <div class="card rules"><h3>How the game ends</h3>
    ${ENDS.map(f => `<label class="cond" data-cond="${f.k}"><input type="checkbox" data-e="${f.k}" aria-label="${f.pre} ${f.suf}"><span>${f.pre}</span><input class="v" type="number" data-n="${f.k}" min="${f.min}" max="${f.max}" step="${f.step}" aria-label="${f.suf}"><span>${f.suf}</span></label>`).join('')}
    <p class="note" style="margin:0">The game ends after the round in which any of these is met. Lowest total wins.</p>
  </div>
  <div class="card rules"><h3>Card rules</h3>
    ${SEL('waves', 'Waves', [['cols', '3 matching in a column'], ['both', 'Columns and rows (4 in a row)'], ['off', 'Off']])}
    ${SEL('undertow', 'Ending the round without the lowest score', [['1', 'Round points doubled (undertow)'], ['0', 'No penalty']])}
    ${SEL('flips', 'Cards flipped at the start of each round', [[2, '2 cards'], [3, '3 cards'], [0, 'None']])}
  </div>`;
}

function fillForm() {
  const f = $('#form');
  $$<HTMLInputElement>('[data-s]', f).forEach(el => {
    const k = el.dataset.s!;
    el.value = k === 'bots' ? String(CUR.ranked ? 'none' : BOTS) : k === 'undertow' ? (CUR.undertow ? '1' : '0') : String((CUR as any)[k]);
  });
  $$<HTMLInputElement>('[data-e]', f).forEach(el => { el.checked = CUR[el.dataset.e as 'endPoints'].on; el.closest('.cond')!.classList.toggle('off', !el.checked); });
  $$<HTMLInputElement>('[data-n]', f).forEach(el => (el.value = String(CUR[el.dataset.n as 'endPoints'].v)));
  summarize();
}

function readForm() {
  const f = $('#form');
  $$<HTMLInputElement>('[data-s]', f).forEach(el => {
    const k = el.dataset.s!;
    if (k === 'bots') { if (!CUR.ranked) BOTS = (['none', 'mix'].includes(el.value) ? el.value : +el.value) as BotChoice; return; }
    if (k === 'name' || k === 'waves') (CUR as any)[k] = el.value;
    else if (k === 'undertow') CUR.undertow = el.value === '1';
    else (CUR as any)[k] = +el.value;
  });
  $$<HTMLInputElement>('[data-e]', f).forEach(el => { CUR[el.dataset.e as 'endPoints'].on = el.checked; el.closest('.cond')!.classList.toggle('off', !el.checked); });
  $$<HTMLInputElement>('[data-n]', f).forEach(el => { const v = +el.value; if (!isNaN(v) && el.value !== '') CUR[el.dataset.n as 'endPoints'].v = Math.min(+el.max, Math.max(+el.min, v)); });
  summarize();
}

const rulesOf = (r: Partial<Rules>) => JSON.stringify(RULE_KEYS.map(k => r[k]));

function setType(ranked: boolean) {
  CUR.ranked = ranked;
  if (ranked) {
    // ranked tables play a ladder preset exactly
    const lad = ladderFor(CUR) ?? 'classic';
    RULE_KEYS.forEach(k => ((CUR as any)[k] = structuredClone(PRESETS[lad].rules[k])));
    CUR._p = lad;
  }
  renderPresets();
  fillForm();
}

function summarize() {
  const lad = ladderFor(CUR);
  if (CUR.ranked && !lad) CUR.ranked = false;
  const ranked = CUR.ranked;
  $$('#gType button').forEach(b => b.classList.toggle('on', (b.dataset.t === 'ranked') === ranked));
  $('#gTypeNote').textContent = ranked
    ? 'Ranked: people only, at least 2 to start. Rules are locked to the ladder you pick, and results change ratings on the launcher.'
    : 'Casual: change any rule and let AI bots fill empty seats. Wins and losses are recorded, ratings stay the same.';
  $$<HTMLInputElement>('#form .rules input, #form .rules select').forEach(el => (el.disabled = ranked));
  const bots = $<HTMLSelectElement>('#form [data-s=bots]');
  bots.disabled = ranked;
  if (ranked) bots.value = 'none';
  $('#botNote').textContent = ranked ? 'AI bots cannot play in ranked games.' : BOTS === 'none' ? 'Empty seats stay empty. You need at least 2 players to start.' : 'Bots take any empty seats when you press Start.';
  const st = $('#sumStatus');
  st.className = 'status ' + (ranked ? 'rk' : 'cs');
  st.textContent = ranked && lad ? `Ranked · ${PRESETS[lad].label} ladder · people only` : lad ? `Casual · ${PRESETS[lad].label} rules` : 'Casual · custom rules';
  const warn: string[] = [];
  if (endless(CUR)) warn.push('No end condition is on, so the game ends after one round.');
  if (CUR.endPoints.on && CUR.endPoints.v < 40) warn.push('A low point limit can end the game after a single round.');
  $('#sumList').innerHTML = rulesSummary(CUR).map(x => `<li>${esc(x)}</li>`).join('') + warn.map(w => `<li class="neg">${esc(w)}</li>`).join('');
  $$('#presets button').forEach(b => {
    const k = b.dataset.p!;
    const src = k.startsWith('saved') ? (saved()[+k.slice(5)]?.rules as Rules) : PRESETS[k as LadderId]?.rules;
    b.classList.toggle('on', k === CUR._p && !!src && rulesOf(CUR) === rulesOf(src));
  });
  $('#saveForm').hidden = ranked;
  $('#saveNote').hidden = ranked;
}

export function renderPresets() {
  const ranked = CUR.ranked;
  $('#presets').innerHTML = Object.entries(PRESETS).map(([k, p]) => `<button data-p="${k}"><b>${p.label}</b><small>${p.desc}${ranked ? ' · ranked ladder' : ''}</small></button>`).join('') +
    (ranked ? '' : saved().map((p, i) => `<button data-p="saved${i}"><b>${esc(p.name)}</b><small>Your preset · casual</small></button>`).join(''));
  summarize();
}

/** Open the create page set up for a casual game with bots (from the lobby's Casual card). */
export function casualDefaults(players: number, bots: BotChoice) {
  CUR.players = players;
  BOTS = bots;
  setType(false);
}

export function initSetup() {
  CUR.name = `${app.me?.name ?? 'My'}'s table`;
  buildForm();
  renderPresets();
  fillForm();
  $('#gType').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-t]'); if (b) setType(b.dataset.t === 'ranked'); });
  $('#presets').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-p]'); if (!b) return;
    const k = b.dataset.p!;
    const src = (k.startsWith('saved') ? saved()[+k.slice(5)].rules : PRESETS[k as LadderId].rules) as any;
    RULE_KEYS.forEach(x => ((CUR as any)[x] = structuredClone(src[x])));
    CUR._p = k;
    fillForm();
  });
  $('#form').addEventListener('input', readForm);
  $('#form').addEventListener('change', readForm);
  $('#create').addEventListener('click', async () => {
    readForm();
    if (inTable()) {
      const ok = await ask('Leave your current table?', '<p>Creating a new table leaves the one you are at.</p><div class="row"><button class="pri" data-v="go">Leave and create</button><button data-v="x">Stay</button></div>');
      if (ok !== 'go') return;
    }
    const { _p, ...settings } = CUR;
    try { await enter(await net.createTable(settings, CUR.ranked ? 'none' : BOTS)); } catch (err: any) { toast(err.message ?? 'Could not create the table'); }
  });
  $('#saveForm').addEventListener('submit', e => {
    e.preventDefault();
    const n = $<HTMLInputElement>('#presetName').value.trim().slice(0, 24);
    if (!n) { $('#saveNote').textContent = 'Give the preset a name first.'; return; }
    const rules: any = {}; RULE_KEYS.forEach(k => (rules[k] = structuredClone((CUR as any)[k])));
    const list = saved().slice();
    const i = list.findIndex(p => p.name === n);
    if (i >= 0) list[i] = { name: n, rules }; else list.push({ name: n, rules });
    setSetting('game', 'savedPresets', list);
    CUR._p = 'saved' + (i >= 0 ? i : list.length - 1);
    $<HTMLInputElement>('#presetName').value = '';
    $('#saveNote').textContent = `Saved "${n}" to your launcher account. It plays as casual.`;
    renderPresets();
  });
}
