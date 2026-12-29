// The demo logs: real fights with made-up player names. The files are demo/<id>.log and, with chat, demo/<id>.casts.json.
export interface Demo {
  id: string; label: string; about: string;
  owner: string; // the character behind "You"
  tab: number; // the view that it opens with, see the *_TAB numbers in main.ts
  chat?: true; // has casts from a Local Chat
}
export const DEMOS: Demo[] = [
  { id: 'banners-nemesis', label: 'Banner’s Nemesis', owner: 'Guido', tab: 0, about: 'A boss that heals itself with its hits: see Lifesteal. The players are renamed after the four founders of CipSoft.' },
  { id: 'ferumbras', label: 'Ferumbras', owner: 'Rashid', tab: 0, chat: true, about: 'A fight in phases, with a Local Chat: see Damage by spell, and Debuffs and charms. The players have names of Tibia NPCs.' },
  { id: 'bakragore', label: 'Bakragore', owner: 'Rashid', tab: 5, about: 'Two bosses of one evening, next to each other. The players have names of Tibia NPCs.' },
  { id: 'raubritter', label: 'Raubritter hunt', owner: 'Rashid', tab: 6, about: 'A solo hunt with charms: what Low Blow, Savage Blow and Parry did.' },
  { id: 'rotten-wasteland', label: 'Rotten Wasteland hunt', owner: 'Rashid', tab: 4, chat: true, about: 'Six minutes of a team hunt in the Soul War, with a Local Chat: damage and targets per cast of each spell. The players have names of Tibia NPCs.' },
];
