#!/usr/bin/env node
// Convert a KataGo .bin.gz network into an ONNX file usable in the browser.
// Usage: node scripts/convert-katago.mjs <input.bin.gz> <output.onnx> [--fp32]
import { readFileSync, writeFileSync } from 'node:fs';
import { parseKataGoModel } from './lib/katago-model.mjs';
import { buildOnnx } from './lib/build-onnx.mjs';

export function convertFile(input, output, { fp16Weights = true } = {}) {
  const raw = readFileSync(input);
  const desc = parseKataGoModel(raw, { gzipped: input.endsWith('.gz') });
  const { bytes, info } = buildOnnx(desc, { fp16Weights });
  writeFileSync(output, bytes);
  return info;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [input, output, flag] = process.argv.slice(2);
  if (!input || !output) {
    console.error('Usage: node scripts/convert-katago.mjs <input.bin.gz> <output.onnx> [--fp32]');
    process.exit(1);
  }
  const t0 = Date.now();
  const info = convertFile(input, output, { fp16Weights: flag !== '--fp32' });
  console.log(`Converted ${info.name} (model version ${info.modelVersion}) in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${output}`);
}
