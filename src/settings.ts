import type { Id, Side } from './parser';

export const ROLES = { knight: 'Knight', paladin: 'Paladin', sorcerer: 'Sorcerer', druid: 'Druid', monk: 'Monk' } as const;
export type Role = keyof typeof ROLES;
export const ROLE_COLOR: Record<Role, string> = { knight: '#c8553d', paladin: '#d9a441', sorcerer: '#7a6ff0', druid: '#4fae6a', monk: '#3fa7b5' };

export interface Settings {
  owner: string; // the character behind "You"
  roles: Record<Id, Role>;
  sides: Record<Id, Side>; // corrections made by the user
  hidden: boolean;
  gap: number;
}

const KEY = 'who-hit-what';
const fresh = (): Settings => ({ owner: '', roles: {}, sides: {}, hidden: false, gap: 10 });

export function loadSettings(): Settings {
  try { return { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return fresh(); }
}
/** Names, roles and switches only. The log itself is never stored. */
export function saveSettings(x: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(x)); } catch { /* storage may be blocked; the app works without it */ }
}

/** What "Save a file to share" puts inside the page. */
export interface Preload { log: string; settings: Settings; excluded: Id[] }
