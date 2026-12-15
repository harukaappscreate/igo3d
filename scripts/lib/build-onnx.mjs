// Builds an ONNX graph from a parsed KataGo model description.
//
// The graph structure is a JavaScript port of KataGo's cpp/neuralnet/onnxmodelbuilder.cpp
// (Copyright David J Wu "lightvector" and contributors, MIT License, see LICENSES/KataGo-LICENSE.txt),
// restricted to convolutional nets, with these changes for in-browser use:
//  * Height and width are symbolic, so each board size can be fed at its exact size.
//  * Batch norms that directly follow a convolution are folded into that convolution.
//  * Mish is written with Clip/Exp/Log/Tanh (Softplus is not available on every web backend).
//  * Large weights are stored as float16 and cast to float32 inside the graph (half the download).
//  * Outputs are produced directly by their last node (no Identity nodes).
// Inputs/outputs follow KataGo's documented contract (docs/ONNX_Model_Files.md):
//   InputSpatial [N,C,H,W], InputGlobal [N,G,1,1], InputMeta [N,192,1,1] (Human SL only), InputMask [N,1,H,W]
//   OutputPolicyPass, OutputPolicy, OutputValue, OutputScoreValue, OutputOwnership (all raw).

import { Msg, DT, attrInt, attrInts, tensorProto, valueInfo, toHalf } from './onnx-proto.mjs';

const FP16_MIN_ELEMENTS = 2048;

class GraphBuilder {
  constructor({ fp16Weights }) {
    this.nodes = [];
    this.inits = [];
    this.counter = 0;
    this.fp16Weights = fp16Weights;
    this.consts = new Map();
  }
  uniq(base) {
    return `${base}/${this.counter++}`;
  }
  node(op, inputs, name, attrs = []) {
    const out = this.uniq(name);
    this.nodes.push({ op, inputs, outputs: [out], name: out, attrs });
    return out;
  }
  initF32(name, dims, data) {
    const f = Float32Array.from(data);
    this.inits.push(tensorProto(name, DT.FLOAT, dims, new Uint8Array(f.buffer)));
    return name;
  }
  initI64(name, values) {
    const b = new BigInt64Array(values.map((v) => BigInt(v)));
    this.inits.push(tensorProto(name, DT.INT64, [values.length], new Uint8Array(b.buffer)));
    return name;
  }
  // Weight initializer, stored in fp16 when large, cast back to fp32 in the graph.
  weight(name, dims, data) {
    if (!this.fp16Weights || data.length < FP16_MIN_ELEMENTS) return this.initF32(name, dims, data);
    const h = new Uint16Array(data.length);
    for (let i = 0; i < data.length; i++) h[i] = toHalf(data[i]);
    const hName = `${name}.f16`;
    this.inits.push(tensorProto(hName, DT.FLOAT16, dims, new Uint8Array(h.buffer)));
    return this.node('Cast', [hName], `${name}/cast`, [attrInt('to', DT.FLOAT)]);
  }
  scalar(value) {
    const key = String(value);
    if (!this.consts.has(key)) this.consts.set(key, this.initF32(`const/${key}`, [1, 1, 1, 1], [value]));
    return this.consts.get(key);
  }
  hwAxes() {
    if (!this._hw) this._hw = this.initI64('reduce_axes_hw', [2, 3]);
    return this._hw;
  }

