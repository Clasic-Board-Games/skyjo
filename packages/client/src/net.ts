import { Client, type Room } from 'colyseus.js';
import type { BotLevel, GameView, TableSettings } from '@lowtide/rules';

export type BotChoice = BotLevel | 'mix' | 'none';
import { getToken } from './auth.js';
import { SERVER_WS } from './config.js';

export const client = new Client(SERVER_WS);
const authed = () => { client.auth.token = getToken(); return client; };

export interface SeatInfo { id: string; name: string; bot: boolean; level: string | null; connected: boolean; autopilot: boolean; host: boolean }
export interface TableInfo {
  roomId: string; matchId: string; status: 'waiting' | 'playing' | 'over'; hostId: string; settings: TableSettings; ladder: string | null;
  summary: string[]; botLevel: BotChoice; spectators: number; roundPauseMs: number; seats: SeatInfo[];
  you: number | null; spectator: boolean; view: GameView | null;
}
export interface ChatLine { at: number; id: string; name: string; text: string; spectator?: boolean; sys?: boolean }
export interface RoomListing { roomId: string; name: string; clients: number; maxClients: number; metadata: any }

const RKEY = 'lt-reconnect';
export const remember = (room: Room) => sessionStorage.setItem(RKEY, room.reconnectionToken);
export const forget = () => sessionStorage.removeItem(RKEY);

export const net = {
  joinLobby: () => authed().joinOrCreate('lobby'),
  /** Opens a waiting room. Nothing starts until the host presses Start. */
  createTable: (settings: Partial<TableSettings>, botLevel: BotChoice) => authed().create('table', { settings, botLevel }),
  /** An open ranked table on that ladder with a free seat, from the lobby list. Never creates one. */
  findRanked(ladder: string, open: RoomListing[]): RoomListing | null {
    return open.find(r => r.metadata?.ranked && r.metadata.ladder === ladder && r.metadata.status === 'waiting' && r.metadata.seated.length < r.metadata.players) ?? null;
  },
  joinTable: (roomId: string, spectate = false) => authed().joinById(roomId, { spectate }),
  async resume(): Promise<Room | null> {
    const t = sessionStorage.getItem(RKEY);
    if (!t) return null;
    try { return await authed().reconnect(t); } catch { forget(); return null; }
  },
};
