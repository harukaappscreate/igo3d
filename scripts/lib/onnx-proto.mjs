// Minimal, dependency-free protobuf writer for the subset of the ONNX schema we emit.
// Field numbers follow onnx.proto (Apache-2.0 schema, https://github.com/onnx/onnx).

const enc = new TextEncoder();

export class Msg {
  constructor() {
    this.parts = [];
    this.len = 0;
  }
  _push(u8) {
    this.parts.push(u8);
    this.len += u8.length;
  }
  _varint(v) {
    let n = BigInt.asUintN(64, BigInt(v));
    const out = [];
    do {
      let byte = Number(n & 0x7fn);
      n >>= 7n;
      if (n > 0n) byte |= 0x80;
      out.push(byte);
    } while (n > 0n);
    this._push(Uint8Array.from(out));
  }
  _tag(field, wire) {
    this._varint((field << 3) | wire);
  }
  int(field, v) {
    this._tag(field, 0);
    this._varint(v);
    return this;
  }
  ints(field, arr) {
    for (const v of arr) this.int(field, v);
    return this;
  }
  float(field, f) {
    this._tag(field, 5);
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, f, true);
    this._push(b);
    return this;
  }
  bytes(field, u8) {
    this._tag(field, 2);
    this._varint(u8.length);
    this._push(u8);
    return this;
  }
  string(field, s) {
    return this.bytes(field, enc.encode(s));
  }
  msg(field, m) {
    this._tag(field, 2);
    this._varint(m.len);
    for (const p of m.parts) this._push(p);
    return this;
  }
  toBytes() {
    const out = new Uint8Array(this.len);
    let o = 0;
    for (const p of this.parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
}

export const DT = { FLOAT: 1, INT64: 7, FLOAT16: 10 };
export const AT = { FLOAT: 1, INT: 2, STRING: 3, FLOATS: 6, INTS: 7 };

export function attrInt(name, v) {
  return new Msg().string(1, name).int(20, AT.INT).int(3, v);
}
export function attrInts(name, arr) {
  return new Msg().string(1, name).int(20, AT.INTS).ints(8, arr);
}

export function tensorProto(name, dataType, dims, rawBytes) {
  return new Msg().ints(1, dims).int(2, dataType).string(8, name).bytes(9, rawBytes);
}

export function valueInfo(name, elemType, dims) {
  const shape = new Msg();
  for (const d of dims) {
    const dim = new Msg();
    if (typeof d === 'string') dim.string(2, d);
    else dim.int(1, d);
    shape.msg(1, dim);
  }
  const tensorType = new Msg().int(1, elemType).msg(2, shape);
  const type = new Msg().msg(1, tensorType);
  return new Msg().string(1, name).msg(2, type);
}

// IEEE754 float32 -> float16 bits (round to nearest even).
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
export function toHalf(v) {
  f32[0] = v;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = (x >>> 23) & 0xff;
  let mant = x & 0x7fffff;
  if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0);
  exp = exp - 127 + 15;
  if (exp >= 0x1f) return sign | 0x7c00;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant |= 0x800000;
    const shift = 14 - exp;
    let half = mant >> shift;
    const rem = mant & ((1 << shift) - 1);
    const mid = 1 << (shift - 1);
    if (rem > mid || (rem === mid && (half & 1))) half++;
    return sign | half;
  }
  let half = (exp << 10) | (mant >> 13);
  const rem = mant & 0x1fff;
  if (rem > 0x1000 || (rem === 0x1000 && (half & 1))) half++;
  return sign | half;
}
