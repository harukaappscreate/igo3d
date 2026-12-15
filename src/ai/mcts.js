// Monte Carlo tree search (PUCT) with batched neural-net evaluation.
// Parameters and formulas follow KataGo's defaults where practical (cpuct with log growth, FPU reduction,
// win/loss utility plus static and dynamic score utility).

import { PASS_LOC } from '../core/board.js';

const TWO_OVER_PI = 2 / Math.PI;

export const DEFAULT_PARAMS = {
  cpuctExploration: 1.0,
  cpuctExplorationLog: 0.45,
  cpuctExplorationBase: 500,
  fpuReductionMax: 0.2,
  rootFpuReductionMax: 0.1,
  staticScoreUtilityFactor: 0.1,
  dynamicScoreUtilityFactor: 0.3,
  dynamicScoreCenterScale: 0.75,
  batchSize: 16,
  virtualLoss: 1,
};

class Node {
  constructor(loc, prior, parent) {
    this.loc = loc; // move that led here
    this.prior = prior;
    this.parent = parent;
    this.children = null;
    this.N = 0; // completed visits
    this.U = 0; // sum of utility, from the perspective of the player who made `loc`
    this.W = 0; // sum of win probability, same perspective
    this.S = 0; // sum of score lead, same perspective
    this.vl = 0; // pending virtual visits
    this.eval = null; // { utility, win, lead, ownership } for the player to move at this node
    this.terminal = false;
    this.pending = false;
  }
}

export class MCTS {
  constructor(model, params = {}) {
    this.model = model;
    this.p = { ...DEFAULT_PARAMS, ...params };
    this.root = null;
    this.rootState = null;
  }

  // Sets the root position. Reuses the subtree if newState follows the old root by the given moves.
  setRoot(state, movesSinceOldRoot = null) {
    if (this.root && movesSinceOldRoot) {
      let node = this.root;
      for (const loc of movesSinceOldRoot) {
        node = node?.children?.find((c) => c.loc === loc) ?? null;
        if (!node) break;
      }
      if (node && node.eval && node.children) {
        node.parent = null;
        this.root = node;
        this.rootState = state.clone();
        this.scoreCenter = node.eval.lead;
        return;
      }
    }
    this.root = new Node(-1, 1, null);
    this.rootState = state.clone();
    this.scoreCenter = undefined;
  }

  get rootVisits() {
    return this.root ? this.root.N : 0;
  }

  // Utility for the player to move (`pla`) given that player's win/loss probabilities and score lead.
  _utility(win, loss, lead, pla) {
    const sqrtArea = this.rootState.size;
    let u = win - loss;
    u += this.p.staticScoreUtilityFactor * Math.atan(lead / (2 * sqrtArea)) * TWO_OVER_PI;
    // The dynamic score center is the root's expected lead, expressed for `pla`.
    const rootCenter = this.scoreCenter ?? 0;
    const center = pla === this.rootState.pla ? rootCenter : -rootCenter;
    u +=
      this.p.dynamicScoreUtilityFactor *
      Math.atan((lead - center) / (this.p.dynamicScoreCenterScale * sqrtArea)) * TWO_OVER_PI;
    return u;
  }

  _expand(node, state, ev) {
    const S = state.size;
    const area = S * S;
    const kids = [];
    for (let p = 0; p <= area; p++) {
      const pr = ev.policy[p];
      if (pr < 0) continue;
      const loc = p === area ? PASS_LOC : state.board.loc(p % S, Math.floor(p / S));
      kids.push(new Node(loc, pr, node));
    }
    kids.sort((a, b) => b.prior - a.prior);
    node.children = kids;
  }

  _cpuct(parentN) {
    const p = this.p;
    return p.cpuctExploration + p.cpuctExplorationLog * Math.log((parentN + p.cpuctExplorationBase) / p.cpuctExplorationBase);
  }

  _select(node, isRoot) {
    const parentN = node.N + node.vl;
    const c = this._cpuct(parentN) * Math.sqrt(Math.max(1, parentN));
    // Parent utility from the perspective of the player to move at `node` (= mover of the children).
    const parentU = node.eval ? (node.N > 0 ? -node.U / node.N : node.eval.utility) : 0;
    let visitedPolicy = 0;
    for (const ch of node.children) if (ch.N + ch.vl > 0) visitedPolicy += ch.prior;
    const fpu = parentU - (isRoot ? this.p.rootFpuReductionMax : this.p.fpuReductionMax) * Math.sqrt(visitedPolicy);
    let best = null;
    let bestScore = -Infinity;
    for (const ch of node.children) {
      const n = ch.N + ch.vl;
      // Virtual losses count as losses (utility -1) for the mover.
      const q = n > 0 ? (ch.U - ch.vl * this.p.virtualLoss) / n : fpu;
      const score = q + (c * ch.prior) / (1 + n);
      if (score > bestScore) {
        bestScore = score;
        best = ch;
      }
    }
    return best;
  }

