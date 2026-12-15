// Go board with incremental chain tracking.
//
// The data layout and algorithms (chains as circular linked lists, liberty counting, simple ko,
// ladder search, pass-alive area) are a JavaScript port of KataGo's cpp/game/board.cpp
// (Copyright David J Wu "lightvector" and contributors, MIT License, see LICENSES/KataGo-LICENSE.txt),
// so that neural-net input features match KataGo exactly.
//
// Locations: loc = (x + 1) + (y + 1) * (size + 1). 0 = NULL_LOC, 1 = PASS_LOC.

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;
export const WALL = 3;
export const NULL_LOC = 0;
export const PASS_LOC = 1;

export const opp = (p) => 3 - p;

// Deterministic 32-bit Zobrist values (two words per entry).
function makeZobrist(n) {
  let s = 0x9e3779b9;
  const next = () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s >>> 0;
  };
  const a = new Uint32Array(n * 3 * 2);
  for (let i = 0; i < a.length; i++) a[i] = next();
  return a;
}
const MAX_ARR = 20 * 21 + 1;
const ZOB = makeZobrist(MAX_ARR);

export class Board {
  constructor(size) {
    this.size = size;
    this.stride = size + 1;
    this.arrSize = (size + 1) * (size + 2) + 1;
    const n = this.arrSize;
    this.colors = new Uint8Array(n).fill(WALL);
    this.chainHead = new Int16Array(n);
    this.nextInChain = new Int16Array(n);
    this.chainLocs = new Int16Array(n);
    this.chainLibs = new Int16Array(n);
    this.koLoc = NULL_LOC;
    this.numBlackCaptures = 0; // black stones that have been captured
    this.numWhiteCaptures = 0;
    this.hash0 = 0;
    this.hash1 = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) this.colors[this.loc(x, y)] = EMPTY;
    const st = this.stride;
    this.adj = [-st, -1, 1, st];
  }

  clone() {
    const b = Object.create(Board.prototype);
    b.size = this.size;
    b.stride = this.stride;
    b.arrSize = this.arrSize;
    b.colors = this.colors.slice();
    b.chainHead = this.chainHead.slice();
    b.nextInChain = this.nextInChain.slice();
    b.chainLocs = this.chainLocs.slice();
    b.chainLibs = this.chainLibs.slice();
    b.koLoc = this.koLoc;
    b.numBlackCaptures = this.numBlackCaptures;
    b.numWhiteCaptures = this.numWhiteCaptures;
    b.hash0 = this.hash0;
    b.hash1 = this.hash1;
    b.adj = this.adj;
    return b;
  }

  loc(x, y) {
    return x + 1 + (y + 1) * this.stride;
  }
  x(loc) {
    return (loc % this.stride) - 1;
  }
  y(loc) {
    return Math.floor(loc / this.stride) - 1;
  }
  isOnBoard(loc) {
    return loc > 1 && loc < this.arrSize && this.colors[loc] !== WALL;
  }

  _hashStone(loc, color) {
    const i = (loc * 3 + color) * 2;
    this.hash0 ^= ZOB[i];
    this.hash1 ^= ZOB[i + 1];
  }

  getNumLiberties(loc) {
    return this.chainLibs[this.chainHead[loc]];
  }
  getChainSize(loc) {
    return this.chainLocs[this.chainHead[loc]];
  }
  getNumImmediateLiberties(loc) {
    const c = this.colors, a = this.adj;
    return (c[loc + a[0]] === EMPTY) + (c[loc + a[1]] === EMPTY) + (c[loc + a[2]] === EMPTY) + (c[loc + a[3]] === EMPTY);
  }

  isIllegalSuicide(loc, pla, multiStoneSuicideLegal) {
    const o = opp(pla);
    for (let i = 0; i < 4; i++) {
      const adj = loc + this.adj[i];
      const c = this.colors[adj];
      if (c === EMPTY) return false;
      if (c === pla) {
        if (multiStoneSuicideLegal || this.getNumLiberties(adj) > 1) return false;
      } else if (c === o) {
        if (this.getNumLiberties(adj) === 1) return false;
      }
    }
    return true;
  }

  isLegal(loc, pla, multiStoneSuicideLegal = false) {
    if (loc === PASS_LOC) return true;
    return (
      loc > 1 && loc < this.arrSize && this.colors[loc] === EMPTY && loc !== this.koLoc &&
      !this.isIllegalSuicide(loc, pla, multiStoneSuicideLegal)
    );
  }

  isLegalIgnoringKo(loc, pla, multiStoneSuicideLegal = false) {
    if (loc === PASS_LOC) return true;
    return loc > 1 && loc < this.arrSize && this.colors[loc] === EMPTY && !this.isIllegalSuicide(loc, pla, multiStoneSuicideLegal);
  }

  isLibertyOf(loc, head) {
    const c = this.colors, h = this.chainHead, hc = c[head];
    for (let i = 0; i < 4; i++) {
      const adj = loc + this.adj[i];
      if (c[adj] === hc && h[adj] === head) return true;
    }
    return false;
  }

  _mergeChains(loc1, loc2) {
    let head1 = this.chainHead[loc1];
    let head2 = this.chainHead[loc2];
    if (this.chainLocs[head1] < this.chainLocs[head2]) {
      const t = head1; head1 = head2; head2 = t;
    }
    this.chainLocs[head1] += this.chainLocs[head2];
    let numNewLibs = 0;
    let loc = head2;
    for (;;) {
      for (let i = 0; i < 4; i++) {
        const adj = loc + this.adj[i];
        if (this.colors[adj] === EMPTY && !this.isLibertyOf(adj, head1)) numNewLibs++;
      }
      this.chainHead[loc] = head1;
      if (this.nextInChain[loc] !== head2) loc = this.nextInChain[loc];
      else break;
    }
    this.chainLibs[head1] += numNewLibs;
    this.nextInChain[loc] = this.nextInChain[head1];
    this.nextInChain[head1] = head2;
  }

  _changeSurroundingLiberties(loc, pla, delta) {
    const c = this.colors, h = this.chainHead, a = this.adj;
    const a0 = loc + a[0], a1 = loc + a[1], a2 = loc + a[2], a3 = loc + a[3];
    if (c[a0] === pla) this.chainLibs[h[a0]] += delta;
    if (c[a1] === pla && !(c[a0] === pla && h[a0] === h[a1])) this.chainLibs[h[a1]] += delta;
    if (c[a2] === pla && !(c[a0] === pla && h[a0] === h[a2]) && !(c[a1] === pla && h[a1] === h[a2]))
      this.chainLibs[h[a2]] += delta;
    if (
      c[a3] === pla && !(c[a0] === pla && h[a0] === h[a3]) && !(c[a1] === pla && h[a1] === h[a3]) &&
      !(c[a2] === pla && h[a2] === h[a3])
    )
      this.chainLibs[h[a3]] += delta;
  }

  _removeChain(loc) {
    let n = 0;
    const o = opp(this.colors[loc]);
    let cur = loc;
    do {
      this._hashStone(cur, this.colors[cur]);
      this.colors[cur] = EMPTY;
      n++;
      this._changeSurroundingLiberties(cur, o, 1);
      cur = this.nextInChain[cur];
    } while (cur !== loc);
    return n;
  }

  // Plays a move assumed legal. Returns the number of opponent stones captured.
  playMoveAssumeLegal(loc, pla) {
    if (loc === PASS_LOC) {
      this.koLoc = NULL_LOC;
      return 0;
    }
    const o = opp(pla);
    this.colors[loc] = pla;
    this._hashStone(loc, pla);
    this.chainLocs[loc] = 1;
    this.chainLibs[loc] = this.getNumImmediateLiberties(loc);
    this.chainHead[loc] = loc;
    this.nextInChain[loc] = loc;
    let numCaptured = 0;
    let possibleKo = NULL_LOC;
    const oppHeads = [];
    for (let i = 0; i < 4; i++) {
      const adj = loc + this.adj[i];
      const c = this.colors[adj];
      if (c === pla) {
        if (this.chainHead[adj] === this.chainHead[loc]) continue;
        this.chainLibs[this.chainHead[adj]]--;
        this._mergeChains(adj, loc);
      } else if (c === o) {
        const head = this.chainHead[adj];
        if (oppHeads.includes(head)) continue;
        this.chainLibs[head]--;
        oppHeads.push(head);
        if (this.getNumLiberties(adj) === 0) {
          numCaptured += this._removeChain(adj);
          possibleKo = adj;
        }
      }
    }
    const head = this.chainHead[loc];
    if (numCaptured === 1 && this.chainLocs[head] === 1 && this.chainLibs[head] === 1) this.koLoc = possibleKo;
    else this.koLoc = NULL_LOC;
    if (pla === BLACK) this.numWhiteCaptures += numCaptured;
    else this.numBlackCaptures += numCaptured;
    if (this.getNumLiberties(loc) === 0) {
      const n = this.chainLocs[this.chainHead[loc]];
      this._removeChain(loc);
      if (pla === BLACK) this.numBlackCaptures += n;
      else this.numWhiteCaptures += n;
    }
    return numCaptured;
  }

  // Places a stone without capture/ko logic (setup stones). Returns false if it would have no liberties.
  setStone(loc, color) {
    if (this.colors[loc] === color) return true;
    if (this.colors[loc] !== EMPTY) return false;
    this.playMoveAssumeLegal(loc, color);
    this.koLoc = NULL_LOC;
    return this.colors[loc] === color;
  }

  chainStones(loc) {
    const out = [];
    let cur = loc;
    do {
      out.push(cur);
      cur = this.nextInChain[cur];
    } while (cur !== loc);
    return out;
  }

  // ---- helpers used by the ladder search ----
  findLiberties(loc, buf, bufStart, bufIdx) {
    let numFound = 0;
    let cur = loc;
    do {
      for (let i = 0; i < 4; i++) {
        const lib = cur + this.adj[i];
        if (this.colors[lib] === EMPTY) {
          let dup = false;
          for (let j = bufStart; j < bufIdx + numFound; j++) if (buf[j] === lib) { dup = true; break; }
          if (!dup) {
            buf[bufIdx + numFound] = lib;
            numFound++;
          }
        }
      }
      cur = this.nextInChain[cur];
    } while (cur !== loc);
    return numFound;
  }

  findLibertyGainingCaptures(loc, buf, bufStart, bufIdx) {
    const o = opp(this.colors[loc]);
    const checked = [];
    let numFound = 0;
    let cur = loc;
    do {
      for (let i = 0; i < 4; i++) {
        const adj = cur + this.adj[i];
        if (this.colors[adj] === o) {
          const head = this.chainHead[adj];
          if (this.chainLibs[head] === 1 && !checked.includes(head)) {
            numFound += this.findLiberties(adj, buf, bufStart, bufIdx + numFound);
            checked.push(head);
          }
        }
      }
      cur = this.nextInChain[cur];
    } while (cur !== loc);
    return numFound;
  }

  hasLibertyGainingCaptures(loc) {
    const o = opp(this.colors[loc]);
    let cur = loc;
    do {
      for (let i = 0; i < 4; i++) {
        const adj = cur + this.adj[i];
        if (this.colors[adj] === o && this.chainLibs[this.chainHead[adj]] === 1) return true;
      }
      cur = this.nextInChain[cur];
    } while (cur !== loc);
    return false;
  }

  getBoundNumLibertiesAfterPlay(loc, pla) {
    const o = opp(pla);
    let numImmediate = 0, numCaps = 0, potentialFromCaps = 0, numConn = 0, maxConn = 0;
    for (let i = 0; i < 4; i++) {
      const adj = loc + this.adj[i];
      const c = this.colors[adj];
      if (c === EMPTY) numImmediate++;
      else if (c === o) {
        const head = this.chainHead[adj];
        if (this.chainLibs[head] === 1) {
          numCaps++;
          potentialFromCaps += this.chainLocs[head];
        }
      } else if (c === pla) {
        const connLibs = this.chainLibs[this.chainHead[adj]] - 1;
        numConn += connLibs;
        if (connLibs > maxConn) maxConn = connLibs;
      }
    }
    return {
      lower: numCaps + (maxConn > numImmediate ? maxConn : numImmediate),
      upper: numImmediate + potentialFromCaps + numConn,
    };
  }

  getNumLibertiesAfterPlay(loc, pla, max) {
    const o = opp(pla);
    const libs = [];
    const capHeads = [];
    for (let i = 0; i < 4; i++) {
      const adj = loc + this.adj[i];
      const c = this.colors[adj];
      if (c === EMPTY) {
        libs.push(adj);
        if (libs.length >= max) return max;
      } else if (c === o && this.getNumLiberties(adj) === 1) {
        libs.push(adj);
        if (libs.length >= max) return max;
        const head = this.chainHead[adj];
        if (!capHeads.includes(head)) capHeads.push(head);
      }
    }
    const wouldBeEmpty = (lc) => {
      const c = this.colors[lc];
      if (c === EMPTY) return true;
      if (c === o) return capHeads.includes(this.chainHead[lc]);
      return false;
    };
    const connHeads = [];
    for (let i = 0; i < 4; i++) {
      const adj = loc + this.adj[i];
      if (this.colors[adj] !== pla) continue;
      const head = this.chainHead[adj];
      if (connHeads.includes(head)) continue;
      connHeads.push(head);
      let cur = adj;
      do {
        for (let k = 0; k < 4; k++) {
          const p = cur + this.adj[k];
          if (p !== loc && wouldBeEmpty(p) && !libs.includes(p)) {
            libs.push(p);
            if (libs.length >= max) return max;
          }
        }
        cur = this.nextInChain[cur];
      } while (cur !== adj);
    }
    return libs.length;
  }

  wouldBeKoCapture(loc, pla) {
    if (this.colors[loc] !== EMPTY) return false;
    const o = opp(pla);
    let capturable = NULL_LOC;
    for (let i = 0; i < 4; i++) {
      const adj = loc + this.adj[i];
      const c = this.colors[adj];
      if (c !== WALL && c !== o) return false;
      if (c === o && this.getNumLiberties(adj) === 1) {
        if (capturable !== NULL_LOC) return false;
        capturable = adj;
      }
    }
    if (capturable === NULL_LOC) return false;
    return this.chainLocs[this.chainHead[capturable]] === 1;
  }

  countHeuristicConnectionLibertiesX2(loc, pla) {
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const adj = loc + this.adj[i];
      if (this.colors[adj] === pla) {
        const libs = this.chainLibs[this.chainHead[adj]];
        if (libs > 1) n += libs * 2 - 3;
      }
    }
    return n;
  }

  isAdjacent(a, b) {
    const d = Math.abs(a - b);
    return d === 1 || d === this.stride;
  }

  isAdjacentToPla(loc, pla) {
    for (let i = 0; i < 4; i++) if (this.colors[loc + this.adj[i]] === pla) return true;
    return false;
  }

  isAdjacentToPlaHead(pla, loc, plaHead) {
    for (let i = 0; i < 4; i++) {
      const adj = loc + this.adj[i];
      if (this.colors[adj] === pla && this.chainHead[adj] === plaHead) return true;
    }
    return false;
  }

  // ---- ladders (port of Board::searchIsLadderCaptured / ...AttackerFirst2Libs) ----

  // Returns true if the chain at loc (2 liberties) can be ladder captured with the attacker moving first.
  // Fills workingMoves with the attacker moves that work.
  searchIsLadderCapturedAttackerFirst2Libs(loc, workingMoves) {
    if (this.colors[loc] !== BLACK && this.colors[loc] !== WHITE) return false;
    if (this.chainLibs[this.chainHead[loc]] !== 2) return false;
    const pla = this.colors[loc];
    const o = opp(pla);
    const buf = [];
    this.findLiberties(loc, buf, 0, 0);
    const move0 = buf[0], move1 = buf[1];
    let w0 = false, w1 = false;
    if (this.isLegal(move0, o, false)) {
      const b = this.clone();
      b.playMoveAssumeLegal(move0, o);
      w0 = b.searchIsLadderCaptured(loc, true);
    }
    if (this.isLegal(move1, o, false)) {
      const b = this.clone();
      b.playMoveAssumeLegal(move1, o);
      w1 = b.searchIsLadderCaptured(loc, true);
    }
    workingMoves.length = 0;
    if (w0) workingMoves.push(move0);
    if (w1) workingMoves.push(move1);
    return w0 || w1;
  }

  // Iterative ladder search, as in KataGo. Uses a stack of board copies instead of move undo.
  searchIsLadderCaptured(loc, defenderFirst) {
    if (this.colors[loc] !== BLACK && this.colors[loc] !== WHITE) return false;
    const libs0 = this.chainLibs[this.chainHead[loc]];
    if (libs0 > 2 || (defenderFirst && libs0 > 1)) return false;
    const pla = this.colors[loc];
    const o = opp(pla);

    const root = this.clone();
    if (defenderFirst) root.koLoc = NULL_LOC;

    const stackSize = Math.floor((this.size * this.size * 3) / 2) + 1;
    const boards = [root];
    const moveListStarts = [0];
    const moveListLens = [0];
    const moveListCur = [-1];
    const buf = [];
    let stackIdx = 0;
    let searchNodeCount = 0;
    const BUDGET = 25000;
    let returnValue = false;
    let returnedFromDeeper = false;

    for (;;) {
      if (stackIdx <= -1) return returnValue;
      if (searchNodeCount >= BUDGET) return false;
      if (stackIdx >= stackSize - 1) {
        returnValue = false; returnedFromDeeper = true; stackIdx--; continue;
      }
      const b = boards[stackIdx];
      const isDefender = (defenderFirst && stackIdx % 2 === 0) || (!defenderFirst && stackIdx % 2 === 1);

      if (moveListCur[stackIdx] === -1) {
        const libs = b.chainLibs[b.chainHead[loc]];
        if (!isDefender && libs <= 1) { returnValue = true; returnedFromDeeper = true; stackIdx--; continue; }
        if (!isDefender && libs >= 3) { returnValue = false; returnedFromDeeper = true; stackIdx--; continue; }
        if (isDefender && libs >= 2) { returnValue = false; returnedFromDeeper = true; stackIdx--; continue; }
        if (isDefender && b.koLoc !== NULL_LOC) { returnValue = false; returnedFromDeeper = true; stackIdx--; continue; }

        const start = moveListStarts[stackIdx];
        let len = 0;
        if (isDefender) {
          len = b.findLibertyGainingCaptures(loc, buf, start, start);
          const numLibsAdded = b.findLiberties(loc, buf, start, start + len);
          len += numLibsAdded;
          let lone;
          if (numLibsAdded > 0) lone = buf[start + len - 1];
          else {
            b.findLiberties(loc, buf, start + len, start + len);
            lone = buf[start + len];
          }
          const { lower, upper } = b.getBoundNumLibertiesAfterPlay(lone, pla);
          if (lower >= 3) { returnValue = false; returnedFromDeeper = true; stackIdx--; continue; }
          if (len === 1 && upper <= 1) { returnValue = true; returnedFromDeeper = true; stackIdx--; continue; }
        } else {
          len += b.findLiberties(loc, buf, start, start);
          let l0 = b.getNumImmediateLiberties(buf[start]);
          let l1 = b.getNumImmediateLiberties(buf[start + 1]);
          if (l0 === 0 && l1 === 0 && b.wouldBeKoCapture(buf[start], o) && b.wouldBeKoCapture(buf[start + 1], o)) {
            if (b.getNumLibertiesAfterPlay(buf[start], pla, 3) <= 2 && b.getNumLibertiesAfterPlay(buf[start + 1], pla, 3) <= 2) {
              if (!b.hasLibertyGainingCaptures(loc)) { returnValue = true; returnedFromDeeper = true; stackIdx--; continue; }
            }
          }
          if (!b.isAdjacent(buf[start], buf[start + 1])) {
            if (l0 >= 3 && l1 >= 3) { returnValue = false; returnedFromDeeper = true; stackIdx--; continue; }
            else if (l0 >= 3) len = 1;
            else if (l1 >= 3) { buf[start] = buf[start + 1]; len = 1; }
          }
          if (len > 1) {
            l0 = l0 * 2 + b.countHeuristicConnectionLibertiesX2(buf[start], pla);
            l1 = l1 * 2 + b.countHeuristicConnectionLibertiesX2(buf[start + 1], pla);
            if (l1 > l0) {
              const t = buf[start]; buf[start] = buf[start + 1]; buf[start + 1] = t;
            }
          }
        }
        moveListLens[stackIdx] = len;
        moveListCur[stackIdx] = 0;
      } else {
        if (isDefender && !returnValue) { returnedFromDeeper = true; stackIdx--; continue; }
        if (!isDefender && returnValue) { returnedFromDeeper = true; stackIdx--; continue; }
        moveListCur[stackIdx]++;
      }

      if (moveListCur[stackIdx] >= moveListLens[stackIdx]) {
        returnValue = isDefender; returnedFromDeeper = true; stackIdx--; continue;
      }
      const move = buf[moveListStarts[stackIdx] + moveListCur[stackIdx]];
      const p = isDefender ? pla : o;
      if (!b.isLegal(move, p, false)) {
        returnValue = isDefender; returnedFromDeeper = false; continue;
      }
      const nb = b.clone();
      nb.playMoveAssumeLegal(move, p);
      searchNodeCount++;
      stackIdx++;
      boards[stackIdx] = nb;
      moveListCur[stackIdx] = -1;
      moveListStarts[stackIdx] = moveListStarts[stackIdx - 1] + moveListLens[stackIdx - 1];
      moveListLens[stackIdx] = 0;
    }
  }

  // ---- pass-alive area (port of Board::calculateArea / calculateAreaForPla, Benson's algorithm) ----
  calculateArea(nonPassAliveStones, safeBigTerritories, unsafeBigTerritories, multiStoneSuicideLegal) {
    const result = new Uint8Array(this.arrSize);
    this._calculateAreaForPla(BLACK, safeBigTerritories, unsafeBigTerritories, multiStoneSuicideLegal, result);
    this._calculateAreaForPla(WHITE, safeBigTerritories, unsafeBigTerritories, multiStoneSuicideLegal, result);
    if (nonPassAliveStones) {
      for (let y = 0; y < this.size; y++)
        for (let x = 0; x < this.size; x++) {
          const loc = this.loc(x, y);
          if (result[loc] === EMPTY) result[loc] = this.colors[loc];
        }
    }
    return result;
  }

  _calculateAreaForPla(pla, safeBig, unsafeBig, suicideLegal, result) {
    const o = opp(pla);
    const N = this.arrSize;
    const colors = this.colors;
    const regionIdxByLoc = new Int16Array(N).fill(-1);
    const nextEmptyOrOpp = new Int16Array(N);
    const bordersNonPassAlivePlaByHead = new Uint8Array(N);
    const vitalList = [];
    const regionHeads = [];
    const vitalStart = [];
    const vitalLen = [];
    const numInternalSpacesMax2 = [];
    const containsOpp = [];
    const queue = new Int16Array(N);

    const buildRegion = (initialLoc, regionIdx) => {
      let tailTarget = initialLoc;
      let isVlenNonZero = vitalLen[regionIdx] > 0;
      let qh = 0, qt = 1;
      queue[0] = initialLoc;
      regionIdxByLoc[initialLoc] = regionIdx;
      while (qh !== qt) {
        const loc = queue[qh++];
        if (isVlenNonZero && (suicideLegal || colors[loc] === EMPTY)) {
          const vs = vitalStart[regionIdx];
          const oldLen = vitalLen[regionIdx];
          let newLen = 0;
          for (let i = 0; i < oldLen; i++) {
            if (this.isAdjacentToPlaHead(pla, loc, vitalList[vs + i])) {
              vitalList[vs + newLen] = vitalList[vs + i];
              newLen++;
            }
          }
          vitalLen[regionIdx] = newLen;
          isVlenNonZero = newLen > 0;
        }
        if (numInternalSpacesMax2[regionIdx] < 2 && !this.isAdjacentToPla(loc, pla)) numInternalSpacesMax2[regionIdx]++;
        if (colors[loc] === o) containsOpp[regionIdx] = true;
        nextEmptyOrOpp[loc] = tailTarget;
        tailTarget = loc;
        for (let i = 0; i < 4; i++) {
          const adj = loc + this.adj[i];
          if ((colors[adj] === EMPTY || colors[adj] === o) && regionIdxByLoc[adj] === -1) {
            queue[qt++] = adj;
            regionIdxByLoc[adj] = regionIdx;
          }
        }
      }
      return tailTarget;
    };

    let atLeastOnePla = false;
    let numRegions = 0;
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        const loc = this.loc(x, y);
        if (regionIdxByLoc[loc] !== -1) continue;
        if (colors[loc] !== EMPTY) {
          atLeastOnePla = atLeastOnePla || colors[loc] === pla;
          continue;
        }
        const regionIdx = numRegions++;
        regionHeads[regionIdx] = loc;
        vitalStart[regionIdx] = vitalList.length;
        numInternalSpacesMax2[regionIdx] = 0;
        containsOpp[regionIdx] = false;
        let initialLen = 0;
        const vs = vitalStart[regionIdx];
        for (let i = 0; i < 4; i++) {
          const adj = loc + this.adj[i];
          if (colors[adj] === pla) {
            const head = this.chainHead[adj];
            let present = false;
            for (let j = 0; j < initialLen; j++) if (vitalList[vs + j] === head) { present = true; break; }
            if (!present) {
              vitalList[vs + initialLen] = head;
              initialLen++;
            }
          }
        }
        vitalLen[regionIdx] = initialLen;
        const tailTarget = buildRegion(loc, regionIdx);
        nextEmptyOrOpp[loc] = tailTarget;
        vitalList.length = vs + vitalLen[regionIdx];
      }
    }

    const allPlaHeads = [];
    for (let loc = 0; loc < N; loc++) if (colors[loc] === pla && this.chainHead[loc] === loc) allPlaHeads.push(loc);
    const killed = new Uint8Array(allPlaHeads.length);
    const vitalCount = new Int32Array(N);
    for (let i = 0; i < numRegions; i++) {
      const vs = vitalStart[i], vl = vitalLen[i];
      for (let j = 0; j < vl; j++) vitalCount[vitalList[vs + j]]++;
    }
    for (;;) {
      let killedAnything = false;
      for (let i = 0; i < allPlaHeads.length; i++) {
        if (killed[i]) continue;
        const plaHead = allPlaHeads[i];
        if (vitalCount[plaHead] < 2) {
          killed[i] = 1;
          killedAnything = true;
          let cur = plaHead;
          do {
            for (let j = 0; j < 4; j++) {
              const adj = cur + this.adj[j];
              const regionIdx = regionIdxByLoc[adj];
              if (regionIdx >= 0 && !bordersNonPassAlivePlaByHead[regionHeads[regionIdx]] && (colors[adj] === EMPTY || colors[adj] === o)) {
                bordersNonPassAlivePlaByHead[regionHeads[regionIdx]] = 1;
                const vs = vitalStart[regionIdx], vl = vitalLen[regionIdx];
                for (let k = 0; k < vl; k++) vitalCount[vitalList[vs + k]]--;
              }
            }
            cur = this.nextInChain[cur];
          } while (cur !== plaHead);
        }
      }
      if (!killedAnything) break;
    }
    for (let i = 0; i < allPlaHeads.length; i++) {
      if (killed[i]) continue;
      let cur = allPlaHeads[i];
      do {
        result[cur] = pla;
        cur = this.nextInChain[cur];
      } while (cur !== allPlaHeads[i]);
    }
    for (let i = 0; i < numRegions; i++) {
      const head = regionHeads[i];
      let shouldMark = numInternalSpacesMax2[i] <= 1 && !bordersNonPassAlivePlaByHead[head] && atLeastOnePla;
      shouldMark = shouldMark || (safeBig && !containsOpp[i] && !bordersNonPassAlivePlaByHead[head] && atLeastOnePla);
      if (shouldMark) {
        let cur = head;
        do {
          result[cur] = pla;
          cur = nextEmptyOrOpp[cur];
        } while (cur !== head);
      } else if (unsafeBig && !containsOpp[i] && atLeastOnePla) {
        let cur = head;
        do {
          if (result[cur] === EMPTY) result[cur] = pla;
          cur = nextEmptyOrOpp[cur];
        } while (cur !== head);
      }
    }
  }
}
