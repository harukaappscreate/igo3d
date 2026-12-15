#!/usr/bin/env node
// Developer check: compares igo3d's feature encoding + converted ONNX network against the real KataGo.
// Plays random legal games, then evaluates the final positions with both and reports the largest differences.
//
// Usage:
//   node tools/compare-with-katago.mjs --katago /path/to/katago --model net.bin.gz --onnx public/models/net.onnx [--human] [--games 20]
// Requires a KataGo build (any backend) and the same network as both .bin.gz and converted .onnx.
// With fp16 weights expect differences around 1e-4; with --fp32 conversions around 1e-6.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web';
import { SearchState } from '../src/ai/katago/state.js';
import { KataModel } from '../src/ai/katago/model.js';
import { PASS_LOC, BLACK, WHITE } from '../src/core/board.js';
import { handicapPoints } from '../src/core/rules.js';
import { parseKataGoModel } from '../scripts/lib/katago-model.mjs';
import { modelInfo } from '../scripts/lib/build-onnx.mjs';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => (a.startsWith('--') ? [...acc, [a.slice(2), arr[i + 1]?.startsWith('--') || arr[i + 1] === undefined ? true : arr[i + 1]]] : acc), []),
);
if (!args.katago || !args.model || !args.onnx) {
  console.error('Usage: node tools/compare-with-katago.mjs --katago <katago> --model <net.bin.gz> --onnx <net.onnx> [--human] [--games N]');
  process.exit(1);
}
const human = !!args.human;
const games = Number(args.games ?? 20);
const COLS = 'ABCDEFGHJKLMNOPQRST';
let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

const dir = mkdtempSync(join(tmpdir(), 'igo3d-compare-'));
const cfg = join(dir, 'gtp.cfg');
writeFileSync(
  cfg,
  [
    `logDir = ${join(dir, 'logs')}`, 'logToStderr = false', 'logAllGTPCommunication = false', 'logSearchInfo = false',
    'rules = japanese', 'humanSLProfile = rank_5k', 'maxVisits = 1', 'numSearchThreads = 1',
    'conservativePass = false', 'enablePassingHacks = false', 'rootPolicyOptimism = 0', 'nnCacheSizePowerOfTwo = 10',
  ].join('\n'),
);

function randomGame(size, rules, komi, n, passAtEnd, hpts) {
  const st = SearchState.fromSpec({ size, rules, komi, setup: hpts.map(([x, y]) => ({ color: BLACK, x, y })), moves: [], handicapStones: hpts.length });
  const moves = [];
  for (let i = 0; i < n; i++) {
    const legal = [];
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const loc = st.board.loc(x, y);
        if (!st.isLegal(loc)) continue;
        let own = 0;
        for (const d of st.board.adj) if (st.board.colors[loc + d] === st.pla || st.board.colors[loc + d] === 3) own++;
        if (own === 4 && rand() < 0.95) continue;
        legal.push([x, y]);
      }
    if (!legal.length) break;
    const [x, y] = legal[Math.floor(rand() * legal.length)];
    moves.push({ color: st.pla, x, y });
    st.play(st.board.loc(x, y));
  }
  if (passAtEnd) {
    moves.push({ color: st.pla, pass: true });
    st.play(PASS_LOC);
  }
  return { st, moves };
}

function katagoEval(size, rules, komi, moves, hpts) {
  const cmds = [`boardsize ${size}`, `kata-set-rules ${rules}`, `komi ${komi}`, 'clear_board'];
  if (hpts.length) cmds.push('set_free_handicap ' + hpts.map(([x, y]) => `${COLS[x]}${size - y}`).join(' '));
  for (const m of moves) cmds.push(`play ${m.color === BLACK ? 'B' : 'W'} ${m.pass ? 'pass' : `${COLS[m.x]}${size - m.y}`}`);
  cmds.push(human ? 'kata-raw-human-nn 0' : 'kata-raw-nn 0 0', 'quit');
  const modelArgs = ['-model', args.model];
  if (human) modelArgs.push('-human-model', args.model);
  const r = spawnSync(args.katago, ['gtp', ...modelArgs, '-config', cfg], { input: cmds.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 26 });
  if (/^\?/m.test(r.stdout)) throw new Error('GTP error: ' + r.stdout.split('\n').filter((l) => l.startsWith('?')).join(' '));
  const tok = r.stdout.slice(r.stdout.indexOf('symmetry')).split(/\s+/);
  const get = (k) => Number(tok[tok.indexOf(k) + 1]);
  const grid = (k) => tok.slice(tok.indexOf(k) + 1, tok.indexOf(k) + 1 + size * size).map(Number);
  return { whiteWin: get('whiteWin'), score: human ? get('whiteScore') : get('whiteLead'), policy: grid('policy'), pass: get('policyPass'), own: grid('whiteOwnership') };
}

const info = modelInfo(parseKataGoModel(readFileSync(args.model)));
ort.env.wasm.numThreads = 1;
const model = await KataModel.create(ort, new Uint8Array(readFileSync(args.onnx)), info, { executionProviders: ['wasm'] });

let worst = 0;
for (let i = 0; i < games; i++) {
  const size = [9, 13, 19][i % 3];
  const rules = i % 2 ? 'chinese' : 'japanese';
  const hc = i % 5 === 0 ? 2 + (i % 4) : 0;
  const komi = hc ? 0.5 : rules === 'chinese' ? 7.5 : 6.5;
  const n = Math.floor(rand() * size * size * 0.9);
  const hpts = handicapPoints(size, hc);
  const { st, moves } = randomGame(size, rules, komi, n, i % 4 === 3, hpts);
  const ref = katagoEval(size, rules, komi, moves, hpts);
  const [mine] = await model.evaluate([{ state: st, symmetry: 0, humanRank: '5k', isRoot: true, conservativePass: false }], { enablePassingHacks: false });
  let pdiff = Math.abs(ref.pass - mine.policy[size * size]);
  for (let p = 0; p < size * size; p++) pdiff = Math.max(pdiff, Math.abs((Number.isNaN(ref.policy[p]) ? -1 : ref.policy[p]) - mine.policy[p]));
  const sign = st.pla === WHITE ? 1 : -1;
  let odiff = 0;
  for (let p = 0; p < size * size; p++) odiff = Math.max(odiff, Math.abs(ref.own[p] - sign * mine.ownership[p]));
  const myScore = human ? mine.whiteScoreMean : mine.whiteLead;
  const wd = Math.abs(ref.whiteWin - mine.whiteWin);
  worst = Math.max(worst, pdiff, odiff, wd);
  console.log(
    `${size}x${size} ${rules.padEnd(8)} hc=${hc} moves=${String(moves.length).padStart(3)}  winrate ${ref.whiteWin.toFixed(4)} vs ${mine.whiteWin.toFixed(4)}  score ${ref.score.toFixed(2)} vs ${myScore.toFixed(2)}  policy Δ ${pdiff.toExponential(1)}  ownership Δ ${odiff.toExponential(1)}`,
  );
}
console.log(`Largest difference: ${worst.toExponential(2)}`);
