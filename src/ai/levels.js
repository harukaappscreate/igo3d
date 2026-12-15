// AI strength levels. Human-like levels use KataGo's Human SL network with a rank profile;
// stronger levels use the main network (policy only, or tree search for a set time).

export const HUMAN_RANKS = ['20k', '15k', '10k', '5k', '1k', '1d', '3d', '5d', '7d', '9d'];

export const LEVELS = [
  ...HUMAN_RANKS.map((rank) => ({ id: `human-${rank}`, kind: 'human', rank })),
  { id: 'pro', kind: 'policy' },
  { id: 'strong', kind: 'search', timeMs: 1000 },
  { id: 'max', kind: 'search', timeMs: null }, // uses the "thinking time" setting
];

export function getLevel(id) {
  return LEVELS.find((l) => l.id === id) ?? LEVELS.find((l) => l.id === 'max');
}

export function levelNeedsHumanModel(id) {
  return getLevel(id).kind === 'human';
}
