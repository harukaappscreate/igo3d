// Web Worker that owns the neural networks and the search, so the 3D view never stalls.

import * as ort from 'onnxruntime-web/webgpu';
import { KataModel } from './katago/model.js';
import { SearchState } from './katago/state.js';
import { MCTS } from './mcts.js';
import { getLevel } from './levels.js';
import { PASS_LOC } from '../core/board.js';

let mainModel = null;
let humanModel = null;
let humanLoading = null;
let config = null;
let mcts = null;
let lastSpecKey = null;
let currentJob = null;

const post = (msg, transfer) => self.postMessage(msg, transfer || []);

function specKey(spec) {
  return JSON.stringify([spec.size, spec.rules, spec.komi, spec.setup, spec.firstPlayer]);
}

async function loadModel(which) {
  const entry = config.models[which];
  const backends = config.preferBackend === 'wasm' ? ['wasm'] : ['webgpu', 'wasm'];
  const eps = backends.filter((b) => b !== 'webgpu' || 'gpu' in navigator);
  return KataModel.create(ort, config.base + 'models/' + entry.file, entry.info, {
    executionProviders: eps,
    onProgress: (loaded, total) => post({ type: 'progress', what: which, loaded, total: total || entry.bytes || 0 }),
  });
}

async function init(msg) {
  config = msg;
  // The WebAssembly runtime is bundled by Vite next to this worker, so no wasmPaths override is needed.
  // One CPU thread: multi-threaded WebAssembly would re-launch this bundled worker script as its thread
  // workers, and GitHub Pages cannot enable cross-origin isolation anyway. WebGPU is unaffected.
  ort.env.wasm.numThreads = 1;
  if (ort.env.webgpu) ort.env.webgpu.powerPreference = 'high-performance';
  mainModel = await loadModel('main');
  // Warm up GPU shader compilation for each board size (not needed on the CPU).
  for (const size of mainModel.backend === 'webgpu' ? [19, 13, 9] : []) {
    const st = SearchState.fromSpec({ size, rules: 'japanese', komi: 6.5, setup: [], moves: [] });
    await mainModel.evaluate([{ state: st, symmetry: 0 }]);
  }
  mcts = new MCTS(mainModel, { batchSize: mainModel.backend === 'webgpu' ? 16 : 4 });
  post({ type: 'ready', backend: mainModel.backend, name: config.models.main.info.name });
}

async function ensureHuman() {
  if (humanModel) return humanModel;
  if (!config.models.human) throw new Error('Human-like model is not installed');
  if (!humanLoading) {
    humanLoading = loadModel('human').then((m) => {
      humanModel = m;
      post({ type: 'humanReady', backend: m.backend });
      return m;
    });
  }
  return humanLoading;
}

function stateFromSpec(spec) {
  return SearchState.fromSpec(spec);
}

// Points the search tree at the position, reusing the previous tree when the game just continued.
function setSearchRoot(spec, state) {
  const key = specKey(spec);
  let reuse = null;
  if (lastSpecKey && lastSpecKey.key === key && spec.moves.length >= lastSpecKey.moves.length) {
    const same = lastSpecKey.moves.every((m, i) => JSON.stringify(m) === JSON.stringify(spec.moves[i]));
    if (same) {
      reuse = spec.moves.slice(lastSpecKey.moves.length).map((m) => (m.pass ? PASS_LOC : state.board.loc(m.x, m.y)));
    }
  }
  mcts.setRoot(state, reuse);
  lastSpecKey = { key, moves: spec.moves.slice() };
}

function locToMove(state, loc) {
  return loc === PASS_LOC ? { pass: true } : { x: state.board.x(loc), y: state.board.y(loc) };
}

// Lets queued messages (such as "stop") run. On the CPU backend inference resolves without ever
// returning to the event loop, so without this a search could not be interrupted.
const yieldChannel = new MessageChannel();
const yieldQueue = [];
yieldChannel.port1.onmessage = () => yieldQueue.shift()?.();
function yieldToEventLoop() {
  return new Promise((resolve) => {
    yieldQueue.push(resolve);
    yieldChannel.port2.postMessage(0);
  });
}

