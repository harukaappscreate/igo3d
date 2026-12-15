// Game record: main line of moves, navigation, legality, end of game.

import { Board, BLACK, WHITE, EMPTY, PASS_LOC, opp } from './board.js';
import { getRules, handicapPoints } from './rules.js';

export class Game {
  // opts: { size, rules, komi, handicap, players: { [BLACK]: {...}, [WHITE]: {...} }, setup?: [{color,x,y}] }
  constructor(opts) {
    this.size = opts.size;
    this.rulesId = opts.rules;
    this.rules = getRules(opts.rules);
    this.komi = opts.komi;
    this.handicap = opts.handicap ?? 0;
    this.players = opts.players ?? {};
    this.meta = { blackName: opts.blackName ?? '', whiteName: opts.whiteName ?? '', date: new Date().toISOString().slice(0, 10) };
    const board = new Board(this.size);
    this.setup = opts.setup ? opts.setup.slice() : [];
    if (!opts.setup && this.handicap >= 2) {
      for (const [x, y] of handicapPoints(this.size, this.handicap)) this.setup.push({ color: BLACK, x, y });
    }
    for (const s of this.setup) board.setStone(board.loc(s.x, s.y), s.color);
    const firstPlayer = opts.firstPlayer ?? (this.handicap >= 2 ? WHITE : BLACK);
    // nodes[0] is the root (setup). nodes[i] (i >= 1) holds move i.
    this.nodes = [{ move: null, board, toPlay: firstPlayer, captured: [], info: null }];
    this.index = 0;
    this.result = null; // { winner, reason: 'resign'|'score'|'time', score?, text }
  }

  get current() {
    return this.nodes[this.index];
  }
  get board() {
    return this.current.board;
  }
  get toPlay() {
    return this.current.toPlay;
  }
  get moveNumber() {
    return this.index;
  }
  get lastMove() {
    return this.current.move;
  }
  get isAtEnd() {
    return this.index === this.nodes.length - 1;
  }

  // Captured stone counts (number of stones each color has captured = prisoners held).
  prisoners(index = this.index) {
    const b = this.nodes[index].board;
    return { [BLACK]: b.numWhiteCaptures, [WHITE]: b.numBlackCaptures };
  }

  isLegal(x, y, color = this.toPlay) {
    const b = this.board;
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return false;
    return b.isLegal(b.loc(x, y), color, this.rules.multiStoneSuicideLegal);
  }

  // Plays at (x, y) or passes (x === null). Truncates any moves after the current position.
  play(x, y) {
    const color = this.toPlay;
    const prev = this.board;
    const isPass = x === null || x === undefined;
    const loc = isPass ? PASS_LOC : prev.loc(x, y);
    if (!isPass && !prev.isLegal(loc, color, this.rules.multiStoneSuicideLegal)) return { ok: false };
    const board = prev.clone();
    board.playMoveAssumeLegal(loc, color);
    const captured = [];
    if (!isPass) {
      for (let yy = 0; yy < this.size; yy++)
        for (let xx = 0; xx < this.size; xx++) {
          const l = board.loc(xx, yy);
          if (prev.colors[l] !== EMPTY && board.colors[l] === EMPTY) captured.push({ x: xx, y: yy, color: prev.colors[l] });
        }
    }
    this.nodes.length = this.index + 1;
    this.result = null;
    const move = isPass ? { color, pass: true } : { color, x, y };
    this.nodes.push({ move, board, toPlay: opp(color), captured, info: null });
    this.index++;
    return { ok: true, move, captured };
  }

  pass() {
    return this.play(null);
  }

  consecutivePasses(index = this.index) {
    let n = 0;
    for (let i = index; i >= 1 && this.nodes[i].move?.pass; i--) n++;
    return n;
  }

  // Both players passed in a row: the game is over and should be scored.
  get endedByPasses() {
    return this.consecutivePasses() >= 2;
  }

  undo(n = 1) {
    if (this.index === 0) return false;
    this.index = Math.max(0, this.index - n);
    this.nodes.length = this.index + 1;
    this.result = null;
    return true;
  }

  goTo(index) {
    this.index = Math.max(0, Math.min(this.nodes.length - 1, index));
  }

  resign(color) {
    this.result = { winner: opp(color), reason: 'resign' };
  }

  // Specification of the position at `index`, for the AI worker.
  toSpec(index = this.index) {
    const moves = [];
    for (let i = 1; i <= index; i++) moves.push(this.nodes[i].move);
    return {
      size: this.size,
      rules: this.rulesId,
      komi: this.komi,
      setup: this.setup,
      moves,
      handicapStones: this.handicap,
      firstPlayer: this.nodes[0].toPlay,
    };
  }

  // Moves of the main line, for SGF export.
  mainLine() {
    return this.nodes.slice(1).map((n) => n.move);
  }
}

export { BLACK, WHITE };
