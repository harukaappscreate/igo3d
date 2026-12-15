// Parser for KataGo neural network model files (.bin / .bin.gz, "@BIN@" float blocks).
//
// This is a JavaScript port of the model description parser in KataGo's cpp/neuralnet/desc.cpp
// (Copyright David J Wu "lightvector" and contributors, MIT License, see LICENSES/KataGo-LICENSE.txt).
// Only the convolutional architectures (ordinary / gpool / nested bottleneck blocks) are supported,
// which covers every b18c384nbt network including the Human SL network.

import { gunzipSync } from 'node:zlib';

const WS = new Set([0x20, 0x0a, 0x0d, 0x09, 0x0b, 0x0c]);

class Reader {
  constructor(bytes, binaryFloats) {
    this.b = bytes;
    this.p = 0;
    this.binaryFloats = binaryFloats;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  token() {
    const b = this.b;
    while (this.p < b.length && WS.has(b[this.p])) this.p++;
    const start = this.p;
    while (this.p < b.length && !WS.has(b[this.p])) this.p++;
    if (start === this.p) throw new Error('Unexpected end of model file');
    return new TextDecoder().decode(b.subarray(start, this.p));
  }
  int() {
    const t = this.token();
    const v = Number.parseInt(t, 10);
    if (!Number.isFinite(v)) throw new Error(`Expected integer, got "${t}"`);
    return v;
  }
  num() {
    const t = this.token();
    const v = Number.parseFloat(t);
    if (!Number.isFinite(v)) throw new Error(`Expected number, got "${t}"`);
    return v;
  }
  floats(n, name) {
    const out = new Float32Array(n);
    if (!this.binaryFloats) {
      for (let i = 0; i < n; i++) out[i] = this.num();
      return out;
    }
    let skipped = 0;
    while (this.b[this.p] !== 0x40 /* @ */) {
      this.p++;
      if (++skipped > 100 || this.p >= this.b.length) throw new Error(`${name}: could not find @BIN@ block`);
    }
    const tag = new TextDecoder().decode(this.b.subarray(this.p, this.p + 5));
    if (tag !== '@BIN@') throw new Error(`${name}: bad binary float header`);
    this.p += 5;
    if (this.p + n * 4 > this.b.length) throw new Error(`${name}: truncated float block`);
    for (let i = 0; i < n; i++) {
      let f = this.dv.getFloat32(this.p + i * 4, true);
      if (!Number.isFinite(f)) throw new Error(`${name}: non-finite weight`);
      if (f !== 0 && Math.abs(f) < 1.1754943508222875e-38) f = 0; // flush subnormals, as KataGo does
      out[i] = f;
    }
    this.p += n * 4;
    return out;
  }
}

function readConv(r) {
  const name = r.token();
  const kY = r.int(), kX = r.int(), inC = r.int(), outC = r.int(), dilY = r.int(), dilX = r.int();
  if (kY % 2 !== 1 || kX % 2 !== 1) throw new Error(`${name}: even conv size`);
  const raw = r.floats(kY * kX * inC * outC, name);
  // File order is y,x,ic,oc. Convert to ONNX order oc,ic,y,x.
  const w = new Float32Array(raw.length);
  let idx = 0;
  for (let y = 0; y < kY; y++)
    for (let x = 0; x < kX; x++)
      for (let ic = 0; ic < inC; ic++)
        for (let oc = 0; oc < outC; oc++)
          w[((oc * inC + ic) * kY + y) * kX + x] = raw[idx++];
  return { kind: 'conv', name, kY, kX, inC, outC, dilY, dilX, w };
}

function readBN(r) {
  const name = r.token();
  const c = r.int();
  const eps = r.num();
  const hasScale = r.int() !== 0;
  const hasBias = r.int() !== 0;
  const mean = r.floats(c, name);
  const variance = r.floats(c, name);
  const scale = hasScale ? r.floats(c, name) : new Float32Array(c).fill(1);
  const bias = hasBias ? r.floats(c, name) : new Float32Array(c);
  const mergedScale = new Float32Array(c);
  const mergedBias = new Float32Array(c);
  for (let i = 0; i < c; i++) {
    mergedScale[i] = scale[i] / Math.sqrt(variance[i] + eps);
    mergedBias[i] = bias[i] - mergedScale[i] * mean[i];
  }
  return { kind: 'bn', name, c, mergedScale, mergedBias };
}

function readAct(r, version) {
  const name = r.token();
  if (version < 11) return { name, act: 'RELU' };
  const kind = r.token();
  const map = {
    ACTIVATION_IDENTITY: 'IDENTITY',
    ACTIVATION_RELU: 'RELU',
    ACTIVATION_MISH: 'MISH',
    ACTIVATION_SILU: 'SILU',
  };
  if (!map[kind]) throw new Error(`${name}: unknown activation ${kind}`);
  return { name, act: map[kind] };
}

function readMatMul(r) {
  const name = r.token();
  const inC = r.int(), outC = r.int();
  const w = r.floats(inC * outC, name); // ic,oc order (w[ic*outC+oc])
  return { kind: 'matmul', name, inC, outC, w };
}

function readMatBias(r) {
  const name = r.token();
  const c = r.int();
  const w = r.floats(c, name);
  return { kind: 'matbias', name, c, w };
}

function readBlockStack(r, version, numBlocks) {
  const blocks = [];
  for (let i = 0; i < numBlocks; i++) {
    const kind = r.token();
    if (kind === 'ordinary_block') {
      const name = r.token();
      blocks.push({
        type: 'ordinary', name,
        preBN: readBN(r), preAct: readAct(r, version), regularConv: readConv(r),
        midBN: readBN(r), midAct: readAct(r, version), finalConv: readConv(r),
      });
    } else if (kind === 'gpool_block') {
      const name = r.token();
      blocks.push({
        type: 'gpool', name,
        preBN: readBN(r), preAct: readAct(r, version),
        regularConv: readConv(r), gpoolConv: readConv(r), gpoolBN: readBN(r), gpoolAct: readAct(r, version),
        gpoolToBiasMul: readMatMul(r), midBN: readBN(r), midAct: readAct(r, version), finalConv: readConv(r),
      });
    } else if (kind === 'nested_bottleneck_block') {
      const name = r.token();
      const n = r.int();
      const preBN = readBN(r), preAct = readAct(r, version), preConv = readConv(r);
      const inner = readBlockStack(r, version, n);
      blocks.push({
        type: 'nested', name, preBN, preAct, preConv, blocks: inner,
        postBN: readBN(r), postAct: readAct(r, version), postConv: readConv(r),
      });
    } else {
      throw new Error(`Unsupported block kind "${kind}" (transformer models are not supported by this converter)`);
    }
  }
  return blocks;
}

export function parseKataGoModel(fileBytes, { gzipped = true } = {}) {
  const bytes = gzipped ? gunzipSync(fileBytes) : fileBytes;
  const r = new Reader(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), true);
  const desc = {};
  desc.name = r.token();
  desc.modelVersion = r.int();
  if (desc.modelVersion < 8 || desc.modelVersion > 17) throw new Error(`Unsupported model version ${desc.modelVersion}`);
  desc.numInputChannels = r.int();
  desc.numInputGlobalChannels = r.int();
  const pp = {
    tdScoreMultiplier: 20, scoreMeanMultiplier: 20, scoreStdevMultiplier: 20, leadMultiplier: 20,
    varianceTimeMultiplier: 40, shorttermValueErrorMultiplier: 0.25, shorttermScoreErrorMultiplier: 30,
    outputScaleMultiplier: 1,
  };
  if (desc.modelVersion >= 13) {
    pp.tdScoreMultiplier = r.num();
    pp.scoreMeanMultiplier = r.num();
    pp.scoreStdevMultiplier = r.num();
    pp.leadMultiplier = r.num();
    pp.varianceTimeMultiplier = r.num();
    pp.shorttermValueErrorMultiplier = r.num();
    pp.shorttermScoreErrorMultiplier = r.num();
  }
  desc.postProcess = pp;
  desc.metaEncoderVersion = 0;
  desc.numInputMetaChannels = 0;
  desc.preferPassAliveUnderSuicideRules = false;
  desc.preferExcludeTerritoryAdjacentToAtari = false;
  if (desc.modelVersion >= 15) {
    desc.metaEncoderVersion = r.int();
    if (desc.metaEncoderVersion > 1) throw new Error('Unsupported metaEncoderVersion');
    desc.numInputMetaChannels = desc.metaEncoderVersion === 1 ? 192 : 0;
    desc.preferPassAliveUnderSuicideRules = r.int() === 1;
    desc.preferExcludeTerritoryAdjacentToAtari = r.int() === 1;
    for (let i = 0; i < 5; i++) r.int();
  }

