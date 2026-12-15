// End-of-game scoring for Japanese (territory) and Chinese (area) rules.

import { BLACK, WHITE, EMPTY } from './board.js';

// Groups whose stones the AI thinks are dead, from an ownership map (+1 = white, -1 = black, per point).
export function estimateDeadStones(board, whiteOwnership, threshold = 0.25) {
  const dead = new Set();
  const seen = new Set();
  const S = board.size;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const loc = board.loc(x, y);
      const c = board.colors[loc];
      if (c !== BLACK && c !== WHITE) continue;
      const head = board.chainHead[loc];
      if (seen.has(head)) continue;
      seen.add(head);
      const stones = board.chainStones(loc);
      let sum = 0;
      for (const s of stones) sum += whiteOwnership[board.y(s) * S + board.x(s)];
      const avg = sum / stones.length;
      const ownForColor = c === WHITE ? avg : -avg;
      if (ownForColor < -threshold) for (const s of stones) dead.add(s);
    }
  return dead;
}

// Toggles the life status of the chain at loc (and adjacent same-color chains connected through empty points
// is not attempted: each chain is toggled on its own, which is predictable for users).
export function toggleDead(board, dead, loc) {
  const c = board.colors[loc];
  if (c !== BLACK && c !== WHITE) return dead;
  const next = new Set(dead);
  const stones = board.chainStones(loc);
  const isDead = next.has(loc);
  for (const s of stones) {
    if (isDead) next.delete(s);
    else next.add(s);
  }
  return next;
}

// Returns a full score breakdown.
// opts: { rules, komi, prisoners: {[BLACK]: n, [WHITE]: n}, whiteHandicapBonus }
export function scoreGame(board, dead, opts) {
  const S = board.size;
  const owner = new Int8Array(S * S); // 1 black, 2 white, 0 none (for empty or dead points)
  const colorAt = (x, y) => {
    const loc = board.loc(x, y);
    const c = board.colors[loc];
    if ((c === BLACK || c === WHITE) && dead.has(loc)) return EMPTY;
    return c;
  };
  const visited = new Uint8Array(S * S);
  const territory = { [BLACK]: 0, [WHITE]: 0 };
  const deadCount = { [BLACK]: 0, [WHITE]: 0 }; // dead stones of each color
  const alive = { [BLACK]: 0, [WHITE]: 0 };
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const loc = board.loc(x, y);
      const c = board.colors[loc];
      if (c === BLACK || c === WHITE) {
        if (dead.has(loc)) deadCount[c]++;
        else alive[c]++;
      }
    }
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      if (visited[y * S + x] || colorAt(x, y) !== EMPTY) continue;
      const region = [];
      let touchesB = false, touchesW = false;
      const stack = [[x, y]];
      visited[y * S + x] = 1;
      while (stack.length) {
        const [cx, cy] = stack.pop();
        region.push(cy * S + cx);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
          const nc = colorAt(nx, ny);
          if (nc === EMPTY) {
            if (!visited[ny * S + nx]) {
              visited[ny * S + nx] = 1;
              stack.push([nx, ny]);
            }
          } else if (nc === BLACK) touchesB = true;
          else if (nc === WHITE) touchesW = true;
        }
      }
      let o = 0;
      if (touchesB && !touchesW) o = BLACK;
      else if (touchesW && !touchesB) o = WHITE;
      if (o) {
        // Points under dead stones are inside the region, so they count as territory too.
        for (const p of region) owner[p] = o;
        territory[o] += region.length;
      }
    }
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const c = colorAt(x, y);
      if (c === BLACK || c === WHITE) owner[y * S + x] = c;
    }

  const komi = opts.komi;
  const bonus = opts.whiteHandicapBonus ?? 0;
  let black, white;
  if (opts.rules.scoring === 'territory') {
    // Territory + prisoners (captures during the game + dead stones removed at the end)
    const capB = (opts.prisoners?.[BLACK] ?? 0) + deadCount[WHITE];
    const capW = (opts.prisoners?.[WHITE] ?? 0) + deadCount[BLACK];
    black = { territory: territory[BLACK], prisoners: capB, total: territory[BLACK] + capB };
    white = { territory: territory[WHITE], prisoners: capW, komi, total: territory[WHITE] + capW + komi };
  } else {
    black = { territory: territory[BLACK], stones: alive[BLACK], total: territory[BLACK] + alive[BLACK] };
    white = {
      territory: territory[WHITE], stones: alive[WHITE], komi, handicapBonus: bonus,
      total: territory[WHITE] + alive[WHITE] + komi + bonus,
    };
  }
  const diff = white.total - black.total; // white minus black
  const winner = diff > 0 ? WHITE : diff < 0 ? BLACK : 0;
  return { black, white, diff, winner, owner, deadCount };
}

export function resultString(winner, diff, reason) {
  if (reason === 'resign') return `${winner === BLACK ? 'B' : 'W'}+R`;
  if (reason === 'time') return `${winner === BLACK ? 'B' : 'W'}+T`;
  if (!winner) return '0';
  return `${winner === BLACK ? 'B' : 'W'}+${Math.abs(diff)}`;
}
