import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { COLS, POOL, cardTier, type Action, type GameView } from '@lowtide/rules';

const TOP = -0.5, Y0 = TOP + 0.14, CW = 0.78, CH = 1.1, THICK = 0.04;
const IVORY = '#f4efe6';
const DECK_X = -1.05, SHORE_X = 1.05;

export interface SceneHooks {
  /** Whether the local player may do this right now. */
  can(a: Action): boolean;
  act(a: Action): void;
  /** Paint seat i's video card (camera frame or avatar). Return true when that seat is talking. */
  drawCard(x: CanvasRenderingContext2D, seat: number, w: number, h: number): boolean;
  colors(): string[];
  showVideo(): boolean;
  videoScale(): number;
  /** Big "Wave!" banner. */
  flash(text: string): void;
}

type CardMesh = THREE.Mesh<THREE.BoxGeometry, THREE.Material[]> & { userData: { v: number | null; up: boolean; seat: number; slot: number } };
interface Tween { o: THREE.Object3D; from: number[]; to: number[]; ms: number; t0: number; lift: number; done?: () => void }
interface SeatObj { pos: THREE.Vector3; ry: number; k: number; cards: (CardMesh | null)[]; plate: THREE.Sprite; txt: string; vc: HTMLCanvasElement; vt: THREE.CanvasTexture; vid: THREE.Sprite; mine: boolean; strip: THREE.Mesh; pad: THREE.Mesh }

