import type { Me } from './auth.js';
import { DEV } from './device.js';
import { DEFAULTS, saveSettings, type GameSettings, type Settings, type SharedSettings } from './launcher.js';

export const PCOL = ['#ff5a36', '#3a7bd5', '#2e9b5b', '#b05cc8', '#e0a11a', '#5a5f78', '#d64f8a', '#1f8f8a'];

export const app = {
  me: null as Me | null,
  settings: structuredClone(DEFAULTS) as Settings,
  /** Settings could not be loaded from the launcher (offline): changes are kept in memory only. */
  offline: false,
};

export const layout = () => (app.settings.game.layout === 'auto' ? DEV.kind : app.settings.game.layout);
export const tier = () => (app.settings.game.graphics === 'auto' ? DEV.tier : app.settings.game.graphics);

let saveT = 0;
let pending: { shared?: Partial<SharedSettings>; game?: Partial<GameSettings> } = {};
const listeners = new Set<() => void>();
export const onSettings = (f: () => void) => listeners.add(f);

/** Change a setting locally right away, then save it to the launcher (debounced). */
export function setSetting<K extends 'shared' | 'game'>(scope: K, key: keyof Settings[K], value: unknown) {
  (app.settings[scope] as any)[key] = value;
  (pending[scope] ??= {} as any);
  (pending[scope] as any)[key] = value;
  listeners.forEach(f => f());
  clearTimeout(saveT);
  saveT = window.setTimeout(async () => {
    const p = pending; pending = {};
    if (app.offline) return;
    try { await saveSettings(p); document.dispatchEvent(new CustomEvent('settings-saved', { detail: true })); }
    catch { document.dispatchEvent(new CustomEvent('settings-saved', { detail: false })); }
  }, 600);
}

/** Seat colors: you get your chosen color, everyone else gets the rest of the palette in order. */
export function seatColors(n: number, you: number | null): string[] {
  const mine = app.settings.game.seatColor;
  const rest = PCOL.filter(c => c !== mine);
  return Array.from({ length: n }, (_, i) => (i === you ? mine : rest[(you === null || i < you ? i : i - 1) % rest.length]));
}