async function runSearch(job, { timeMs, maxVisits = 1e9, onTick, tickMs = 250 }) {
  const t0 = performance.now();
  let lastTick = t0;
  while (!job.stopped) {
    const now = performance.now();
    if (timeMs != null && now - t0 >= timeMs && mcts.rootVisits > 1) break;
    if (mcts.rootVisits >= maxVisits) break;
    await mcts.step();
    await yieldToEventLoop();
    if (onTick && performance.now() - lastTick >= tickMs) {
      lastTick = performance.now();
      onTick(mcts.analysis(), (performance.now() - t0) / 1000);
    }
  }
  return (performance.now() - t0) / 1000;
}

function sampleHumanMove(state, humanEval) {
  const S = state.size;
  const area = S * S;
  const probs = humanEval.policy;
  const T = 0.7;
  const cands = [];
  for (let p = 0; p < area; p++) {
    let pr = probs[p];
    if (pr <= 0) continue;
    // Temperature only dampens unlikely moves (KataGo: chosenMoveTemperatureOnlyBelowProb = 0.01).
    if (pr < 0.01) pr = 0.01 * Math.pow(pr / 0.01, 1 / T);
    if (pr < 1e-4) continue;
    cands.push([p, pr]);
  }
  if (!cands.length) return PASS_LOC;
  let r = Math.random() * cands.reduce((a, c) => a + c[1], 0);
  for (const [p, pr] of cands) {
    r -= pr;
    if (r <= 0) return state.board.loc(p % S, Math.floor(p / S));
  }
  const p = cands[0][0];
  return state.board.loc(p % S, Math.floor(p / S));
}

function bestPolicyMove(state, ev, temperature) {
  const S = state.size;
  const area = S * S;
  let best = -1, bestP = -1;
  for (let p = 0; p <= area; p++) if (ev.policy[p] > bestP) { bestP = ev.policy[p]; best = p; }
  if (temperature > 0) {
    const cands = [];
    for (let p = 0; p <= area; p++) if (ev.policy[p] >= bestP * 0.5) cands.push([p, Math.pow(ev.policy[p], 1 / temperature)]);
    let r = Math.random() * cands.reduce((a, c) => a + c[1], 0);
    for (const [p, w] of cands) {
      r -= w;
      if (r <= 0) { best = p; break; }
    }
  }
  return best === area ? PASS_LOC : state.board.loc(best % S, Math.floor(best / S));
}

function summarizeEval(state, ev) {
  // Convert to the perspective of the player to move, and ownership to white's perspective.
  const sign = state.pla === 2 ? 1 : -1;
  const own = new Float32Array(ev.ownership.length);
  for (let i = 0; i < own.length; i++) own[i] = sign * ev.ownership[i];
  return { winrate: ev.winProb, lead: ev.lead, whiteOwnership: own, toPlay: state.pla };
}

async function genmove(job, msg) {
  const { spec, levelId } = msg;
  const level = getLevel(levelId);
  const state = stateFromSpec(spec);
  const moveNum = spec.moves.length;
  const area = spec.size * spec.size;
  if (level.kind === 'search') {
    setSearchRoot(spec, state);
    const timeMs = level.timeMs ?? msg.timeMs ?? 3000;
    const seconds = await runSearch(job, {
      timeMs,
      maxVisits: msg.maxVisits ?? 1e9,
      onTick: (a, sec) => post({ type: 'thinking', id: job.id, analysis: packAnalysis(a, state), seconds: sec }),
    });
    const halflife = 19 * (area / 361);
    const temperature = 0.1 + 0.4 * Math.pow(0.5, moveNum / halflife);
    const loc = mcts.chooseMove(temperature);
    const analysis = packAnalysis(mcts.analysis(), state);
    return { move: locToMove(state, loc), analysis, seconds, visits: mcts.rootVisits };
  }
  const [mainEv] = await mainModel.evaluate([{ state, symmetry: Math.floor(Math.random() * 8), isRoot: true, conservativePass: true }]);
  const base = summarizeEval(state, mainEv);
  let loc;
  if (level.kind === 'policy') {
    loc = bestPolicyMove(state, mainEv, moveNum < area / 12 ? 0.5 : 0);
  } else {
    const hm = await ensureHuman();
    const [hEv] = await hm.evaluate([{ state, symmetry: Math.floor(Math.random() * 8), humanRank: level.rank, isRoot: true }]);
    // Pass decisions come from the main network: humans pass when the game is over.
    const passP = mainEv.policy[area];
    const lastWasPass = spec.moves.length > 0 && spec.moves[spec.moves.length - 1].pass;
    if (passP > 0.6 || (lastWasPass && passP > 0.25)) loc = PASS_LOC;
    else loc = sampleHumanMove(state, hEv);
  }
  return { move: locToMove(state, loc), analysis: { ...base, visits: 1, moves: [] }, seconds: 0, visits: 1 };
}