  // Runs one batch of simulations. Returns the number of completed visits.
  async step({ symmetryRandom = true } = {}) {
    const root = this.root;
    const leaves = [];
    if (!root.eval) {
      root.pending = true;
      leaves.push({ node: root, state: this.rootState.clone(), path: [root] });
    } else {
      for (let b = 0; b < this.p.batchSize; b++) {
        const leaf = this._descend();
        if (!leaf) break;
        if (leaf.terminalValue !== undefined) {
          this._backup(leaf.path, leaf.terminalValue, leaf.terminalWin, leaf.terminalLead);
          continue;
        }
        if (leaf.node.pending) {
          // Collision with a leaf already in this batch: undo virtual loss and stop collecting.
          this._removeVirtual(leaf.path);
          break;
        }
        leaf.node.pending = true;
        leaves.push(leaf);
      }
    }
    if (leaves.length === 0) return 0;
    const items = leaves.map((l) => ({
      state: l.state,
      symmetry: symmetryRandom ? Math.floor(Math.random() * 8) : 0,
      isRoot: l.node === root,
      conservativePass: true,
    }));
    const evals = await this.model.evaluate(items);
    for (let i = 0; i < leaves.length; i++) {
      const { node, state, path } = leaves[i];
      const ev = evals[i];
      if (node === root && this.scoreCenter === undefined) this.scoreCenter = ev.lead;
      const utility = this._utility(ev.winProb, ev.lossProb, ev.lead, state.pla);
      node.eval = { utility, win: ev.winProb, lead: ev.lead, ownership: path.length <= 2 ? ev.ownership : null };
      node.pending = false;
      this._expand(node, state, ev);
      if (node === root) {
        node.N = 1;
        node.U = -utility;
        node.W = 1 - ev.winProb;
        node.S = -ev.lead;
        continue;
      }
      this._removeVirtual(path);
      // Value for the mover into `node` is the negation of the to-move evaluation.
      this._backup(path, -utility, 1 - ev.winProb, -ev.lead);
    }
    return leaves.length;
  }

  _descend() {
    const state = this.rootState.clone();
    let node = this.root;
    const path = [node];
    let depth = 0;
    while (node.children && node.eval) {
      const ch = this._select(node, depth === 0);
      if (!ch) return null;
      state.play(ch.loc);
      path.push(ch);
      node = ch;
      depth++;
      if (state.isGameOverByPasses()) {
        // Game ended by two passes. The board is unchanged from the position before the passes, so use the
        // evaluation of the node where the first pass was played (`parent`), whose player to move is the mover here.
        const parent = path[path.length - 2];
        const ev = parent.eval;
        if (!ev) return null;
        this._addVirtual(path);
        this._removeVirtual(path);
        return { path, terminalValue: ev.utility, terminalWin: ev.win, terminalLead: ev.lead };
      }
    }
    this._addVirtual(path);
    return { node, state, path };
  }

  _addVirtual(path) {
    for (const n of path) n.vl++;
  }
  _removeVirtual(path) {
    for (const n of path) n.vl = Math.max(0, n.vl - 1);
  }

  // value/win/lead are from the perspective of the player who moved into the last node of path.
  _backup(path, value, win, lead) {
    let v = value, w = win, s = lead;
    for (let i = path.length - 1; i >= 0; i--) {
      const n = path[i];
      n.N++;
      n.U += v;
      n.W += w;
      n.S += s;
      v = -v;
      w = 1 - w;
      s = -s;
    }
  }

  // Summary of the search, from the perspective of the player to move at the root.
  analysis(maxMoves = 10, pvLen = 12) {
    const root = this.root;
    if (!root || !root.children) return null;
    const S = this.rootState.size;
    const toXY = (loc) => (loc === PASS_LOC ? { pass: true } : { x: this.rootState.board.x(loc), y: this.rootState.board.y(loc) });
    const kids = root.children.filter((c) => c.N > 0).sort((a, b) => b.N - a.N || b.prior - a.prior);
    const moves = kids.slice(0, maxMoves).map((c) => {
      const pv = [toXY(c.loc)];
      let n = c;
      const st = this.rootState.clone();
      st.play(c.loc);
      while (n.children && pv.length < pvLen) {
        const next = n.children.reduce((a, b) => (b.N > (a?.N ?? 0) ? b : a), null);
        if (!next || next.N === 0) break;
        pv.push(next.loc === PASS_LOC ? { pass: true } : { x: st.board.x(next.loc), y: st.board.y(next.loc) });
        st.play(next.loc);
        n = next;
      }
      return { ...toXY(c.loc), visits: c.N, winrate: c.W / c.N, lead: c.S / c.N, utility: c.U / c.N, prior: c.prior, pv };
    });
    // Ownership: visit-weighted average of the root and its children's evaluations, from the root player's view.
    const area = S * S;
    const own = new Float32Array(area);
    let wsum = 0;
    if (root.eval?.ownership) {
      for (let p = 0; p < area; p++) own[p] += root.eval.ownership[p];
      wsum += 1;
    }
    for (const c of kids) {
      if (!c.eval?.ownership) continue;
      const w = c.N;
      for (let p = 0; p < area; p++) own[p] -= w * c.eval.ownership[p];
      wsum += w;
    }
    if (wsum > 0) for (let p = 0; p < area; p++) own[p] /= wsum;
    return {
      visits: root.N,
      winrate: 1 - root.W / root.N,
      lead: -root.S / root.N,
      rootRawWinrate: root.eval?.win,
      moves,
      ownership: own,
    };
  }

  // Chooses the move to play: most visits, optionally sampled with a temperature over visit counts.
  chooseMove(temperature = 0) {
    const kids = this.root.children.filter((c) => c.N > 0);
    if (!kids.length) return this.root.children[0].loc;
    kids.sort((a, b) => b.N - a.N);
    if (temperature <= 0.01 || kids.length === 1) return kids[0].loc;
    const maxN = kids[0].N;
    const cand = kids.filter((c) => c.N >= maxN * 0.1);
    const weights = cand.map((c) => Math.pow(c.N / maxN, 1 / temperature));
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < cand.length; i++) {
      r -= weights[i];
      if (r <= 0) return cand[i].loc;
    }
    return cand[0].loc;
  }
}