export function createScene(stage: HTMLElement, hooks: SceneHooks) {
  const T = THREE;
  const R = new T.WebGLRenderer({ antialias: true, alpha: true });
  R.setPixelRatio(Math.min(devicePixelRatio, 2));
  R.shadowMap.enabled = true;
  R.shadowMap.type = T.PCFSoftShadowMap;
  R.outputColorSpace = T.SRGBColorSpace;
  stage.prepend(R.domElement);
  const S = new T.Scene(), cam = new T.PerspectiveCamera(38, 1, 0.1, 200);
  const ctl = new OrbitControls(cam, R.domElement);
  Object.assign(ctl, { enableDamping: true, maxPolarAngle: 1.3, minDistance: 6, maxDistance: 40, enablePan: false });
  S.add(new T.HemisphereLight(0xfff4e6, 0x3a2c22, 1.9));
  const sun = new T.DirectionalLight(0xffe4c8, 2.6);
  sun.position.set(-9, 18, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, far: 60 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0005;
  S.add(sun);
  const fillL = new T.DirectionalLight(0xbcd2ff, 0.8);
  fillL.position.set(10, 8, -8);
  S.add(fillL);

  const canvasTex = (w: number, h: number, fn: (x: CanvasRenderingContext2D, w: number, h: number) => void) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    fn(c.getContext('2d')!, w, h);
    const t = new T.CanvasTexture(c);
    t.anisotropy = 8;
    t.colorSpace = T.SRGBColorSpace;
    return t;
  };
  const std = (o: THREE.MeshStandardMaterialParameters) => new T.MeshStandardMaterial(o);
  const rr = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };

  // walnut table, the same as Skyline Syndicate
  const wood = canvasTex(512, 512, (x, w, h) => {
    x.fillStyle = '#6a4632'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#714b36' : '#64422f'; x.fillRect(0, i * 64, w, 62); x.fillStyle = '#4c3123'; x.fillRect(0, i * 64 + 62, w, 2); }
    for (let i = 0; i < 220; i++) {
      x.strokeStyle = `rgba(40,24,16,${Math.random() * 0.18})`; x.beginPath();
      const y = Math.random() * h; x.moveTo(0, y);
      x.bezierCurveTo(w * 0.3, y + Math.random() * 8 - 4, w * 0.6, y + Math.random() * 8 - 4, w, y + Math.random() * 6 - 3); x.stroke();
    }
  });
  wood.wrapS = wood.wrapT = T.RepeatWrapping;
  wood.repeat.set(3, 3);
  const table = new T.Mesh(new T.BoxGeometry(30, 0.6, 24), std({ map: wood, roughness: 0.7 }));
  table.position.y = -0.8;
  table.receiveShadow = true;
  S.add(table);

  // centre mat with the deck (the Deep) and the Shore
  const matTex = canvasTex(512, 256, (x, w, h) => {
    x.fillStyle = '#232b30'; x.fillRect(0, 0, w, h); x.strokeStyle = 'rgba(255,255,255,.12)'; x.lineWidth = 3;
    rr(x, 30, 20, 200, 190, 18); x.stroke(); rr(x, 282, 20, 200, 190, 18); x.stroke();
    x.fillStyle = 'rgba(255,255,255,.55)'; x.font = '600 26px Inter, sans-serif'; x.textAlign = 'center'; x.fillText('DECK', 130, 240); x.fillText('SHORE', 382, 240);
  });
  const mat = new T.Mesh(new T.BoxGeometry(4.6, 0.12, 2.3), [0, 1, 2, 3, 4, 5].map(i => std(i === 2 ? { map: matTex, roughness: 0.85 } : { color: 0x232b30, roughness: 0.8 })));
  mat.position.y = TOP + 0.06; mat.receiveShadow = true; S.add(mat);
  const frame = new T.Mesh(new T.BoxGeometry(4.9, 0.08, 2.6), std({ color: 0xd9d2c4, roughness: 0.6 }));
  frame.position.y = TOP + 0.04; S.add(frame);

  // cards: the same printed faces and backs as the approved mockup
  const faces: Record<number, THREE.Texture> = {};
  const face = (v: number) => faces[v] ??= canvasTex(256, 360, (g, w, h) => {
    const col = cardTier(v).color;
    g.fillStyle = IVORY; g.fillRect(0, 0, w, h); g.fillStyle = col; rr(g, 14, 14, w - 28, h - 28, 18); g.fill();
    g.fillStyle = IVORY; rr(g, 40, 70, w - 80, h - 140, 70); g.fill();
    g.fillStyle = col; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '800 150px "Big Shoulders Display", Impact, sans-serif'; g.fillText(String(v), w / 2, h / 2 + 4);
    g.fillStyle = '#fff'; g.font = '800 42px "Big Shoulders Display", Impact, sans-serif'; g.fillText(String(v), 44, 42);
    g.save(); g.translate(w - 44, h - 42); g.rotate(Math.PI); g.fillText(String(v), 0, 0); g.restore();
  });
  const backT = canvasTex(256, 360, (g, w, h) => {
    g.translate(w, h); g.rotate(Math.PI);
    g.fillStyle = IVORY; g.fillRect(0, 0, w, h); g.fillStyle = '#22252b'; rr(g, 14, 14, w - 28, h - 28, 18); g.fill();
    ([['#3a7bd5', -0.2, -30], ['#e8a91c', 0, 0], ['#ff5a36', 0.2, 30]] as const).forEach(([c, r, dx]) => { g.save(); g.translate(w / 2 + dx, h / 2 - 10); g.rotate(r); g.fillStyle = c; rr(g, -34, -48, 68, 96, 8); g.fill(); g.restore(); });
    g.fillStyle = '#fff'; g.font = '800 34px "Big Shoulders Display", Impact, sans-serif'; g.textAlign = 'center'; g.fillText('LOW TIDE', w / 2, h - 52);
  });
  const blankFace = canvasTex(8, 8, (g, w, h) => { g.fillStyle = IVORY; g.fillRect(0, 0, w, h); });
  const edge = std({ color: 0xe9e2d4, roughness: 0.6 }), backM = std({ map: backT, roughness: 0.55 });
  const geo = new T.BoxGeometry(CW, THICK, CH);
  const faceMats: Record<number, THREE.MeshStandardMaterial> = {};
  const faceMat = (v: number | null) => (v === null ? (faceMats[99] ??= std({ map: blankFace, roughness: 0.45 })) : (faceMats[v] ??= std({ map: face(v), roughness: 0.45 })));
  function card(v: number | null, up: boolean): CardMesh {
    const m = new T.Mesh(geo, [edge, edge, faceMat(v), backM, edge, edge]) as unknown as CardMesh;
    m.castShadow = true;
    m.userData = { v, up, seat: -1, slot: -1 };
    m.rotation.z = up ? 0 : Math.PI;
    S.add(m);
    return m;
  }
  function setFace(m: CardMesh, v: number | null) { m.userData.v = v; m.material[2] = faceMat(v); }

  // Looks from the launcher Locker (cosmetics.ts): each seat's card backs, the viewer's deck, the host's table.
  type BackLook = { bg: string; fg: string; face: string } | { url: string } | null;
  const backMats = new Map<string, THREE.MeshStandardMaterial>();
  let seatBacks: BackLook[] = [];
  let myBack: BackLook = null;
  function backMatFor(b: BackLook): THREE.MeshStandardMaterial {
    if (!b) return backM;
    const key = JSON.stringify(b);
    let m = backMats.get(key);
    if (m) return m;
    if ('url' in b) {
      const c = document.createElement('canvas'); c.width = 256; c.height = 360;
      const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 8;
      const img = new Image();
      img.onload = () => { const g = c.getContext('2d')!; g.translate(256, 360); g.rotate(Math.PI); g.drawImage(img, 0, 0, 256, 360); tex.needsUpdate = true; };
      img.src = b.url;
      m = std({ map: tex, roughness: 0.55 });
    } else {
      m = std({ map: canvasTex(256, 360, (g, w, h) => {
        g.translate(w, h); g.rotate(Math.PI);
        g.fillStyle = IVORY; g.fillRect(0, 0, w, h); g.fillStyle = b.bg; rr(g, 14, 14, w - 28, h - 28, 18); g.fill();
        g.strokeStyle = b.fg; g.lineWidth = 6; rr(g, 34, 34, w - 68, h - 68, 12); g.stroke();
        g.globalAlpha = 0.35; g.lineWidth = 4;
        for (let y = 70; y < h - 60; y += 34) { g.beginPath(); g.moveTo(50, y); for (let x = 50; x < w - 50; x += 26) g.quadraticCurveTo(x + 6.5, y - 9, x + 13, y), g.quadraticCurveTo(x + 19.5, y + 9, x + 26, y); g.stroke(); }
        g.globalAlpha = 1; g.fillStyle = b.fg; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.font = '800 120px "Big Shoulders Display", Impact, sans-serif'; g.fillText(b.face, w / 2, h / 2 - 8);
        g.font = '800 34px "Big Shoulders Display", Impact, sans-serif'; g.fillText('LOW TIDE', w / 2, h - 52);
      }), roughness: 0.55 });
    }
    backMats.set(key, m);
    return m;
  }
  function paintBacks() {
    S.traverse(o => {
      const m = o as CardMesh;
      if (!m.isMesh || !m.userData || !('up' in m.userData) || !Array.isArray(m.material)) return;
      m.material[3] = backMatFor(m.userData.seat >= 0 ? seatBacks[m.userData.seat] ?? null : myBack);
    });
    deckBlock.material[2] = backMatFor(myBack);
  }
  function setLooks(o: { seats: BackLook[]; mine: BackLook; table: { felt: string; rim: string; accent: string } | null }) {
    seatBacks = o.seats; myBack = o.mine;
    paintBacks();
    const tm = table.material as THREE.MeshStandardMaterial;
    tm.color.set(o.table ? o.table.rim : 0xffffff);
    const top = (mat.material as THREE.MeshStandardMaterial[])[2];
    if (o.table) {
      const t = o.table;
      top.map = canvasTex(512, 256, (x, w, h) => {
        x.fillStyle = t.felt; x.fillRect(0, 0, w, h); x.strokeStyle = 'rgba(255,255,255,.16)'; x.lineWidth = 3;
        rr(x, 30, 20, 200, 190, 18); x.stroke(); rr(x, 282, 20, 200, 190, 18); x.stroke();
        x.fillStyle = t.accent; x.font = '600 26px Inter, sans-serif'; x.textAlign = 'center'; x.fillText('DECK', 130, 240); x.fillText('SHORE', 382, 240);
      });
    } else top.map = matTex;
    top.needsUpdate = true;
  }

  // the deck is a block of card backs, the shore a block topped by its top card
  const deckBlock = new T.Mesh(new T.BoxGeometry(CW, 1, CH), [edge, edge, backM, edge, edge, edge]);
  deckBlock.castShadow = true; S.add(deckBlock);
  const shoreBlock = new T.Mesh(new T.BoxGeometry(CW, 1, CH), edge);
  shoreBlock.castShadow = true; S.add(shoreBlock);
  let shoreTopM: CardMesh | null = null;
  const pileH = (n: number) => Math.max(0.02, Math.min(n, 60) * 0.012);
  function setPiles(deckN: number, shoreN: number) {
    const dh = pileH(deckN);
    deckBlock.scale.y = dh; deckBlock.position.set(DECK_X, Y0 - THICK / 2 + dh / 2, 0); deckBlock.visible = deckN > 0;
    const sh = pileH(Math.max(0, shoreN - 1));
    shoreBlock.scale.y = sh; shoreBlock.position.set(SHORE_X, Y0 - THICK / 2 + sh / 2, 0); shoreBlock.visible = shoreN > 1;
  }
  const deckTopY = () => (deckBlock.visible ? deckBlock.position.y + deckBlock.scale.y / 2 + THICK / 2 : Y0);
  const shoreTopY = () => (shoreBlock.visible ? shoreBlock.position.y + shoreBlock.scale.y / 2 + THICK / 2 : Y0);

  const lblCache: Record<string, THREE.Texture> = {};
  const labelTex = (txt: string, bg = '#ffffff', fg = '#1b1d22', w = 128, h = 64, fs = 40) => lblCache[txt + bg + fg + w] ??= canvasTex(w, h, x => {
    x.fillStyle = bg; const r = h / 2; x.beginPath(); x.moveTo(r, 0); x.arcTo(w, 0, w, h, r); x.arcTo(w, h, 0, h, r); x.arcTo(0, h, 0, 0, r); x.arcTo(0, 0, w, 0, r); x.fill();
    x.fillStyle = fg; x.font = `700 ${fs}px Inter,sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(txt, w / 2, h / 2 + 2);
  });
  const sprite = (sx: number, sy: number) => { const s = new T.Sprite(new T.SpriteMaterial({ depthTest: false, transparent: true })); s.scale.set(sx, sy, 1); s.renderOrder = 5; S.add(s); return s; };

  /* -------------------------------------------------------------- seats */

  let seats: SeatObj[] = [];
  let V: GameView | null = null, builtKey = '', roundKey = '', lastMoveN = -1;
  let held: CardMesh | null = null;
  const tweens: Tween[] = [];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

  /** Seat placement: up to 4 seats sit front, left, far, right like Skyline; more sit round an oval and get smaller pools. */
  function layout(n: number, you: number): { pos: THREE.Vector3; ry: number; k: number }[] {
    const four: [number, number, number][] = [[0, 4.4, 0], [-6.6, 0, -Math.PI / 2], [0, -4.4, Math.PI], [6.6, 0, Math.PI / 2]];
    const map: Record<number, number[]> = { 1: [0], 2: [0, 2], 3: [0, 1, 3], 4: [0, 1, 2, 3] };
    return Array.from({ length: n }, (_, i) => {
      const rel = (i - you + n) % n;
      if (n <= 4) { const [x, z, ry] = four[map[n][rel]]; return { pos: new T.Vector3(x, 0, z), ry, k: 1 }; }
      const a = (2 * Math.PI * rel) / n, x = -8.6 * Math.sin(a), z = 6.2 * Math.cos(a);
      return { pos: new T.Vector3(x, 0, z), ry: Math.atan2(x, z), k: 0.78 };
    });
  }
  /** World position of a pool slot. Row 0 is the row furthest from the player. */
  function slotPos(s: SeatObj, i: number) {
    const c = i % COLS, r = Math.floor(i / COLS);
    const lx = (c - 1.5) * (CW + 0.12) * s.k, lz = (r - 1) * (CH + 0.12) * s.k;
    const cs = Math.cos(s.ry), sn = Math.sin(s.ry);
    return new T.Vector3(s.pos.x + lx * cs + lz * sn, Y0, s.pos.z - lx * sn + lz * cs);
  }
  /** Where a drawn card hovers: between the seat's pool and the centre. */
  function heldPos(s: SeatObj) {
    const lz = -2.35 * s.k, sn = Math.sin(s.ry), cs = Math.cos(s.ry);
    return new T.Vector3(s.pos.x + lz * sn, 1.3, s.pos.z + lz * cs);
  }

  function clearSeats() {
    seats.forEach(s => { s.cards.forEach(c => c && S.remove(c)); [s.plate, s.vid, s.strip, s.pad].forEach(o => S.remove(o)); });
    seats = [];
    if (held) { S.remove(held); held = null; }
    tweens.length = 0;
  }

  function build(v: GameView) {
    clearSeats();
    const L = layout(v.seats.length, v.you ?? 0), colors = hooks.colors();
    v.seats.forEach((_, i) => {
      const { pos, ry, k } = L[i];
      const w = 4 * (CW + 0.12) * k + 0.3, d = 3 * (CH + 0.12) * k + 0.3;
      const pad = new T.Mesh(new T.BoxGeometry(w, 0.06, d), std({ color: 0x2b2d33, roughness: 0.6 }));
      pad.position.set(pos.x, TOP + 0.03, pos.z); pad.rotation.y = ry; pad.receiveShadow = true; S.add(pad);
      const strip = new T.Mesh(new T.BoxGeometry(w, 0.07, 0.1), std({ color: new T.Color(colors[i]) }));
      const off = d / 2 + 0.2;
      strip.position.set(pos.x + off * Math.sin(ry), TOP + 0.035, pos.z + off * Math.cos(ry)); strip.rotation.y = ry; S.add(strip);
      const mine = v.you === i;
      const plate = sprite(2.6, 0.5);
      // name plate on the inner edge of the pool, facing the middle of the table
      const po = -(d / 2 + 0.35);
      plate.position.set(pos.x + po * Math.sin(ry), 0.05, pos.z + po * Math.cos(ry));
      const vc = document.createElement('canvas'); vc.width = 384; vc.height = 300;
      const vt = new T.CanvasTexture(vc); vt.colorSpace = T.SRGBColorSpace;
      const vid = new T.Sprite(new T.SpriteMaterial({ map: vt, transparent: true, depthTest: false })); vid.renderOrder = 6;
      if (mine) vid.position.set(pos.x - 4.4, 1.0, pos.z + 1.2);
      else { const vo = d / 2 + 0.9; vid.position.set(pos.x + vo * Math.sin(ry), 1.2, pos.z + vo * Math.cos(ry)); }
      S.add(vid);
      seats.push({ pos, ry, k, cards: Array(POOL).fill(null), plate, txt: '', vc, vt, vid, mine, strip, pad });
    });
    setVideo();
    view(v.seats.length > 4 ? 'table' : 'seat', true);
  }

  /** Deal fresh cards for a new round (face down, flying in from the deck). */
  function deal(v: GameView) {
    seats.forEach(s => { s.cards.forEach(c => c && S.remove(c)); s.cards = Array(POOL).fill(null); });
    if (held) { S.remove(held); held = null; }
    if (shoreTopM) { S.remove(shoreTopM); shoreTopM = null; }
    tweens.length = 0;
    let k = 0;
    v.seats.forEach((p, si) => {
      const s = seats[si];
      p.cards.forEach((c, i) => {
        if (c === 'x') return;
        const m = card(c, c !== null);
        m.userData.seat = si; m.userData.slot = i;
        m.scale.setScalar(s.k);
        const to = slotPos(s, i);
        m.rotation.y = s.ry;
        if (reduce) m.position.copy(to);
        else { m.position.set(DECK_X, deckTopY(), 0); tween(m, to, { ry: s.ry, rz: c !== null ? 0 : Math.PI }, 420, 0.6, k++ * 18); }
        s.cards[i] = m;
      });
    });
    placeShoreTop(v.shoreTop);
  }

  function placeShoreTop(val: number | null) {
    if (shoreTopM) { S.remove(shoreTopM); shoreTopM = null; }
    if (val === null) return;
    shoreTopM = card(val, true);
    shoreTopM.position.set(SHORE_X, shoreTopY(), 0);
    shoreTopM.rotation.y = 0.12;
  }

  function tween(o: THREE.Object3D, to: THREE.Vector3, r: { rz?: number; ry?: number; sc?: number }, ms: number, lift = 0, delay = 0, done?: () => void) {
    for (let i = tweens.length - 1; i >= 0; i--) if (tweens[i].o === o) tweens.splice(i, 1);
    const from = [o.position.x, o.position.y, o.position.z, o.rotation.z, o.rotation.y, o.scale.x];
    tweens.push({ o, from, to: [to.x, to.y, to.z, r.rz ?? o.rotation.z, r.ry ?? o.rotation.y, r.sc ?? o.scale.x], ms: reduce ? 1 : ms, t0: performance.now() + (reduce ? 0 : delay), lift, done });
  }

  /** A card leaves the table onto the shore pile (swapped out, tossed or washed away). */
  function toShore(m: CardMesh, val: number, delay = 0) {
    setFace(m, val);
    m.userData.seat = -1;
    tween(m, new T.Vector3(SHORE_X, shoreTopY() + 0.05, 0), { rz: 0, ry: (Math.random() - 0.5) * 0.4, sc: 1 }, 520, 0.8, delay, () => { S.remove(m); placeShoreTop(V?.shoreTop ?? null); });
  }

  /** Animate the move the server just reported, then make every card match the view. */
  function animate(v: GameView) {
    const L = v.last!;
    const s = seats[L.seat];
    if (!s) return;
    if (L.k === 'draw' || L.k === 'take') {
      if (L.k === 'take' && shoreTopM) { held = shoreTopM; shoreTopM = null; placeShoreTop(v.shoreTop); }
      else { held = card(L.card!, false); held.position.set(DECK_X, deckTopY(), 0); }
      setFace(held, L.card!);
      held.userData.seat = L.seat;
      tween(held, heldPos(s), { rz: 0, ry: s.ry, sc: 1 }, 600, 0.6);
    } else if (L.k === 'toss' && held) {
      const h = held; held = null;
      toShore(h, L.card!);
    } else if (L.k === 'swap') {
      const old = s.cards[L.slot!];
      const h = held ?? card(L.card!, true);
      held = null;
      setFace(h, L.card!);
      h.userData.seat = L.seat; h.userData.slot = L.slot!;
      s.cards[L.slot!] = h;
      tween(h, slotPos(s, L.slot!), { rz: 0, ry: s.ry, sc: s.k }, 560, 0.5);
      if (old) toShore(old, L.old!, 260);
    } else if (L.k === 'flip') {
      const m = s.cards[L.slot!];
      if (m) { setFace(m, L.card!); m.userData.up = true; tween(m, slotPos(s, L.slot!), { rz: 0 }, 520, 0.6); }
    }
    if (v.lastWave && v.lastWave[0] === L.seat && (L.k === 'swap' || L.k === 'flip')) {
      const [ws, ...slots] = v.lastWave, wsObj = seats[ws];
      hooks.flash('Wave!');
      slots.forEach((i, k) => { const m = wsObj.cards[i]; if (m) { wsObj.cards[i] = null; toShore(m, m.userData.v ?? 0, 700 + k * 160); } });
    }
  }

  /** Bring every pool slot in line with the view (round-end reveals, reconnects, anything the animation missed). */
  function reconcile(v: GameView) {
    v.seats.forEach((p, si) => {
      const s = seats[si];
      p.cards.forEach((c, i) => {
        let m = s.cards[i];
        if (c === 'x') { if (m && !tweens.some(t => t.o === m)) { S.remove(m); s.cards[i] = null; } return; }
        if (!m) { m = card(c, c !== null); m.scale.setScalar(s.k); m.position.copy(slotPos(s, i)); m.rotation.y = s.ry; m.userData.seat = si; m.userData.slot = i; s.cards[i] = m; return; }
        if (c !== null && (!m.userData.up || m.userData.v !== c)) {
          setFace(m, c); m.userData.up = true;
          if (!tweens.some(t => t.o === m)) tween(m, slotPos(s, i), { rz: 0, ry: s.ry, sc: s.k }, 520, 0.6, 120 + i * 30);
        }
      });
    });
    if (v.held === null && held && !tweens.some(t => t.o === held)) { S.remove(held); held = null; }
    if (v.held !== null && !held) {
      const s = seats[v.cur];
      held = card(v.held, true); held.position.copy(heldPos(s)); held.rotation.y = s.ry; held.userData.seat = v.cur;
    }
    if (!tweens.some(t => t.done) && (shoreTopM?.userData.v ?? null) !== v.shoreTop) placeShoreTop(v.shoreTop);
  }

  function setVideo() {
    const f = hooks.videoScale(), on = hooks.showVideo();
    seats.forEach(s => { s.vid.visible = on; const m = s.mine ? 1.1 : s.k; s.vid.scale.set(2.4 * f * m, 1.87 * f * m, 1); });
  }

  /** Update the scene to match a new view from the server. */
  function sync(v: GameView) {
    const key = `${v.seats.map(s => s.id).join(',')}:${v.you}:${v.startedAt}`;
    const rk = `${key}:${v.round}`;
    const first = key !== builtKey;
    if (first) { builtKey = key; build(v); }
    setPiles(v.deckCount, v.shoreCount);
    if (rk !== roundKey) { roundKey = rk; lastMoveN = v.last?.n ?? -1; V = v; deal(v); }
    else if (v.last && v.last.n !== lastMoveN) { lastMoveN = v.last.n; V = v; animate(v); }
    V = v;
    reconcile(v);
    const colors = hooks.colors();
    seats.forEach((s, i) => {
      const p = v.seats[i], cur = v.actor === i && v.phase.k !== 'over' && v.phase.k !== 'scored';
      const txt = `${i === v.you ? 'You' : p.name} · showing ${p.showing} · total ${p.total}`;
      if (txt + cur + colors[i] !== s.txt) {
        s.txt = txt + cur + colors[i];
        s.plate.material.map = labelTex(txt, cur ? '#ff5a36' : '#ffffff', cur ? '#ffffff' : '#1b1d22', 640, 96, 38);
        s.plate.material.needsUpdate = true;
        (s.strip.material as THREE.MeshStandardMaterial).color.set(colors[i]);
      }
    });
  }

  /* -------------------------------------------------------------- picking and dragging */

  const ghostM = new T.Mesh(new T.BoxGeometry(CW + 0.1, 0.02, CH + 0.1), std({ color: 0xff5a36, transparent: true, opacity: 0.55 }));
  ghostM.visible = false; S.add(ghostM);
  const ray = new T.Raycaster(), mv = new T.Vector2();
  const setRay = (e: PointerEvent) => { const r = R.domElement.getBoundingClientRect(); mv.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(mv, cam); };
  type Target = { kind: 'deck' } | { kind: 'shore' } | { kind: 'slot'; slot: number; m: CardMesh } | { kind: 'held' };
  function targetAt(e: PointerEvent): Target | null {
    setRay(e);
    const me = seats.find(s => s.mine);
    const objs: THREE.Object3D[] = [deckBlock, shoreBlock, ...(shoreTopM ? [shoreTopM] : []), ...(held ? [held] : []), ...(me ? me.cards.filter(Boolean) as CardMesh[] : [])];
    for (const h of ray.intersectObjects(objs, false)) {
      const o = h.object;
      if (o === held) { if (dragging) continue; return held.userData.seat === V?.you ? { kind: 'held' } : null; }
      if (o === deckBlock) return { kind: 'deck' };
      if (o === shoreBlock || o === shoreTopM) return { kind: 'shore' };
      const m = o as CardMesh;
      if (me && m.userData.seat === V?.you && me.cards[m.userData.slot] === m) return { kind: 'slot', slot: m.userData.slot, m };
    }
    return null;
  }
  /** The action a click on this target means right now, if any. */
  function actionFor(t: Target | null): Action | null {
    if (!t || !V) return null;
    const cands: Action[] = t.kind === 'deck' ? [{ type: 'draw' }] : t.kind === 'shore' ? [{ type: 'toss' }, { type: 'take' }]
      : t.kind === 'slot' ? [{ type: 'swap', slot: t.slot }, { type: 'flip', slot: t.slot }] : [];
    return cands.find(a => hooks.can(a)) ?? null;
  }
  function showGhost(t: Target | null) {
    const a = actionFor(t);
    if (!a || !t || t.kind === 'held') { ghostM.visible = false; return; }
    if (t.kind === 'slot') { ghostM.position.copy(t.m.position); ghostM.position.y -= 0.03; ghostM.rotation.y = t.m.rotation.y; ghostM.scale.setScalar(t.m.scale.x); }
    else { ghostM.position.set(t.kind === 'deck' ? DECK_X : SHORE_X, Y0 - 0.03, 0); ghostM.rotation.y = 0; ghostM.scale.setScalar(1); }
    ghostM.visible = true;
  }

  let down: number[] | null = null, dragging = false;
  const plane = new T.Plane(new T.Vector3(0, 1, 0), -1.0), hitP = new T.Vector3();
  R.domElement.addEventListener('pointerdown', e => {
    down = [e.clientX, e.clientY]; camTo = null;
    const t = targetAt(e);
    if (t?.kind === 'held' && held && !tweens.some(x => x.o === held)) { dragging = true; ctl.enabled = false; R.domElement.setPointerCapture(e.pointerId); }
  });
  R.domElement.addEventListener('pointermove', e => {
    if (dragging && held) {
      setRay(e);
      if (ray.ray.intersectPlane(plane, hitP)) held.position.set(hitP.x, 1.0, hitP.z);
      const t = targetAt(e);
      showGhost(t && t.kind !== 'deck' ? t : null);
      return;
    }
    if (e.pointerType !== 'mouse') return;
    const t = targetAt(e), a = actionFor(t);
    showGhost(t);
    R.domElement.style.cursor = t?.kind === 'held' ? 'grab' : a ? 'pointer' : 'grab';
  });
  R.domElement.addEventListener('pointerup', e => {
    if (dragging) {
      dragging = false; ctl.enabled = true; ghostM.visible = false;
      const t = targetAt(e), a = t && t.kind !== 'deck' ? actionFor(t) : null;
      if (a && (a.type === 'swap' || a.type === 'toss')) return hooks.act(a);
      if (held && V) { const s = seats[held.userData.seat]; if (s) tween(held, heldPos(s), {}, 300); }
      return;
    }
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const a = actionFor(targetAt(e));
    if (a) { ghostM.visible = false; hooks.act(a); }
  });
  R.domElement.addEventListener('wheel', () => (camTo = null), { passive: true });

  /* -------------------------------------------------------------- camera and loop */

  const VIEWS: Record<string, number[][]> = { seat: [[0, 12.5, 12.5], [0, -0.5, 0.4]], top: [[0, 19, 0.01], [0, -0.5, 0]], table: [[0, 17, 17], [0, -0.5, 0]] };
  let camTo: { p: THREE.Vector3; t: THREE.Vector3 } | null = null;
  let curView = 'seat';
  function view(k: string, now = false) {
    curView = k;
    const aspect = stage.clientWidth / Math.max(1, stage.clientHeight);
    // phones held upright look down from higher up so the whole table fits the narrow screen
    const portrait: Record<string, number[][]> = { seat: [[0, 17, 10.5], [0, -0.5, 2.4]], top: [[0, 22, 0.01], [0, -0.5, 0.4]], table: [[0, 19, 12], [0, -0.5, 0.2]] };
    const [p, t] = (aspect < 0.8 ? portrait[k] : VIEWS[k]) ?? VIEWS.seat;
    const f = (seats.length > 4 ? 1.3 : 1) * (aspect < 0.8 ? 1 : aspect > 1.9 ? 1.08 : 1);
    camTo = { p: new T.Vector3(p[0], p[1] * f, p[2] * f), t: new T.Vector3(t[0], t[1], t[2]) };
    if (now || reduce) { cam.position.copy(camTo.p); ctl.target.copy(camTo.t); camTo = null; }
  }
  view('seat', true);

  let wasPortrait: boolean | null = null;
  const resize = () => {
    const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return;
    R.setSize(w, h, false); cam.aspect = w / h; cam.fov = w < h * 0.9 ? 55 : w / h > 1.9 ? 46 : 38; cam.updateProjectionMatrix();
    const portrait = w < h;
    if (wasPortrait !== null && portrait !== wasPortrait) view(curView, true); // phone turned: refit the table
    wasPortrait = portrait;
  };
  new ResizeObserver(resize).observe(stage);

  let lastCard = 0;
  const cardListeners: ((seat: number, canvas: HTMLCanvasElement, talk: boolean) => void)[] = [];
  (function loop(now: number) {
    requestAnimationFrame(loop);
    if (!stage.clientWidth) return;
    for (let k = tweens.length - 1; k >= 0; k--) {
      const a = tweens[k];
      if (now < a.t0) continue;
      const t = Math.min(1, (now - a.t0) / a.ms), e = ease(t), f = a.from, to = a.to;
      a.o.position.set(f[0] + (to[0] - f[0]) * e, f[1] + (to[1] - f[1]) * e + Math.sin(Math.PI * t) * a.lift, f[2] + (to[2] - f[2]) * e);
      a.o.rotation.z = f[3] + (to[3] - f[3]) * e;
      a.o.rotation.y = f[4] + (to[4] - f[4]) * e;
      a.o.scale.setScalar(f[5] + (to[5] - f[5]) * e);
      if (t >= 1) { tweens.splice(k, 1); a.done?.(); }
    }
    const h = held as CardMesh | null;
    if (h && !dragging && !tweens.some(a => a.o === h)) h.position.y = 1.3 + Math.sin(now / 400) * 0.05;
    const goal = camTo as { p: THREE.Vector3; t: THREE.Vector3 } | null;
    if (goal) { cam.position.lerp(goal.p, 0.08); ctl.target.lerp(goal.t, 0.08); if (cam.position.distanceTo(goal.p) < 0.02) camTo = null; }
    if (V && now - lastCard > 66) {
      lastCard = now;
      seats.forEach((s, i) => {
        const x = s.vc.getContext('2d')!;
        x.setTransform(1.5, 0, 0, 1.5, 0, 0);
        const talk = hooks.drawCard(x, i, 256, 200);
        x.setTransform(1, 0, 0, 1, 0, 0);
        s.vt.needsUpdate = true;
        cardListeners.forEach(fn => fn(i, s.vc, talk));
      });
    }
    ctl.update();
    R.render(S, cam);
  })(performance.now());

  function setQuality(t: string) {
    R.setPixelRatio(Math.min(devicePixelRatio, ({ low: 1, medium: 1.5, high: 2 } as Record<string, number>)[t] ?? 1.5));
    const sh = t !== 'low';
    if (R.shadowMap.enabled !== sh) {
      R.shadowMap.enabled = sh;
      S.traverse(o => { const m = (o as THREE.Mesh).material; if (m) (Array.isArray(m) ? m : [m]).forEach(x => (x.needsUpdate = true)); });
    }
    const ms = t === 'high' ? 2048 : 1024;
    if (sun.shadow.mapSize.x !== ms) { sun.shadow.mapSize.set(ms, ms); sun.shadow.map?.dispose(); (sun.shadow as any).map = null; }
    resize();
  }

  return { sync: (v: GameView) => { sync(v); paintBacks(); }, view, setQuality, setVideo, setLooks, onCard: (f: (seat: number, canvas: HTMLCanvasElement, talk: boolean) => void) => cardListeners.push(f) };
}

export type Scene = ReturnType<typeof createScene>;
