// Neural-net input features, version 7 (KataGo model versions 8-17).
// JavaScript port of NNInputs::fillRowV7 in KataGo's cpp/neuralnet/nninputs.cpp
// (Copyright David J Wu "lightvector" and contributors, MIT License, see LICENSES/KataGo-LICENSE.txt).
// Board positions are encoded at their exact size (nnLen == board size), NCHW layout.

import { BLACK, WHITE, EMPTY, PASS_LOC, NULL_LOC, opp } from '../../core/board.js';

export const NUM_SPATIAL = 22;
export const NUM_GLOBAL = 19;

// Calls f(loc, pos, workingMoves) for each stone in a chain that is in inescapable atari or can be laddered.
function iterLadders(board, f) {
  const S = board.size;
  const solvedHeads = [];
  const solvedValues = [];
  const working = [];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const loc = board.loc(x, y);
      const stone = board.colors[loc];
      if (stone !== BLACK && stone !== WHITE) continue;
      const libs = board.getNumLiberties(loc);
      if (libs !== 1 && libs !== 2) continue;
      const pos = y * S + x;
      const head = board.chainHead[loc];
      const idx = solvedHeads.indexOf(head);
      if (idx >= 0) {
        if (solvedValues[idx]) f(loc, pos, []);
        continue;
      }
      let laddered;
      working.length = 0;
      if (libs === 1) laddered = board.searchIsLadderCaptured(loc, true);
      else laddered = board.searchIsLadderCapturedAttackerFirst2Libs(loc, working);
      solvedHeads.push(head);
      solvedValues.push(laddered);
      if (laddered) f(loc, pos, working.slice());
    }
  }
}

// opts: { conservativePassAndIsRoot, enablePassingHacks, suicideLegalForPassAlive }
export function fillFeatures(state, spatial, global, opts = {}) {
  const board = state.board;
  const S = board.size;
  const area = S * S;
  spatial.fill(0, 0, NUM_SPATIAL * area);
  global.fill(0, 0, NUM_GLOBAL);
  const set = (pos, f) => {
    spatial[f * area + pos] = 1;
  };
  const pla = state.pla;
  const o = opp(pla);
  const rules = state.rules;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const pos = y * S + x;
      const loc = board.loc(x, y);
      set(pos, 0);
      const stone = board.colors[loc];
      if (stone === pla) set(pos, 1);
      else if (stone === o) set(pos, 2);
      if (stone === pla || stone === o) {
        const libs = board.getNumLiberties(loc);
        if (libs === 1) set(pos, 3);
        else if (libs === 2) set(pos, 4);
        else if (libs === 3) set(pos, 5);
      }
    }
  }

  // Feature 6: ko-ban location (simple ko)
  if (board.koLoc !== NULL_LOC) set(board.y(board.koLoc) * S + board.x(board.koLoc), 6);

  // Features 18, 19: area (area scoring without tax only; territory scoring has none outside the encore)
  let hasAreaFeature = false;
  let finalPhaseAndGameEndWouldNotBeWin = false;
  if (rules.scoring === 'area' && rules.tax === 'none') {
    hasAreaFeature = true;
    const areaArr = board.calculateArea(true, true, true, !!opts.suicideLegalForPassAlive || rules.multiStoneSuicideLegal);
    let boardScoreForPla = 0;
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const a = areaArr[board.loc(x, y)];
        if (a === pla) {
          set(y * S + x, 18);
          boardScoreForPla++;
        } else if (a === o) {
          set(y * S + x, 19);
          boardScoreForPla--;
        }
      }
    const finalScorePla = boardScoreForPla + state.selfKomi(pla);
    if (finalScorePla <= 0) finalPhaseAndGameEndWouldNotBeWin = true;
  }
  void hasAreaFeature;

  // History
  let maxTurns = 5;
  let suppressPassWouldEndPhase = false;
  if (
    state.passWouldEndGame() &&
    (opts.conservativePassAndIsRoot || state.shouldSuppressEndGameFromFriendlyPass() ||
      (opts.enablePassingHacks && finalPhaseAndGameEndWouldNotBeWin))
  ) {
    maxTurns = 0;
    suppressPassWouldEndPhase = true;
  }
  let numTurnsIncluded = 0;
  const hist = state.moves;
  const n = hist.length;
  const amount = Math.min(maxTurns, state.numTurns);
  const prevFeat = [9, 10, 11, 12, 13];
  for (let k = 1; k <= 5 && k <= amount; k++) {
    const m = hist[n - k];
    if (!m) break;
    const expectPla = k % 2 === 1 ? o : pla;
    if (m.pla !== expectPla) break;
    numTurnsIncluded = k;
    if (m.loc === PASS_LOC) global[k - 1] = 1;
    else if (m.loc !== NULL_LOC) set(board.y(m.loc) * S + board.x(m.loc), prevFeat[k - 1]);
  }

  // Ladder features 14-17
  iterLadders(board, (loc, pos, workingMoves) => {
    set(pos, 14);
    if (board.colors[loc] === o && board.getNumLiberties(loc) > 1) {
      for (const wm of workingMoves) set(board.y(wm) * S + board.x(wm), 17);
    }
  });
  const prevBoard = numTurnsIncluded < 1 ? board : state.recentBoard(1);
  iterLadders(prevBoard, (loc, pos) => set(pos, 15));
  const prevPrevBoard = numTurnsIncluded < 2 ? prevBoard : state.recentBoard(2);
  iterLadders(prevPrevBoard, (loc, pos) => set(pos, 16));

  // Global features
  let selfKomi = state.selfKomi(pla);
  const bArea = area;
  if (selfKomi > bArea + 20) selfKomi = bArea + 20;
  if (selfKomi < -bArea - 20) selfKomi = -bArea - 20;
  global[5] = selfKomi / 20;
  if (rules.ko === 'positional' || rules.ko === 'spight') {
    global[6] = 1;
    global[7] = 0.5;
  } else if (rules.ko === 'situational') {
    global[6] = 1;
    global[7] = -0.5;
  }
  if (rules.multiStoneSuicideLegal) global[8] = 1;
  if (rules.scoring === 'territory') global[9] = 1;
  if (rules.tax === 'seki') global[10] = 1;
  else if (rules.tax === 'all') {
    global[10] = 1;
    global[11] = 1;
  }
  const passWouldEndPhase = suppressPassWouldEndPhase ? false : state.passWouldEndPhase();
  global[14] = passWouldEndPhase ? 1 : 0;

  if (rules.scoring === 'area') {
    const drawableKomisAreEven = area % 2 === 0;
    let komiFloor;
    if (drawableKomisAreEven) komiFloor = Math.floor(selfKomi / 2) * 2;
    else komiFloor = Math.floor((selfKomi - 1) / 2) * 2 + 1;
    let delta = selfKomi - komiFloor;
    if (delta < 0) delta = 0;
    if (delta > 2) delta = 2;
    let wave;
    if (delta < 0.5) wave = delta;
    else if (delta < 1.5) wave = 1 - delta;
    else wave = delta - 2;
    global[18] = wave;
  }
  return { spatial, global };
}

