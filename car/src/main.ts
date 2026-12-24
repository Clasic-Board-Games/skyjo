// Low Tide on a car screen: keep your pool of 12 cards low. Draw from the Deep or take from the Shore,
// swap it in, and wash away a column of three matching cards with a Wave.
import { actor, apply, botAction, cardTier, createGame, hiddenSlots, nextRound, PRESETS, shoreTop, visibleScore, type Action, type BotLevel, type GameState, type PlayerState } from '../../packages/rules/src/index';
import { $, esc, run, seatsBar, sleep, type Ctx, type Game } from './kit';

const LEVEL: Record<string, BotLevel> = { easy: 0, normal: 1, hard: 2 };
let ctx: Ctx<GameState>;

const card = (v: number | null, up: boolean, attrs = '', cls = '') => v === null ? '<div class="lt gone"></div>'
  : !up ? `<button class="lt down ${cls}" ${attrs}>🌊</button>`
  : `<button class="lt ${cls}" style="--tc:${cardTier(v).color}" ${attrs}>${v}</button>`;

function pool(p: PlayerState, i: number, mine: boolean, can: (slot: number) => boolean) {
  return `<div class="pool ${mine ? 'mine' : ''}" style="--sc:${ctx.seats[i].color}">
    <div class="phead"><b>${esc(p.name)}</b><span>${visibleScore(p)} showing · ${p.total} total</span></div>
    <div class="grid">${p.cards.map((v, k) => card(v, p.up[k], can(k) ? `data-slot="${k}"` : 'disabled', can(k) ? 'can' : '')).join('')}</div>
  </div>`;
}

function render(s: GameState, me: number | null) {
  const ph = s.phase;
  const over = ph.k === 'over';
  const showSeat = me ?? Math.max(0, actor(s));
  const p = s.players[showSeat];
  const can = me !== null && !over;
  const canSlot = (k: number) => {
    if (!can) return false;
    if (ph.k === 'reveal' || ph.k === 'flip') return p.cards[k] !== null && !p.up[k];
    return ph.k === 'place' && p.cards[k] !== null;
  };
  const top = shoreTop(s);
  let msg = '';
  let actions = '';
  if (over) msg = `<b>${esc(ph.k === 'over' ? ph.reason : '')}</b>`;
  else if (!can) msg = `${esc(s.players[showSeat].name)} is playing…`;
  else if (ph.k === 'reveal') msg = `<b>${esc(p.name)}</b>, flip ${s.rules.flips - p.up.filter(Boolean).length} of your cards to start the round.`;
  else if (ph.k === 'draw') msg = `<b>${esc(p.name)}</b>, draw from the Deep, or take the ${top} from the Shore.`;
  else if (ph.k === 'place') {
    msg = `Tap one of your cards to swap the ${ph.card} in.${ph.from === 'deck' ? ' Or toss it onto the Shore.' : ''}`;
    if (ph.from === 'deck') actions = '<button class="bsg-btn2" id="toss">Toss it on the Shore</button>';
  } else if (ph.k === 'flip') msg = 'Now flip one of your face-down cards.';
  const holding = ph.k === 'place' ? card(ph.card, true, 'disabled', 'held') : '';
  document.body.innerHTML = `
    <div class="k-top"><div class="k-title">🌊 Low Tide</div><span class="rnd">Round ${s.round} · to ${s.rules.endPoints.v}</span>${seatsBar(ctx.seats, over ? null : actor(s), (i) => `<b>${s.players[i].total}</b>`)}</div>
    <div class="k-main">
      <div class="k-stage lt-stage">
        <div class="piles">
          <div class="pile"><button class="lt down deep" id="deep" ${can && ph.k === 'draw' ? '' : 'disabled'}>🌊<small>${s.deck.length}</small></button><span>The Deep</span></div>
          <div class="pile">${top !== null ? card(top, true, can && ph.k === 'draw' ? 'id="shore"' : 'disabled', can && ph.k === 'draw' ? 'can' : '') : '<div class="lt gone"></div>'}<span>The Shore</span></div>
          ${holding ? `<div class="pile">${holding}<span>In your hand</span></div>` : ''}
        </div>
        ${pool(p, showSeat, true, canSlot)}
      </div>
      <div class="k-side">
        <div class="k-msg">${msg}</div>
        <div class="k-actions">${can ? actions : ''}</div>
        <div class="others">${s.players.map((q, i) => (i === showSeat ? '' : pool(q, i, false, () => false))).join('')}</div>
        <div class="k-log">${s.log.slice(-4).map((l) => `<div>${esc(l.text)}</div>`).join('')}</div>
      </div>
    </div>`;
  if (!can) return;
  $('#deep')?.addEventListener('click', () => act(me, { type: 'draw' }));
  $('#shore')?.addEventListener('click', () => act(me, { type: 'take' }));
  $('#toss')?.addEventListener('click', () => act(me, { type: 'toss' }));
  document.querySelectorAll<HTMLElement>('[data-slot]').forEach((b) => b.addEventListener('click', () => {
    const slot = Number(b.dataset.slot);
    act(me, ph.k === 'place' ? { type: 'swap', slot } : { type: 'flip', slot });
  }));
}

/** A finished round: the scores show on the next kid's cover; the next round deals right away. */
function roundBreak(s: GameState) {
  if (s.phase.k === 'scored') nextRound(s);
}

async function act(seat: number, a: Action) {
  if (ctx.busy) return;
  const s = ctx.state;
  const r = apply(s, seat, a);
  if (!r.ok) { window.BackseatGames.toast(r.error); return; }
  if (actor(s) === seat && s.phase.k !== 'over') { ctx.save(); render(s, seat); return; }
  ctx.busy = true;
  render(s, null);
  await sleep(s.phase.k === 'scored' ? 2200 : 900);
  roundBreak(s);
  ctx.busy = false;
  await ctx.done();
}

const game: Game<GameState> = {
  ready: (c) => { ctx = c; },
  create: (m) => createGame({ rules: { ...PRESETS.quick.rules }, ladder: null, players: m.seats.map((x) => ({ id: `seat${x.seat}`, name: x.name, bot: x.bot, level: LEVEL[x.level || 'normal'] ?? 1 })) }),
  turn(s) {
    roundBreak(s);
    return s.phase.k === 'over' ? null : actor(s);
  },
  result(s) {
    const places = s.players.map((_, i) => s.final!.find((f) => f.seat === i)!.place);
    const stats = s.players.map((p) => ({ finalScore: p.total, waves: p.waves, undertows: p.undertows }));
    return { places, stats, endReason: s.phase.k === 'over' ? s.phase.reason : '', rounds: s.round };
  },
  status: (s) => `${s.players[Math.max(0, actor(s))].name}’s turn · round ${s.round}`,
  render,
  async bot(s, seat, level) {
    for (let guard = 0; guard < 20 && actor(s) === seat && s.phase.k !== 'over' && s.phase.k !== 'scored'; guard++) {
      const a = botAction(s, LEVEL[level || 'normal'] ?? 1, seat);
      if (!a || !apply(s, seat, a).ok) break;
      render(s, null);
      await sleep(800);
    }
    if (s.phase.k === 'scored') { await sleep(1500); roundBreak(s); }
  },
  coverNote(s, seat) {
    const l = s.log.slice(-2).map((x) => x.text).join(' ');
    return `${l} Pass the screen to ${s.players[seat].name}.`;
  },
};
void hiddenSlots;
void run(game);