function packAnalysis(a, state) {
  if (!a) return null;
  const sign = state.pla === 2 ? 1 : -1;
  const own = new Float32Array(a.ownership.length);
  for (let i = 0; i < own.length; i++) own[i] = sign * a.ownership[i];
  return { visits: a.visits, winrate: a.winrate, lead: a.lead, moves: a.moves, whiteOwnership: own, toPlay: state.pla };
}

async function analyze(job, msg) {
  const state = stateFromSpec(msg.spec);
  setSearchRoot(msg.spec, state);
  await runSearch(job, {
    timeMs: msg.timeMs ?? null,
    maxVisits: msg.maxVisits ?? 1e9,
    tickMs: msg.intervalMs ?? 300,
    onTick: (a, sec) => post({ type: 'analysis', id: job.id, analysis: packAnalysis(a, state), seconds: sec }),
  });
  return { analysis: packAnalysis(mcts.analysis(), state) };
}

async function evaluate(job, msg) {
  const state = stateFromSpec(msg.spec);
  const syms = msg.symmetries ?? 2;
  const items = [];
  for (let s = 0; s < syms; s++) items.push({ state, symmetry: s * 3 % 8, isRoot: true, conservativePass: false });
  const evs = await mainModel.evaluate(items);
  const ev = evs[0];
  if (evs.length > 1) {
    for (const k of ['winProb', 'lead']) ev[k] = evs.reduce((a, e) => a + e[k], 0) / evs.length;
    for (let i = 0; i < ev.ownership.length; i++) ev.ownership[i] = evs.reduce((a, e) => a + e.ownership[i], 0) / evs.length;
  }
  return summarizeEval(state, ev);
}

// Jobs run strictly one at a time. A new request supersedes every earlier one that has not finished,
// so rapid navigation never leaves several searches sharing the same tree.
let chain = Promise.resolve();
const activeJobs = new Set();

function runJob(msg, fn) {
  for (const j of activeJobs) j.stopped = true;
  const job = { id: msg.id, stopped: false };
  activeJobs.add(job);
  chain = chain.then(async () => {
    try {
      if (job.stopped) throw new Error('superseded');
      currentJob = job;
      const result = await fn(job, msg);
      post({ type: 'result', id: msg.id, result });
    } catch (e) {
      post({ type: 'error', id: msg.id, message: String(e?.message ?? e) });
    } finally {
      activeJobs.delete(job);
      if (currentJob === job) currentJob = null;
    }
  });
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    switch (msg.type) {
      case 'init':
        await init(msg);
        break;
      case 'loadHuman':
        await ensureHuman();
        break;
      case 'genmove':
        runJob(msg, genmove);
        break;
      case 'analyze':
        runJob(msg, analyze);
        break;
      case 'evaluate':
        runJob(msg, evaluate);
        break;
      case 'stop':
        for (const j of activeJobs) if (!msg.id || j.id === msg.id) j.stopped = true;
        break;
      default:
        break;
    }
  } catch (err) {
    post({ type: 'error', id: msg.id, fatal: msg.type === 'init', message: String(err?.message ?? err) });
  }
};
