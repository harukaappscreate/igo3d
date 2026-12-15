// Lightweight game state for search and neural-net featurization.
// Tracks exactly what KataGo's BoardHistory needs for input features in the normal (non-encore) phase:
// recent moves, the two previous boards, consecutive passes and the "spight-like" pass history.

import { Board, BLACK, WHITE, PASS_LOC, opp } from '../../core/board.js';
import { getRules } from '../../core/rules.js';

export class SearchState {
  constructor() {}

  // spec: { size, rules, komi, setup: [{color, x, y}], moves: [{color, x, y} | {color, pass: true}], handicapStones }
  static fromSpec(spec) {
    const s = new SearchState();
    s.size = spec.size;
    s.rules = getRules(spec.rules);
    s.komi = spec.komi;
    const b = new Board(spec.size);
    let numBlackSetup = 0;
    let numWhiteSetup = 0;
    for (const st of spec.setup || []) {
      b.setStone(b.loc(st.x, st.y), st.color);
      if (st.color === BLACK) numBlackSetup++;
      else numWhiteSetup++;
    }
    // KataGo "chills" territory scoring by 1 point per stone played, so that the neural net sees a komi
    // with consistent parity. This starts from the stones already on the board.
    s.whiteBonusScore = s.rules.scoring === 'territory' ? numBlackSetup - numWhiteSetup : 0;
    s.board = b;
    // KataGo counts handicap stones as black stones on the initial board when white moves first.
    const handicap = spec.handicapStones ?? 0;
    s.whiteHandicapBonus = s.rules.whiteHandicapBonus === 'n' ? (handicap >= 2 ? handicap : 0) : 0;
    s.initialBoard = b.clone();
    s.pla = spec.firstPlayer ?? (numBlackSetup > 0 && handicap >= 2 ? WHITE : BLACK);
    s.moves = []; // [{pla, loc}]
    s.prev1 = null; // board before the last move
    s.prev2 = null; // board two moves ago
    s.consecutivePasses = 0;
    s.passHashesB = [];
    s.passHashesW = [];
    for (const m of spec.moves || []) {
      if (m.color !== s.pla) s.pla = m.color; // tolerate non-alternating records
      const loc = m.pass ? PASS_LOC : b.loc(m.x, m.y);
      s.play(loc);
    }
    return s;
  }

  clone() {
    const s = Object.create(SearchState.prototype);
    s.size = this.size;
    s.rules = this.rules;
    s.komi = this.komi;
    s.whiteHandicapBonus = this.whiteHandicapBonus;
    s.whiteBonusScore = this.whiteBonusScore;
    s.initialBoard = this.initialBoard;
    s.board = this.board.clone();
    s.pla = this.pla;
    s.moves = this.moves.slice(-6);
    s.numTurns = this.numTurns;
    s.prev1 = this.prev1;
    s.prev2 = this.prev2;
    s.consecutivePasses = this.consecutivePasses;
    s.passHashesB = this.passHashesB.slice();
    s.passHashesW = this.passHashesW.slice();
    return s;
  }

  get numTurns() {
    return this._numTurns ?? 0;
  }
  set numTurns(v) {
    this._numTurns = v;
  }

  koHash(pla) {
    const b = this.board;
    return `${b.hash0}:${b.hash1}:${b.koLoc}:${pla}`;
  }

  isLegal(loc) {
    return this.board.isLegal(loc, this.pla, this.rules.multiStoneSuicideLegal);
  }

  // Plays loc for the side to move (assumed legal).
  play(loc) {
    const pla = this.pla;
    const before = this.board.clone();
    if (loc === PASS_LOC) {
      const h = this.koHash(pla);
      this.consecutivePasses++;
      if (pla === BLACK) this.passHashesB.push(h);
      else this.passHashesW.push(h);
    } else {
      this.consecutivePasses = 0;
      if (this.rules.scoring === 'territory') this.whiteBonusScore += pla === BLACK ? 1 : -1;
    }
    this.board.playMoveAssumeLegal(loc, pla);
    this.prev2 = this.prev1;
    this.prev1 = before;
    this.moves.push({ pla, loc });
    if (this.moves.length > 8) this.moves.splice(0, this.moves.length - 8);
    this.numTurns = this.numTurns + 1;
    this.pla = opp(pla);
  }

  recentBoard(n) {
    if (n === 1) return this.prev1 ?? this.initialBoard;
    return this.prev2 ?? this.prev1 ?? this.initialBoard;
  }

  // ---- KataGo BoardHistory equivalents (normal phase, simple ko) ----
  wouldBeSpightlikeEndingPass(pla) {
    const h = this.koHash(pla);
    return pla === BLACK ? this.passHashesB.includes(h) : this.passHashesW.includes(h);
  }
  passWouldEndPhase() {
    return this.consecutivePasses + 1 >= 2 || this.wouldBeSpightlikeEndingPass(this.pla);
  }
  passWouldEndGame() {
    return this.passWouldEndPhase() && this.rules.scoring === 'area';
  }
  shouldSuppressEndGameFromFriendlyPass() {
    return (
      this.rules.friendlyPassOk && this.rules.scoring === 'area' && this.consecutivePasses + 1 === 2 &&
      !this.wouldBeSpightlikeEndingPass(this.pla)
    );
  }
  // Whether the game has ended by passes (used as a terminal condition in search).
  isGameOverByPasses() {
    return this.consecutivePasses >= 2;
  }

  selfKomi(pla) {
    const whiteKomi = this.komi + this.whiteHandicapBonus + this.whiteBonusScore;
    return pla === WHITE ? whiteKomi : -whiteKomi;
  }
}
