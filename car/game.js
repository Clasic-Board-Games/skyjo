// Built by car/build.mjs from car/src (npm run build:car). Do not edit.
"use strict";
(() => {
  // packages/rules/src/constants.ts
  var DECK_COUNTS = {
    [-2]: 5,
    [-1]: 10,
    0: 15,
    1: 10,
    2: 10,
    3: 10,
    4: 10,
    5: 10,
    6: 10,
    7: 10,
    8: 10,
    9: 10,
    10: 10,
    11: 10,
    12: 10
  };
  var CARD_VALUES = Object.keys(DECK_COUNTS).map(Number).sort((a, b) => a - b);
  var DECK_SIZE = Object.values(DECK_COUNTS).reduce((a, b) => a + b, 0);
  var ROWS = 3;
  var COLS = 4;
  var POOL = ROWS * COLS;
  function cardTier(v) {
    if (v < 0) return { name: "Negative", color: "#3a5bd5" };
    if (v === 0) return { name: "Zero", color: "#3a9bd5" };
    if (v <= 4) return { name: "Low", color: "#2e9b5b" };
    if (v <= 8) return { name: "Middle", color: "#e8a91c" };
    return { name: "High", color: "#ff5a36" };
  }
  var BASE_RULES = {
    endPoints: { on: true, v: 100 },
    endRounds: { on: false, v: 8 },
    endMinutes: { on: false, v: 45 },
    waves: "cols",
    undertow: true,
    flips: 2
  };
  var PRESETS = {
    classic: { label: "Classic", desc: "Play to 100 points", rules: { ...BASE_RULES } },
    quick: { label: "Quick", desc: "Play to 50, about 15 min", rules: { ...BASE_RULES, endPoints: { on: true, v: 50 } } },
    marathon: { label: "Marathon", desc: "Play to 200, a long night", rules: { ...BASE_RULES, endPoints: { on: true, v: 200 } } }
  };
  var RULE_KEYS = Object.keys(BASE_RULES);

  // packages/rules/src/settings.ts
  var endless = (r) => !r.endPoints.on && !r.endRounds.on && !r.endMinutes.on;

  // packages/rules/src/engine.ts
  function next(s) {
    let a = s.rng = s.rng + 1831565813 >>> 0;
    a = Math.imul(a ^ a >>> 15, a | 1);
    a ^= a + Math.imul(a ^ a >>> 7, a | 61);
    return ((a ^ a >>> 14) >>> 0) / 4294967296;
  }
  function shuffle(s, a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(next(s) * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function freshDeck() {
    const d = [];
    for (const [v, n] of Object.entries(DECK_COUNTS)) for (let i = 0; i < n; i++) d.push(Number(v));
    return d;
  }
  var colSlots = (c) => [c, c + COLS, c + 2 * COLS];
  var rowSlots = (r) => [r * COLS, r * COLS + 1, r * COLS + 2, r * COLS + 3];
  var poolScore = (p) => p.cards.reduce((a, v) => a + (v ?? 0), 0);
  var visibleScore = (p) => p.cards.reduce((a, v, i) => a + (v !== null && p.up[i] ? v : 0), 0);
  var hiddenSlots = (p) => p.cards.map((v, i) => v !== null && !p.up[i] ? i : -1).filter((i) => i >= 0);
  var liveSlots = (p) => p.cards.map((v, i) => v !== null ? i : -1).filter((i) => i >= 0);
  var allUp = (p) => hiddenSlots(p).length === 0;
  var shoreTop = (s) => s.shore.length ? s.shore[s.shore.length - 1] : null;
  function log(s, text) {
    s.log.push({ n: ++s.logN, text });
    if (s.log.length > 200) s.log.shift();
  }
  function drawCard(s) {
    if (!s.deck.length) {
      const top = s.shore.pop();
      s.deck = shuffle(s, s.shore);
      s.shore = top === void 0 ? [] : [top];
      log(s, "The Deep ran dry. The Shore was shuffled back in.");
      if (!s.deck.length) s.deck = shuffle(s, freshDeck());
    }
    return s.deck.pop();
  }
  function actor(s) {
    const k = s.phase.k;
    if (k === "over" || k === "scored") return -1;
    if (k === "reveal") return s.waiting[0] ?? -1;
    return s.cur;
  }
  function findWaves(rules, p) {
    if (rules.waves === "off") return [];
    const out = [];
    const same = (slots) => {
      const v = p.cards[slots[0]];
      return v !== null && slots.every((i) => p.up[i] && p.cards[i] === v);
    };
    for (let c = 0; c < COLS; c++) if (same(colSlots(c))) out.push(colSlots(c));
    if (rules.waves === "both") {
      for (let r = 0; r < ROWS; r++) if (same(rowSlots(r))) out.push(rowSlots(r));
    }
    return out;
  }
  function applyWaves(s, seat) {
    const p = s.players[seat];
    let lines;
    const gone = [];
    while ((lines = findWaves(s.rules, p)).length) {
      for (const line of lines) {
        const v = p.cards[line[0]];
        for (const i of line) {
          if (p.cards[i] === null) continue;
          s.shore.push(p.cards[i]);
          p.cards[i] = null;
          gone.push(i);
        }
        p.waves++;
        log(s, `${p.name} made a Wave: ${line.length} × ${v} washed away.`);
      }
    }
    if (gone.length) s.lastWave = [seat, ...gone];
  }
  function createGame(opts) {
    const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
    const s = {
      v: 1,
      rules: opts.rules,
      ladder: opts.ladder,
      deck: [],
      shore: [],
      players: opts.players.map((p) => ({ id: p.id, name: p.name, bot: p.bot, level: p.level ?? 0, cards: [], up: [], total: 0, rounds: [], waves: 0, undertows: 0 })),
      cur: 0,
      round: 0,
      turn: 0,
      ender: null,
      waiting: [],
      history: [],
      startedAt: opts.now ?? Date.now(),
      endedAt: null,
      phase: { k: "reveal" },
      lastWave: null,
      last: null,
      moveN: 0,
      log: [],
      logN: 0,
      seed,
      rng: seed >>> 0,
      final: null
    };
    log(s, `New ${opts.ladder ? "ranked" : "casual"} game with ${s.players.length} players.`);
    startRound(s, 0);
    return s;
  }
  function startRound(s, starter) {
    s.round++;
    s.deck = shuffle(s, freshDeck());
    s.ender = null;
    s.lastWave = null;
    for (const p of s.players) {
      p.cards = Array.from({ length: POOL }, () => s.deck.pop());
      p.up = Array(POOL).fill(false);
    }
    s.shore = [s.deck.pop()];
    s.cur = starter;
    log(s, `Round ${s.round}. The Shore opens with a ${shoreTop(s)}.`);
    if (s.rules.flips) {
      s.waiting = s.players.map((_, i) => i);
      s.phase = { k: "reveal" };
    } else {
      s.waiting = [];
      beginTurn(s);
    }
  }
  function afterReveal(s) {
    if (s.round === 1) {
      let best = 0;
      s.players.forEach((p, i) => {
        if (visibleScore(p) > visibleScore(s.players[best])) best = i;
      });
      s.cur = best;
      log(s, `${s.players[best].name} shows the highest cards and goes first.`);
    }
    beginTurn(s);
  }
  function beginTurn(s) {
    s.turn++;
    s.phase = { k: "draw" };
  }
  function endTurn(s, now) {
    const seat = s.cur, p = s.players[seat];
    applyWaves(s, seat);
    if (s.ender === null && allUp(p)) {
      s.ender = seat;
      log(s, `${p.name} has every card face up. Everyone else gets one last turn.`);
    }
    s.cur = (s.cur + 1) % s.players.length;
    if (s.ender !== null && s.cur === s.ender) return endRound(s, now);
    beginTurn(s);
  }
  function endRound(s, now) {
    const ender = s.ender ?? s.cur;
    s.players.forEach((p, i) => {
      p.up = p.up.map((u, k) => u || p.cards[k] !== null);
      applyWaves(s, i);
    });
    const raw = s.players.map(poolScore);
    const scores = raw.slice();
    let doubled = false;
    if (s.rules.undertow && raw[ender] > 0 && raw.some((v, i) => i !== ender && v <= raw[ender])) {
      scores[ender] = raw[ender] * 2;
      doubled = true;
      s.players[ender].undertows++;
    }
    s.players.forEach((p, i) => {
      p.rounds.push(scores[i]);
      p.total += scores[i];
    });
    s.history.push({ round: s.round, ender, scores, doubled });
    log(s, `Round ${s.round} over: ` + s.players.map((p, i) => `${p.name} ${scores[i]}`).join(", ") + ".");
    if (doubled) log(s, `Undertow! ${s.players[ender].name} ended the round without the lowest score: ${raw[ender]} doubled to ${scores[ender]}.`);
    const why = endReason(s, now);
    if (why) return endGame(s, why, now);
    s.cur = ender;
    s.phase = { k: "scored", round: s.round };
  }
  function endReason(s, now) {
    const R = s.rules;
    if (R.endPoints.on) {
      const p = s.players.find((p2) => p2.total >= R.endPoints.v);
      if (p) return `${p.name} reached ${R.endPoints.v} points`;
    }
    if (R.endRounds.on && s.round >= R.endRounds.v) return `${R.endRounds.v} round${R.endRounds.v > 1 ? "s" : ""} played`;
    if (R.endMinutes.on && now - s.startedAt >= R.endMinutes.v * 6e4) return `The ${R.endMinutes.v}-minute limit passed`;
    if (endless(R)) return "Single round played";
    return null;
  }
  function nextRound(s) {
    if (s.phase.k !== "scored") return false;
    startRound(s, s.cur);
    return true;
  }
  function endGame(s, reason, now = Date.now()) {
    const order = s.players.map((p, seat) => ({ seat, p })).sort((a, b) => a.p.total - b.p.total);
    s.final = order.map(({ seat, p }) => ({ seat, id: p.id, name: p.name, bot: p.bot, score: p.total, place: order.findIndex((x) => x.p.total === p.total) + 1 }));
    s.phase = { k: "over", reason };
    s.endedAt = now;
    log(s, `Game over: ${reason}. ${s.final[0].name} wins with ${s.final[0].score} points.`);
  }
  function moved(s, seat, k, extra = {}) {
    s.last = { n: ++s.moveN, seat, k, ...extra };
  }
  var isSlot = (v) => Number.isInteger(v) && v >= 0 && v < POOL;
  function apply(s, seat, a, now = Date.now()) {
    const ph = s.phase;
    if (ph.k === "over") return { ok: false, error: "The game is over" };
    if (ph.k === "scored") return { ok: false, error: "The next round is about to start" };
    const p = s.players[seat];
    if (!p) return { ok: false, error: "No such seat" };
    if (ph.k === "reveal") {
      if (a?.type !== "flip") return { ok: false, error: "Flip your opening cards first" };
      if (!s.waiting.includes(seat)) return { ok: false, error: "You already flipped your cards" };
      if (!isSlot(a.slot) || p.up[a.slot] || p.cards[a.slot] === null) return { ok: false, error: "Pick a face-down card" };
      p.up[a.slot] = true;
      moved(s, seat, "flip", { slot: a.slot, card: p.cards[a.slot] });
      if (p.up.filter(Boolean).length >= s.rules.flips) {
        s.waiting = s.waiting.filter((i) => i !== seat);
        log(s, `${p.name} flipped ${p.cards.filter((_, i) => p.up[i]).join(" and ")}.`);
        if (!s.waiting.length) afterReveal(s);
      }
      return { ok: true };
    }
    if (seat !== s.cur) return { ok: false, error: "It is not your turn" };
    switch (a?.type) {
      case "draw": {
        if (ph.k !== "draw") return { ok: false, error: "You already have a card" };
        const card2 = drawCard(s);
        s.phase = { k: "place", card: card2, from: "deck" };
        moved(s, seat, "draw", { card: card2 });
        log(s, `${p.name} drew a ${card2} from the Deep.`);
        return { ok: true };
      }
      case "take": {
        if (ph.k !== "draw") return { ok: false, error: "You already have a card" };
        if (!s.shore.length) return { ok: false, error: "The Shore is empty" };
        const card2 = s.shore.pop();
        s.phase = { k: "place", card: card2, from: "shore" };
        moved(s, seat, "take", { card: card2 });
        log(s, `${p.name} took the ${card2} from the Shore.`);
        return { ok: true };
      }
      case "swap": {
        if (ph.k !== "place") return { ok: false, error: "Draw a card first" };
        if (!isSlot(a.slot) || p.cards[a.slot] === null) return { ok: false, error: "Pick a card in your pool" };
        const old = p.cards[a.slot], wasUp = p.up[a.slot];
        p.cards[a.slot] = ph.card;
        p.up[a.slot] = true;
        s.shore.push(old);
        s.lastWave = null;
        moved(s, seat, "swap", { slot: a.slot, card: ph.card, old, wasUp });
        log(s, `${p.name} swapped the ${ph.card} for ${wasUp ? "a" : "a hidden"} ${old}.`);
        endTurn(s, now);
        return { ok: true };
      }
      case "toss": {
        if (ph.k !== "place") return { ok: false, error: "Draw a card first" };
        if (ph.from !== "deck") return { ok: false, error: "A card taken from the Shore must be swapped in" };
        s.shore.push(ph.card);
        s.lastWave = null;
        moved(s, seat, "toss", { card: ph.card });
        log(s, `${p.name} tossed the ${ph.card} onto the Shore.`);
        if (hiddenSlots(p).length) s.phase = { k: "flip" };
        else endTurn(s, now);
        return { ok: true };
      }
      case "flip": {
        if (ph.k !== "flip") return { ok: false, error: "You can only flip after tossing a card" };
        if (!isSlot(a.slot) || p.up[a.slot] || p.cards[a.slot] === null) return { ok: false, error: "Pick a face-down card" };
        p.up[a.slot] = true;
        moved(s, seat, "flip", { slot: a.slot, card: p.cards[a.slot] });
        log(s, `${p.name} flipped a ${p.cards[a.slot]}.`);
        endTurn(s, now);
        return { ok: true };
      }
      default:
        return { ok: false, error: "Unknown action" };
    }
  }

  // packages/rules/src/bots.ts
  var pick = (a) => a[Math.floor(Math.random() * a.length)];
  function hiddenValue(s, level) {
    const counts = { ...DECK_COUNTS };
    let total = 0, n = 0;
    if (level >= 3) {
      for (const p of s.players) p.cards.forEach((v, i) => {
        if (v !== null && p.up[i]) counts[v]--;
      });
      for (const v of s.shore) counts[v]--;
    }
    for (const [v, c] of Object.entries(counts)) {
      total += Number(v) * Math.max(0, c);
      n += Math.max(0, c);
    }
    return n ? total / n : 5;
  }
  function judge(s, pool2, E, level) {
    const p = { cards: pool2.cards.slice(), up: pool2.up.slice() };
    for (const line of findWaves(s.rules, p)) for (const i of line) p.cards[i] = null;
    let score = 0;
    p.cards.forEach((v, i) => {
      if (v !== null) score += p.up[i] ? v : E;
    });
    if (level >= 2 && s.rules.waves !== "off") {
      for (let c = 0; c < COLS; c++) {
        const sl = colSlots(c).filter((i) => p.cards[i] !== null);
        if (sl.length !== 3) continue;
        const vis = sl.filter((i) => p.up[i]).map((i) => p.cards[i]);
        if (vis.length === 2 && vis[0] === vis[1] && vis[0] > 2) score -= vis[0] * 0.35;
      }
    }
    return score;
  }
  var after = (me, slot, card2) => {
    const cards = me.cards.slice(), up = me.up.slice();
    cards[slot] = card2;
    up[slot] = true;
    return { cards, up };
  };
  var rivalGuess = (s, seat, E) => s.players.filter((_, i) => i !== seat).map((p) => p.cards.reduce((a, v, i) => a + (v === null ? 0 : p.up[i] ? v : E), 0));
  function endingCost(s, seat, pool2, E, level) {
    if (level < 2 || s.ender !== null) return 0;
    if (pool2.cards.some((v, i) => v !== null && !pool2.up[i])) return 0;
    const mine = pool2.cards.reduce((a, v) => a + (v ?? 0), 0);
    const best = Math.min(...rivalGuess(s, seat, E));
    if (mine < best - 2) return -4;
    return s.rules.undertow && mine > 0 ? mine + 4 : 3;
  }
  function bestSwap(s, seat, card2, E, level) {
    const me = s.players[seat];
    const base = judge(s, me, E, level);
    let best = [-1, -Infinity];
    for (const i of liveSlots(me)) {
      const pool2 = after(me, i, card2);
      const g = base - judge(s, pool2, E, level) - endingCost(s, seat, pool2, E, level);
      if (g > best[1]) best = [i, g];
    }
    return best;
  }
  function chooseFlip(s, seat, level) {
    const me = s.players[seat], hid = hiddenSlots(me);
    if (level < 2 || hid.length > 1) {
      if (level >= 1) {
        const pairCol = hid.find((i) => {
          const vis = colSlots(i % COLS).filter((k) => k !== i && me.up[k] && me.cards[k] !== null).map((k) => me.cards[k]);
          return vis.length === 2 && vis[0] === vis[1];
        });
        if (pairCol !== void 0) return pairCol;
      }
      return pick(hid);
    }
    return hid[0];
  }
  function botAction(s, level, seat = -1) {
    const ph = s.phase;
    const who = seat >= 0 ? seat : ph.k === "reveal" ? s.waiting[0] : s.cur;
    const me = s.players[who];
    if (!me) return null;
    const E = hiddenValue(s, level);
    switch (ph.k) {
      case "reveal": {
        const hid = hiddenSlots(me);
        if (level >= 2) {
          const col = me.up.findIndex((u) => u);
          if (col >= 0) {
            const same = colSlots(col % COLS).find((i) => !me.up[i]);
            if (same !== void 0) return { type: "flip", slot: same };
          }
        }
        return { type: "flip", slot: pick(hid) };
      }
      case "draw": {
        const top = shoreTop(s);
        if (top === null) return { type: "draw" };
        if (level === 0) return Math.random() < (top <= 3 ? 0.6 : 0.2) ? { type: "take" } : { type: "draw" };
        const [, gain] = bestSwap(s, who, top, E, level);
        const want = level === 1 ? 2.5 : level === 2 ? 1.5 : 1.1;
        return gain >= want ? { type: "take" } : { type: "draw" };
      }
      case "place": {
        const card2 = ph.card;
        if (level === 0) {
          if (ph.from === "deck" && (card2 >= 7 || Math.random() < 0.3) && hiddenSlots(me).length) return { type: "toss" };
          const up = liveSlots(me).filter((i) => me.up[i] && me.cards[i] > card2);
          return { type: "swap", slot: up.length ? pick(up) : pick(liveSlots(me)) };
        }
        const [slot, gain] = bestSwap(s, who, card2, E, level);
        if (ph.from === "shore") return { type: "swap", slot };
        let tossValue = 0.4;
        if (level >= 3) {
          const nextSeat = (who + 1) % s.players.length;
          const [, theirs] = bestSwap(s, nextSeat, card2, E, 2);
          tossValue -= Math.max(0, theirs) * 0.1;
        }
        if (!hiddenSlots(me).length) return { type: "swap", slot };
        const hid = hiddenSlots(me);
        if (hid.length === 1 && level >= 2) {
          const pool2 = { cards: me.cards, up: me.up.map((u, i) => u || i === hid[0]) };
          tossValue -= endingCost(s, who, pool2, E, level);
        }
        return gain > tossValue ? { type: "swap", slot } : { type: "toss" };
      }
      case "flip":
        return { type: "flip", slot: chooseFlip(s, who, level) };
      default:
        return null;
    }
  }

  // car/src/kit.ts
  var sdk = () => window.BackseatGames;
  var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  var esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  var $ = (sel) => document.querySelector(sel);
  async function run(game2) {
    const m = await sdk().start();
    const ctx2 = {
      state: m.state ?? game2.create(m),
      seats: m.seats,
      options: m.options || {},
      busy: false,
      save: () => {
        void sdk().save(ctx2.state, game2.status(ctx2.state, ctx2.seats));
      },
      done: async () => {
        if (ctx2.busy) return;
        ctx2.busy = true;
        try {
          for (; ; ) {
            ctx2.save();
            const t = game2.turn(ctx2.state);
            if (t === null) {
              game2.render(ctx2.state, null);
              await sleep(900);
              await sdk().finish(game2.result(ctx2.state));
              return;
            }
            const seat = ctx2.seats[t];
            if (seat.bot) {
              game2.render(ctx2.state, null);
              await sleep(500);
              await game2.bot(ctx2.state, t, seat.level);
              continue;
            }
            game2.render(ctx2.state, null);
            if (!game2.noCover) await sdk().cover(t, game2.coverNote?.(ctx2.state, t));
            game2.render(ctx2.state, t);
            return;
          }
        } finally {
          ctx2.busy = false;
        }
      }
    };
    game2.ready?.(ctx2);
    await ctx2.done();
    return ctx2;
  }
  function seatsBar(seats, turn, extra = () => "") {
    return `<div class="k-seats">${seats.map((s, i) => `<div class="k-seat ${turn === i ? "on" : ""}" style="--sc:${esc(s.color)}">
    <span class="k-dot">${s.bot ? "🤖" : esc(s.name.slice(0, 1).toUpperCase())}</span><span class="k-nm">${esc(s.name)}</span>${extra(i)}</div>`).join("")}</div>`;
  }

  // car/src/main.ts
  var LEVEL = { easy: 0, normal: 1, hard: 2 };
  var ctx;
  var card = (v, up, attrs = "", cls = "") => v === null ? '<div class="lt gone"></div>' : !up ? `<button class="lt down ${cls}" ${attrs}>🌊</button>` : `<button class="lt ${cls}" style="--tc:${cardTier(v).color}" ${attrs}>${v}</button>`;
  function pool(p, i, mine, can) {
    return `<div class="pool ${mine ? "mine" : ""}" style="--sc:${ctx.seats[i].color}">
    <div class="phead"><b>${esc(p.name)}</b><span>${visibleScore(p)} showing · ${p.total} total</span></div>
    <div class="grid">${p.cards.map((v, k) => card(v, p.up[k], can(k) ? `data-slot="${k}"` : "disabled", can(k) ? "can" : "")).join("")}</div>
  </div>`;
  }
  function render(s, me) {
    const ph = s.phase;
    const over = ph.k === "over";
    const showSeat = me ?? Math.max(0, actor(s));
    const p = s.players[showSeat];
    const can = me !== null && !over;
    const canSlot = (k) => {
      if (!can) return false;
      if (ph.k === "reveal" || ph.k === "flip") return p.cards[k] !== null && !p.up[k];
      return ph.k === "place" && p.cards[k] !== null;
    };
    const top = shoreTop(s);
    let msg = "";
    let actions = "";
    if (over) msg = `<b>${esc(ph.k === "over" ? ph.reason : "")}</b>`;
    else if (!can) msg = `${esc(s.players[showSeat].name)} is playing…`;
    else if (ph.k === "reveal") msg = `<b>${esc(p.name)}</b>, flip ${s.rules.flips - p.up.filter(Boolean).length} of your cards to start the round.`;
    else if (ph.k === "draw") msg = `<b>${esc(p.name)}</b>, draw from the Deep, or take the ${top} from the Shore.`;
    else if (ph.k === "place") {
      msg = `Tap one of your cards to swap the ${ph.card} in.${ph.from === "deck" ? " Or toss it onto the Shore." : ""}`;
      if (ph.from === "deck") actions = '<button class="bsg-btn2" id="toss">Toss it on the Shore</button>';
    } else if (ph.k === "flip") msg = "Now flip one of your face-down cards.";
    const holding = ph.k === "place" ? card(ph.card, true, "disabled", "held") : "";
    document.body.innerHTML = `
    <div class="k-top"><div class="k-title">🌊 Low Tide</div><span class="rnd">Round ${s.round} · to ${s.rules.endPoints.v}</span>${seatsBar(ctx.seats, over ? null : actor(s), (i) => `<b>${s.players[i].total}</b>`)}</div>
    <div class="k-main">
      <div class="k-stage lt-stage">
        <div class="piles">
          <div class="pile"><button class="lt down deep" id="deep" ${can && ph.k === "draw" ? "" : "disabled"}>🌊<small>${s.deck.length}</small></button><span>The Deep</span></div>
          <div class="pile">${top !== null ? card(top, true, can && ph.k === "draw" ? 'id="shore"' : "disabled", can && ph.k === "draw" ? "can" : "") : '<div class="lt gone"></div>'}<span>The Shore</span></div>
          ${holding ? `<div class="pile">${holding}<span>In your hand</span></div>` : ""}
        </div>
        ${pool(p, showSeat, true, canSlot)}
      </div>
      <div class="k-side">
        <div class="k-msg">${msg}</div>
        <div class="k-actions">${can ? actions : ""}</div>
        <div class="others">${s.players.map((q, i) => i === showSeat ? "" : pool(q, i, false, () => false)).join("")}</div>
        <div class="k-log">${s.log.slice(-4).map((l) => `<div>${esc(l.text)}</div>`).join("")}</div>
      </div>
    </div>`;
    if (!can) return;
    $("#deep")?.addEventListener("click", () => act(me, { type: "draw" }));
    $("#shore")?.addEventListener("click", () => act(me, { type: "take" }));
    $("#toss")?.addEventListener("click", () => act(me, { type: "toss" }));
    document.querySelectorAll("[data-slot]").forEach((b) => b.addEventListener("click", () => {
      const slot = Number(b.dataset.slot);
      act(me, ph.k === "place" ? { type: "swap", slot } : { type: "flip", slot });
    }));
  }
  function roundBreak(s) {
    if (s.phase.k === "scored") nextRound(s);
  }
  async function act(seat, a) {
    if (ctx.busy) return;
    const s = ctx.state;
    const r = apply(s, seat, a);
    if (!r.ok) {
      window.BackseatGames.toast(r.error);
      return;
    }
    if (actor(s) === seat && s.phase.k !== "over") {
      ctx.save();
      render(s, seat);
      return;
    }
    ctx.busy = true;
    render(s, null);
    await sleep(s.phase.k === "scored" ? 2200 : 900);
    roundBreak(s);
    ctx.busy = false;
    await ctx.done();
  }
  var game = {
    ready: (c) => {
      ctx = c;
    },
    create: (m) => createGame({ rules: { ...PRESETS.quick.rules }, ladder: null, players: m.seats.map((x) => ({ id: `seat${x.seat}`, name: x.name, bot: x.bot, level: LEVEL[x.level || "normal"] ?? 1 })) }),
    turn(s) {
      roundBreak(s);
      return s.phase.k === "over" ? null : actor(s);
    },
    result(s) {
      const places = s.players.map((_, i) => s.final.find((f) => f.seat === i).place);
      const stats = s.players.map((p) => ({ finalScore: p.total, waves: p.waves, undertows: p.undertows }));
      return { places, stats, endReason: s.phase.k === "over" ? s.phase.reason : "", rounds: s.round };
    },
    status: (s) => `${s.players[Math.max(0, actor(s))].name}’s turn · round ${s.round}`,
    render,
    async bot(s, seat, level) {
      for (let guard = 0; guard < 20 && actor(s) === seat && s.phase.k !== "over" && s.phase.k !== "scored"; guard++) {
        const a = botAction(s, LEVEL[level || "normal"] ?? 1, seat);
        if (!a || !apply(s, seat, a).ok) break;
        render(s, null);
        await sleep(800);
      }
      if (s.phase.k === "scored") {
        await sleep(1500);
        roundBreak(s);
      }
    },
    coverNote(s, seat) {
      const l = s.log.slice(-2).map((x) => x.text).join(" ");
      return `${l} Pass the screen to ${s.players[seat].name}.`;
    }
  };
  void run(game);
})();