  // Trunk
  const trunk = { name: r.token() };
  const numBlocks = r.int();
  trunk.trunkNumChannels = r.int();
  r.int(); r.int(); r.int(); r.int(); // mid, regular, dilated, gpool channel counts (informational)
  trunk.trunkNormKind = 0;
  if (desc.modelVersion >= 15) {
    trunk.trunkNormKind = r.int();
    for (let i = 0; i < 5; i++) r.int();
    if (trunk.trunkNormKind !== 0) throw new Error('RMSNorm trunks are not supported by this converter');
  }
  trunk.initialConv = readConv(r);
  trunk.initialMatMul = readMatMul(r);
  if (desc.metaEncoderVersion > 0) {
    const name = r.token();
    const metaC = r.int();
    if (metaC !== 192) throw new Error('Unexpected metadata channel count');
    trunk.meta = {
      name,
      mul1: readMatMul(r), bias1: readMatBias(r), act1: readAct(r, desc.modelVersion),
      mul2: readMatMul(r), bias2: readMatBias(r), act2: readAct(r, desc.modelVersion),
      mul3: readMatMul(r),
    };
  }
  trunk.blocks = readBlockStack(r, desc.modelVersion, numBlocks);
  trunk.tipBN = readBN(r);
  trunk.tipAct = readAct(r, desc.modelVersion);
  desc.trunk = trunk;