  // ---- layers ----
  conv(input, c, { scale = null, bias = null } = {}) {
    let w = c.w;
    if (scale) {
      w = new Float32Array(c.w.length);
      const per = c.inC * c.kY * c.kX;
      for (let oc = 0; oc < c.outC; oc++) for (let i = 0; i < per; i++) w[oc * per + i] = c.w[oc * per + i] * scale[oc];
    }
    const wName = this.weight(`${c.name}.W`, [c.outC, c.inC, c.kY, c.kX], w);
    const inputs = [input, wName];
    if (bias) inputs.push(this.initF32(`${c.name}.B`, [c.outC], bias));
    const padY = (c.dilY * (c.kY - 1)) / 2;
    const padX = (c.dilX * (c.kX - 1)) / 2;
    return this.node('Conv', inputs, c.name, [
      attrInts('dilations', [c.dilY, c.dilX]),
      attrInts('kernel_shape', [c.kY, c.kX]),
      attrInts('pads', [padY, padX, padY, padX]),
      attrInts('strides', [1, 1]),
    ]);
  }
  // Conv followed by a batch norm, folded together.
  convBN(input, c, bn) {
    return this.conv(input, c, { scale: bn.mergedScale, bias: bn.mergedBias });
  }
  matmul(input, m, { scale = null } = {}) {
    // KataGo matmul weights are [ic][oc]; emit as a 1x1 conv with [oc, ic, 1, 1].
    const w = new Float32Array(m.inC * m.outC);
    for (let ic = 0; ic < m.inC; ic++)
      for (let oc = 0; oc < m.outC; oc++) w[oc * m.inC + ic] = m.w[ic * m.outC + oc] * (scale ? scale[oc] : 1);
    const wName = this.weight(`${m.name}.W`, [m.outC, m.inC, 1, 1], w);
    return this.node('Conv', [input, wName], m.name, [attrInts('kernel_shape', [1, 1])]);
  }
  matbias(input, b) {
    return this.node('Add', [input, this.initF32(`${b.name}.b`, [1, b.c, 1, 1], b.w)], b.name);
  }
  bn(input, bn) {
    const s = this.initF32(`${bn.name}.scale`, [1, bn.c, 1, 1], bn.mergedScale);
    const b = this.initF32(`${bn.name}.bias`, [1, bn.c, 1, 1], bn.mergedBias);
    const m = this.node('Mul', [input, s], `${bn.name}/scale`);
    return this.node('Add', [m, b], `${bn.name}/bias`);
  }
  act(input, a) {
    switch (a.act) {
      case 'IDENTITY':
        return input;
      case 'RELU':
        return this.node('Relu', [input], a.name);
      case 'SILU': {
        const s = this.node('Sigmoid', [input], `${a.name}/sigmoid`);
        return this.node('Mul', [input, s], a.name);
      }
      case 'MISH': {
        // mish(x) = x * tanh(softplus(x)), softplus(x) = log(1 + exp(min(x, 20)))
        if (!this._clipMax) this._clipMax = this.initF32('const/clip20', [], [20]);
        const c = this.node('Clip', [input, '', this._clipMax], `${a.name}/clip`);
        const e = this.node('Exp', [c], `${a.name}/exp`);
        const e1 = this.node('Add', [e, this.scalar(1)], `${a.name}/add1`);
        const sp = this.node('Log', [e1], `${a.name}/softplus`);
        const th = this.node('Tanh', [sp], `${a.name}/tanh`);
        return this.node('Mul', [input, th], a.name);
      }
      default:
        throw new Error(`Unsupported activation ${a.act}`);
    }
  }
  mask(input, nameBase) {
    return this.node('Mul', [input, 'InputMask'], `${nameBase}/mask`);
  }
  reduce(op, input, nameBase) {
    return this.node(op, [input, this.hwAxes()], nameBase, [attrInt('keepdims', 1)]);
  }
  gpool(input, nameBase, isValueHead) {
    const sum = this.reduce('ReduceSum', input, `${nameBase}/gpsum`);
    const mean = this.node('Div', [sum, this.maskSum], `${nameBase}/gpmean`);
    const meanScale = this.node('Mul', [mean, this.maskScale], `${nameBase}/gpmeanscale`);
    let third;
    if (isValueHead) third = this.node('Mul', [mean, this.maskQuad], `${nameBase}/gpmeanquad`);
    else {
      const shifted = this.node('Add', [input, this.maskMinusOne], `${nameBase}/gpmaskadd`);
      third = this.reduce('ReduceMax', shifted, `${nameBase}/gpmax`);
    }
    return this.node('Concat', [mean, meanScale, third], `${nameBase}/gpconcat`, [attrInt('axis', 1)]);
  }

