// Rule sets, matching KataGo's "japanese" and "chinese" presets.

export const RULESETS = {
  japanese: {
    id: 'japanese',
    scoring: 'territory', // count territory + prisoners
    tax: 'seki', // no points for eyes in seki
    ko: 'simple',
    multiStoneSuicideLegal: false,
    friendlyPassOk: false,
    whiteHandicapBonus: 'zero',
    defaultKomi: 6.5,
  },
  chinese: {
    id: 'chinese',
    scoring: 'area', // count stones + territory
    tax: 'none',
    ko: 'simple',
    multiStoneSuicideLegal: false,
    friendlyPassOk: true,
    whiteHandicapBonus: 'n', // white gets +1 point per handicap stone
    defaultKomi: 7.5,
  },
};

export function getRules(id) {
  return RULESETS[id] || RULESETS.japanese;
}

export function defaultKomiFor(rulesId, handicap) {
  if (handicap >= 2) return 0.5;
  return getRules(rulesId).defaultKomi;
}

// Fixed handicap stone placement (standard star points), as [x, y] with y = 0 at the top.
export function handicapPoints(size, n) {
  if (n < 2) return [];
  const edge = size >= 13 ? 3 : 2;
  const lo = edge, hi = size - 1 - edge, mid = (size - 1) / 2;
  const hasMid = size % 2 === 1 && size >= 9;
  const corners = [[hi, lo], [lo, hi], [hi, hi], [lo, lo]]; // upper-right, lower-left, lower-right, upper-left
  const sides = [[lo, mid], [hi, mid], [mid, lo], [mid, hi]]; // left, right, top, bottom
  const center = [mid, mid];
  const maxN = hasMid ? 9 : 4;
  n = Math.min(n, maxN);
  const pts = [];
  if (n <= 4) {
    pts.push(...corners.slice(0, n));
  } else if (n === 5) {
    pts.push(...corners, center);
  } else if (n === 6) {
    pts.push(...corners, sides[0], sides[1]);
  } else if (n === 7) {
    pts.push(...corners, sides[0], sides[1], center);
  } else if (n === 8) {
    pts.push(...corners, ...sides);
  } else {
    pts.push(...corners, ...sides, center);
  }
  return pts;
}

export function maxHandicap(size) {
  return size % 2 === 1 && size >= 9 ? 9 : 4;
}