  // Policy head
  const ph = { name: r.token() };
  if (desc.modelVersion >= 17) {
    ph.outChannels = r.int();
    r.int(); r.int(); r.int();
  } else if (desc.modelVersion === 16) ph.outChannels = 4;
  else if (desc.modelVersion >= 12) ph.outChannels = 2;
  else ph.outChannels = 1;
  ph.p1Conv = readConv(r);
  ph.g1Conv = readConv(r);
  ph.g1BN = readBN(r);
  ph.g1Act = readAct(r, desc.modelVersion);
  ph.gpoolToBiasMul = readMatMul(r);
  ph.p1BN = readBN(r);
  ph.p1Act = readAct(r, desc.modelVersion);
  ph.p2Conv = readConv(r);
  ph.gpoolToPassMul = readMatMul(r);
  if (desc.modelVersion >= 15) {
    ph.gpoolToPassBias = readMatBias(r);
    ph.passAct = readAct(r, desc.modelVersion);
    ph.gpoolToPassMul2 = readMatMul(r);
  }
  desc.policyHead = ph;

  // Value head
  const vh = { name: r.token() };
  if (desc.modelVersion >= 17) { r.int(); r.int(); r.int(); }
  vh.v1Conv = readConv(r);
  vh.v1BN = readBN(r);
  vh.v1Act = readAct(r, desc.modelVersion);
  vh.v2Mul = readMatMul(r);
  vh.v2Bias = readMatBias(r);
  vh.v2Act = readAct(r, desc.modelVersion);
  vh.v3Mul = readMatMul(r);
  vh.v3Bias = readMatBias(r);
  vh.sv3Mul = readMatMul(r);
  vh.sv3Bias = readMatBias(r);
  vh.ownershipConv = readConv(r);
  desc.valueHead = vh;

  desc.numPolicyChannels = ph.outChannels;
  desc.numValueChannels = vh.v3Mul.outC;
  desc.numScoreValueChannels = vh.sv3Mul.outC;
  desc.numOwnershipChannels = vh.ownershipConv.outC;
  if (desc.numInputChannels !== trunk.initialConv.inC) throw new Error('Input channel mismatch');
  if (desc.numInputGlobalChannels !== trunk.initialMatMul.inC) throw new Error('Global channel mismatch');
  return desc;
}