  // ---- blocks ----
  ordinary(input, b) {
    let x = this.bn(input, b.preBN);
    x = this.mask(this.act(x, b.preAct), `${b.name}/pre`);
    x = this.convBN(x, b.regularConv, b.midBN);
    x = this.mask(this.act(x, b.midAct), `${b.name}/mid`);
    x = this.conv(x, b.finalConv);
    return this.node('Add', [input, x], b.name);
  }
  gpoolBlock(input, b) {
    let pre = this.bn(input, b.preBN);
    pre = this.mask(this.act(pre, b.preAct), `${b.name}/pre`);
    // midBN(regular + gbias) == regular*s + gbias*s + b  -> fold s into both producers.
    const s = b.midBN.mergedScale;
    const regular = this.conv(pre, b.regularConv, { scale: s, bias: b.midBN.mergedBias });
    let gp = this.convBN(pre, b.gpoolConv, b.gpoolBN);
    gp = this.mask(this.act(gp, b.gpoolAct), `${b.name}/gpool`);
    const pooled = this.gpool(gp, b.name, false);
    const gbias = this.matmul(pooled, b.gpoolToBiasMul, { scale: s });
    let mid = this.node('Add', [regular, gbias], `${b.name}/gpbias`);
    mid = this.mask(this.act(mid, b.midAct), `${b.name}/mid`);
    mid = this.conv(mid, b.finalConv);
    return this.node('Add', [input, mid], b.name);
  }
  nested(input, b) {
    let pre = this.bn(input, b.preBN);
    pre = this.mask(this.act(pre, b.preAct), `${b.name}/pre`);
    pre = this.conv(pre, b.preConv);
    const stack = this.stack(pre, b.blocks);
    let post = this.bn(stack, b.postBN);
    post = this.mask(this.act(post, b.postAct), `${b.name}/post`);
    post = this.conv(post, b.postConv);
    return this.node('Add', [input, post], b.name);
  }
  stack(input, blocks) {
    let cur = input;
    for (const b of blocks) {
      if (b.type === 'ordinary') cur = this.ordinary(cur, b);
      else if (b.type === 'gpool') cur = this.gpoolBlock(cur, b);
      else if (b.type === 'nested') cur = this.nested(cur, b);
      else throw new Error(`Unknown block ${b.type}`);
    }
    return cur;
  }
  rename(tensor, newName) {
    for (const n of this.nodes) {
      n.outputs = n.outputs.map((o) => (o === tensor ? newName : o));
      n.inputs = n.inputs.map((i) => (i === tensor ? newName : i));
    }
  }
}

