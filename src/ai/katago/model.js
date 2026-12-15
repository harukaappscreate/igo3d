// Runs a converted KataGo network with ONNX Runtime Web and decodes its outputs.
// Output decoding follows KataGo's cpp/neuralnet/nneval.cpp (MIT License, see LICENSES/KataGo-LICENSE.txt).

import { NUM_SPATIAL, NUM_GLOBAL, fillFeatures, fillHumanMeta } from './features.js';
import { PASS_LOC, WHITE } from '../../core/board.js';

const softplus = (x) => (x > 30 ? x : Math.log1p(Math.exp(x)));

// Maps (x, y) to its index after applying symmetry s (bit 4: transpose, bit 1: flip y, bit 2: flip x).
export function symIndex(x, y, s, S) {
  let a = x, b = y;
  if (s & 4) {
    const t = a; a = b; b = t;
  }
  if (s & 1) b = S - 1 - b;
  if (s & 2) a = S - 1 - a;
  return b * S + a;
}

const symTables = new Map();
function getSymTable(S, s) {
  const key = S * 8 + s;
  let t = symTables.get(key);
  if (!t) {
    t = new Int32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) t[y * S + x] = symIndex(x, y, s, S);
    symTables.set(key, t);
  }
  return t;
}

export class KataModel {
  // ort: the onnxruntime-web module; source: URL string or Uint8Array; info: model-info JSON
  static async create(ort, source, info, { executionProviders = ['webgpu', 'wasm'], onProgress } = {}) {
    const m = new KataModel();
    m.ort = ort;
    m.info = info;
    m.isHuman = info.metaEncoderVersion > 0;
    let bytes = source;
    if (typeof source === 'string') bytes = await fetchWithProgress(source, onProgress);
    let lastErr;
    for (const ep of executionProviders) {
      try {
        m.session = await ort.InferenceSession.create(bytes, {
          executionProviders: [ep],
          graphOptimizationLevel: 'all',
        });
        m.backend = ep;
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!m.session) throw lastErr ?? new Error('Could not create inference session');
    return m;
  }

  // items: [{ state, symmetry, humanRank?, isRoot?, conservativePass?, policyOptimism? }]
  async evaluate(items, opts = {}) {
    const ort = this.ort;
    const N = items.length;
    const S = items[0].state.size;
    const area = S * S;
    const spatial = new Float32Array(N * NUM_SPATIAL * area);
    const global = new Float32Array(N * NUM_GLOBAL);
    const mask = new Float32Array(N * area).fill(1);
    const meta = this.isHuman ? new Float32Array(N * 192) : null;
    const rowSpatial = new Float32Array(NUM_SPATIAL * area);
    const rowGlobal = new Float32Array(NUM_GLOBAL);
    for (let i = 0; i < N; i++) {
      const it = items[i];
      fillFeatures(it.state, rowSpatial, rowGlobal, {
        conservativePassAndIsRoot: !!(it.isRoot && it.conservativePass),
        enablePassingHacks: opts.enablePassingHacks ?? true,
        suicideLegalForPassAlive: !!this.info.preferPassAliveUnderSuicideRules,
      });
      const tbl = getSymTable(S, it.symmetry ?? 0);
      const base = i * NUM_SPATIAL * area;
      for (let c = 0; c < NUM_SPATIAL; c++) {
        const src = c * area, dst = base + c * area;
        for (let p = 0; p < area; p++) spatial[dst + tbl[p]] = rowSpatial[src + p];
      }
      global.set(rowGlobal, i * NUM_GLOBAL);
      if (meta) fillHumanMeta(meta.subarray(i * 192, (i + 1) * 192), { rank: it.humanRank ?? '5k' }, area);
    }
    const feeds = {
      InputSpatial: new ort.Tensor('float32', spatial, [N, NUM_SPATIAL, S, S]),
      InputGlobal: new ort.Tensor('float32', global, [N, NUM_GLOBAL, 1, 1]),
      InputMask: new ort.Tensor('float32', mask, [N, 1, S, S]),
    };
    if (meta) feeds.InputMeta = new ort.Tensor('float32', meta, [N, 192, 1, 1]);
    const out = await this.session.run(feeds);
    const policyPass = out.OutputPolicyPass.data;
    const policy = out.OutputPolicy.data;
    const value = out.OutputValue.data;
    const scoreValue = out.OutputScoreValue.data;
    const ownership = out.OutputOwnership.data;
    const P = this.info.numPolicyChannels;
    const SV = this.info.numScoreValueChannels;
    const pp = this.info;
    const results = [];
    for (let i = 0; i < N; i++) {
      const it = items[i];
      const state = it.state;
      const tbl = getSymTable(S, it.symmetry ?? 0);
      const optimism = it.policyOptimism ?? 0;
      // Policy logits in original orientation, pass last.
      const logits = new Float32Array(area + 1);
      const pBase = i * P * area;
      for (let p = 0; p < area; p++) {
        const v0 = policy[pBase + tbl[p]];
        if (P >= 2 && optimism !== 0) {
          const v1 = policy[pBase + area + tbl[p]];
          logits[p] = v0 + (v1 - v0) * optimism;
        } else logits[p] = v0;
      }
      {
        const v0 = policyPass[i * P];
        logits[area] = P >= 2 && optimism !== 0 ? v0 + (policyPass[i * P + 1] - v0) * optimism : v0;
      }
      const temp = it.policyTemperature ?? 1;
      const probs = new Float32Array(area + 1);
      let maxL = -1e30;
      const legal = new Uint8Array(area + 1);
      const b = state.board;
      for (let p = 0; p <= area; p++) {
        const loc = p === area ? PASS_LOC : b.loc(p % S, Math.floor(p / S));
        if (state.isLegal(loc)) {
          legal[p] = 1;
          logits[p] /= temp;
          if (logits[p] > maxL) maxL = logits[p];
        }
      }
      let sum = 0;
      for (let p = 0; p < area; p++) {
        if (!legal[p]) continue;
        probs[p] = Math.exp(logits[p] - maxL);
        sum += probs[p];
      }
      if (legal[area]) {
        let pv = Math.exp(logits[area] - maxL);
        if (opts.enablePassingHacks ?? true) pv = Math.max(1e-20, Math.min(pv, sum * 19));
        probs[area] = pv;
        sum += pv;
      }
      for (let p = 0; p <= area; p++) probs[p] = legal[p] ? probs[p] / sum : -1;

      // Value (from the perspective of the player to move)
      const v = i * 3;
      const mx = Math.max(value[v], value[v + 1], value[v + 2]);
      let w = Math.exp(value[v] - mx), l = Math.exp(value[v + 1] - mx), nr = Math.exp(value[v + 2] - mx);
      const vs = w + l + nr;
      w /= vs; l /= vs; nr /= vs;
      const sb = i * SV;
      const scoreMean = scoreValue[sb] * pp.scoreMeanMultiplier;
      const scoreStdev = softplus(scoreValue[sb + 1]) * pp.scoreStdevMultiplier;
      const lead = SV >= 3 ? scoreValue[sb + 2] * pp.leadMultiplier : scoreMean;
      // Ownership, original orientation, from the player-to-move perspective
      const own = new Float32Array(area);
      const oBase = i * area;
      for (let p = 0; p < area; p++) own[p] = Math.tanh(ownership[oBase + tbl[p]]);

      // Convert to white's perspective for convenience
      const plaIsWhite = state.pla === WHITE;
      results.push({
        policy: probs,
        winProb: w, // for player to move
        lossProb: l,
        noResultProb: nr,
        scoreMean, // for player to move
        scoreStdev,
        lead, // for player to move
        ownership: own, // for player to move: +1 = owned by player to move
        whiteWin: plaIsWhite ? w : l,
        whiteLead: plaIsWhite ? lead : -lead,
        whiteScoreMean: plaIsWhite ? scoreMean : -scoreMean,
      });
    }
    return results;
  }

  async release() {
    try {
      await this.session?.release();
    } catch {
      /* ignore */
    }
  }
}

async function fetchWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${url}: ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !onProgress) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(got, total);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}
