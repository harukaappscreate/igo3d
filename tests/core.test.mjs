import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Board, BLACK, WHITE, EMPTY } from '../src/core/board.js';
import { Game } from '../src/core/game.js';
import { scoreGame, estimateDeadStones } from '../src/core/scoring.js';
import { toSGF, parseSGF } from '../src/core/sgf.js';
import { handicapPoints } from '../src/core/rules.js';
import { SearchState } from '../src/ai/katago/state.js';
import { fillFeatures, NUM_SPATIAL, NUM_GLOBAL } from '../src/ai/katago/features.js';

const play = (g, coords) => {
  for (const c of coords) {
    const r = c === 'pass' ? g.pass() : g.play(c[0], c[1]);
    assert.ok(r.ok, `move ${c} should be legal`);
  }
};

test('single stone capture and prisoner count', () => {
  const g = new Game({ size: 9, rules: 'japanese', komi: 6.5 });
  play(g, [[1, 0], [0, 0], [0, 1]]);
  assert.equal(g.board.colors[g.board.loc(0, 0)], EMPTY);
  assert.equal(g.prisoners()[BLACK], 1);
  assert.equal(g.lastMove.color, BLACK);
});

test('simple ko is forbidden for one move', () => {
  const g = new Game({ size: 9, rules: 'japanese', komi: 6.5 });
  // Black: (1,0) (0,1) (2,1) (1,2); White: (2,0) (3,1) (2,2); then white captures at (1,1)?
  play(g, [[1, 0], [2, 0], [0, 1], [3, 1], [1, 2], [2, 2], [8, 8], [1, 1], [2, 1]]);
  // Black (2,1) captured white (1,1): white may not retake immediately at (1,1).
  assert.equal(g.board.colors[g.board.loc(1, 1)], EMPTY);
  assert.equal(g.isLegal(1, 1), false);
  play(g, [[8, 0], [8, 1]]);
  assert.equal(g.isLegal(1, 1), true);
});

test('suicide is illegal', () => {
  const g = new Game({ size: 9, rules: 'chinese', komi: 7.5 });
  play(g, [[1, 0], [8, 8], [0, 1], [8, 7]]);
  assert.equal(g.isLegal(0, 0, BLACK), true); // filling your own eye is legal
  assert.equal(g.isLegal(0, 0, WHITE), false); // playing into the opponent's eye without capturing is suicide
});

test('handicap placement and white first', () => {
  const g = new Game({ size: 19, rules: 'japanese', komi: 0.5, handicap: 4 });
  assert.equal(g.toPlay, WHITE);
  assert.equal(g.setup.length, 4);
  assert.deepEqual(handicapPoints(9, 9).length, 9);
});

test('undo and navigation', () => {
  const g = new Game({ size: 9, rules: 'japanese', komi: 6.5 });
  play(g, [[4, 4], [3, 3], [5, 5]]);
  g.undo(1);
  assert.equal(g.moveNumber, 2);
  assert.equal(g.toPlay, BLACK);
  g.goTo(0);
  assert.equal(g.board.colors[g.board.loc(4, 4)], EMPTY);
});

test('two passes end the game', () => {
  const g = new Game({ size: 9, rules: 'japanese', komi: 6.5 });
  play(g, [[4, 4], 'pass', 'pass']);
  assert.equal(g.endedByPasses, true);
});

test('Japanese and Chinese scoring on a split board', () => {
  // Black wall on column 3, white wall on column 5 of a 9x9 board.
  const b = new Board(9);
  for (let y = 0; y < 9; y++) {
    b.setStone(b.loc(3, y), BLACK);
    b.setStone(b.loc(5, y), WHITE);
  }
  const jp = scoreGame(b, new Set(), { rules: { scoring: 'territory' }, komi: 6.5, prisoners: { [BLACK]: 0, [WHITE]: 0 } });
  assert.equal(jp.black.territory, 27);
  assert.equal(jp.white.territory, 27);
  assert.equal(jp.diff, 6.5);
  const cn = scoreGame(b, new Set(), { rules: { scoring: 'area' }, komi: 7.5 });
  assert.equal(cn.black.total, 36);
  assert.equal(cn.white.total, 36 + 7.5);
});

test('dead stones count as prisoners and territory', () => {
  const b = new Board(9);
  for (let y = 0; y < 9; y++) b.setStone(b.loc(4, y), BLACK);
  b.setStone(b.loc(1, 1), WHITE); // lone white stone inside black's area
  const own = new Float32Array(81).fill(-1);
  for (let y = 0; y < 9; y++) for (let x = 5; x < 9; x++) own[y * 9 + x] = -1;
  const dead = estimateDeadStones(b, own);
  assert.ok(dead.has(b.loc(1, 1)));
  const s = scoreGame(b, dead, { rules: { scoring: 'territory' }, komi: 0, prisoners: { [BLACK]: 0, [WHITE]: 0 } });
  assert.equal(s.black.territory, 72);
  assert.equal(s.black.prisoners, 1);
});

test('SGF round trip', () => {
  const g = new Game({ size: 13, rules: 'chinese', komi: 0.5, handicap: 2 });
  play(g, [[3, 3], [9, 9], 'pass']);
  const text = toSGF(g, { resultText: 'W+R' });
  const p = parseSGF(text);
  assert.equal(p.size, 13);
  assert.equal(p.rules, 'chinese');
  assert.equal(p.handicap, 2);
  assert.equal(p.setup.length, 2);
  assert.equal(p.moves.length, 3);
  assert.equal(p.moves[2].pass, true);
  assert.equal(p.result, 'W+R');
});

test('SGF with variations reads the main line', () => {
  const p = parseSGF('(;SZ[9]KM[7];B[ee];W[cc](;B[gg];W[gc])(;B[cg]))');
  assert.deepEqual(p.moves.map((m) => [m.x, m.y]), [[4, 4], [2, 2], [6, 6], [6, 2]]);
});

test('ladder feature detects a working ladder', () => {
  // White stone at (2,2) in atari-able shape with black stones around: classic ladder towards bottom-right.
  const st = SearchState.fromSpec({
    size: 9, rules: 'japanese', komi: 6.5,
    setup: [
      { color: WHITE, x: 2, y: 2 },
      { color: BLACK, x: 1, y: 2 }, { color: BLACK, x: 2, y: 1 }, { color: BLACK, x: 3, y: 3 },
    ],
    moves: [],
  });
  const sp = new Float32Array(NUM_SPATIAL * 81), gl = new Float32Array(NUM_GLOBAL);
  fillFeatures(st, sp, gl, {});
  // The white stone has 2 liberties and can be laddered: feature 14 set on it.
  assert.equal(sp[14 * 81 + 2 * 9 + 2], 1);
});
