import { DEV, KIND_LABEL, local } from './device.js';
import { loadStats, type Stats } from './launcher.js';
import { PCOL, app, layout, setSetting, tier } from './state.js';
import { $, $$, drawAvatar, esc } from './ui.js';
import { voice } from './voice.js';

let stream: MediaStream | null = null;
let micStream: MediaStream | null = null;
let raf = 0;

async function fillDevices() {
  let devs: MediaDeviceInfo[] = [];
  try { devs = await navigator.mediaDevices.enumerateDevices(); } catch { /* not allowed */ }
  const dl = local.get();
  const fill = (sel: string, kind: MediaDeviceKind, chosen: string | undefined, label: string) => {
    const list = devs.filter(d => d.kind === kind);
    $(sel).innerHTML = `<option value="">Default ${label}</option>` + list.filter(d => d.deviceId && d.deviceId !== 'default').map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || `${label} ${i + 1}`)}</option>`).join('');
    $<HTMLSelectElement>(sel).value = chosen && list.some(d => d.deviceId === chosen) ? chosen : '';
  };
  fill('#selMic', 'audioinput', dl.mic, 'microphone');
  fill('#selSpk', 'audiooutput', dl.spk, 'speakers');
  fill('#selCam', 'videoinput', dl.cam, 'camera');
  $<HTMLSelectElement>('#selSpk').disabled = !('setSinkId' in HTMLMediaElement.prototype);
}

function renderStats(st: Stats | null) {
  if (!st) { $('#pStats').innerHTML = '<p class="note" style="margin:0">Stats load from your launcher.</p>'; return; }
  const cell = (label: string, l?: { rating: number; wins: number; losses: number } | null) => `<div><span>${label}</span><b>${l ? l.rating : 1200}</b><span>${l ? `${l.wins} W · ${l.losses} L` : 'no games yet'}</span></div>`;
  $('#pStats').innerHTML = cell('Classic', st.ladders.classic) + cell('Quick', st.ladders.quick) + cell('Marathon', st.ladders.marathon) + cell('Family overall', st.overall) + `<div><span>Casual</span><b>${st.casual.wins}–${st.casual.losses}</b><span>wins–losses</span></div>`;
}

export function fillProfile() {
  const g = app.settings.game, s = app.settings.shared;
  $('#pName').textContent = app.me?.name ?? '';
  const x = ($('#avPrev') as HTMLCanvasElement).getContext('2d')!;
  x.clearRect(0, 0, 192, 192);
  drawAvatar(x, 96, 96, 96, g.avatar, g.seatColor, app.me?.name ?? '?');
  $$('#avSeg button').forEach(b => b.classList.toggle('on', b.dataset.a === g.avatar));
  $('#colSeg').innerHTML = PCOL.map(c => `<button class="swatch ${c === g.seatColor ? 'on' : ''}" data-c="${c}" style="background:${c}" aria-label="Seat color ${c}"></button>`).join('');
  $<HTMLInputElement>('#micVol').value = String(s.micVolume); $('#micVolO').textContent = s.micVolume + '%';
  $<HTMLInputElement>('#spkVol').value = String(s.speakerVolume); $('#spkVolO').textContent = s.speakerVolume + '%';
  $<HTMLInputElement>('#noise').checked = s.noiseSuppression;
  $<HTMLSelectElement>('#selLay').value = g.layout;
  $<HTMLSelectElement>('#selGfx').value = g.graphics;
  $<HTMLSelectElement>('#selVid').value = g.videoSize;
  $('#devInfo').textContent = `Detected: ${KIND_LABEL[DEV.kind]} with ${DEV.input === 'touch' ? 'touch screen' : 'mouse'}. Using ${KIND_LABEL[layout() as keyof typeof KIND_LABEL]} layout, ${tier()} graphics.`;
  $('#saveState').textContent = app.offline ? 'The launcher could not be reached, so changes last until you close the game.' : 'Saved to your launcher account.';
}

export async function enterProfile() {
  fillProfile();
  void fillDevices();
  try { renderStats(await loadStats()); } catch { renderStats(null); }
}

export function leaveProfile() {
  stream?.getTracks().forEach(t => t.stop()); stream = null;
  micStream?.getTracks().forEach(t => t.stop()); micStream = null;
  cancelAnimationFrame(raf);
  $('#camTest').textContent = 'Preview camera';
  $('#micTest').textContent = 'Test microphone';
  ($('#micLvl') as HTMLElement).style.width = '0';
}

async function micTest() {
  if (micStream) { leaveProfile(); return; }
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: local.get().mic || undefined, noiseSuppression: app.settings.shared.noiseSuppression, echoCancellation: true } });
  } catch { $('#micTest').textContent = 'Microphone blocked'; return; }
  void fillDevices();
  $('#micTest').textContent = 'Stop test';
  const ctx = new AudioContext(), an = ctx.createAnalyser(), gain = ctx.createGain();
  gain.gain.value = app.settings.shared.micVolume / 80;
  ctx.createMediaStreamSource(micStream).connect(gain).connect(an);
  const buf = new Uint8Array(an.fftSize);
  const tick = () => {
    if (!micStream) { void ctx.close(); return; }
    an.getByteTimeDomainData(buf);
    let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
    ($('#micLvl') as HTMLElement).style.width = Math.min(100, (peak / 128) * 160) + '%';
    raf = requestAnimationFrame(tick);
  };
  tick();
}

async function camTest() {
  const v = $<HTMLVideoElement>('#camPrev');
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; v.srcObject = null; $('#camTest').textContent = 'Preview camera'; return; }
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: local.get().cam || undefined } }); }
  catch { $('#camTest').textContent = 'Camera blocked'; return; }
  void fillDevices();
  v.srcObject = stream; await v.play().catch(() => {});
  $('#camTest').textContent = 'Stop preview';
}

function testSound() {
  const a = new Audio();
  const ctx = new AudioContext(), o = ctx.createOscillator(), g = ctx.createGain(), dst = ctx.createMediaStreamDestination();
  o.frequency.value = 660; g.gain.value = 0.2 * (app.settings.shared.speakerVolume / 100);
  o.connect(g).connect(dst); o.start(); o.stop(ctx.currentTime + 0.6);
  a.srcObject = dst.stream;
  const spk = local.get().spk;
  if (spk && (a as any).setSinkId) void (a as any).setSinkId(spk).catch(() => {});
  void a.play();
  setTimeout(() => void ctx.close(), 900);
}

export function initProfile(onDisplay: () => void) {
  $('#avSeg').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]'); if (b) { setSetting('game', 'avatar', b.dataset.a); fillProfile(); } });
  $('#colSeg').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-c]'); if (b) { setSetting('game', 'seatColor', b.dataset.c); fillProfile(); } });
  $('#micVol').addEventListener('input', e => { setSetting('shared', 'micVolume', +(e.target as HTMLInputElement).value); $('#micVolO').textContent = (e.target as HTMLInputElement).value + '%'; });
  $('#spkVol').addEventListener('input', e => { setSetting('shared', 'speakerVolume', +(e.target as HTMLInputElement).value); $('#spkVolO').textContent = (e.target as HTMLInputElement).value + '%'; voice.prefs.speakerVolume = +(e.target as HTMLInputElement).value; voice.reapply(); });
  $('#noise').addEventListener('change', e => { setSetting('shared', 'noiseSuppression', (e.target as HTMLInputElement).checked); voice.prefs.noiseSuppression = (e.target as HTMLInputElement).checked; });
  $('#selMic').addEventListener('change', e => { local.set({ mic: (e.target as HTMLSelectElement).value }); if (micStream) { leaveProfile(); void micTest(); } });
  $('#selSpk').addEventListener('change', e => { local.set({ spk: (e.target as HTMLSelectElement).value }); void voice.room?.switchActiveDevice('audiooutput', (e.target as HTMLSelectElement).value || 'default'); });
  $('#selCam').addEventListener('change', e => { local.set({ cam: (e.target as HTMLSelectElement).value }); if (stream) { void camTest().then(camTest); } });
  $('#selLay').addEventListener('change', e => { setSetting('game', 'layout', (e.target as HTMLSelectElement).value); onDisplay(); fillProfile(); });
  $('#selGfx').addEventListener('change', e => { setSetting('game', 'graphics', (e.target as HTMLSelectElement).value); onDisplay(); fillProfile(); });
  $('#selVid').addEventListener('change', e => { setSetting('game', 'videoSize', (e.target as HTMLSelectElement).value); onDisplay(); });
  $('#micTest').addEventListener('click', () => void micTest());
  $('#camTest').addEventListener('click', () => void camTest());
  $('#spkTest').addEventListener('click', testSound);
  document.addEventListener('settings-saved', (e: Event) => { $('#saveState').textContent = (e as CustomEvent).detail ? 'Saved to your launcher account.' : 'Could not save to the launcher. Will try again on your next change.'; });
}
