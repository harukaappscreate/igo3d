// User settings, remembered in this browser (localStorage, if available).
const KEY = 'igo3d.settings.v1';

const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function defaultSettings() {
  return {
    lang: (navigator.language || 'ja').toLowerCase().startsWith('ja') ? 'ja' : 'en',
    thinkingSec: 3,
    sound: true,
    volume: 0.7,
    motion: !prefersReducedMotion(),
    coords: false,
    numbers: false,
    autoResign: true,
    backend: 'auto',
    showOwnership: false,
    showCandidates: true,
    camera: 'player',
    newGame: { size: 19, p1: 'human', p2: 'ai', level1: 'max', level2: 'max', rules: 'japanese', handicap: 0, komi: 6.5 },
  };
}

export function loadSettings() {
  const d = defaultSettings();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return d;
    const s = JSON.parse(raw);
    return { ...d, ...s, newGame: { ...d.newGame, ...(s.newGame || {}) } };
  } catch {
    return d;
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: settings last for this visit only */
  }
}