// SGF metadata input for the Human SL network (port of SGFMetadata::fillMetadataRow / makeBasicRankProfile).
// rank: "20k".."1k", "1d".."9d". Profile is "rank_" style (post-AlphaZero era, KGS, byo-yomi 20m+5x30s).
const RANKS = ['9d', '8d', '7d', '6d', '5d', '4d', '3d', '2d', '1d'];
export function inverseRank(rank) {
  const d = RANKS.indexOf(rank);
  if (d >= 0) return d + 1;
  const m = /^(\d+)k$/.exec(rank);
  if (m) {
    const k = Number(m[1]);
    if (k >= 1 && k <= 20) return 9 + k;
  }
  throw new Error(`Bad rank ${rank}`);
}

export function fillHumanMeta(row, { rank = '5k', preAZ = false }, boardArea) {
  row.fill(0, 0, 192);
  const inv = inverseRank(rank);
  row[0] = 1; // pla is human
  row[1] = 1; // opp is human
  // ranks: both players get the same rank
  for (let i = 0; i < Math.min(inv, 34); i++) {
    row[6 + i] = 1;
    row[6 + 34 + i] = 1;
  }
  row[74] = 0.5; // ratedness unknown
  row[79] = 1; // byo-yomi
  const mainTime = 1200, periodTime = 30, periods = 5;
  row[82] = 0.4 * (Math.log(mainTime + 60) - 6.5);
  row[83] = 0.3 * (Math.log(periodTime + 1) - 3.0);
  row[84] = 0.5 * (Math.log(periods + 2) - 1.5);
  row[85] = 0.25 * (Math.log(0 + 2) - 1.5);
  row[86] = 0.5 * Math.log(boardArea / 361);
  const date = preAZ ? Date.UTC(2016, 8, 1) : Date.UTC(2020, 2, 1);
  const days = Math.round((date - Date.UTC(1970, 0, 1)) / 86400000);
  let period = 7;
  const factor = Math.pow(80000, 1 / 31);
  for (let i = 0; i < 32; i++) {
    const rev = days / period;
    row[87 + i * 2] = Math.cos(rev * 2 * Math.PI);
    row[87 + i * 2 + 1] = Math.sin(rev * 2 * Math.PI);
    period *= factor;
  }
  row[151 + 2] = 1; // SOURCE_KGS
  return row;
}