export function buildOnnx(desc, { fp16Weights = true } = {}) {
  const g = new GraphBuilder({ fp16Weights });
  const hasMeta = desc.metaEncoderVersion > 0;

  // Mask-derived scalars, as in KataGo: width = sqrt(sum(mask)).
  g.maskSum = g.reduce('ReduceSum', 'InputMask', 'InputMask/sum');
  const width = g.node('Sqrt', [g.maskSum], 'InputMask/width');
  g.maskScale = g.node('Add', [g.node('Mul', [width, g.scalar(0.1)], 'InputMask/scalemul'), g.scalar(-1.4)], 'InputMask/scale');
  const shifted = g.node('Add', [width, g.scalar(-14)], 'InputMask/centershift');
  const sq = g.node('Mul', [shifted, shifted], 'InputMask/centersquare');
  g.maskQuad = g.node('Add', [g.node('Mul', [sq, g.scalar(0.01)], 'InputMask/quadmul'), g.scalar(-0.1)], 'InputMask/quad');
  g.maskMinusOne = g.node('Add', ['InputMask', g.scalar(-1)], 'InputMask/minusone');

  const t = desc.trunk;
  let cur = g.node('Add', [g.conv('InputSpatial', t.initialConv), g.matmul('InputGlobal', t.initialMatMul)], `${t.name}/initbias`);
  if (hasMeta) {
    const m = t.meta;
    let x = g.matmul('InputMeta', m.mul1);
    x = g.act(g.matbias(x, m.bias1), m.act1);
    x = g.matmul(x, m.mul2);
    x = g.act(g.matbias(x, m.bias2), m.act2);
    x = g.matmul(x, m.mul3);
    cur = g.node('Add', [cur, x], `${t.name}/initmetabias`);
  }
  cur = g.stack(cur, t.blocks);
  let tip = g.bn(cur, t.tipBN);
  tip = g.mask(g.act(tip, t.tipAct), `${t.name}/tip`);

  // Policy head
  const ph = desc.policyHead;
  let g1 = g.convBN(tip, ph.g1Conv, ph.g1BN);
  g1 = g.mask(g.act(g1, ph.g1Act), `${ph.name}/g1`);
  const pgpool = g.gpool(g1, `${ph.name}/g`, false);
  const ps = ph.p1BN.mergedScale;
  const p1 = g.conv(tip, ph.p1Conv, { scale: ps, bias: ph.p1BN.mergedBias });
  const gbias = g.matmul(pgpool, ph.gpoolToBiasMul, { scale: ps });
  let p1b = g.node('Add', [p1, gbias], `${ph.name}/gpbias`);
  p1b = g.mask(g.act(p1b, ph.p1Act), `${ph.name}/p1`);
  const policy = g.conv(p1b, ph.p2Conv);
  let pass;
  if (desc.modelVersion >= 15) {
    let pm = g.matmul(pgpool, ph.gpoolToPassMul);
    pm = g.act(g.matbias(pm, ph.gpoolToPassBias), ph.passAct);
    pass = g.matmul(pm, ph.gpoolToPassMul2);
  } else {
    pass = g.matmul(pgpool, ph.gpoolToPassMul);
  }

  // Value head
  const vh = desc.valueHead;
  let v1 = g.convBN(tip, vh.v1Conv, vh.v1BN);
  v1 = g.mask(g.act(v1, vh.v1Act), `${vh.name}/v1`);
  const vgpool = g.gpool(v1, `${vh.name}/v`, true);
  let v2 = g.act(g.matbias(g.matmul(vgpool, vh.v2Mul), vh.v2Bias), vh.v2Act);
  const v3 = g.matbias(g.matmul(v2, vh.v3Mul), vh.v3Bias);
  const sv3 = g.matbias(g.matmul(v2, vh.sv3Mul), vh.sv3Bias);
  const own = g.conv(v1, vh.ownershipConv);

  g.rename(pass, 'OutputPolicyPass');
  g.rename(policy, 'OutputPolicy');
  g.rename(v3, 'OutputValue');
  g.rename(sv3, 'OutputScoreValue');
  g.rename(own, 'OutputOwnership');

  // ---- serialize ----
  const graph = new Msg();
  for (const n of g.nodes) {
    const nm = new Msg();
    for (const i of n.inputs) nm.string(1, i);
    for (const o of n.outputs) nm.string(2, o);
    nm.string(3, n.name).string(4, n.op);
    for (const a of n.attrs) nm.msg(5, a);
    graph.msg(1, nm);
  }
  graph.string(2, desc.name);
  for (const init of g.inits) graph.msg(5, init);
  const F = DT.FLOAT;
  graph.msg(11, valueInfo('InputSpatial', F, ['batch', desc.numInputChannels, 'height', 'width']));
  graph.msg(11, valueInfo('InputGlobal', F, ['batch', desc.numInputGlobalChannels, 1, 1]));
  if (hasMeta) graph.msg(11, valueInfo('InputMeta', F, ['batch', desc.numInputMetaChannels, 1, 1]));
  graph.msg(11, valueInfo('InputMask', F, ['batch', 1, 'height', 'width']));
  graph.msg(12, valueInfo('OutputPolicyPass', F, ['batch', desc.numPolicyChannels, 1, 1]));
  graph.msg(12, valueInfo('OutputPolicy', F, ['batch', desc.numPolicyChannels, 'height', 'width']));
  graph.msg(12, valueInfo('OutputValue', F, ['batch', desc.numValueChannels, 1, 1]));
  graph.msg(12, valueInfo('OutputScoreValue', F, ['batch', desc.numScoreValueChannels, 1, 1]));
  graph.msg(12, valueInfo('OutputOwnership', F, ['batch', desc.numOwnershipChannels, 'height', 'width']));

  const meta = modelInfo(desc);
  const model = new Msg().int(1, 9).string(2, 'igo3d-katago-converter');
  model.msg(7, graph);
  model.msg(8, new Msg().string(1, '').int(2, 18));
  for (const [k, v] of Object.entries(meta)) model.msg(14, new Msg().string(1, `igo3d.${k}`).string(2, String(v)));
  return { bytes: model.toBytes(), info: meta };
}

export function modelInfo(desc) {
  return {
    name: desc.name,
    modelVersion: desc.modelVersion,
    numInputChannels: desc.numInputChannels,
    numInputGlobalChannels: desc.numInputGlobalChannels,
    numInputMetaChannels: desc.numInputMetaChannels,
    numPolicyChannels: desc.numPolicyChannels,
    numValueChannels: desc.numValueChannels,
    numScoreValueChannels: desc.numScoreValueChannels,
    numOwnershipChannels: desc.numOwnershipChannels,
    metaEncoderVersion: desc.metaEncoderVersion,
    preferPassAliveUnderSuicideRules: desc.preferPassAliveUnderSuicideRules,
    preferExcludeTerritoryAdjacentToAtari: desc.preferExcludeTerritoryAdjacentToAtari,
    ...desc.postProcess,
  };
}
