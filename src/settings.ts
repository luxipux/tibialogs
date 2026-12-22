import type { Blows } from './effects';
import type { Id, Side } from './parser';
import type { Cast } from './spells';

export const ROLES = { knight: 'Knight', paladin: 'Paladin', sorcerer: 'Sorcerer', druid: 'Druid', monk: 'Monk' } as const;
export type Role = keyof typeof ROLES;
export const ROLE_COLOR: Record<Role, string> = { knight: '#c8553d', paladin: '#d9a441', sorcerer: '#7a6ff0', druid: '#4fae6a', monk: '#3fa7b5' };

export interface Settings {
  owner: string; // the character behind "You"
  roles: Record<Id, Role>;
  sides: Record<Id, Side>; // corrections made by the user
  bosses?: Record<Id, Id>; // the boss the user chose, by the one the tool would take
  blows?: Blows; // the character's critical extra damage and the level of Savage Blow
  hidden: boolean;
  gap: number;
  remember: boolean; // keep the last logs in this browser, see history.ts
}

const KEY = 'who-hit-what';
const fresh = (): Settings => ({ owner: '', roles: {}, sides: {}, hidden: false, gap: 10, remember: true });

export function loadSettings(): Settings {
  try { return { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return fresh(); }
}
/** Names, roles and switches only. Logs go to history.ts, and only when `remember` is on. */
export function saveSettings(x: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(x)); } catch { /* storage may be blocked; the app works without it */ }
}

/** What "Save a file to share" puts inside the page. */
export interface Preload { log: string; settings: Settings; excluded: Id[]; casts?: Cast[] }
