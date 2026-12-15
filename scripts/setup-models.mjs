#!/usr/bin/env node
// Downloads the KataGo networks, converts them to ONNX for the browser, and writes public/models/models.json.
// Also saves the network license text next to them. Run with: npm run setup:model
//
// The networks are not stored in the git repository: they are large and have their own license
// (KataGo Neural Network License, https://katagotraining.org/network_license/).
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync, statSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseKataGoModel } from './lib/katago-model.mjs';
import { buildOnnx } from './lib/build-onnx.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(root, '.cache', 'models');
const outDir = join(root, 'public', 'models');
const licenseDir = join(root, 'public', 'licenses');

export const MODELS = {
  main: {
    name: 'kata1-b18c384nbt-s9996604416-d4316597426',
    url: 'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz',
    out: 'kata1-b18c384nbt.onnx',
  },
  human: {
    name: 'b18c384nbt-humanv0',
    url: 'https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz',
    out: 'b18c384nbt-humanv0.onnx',
  },
};
const LICENSE_URL = 'https://katagotraining.org/network_license/';

const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

async function download(url, dest) {
  const tmp = `${dest}.part`;
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  let got = 0;
  let last = 0;
  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => {
    got += chunk.length;
    if (Date.now() - last > 500) {
      last = Date.now();
      process.stdout.write(`\r  ${mb(got)}${total ? ` / ${mb(total)}` : ''}   `);
    }
  });
  await pipeline(body, createWriteStream(tmp));
  process.stdout.write(`\r  ${mb(got)} downloaded            \n`);
  renameSync(tmp, dest);
}

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<(br|\/p|\/li|\/h[1-6]|\/div|\/pre)\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&rsquo;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function saveNetworkLicense() {
  const dest = join(licenseDir, 'KataGo-Network-License.txt');
  try {
    const res = await fetch(LICENSE_URL);
    if (!res.ok) throw new Error(String(res.status));
    const text = htmlToText(await res.text());
    const start = text.indexOf('KataGo Neural Network License');
    const body = start >= 0 ? text.slice(start) : text;
    writeFileSync(dest, `Source: ${LICENSE_URL}\nRetrieved: ${new Date().toISOString().slice(0, 10)}\n\n${body}\n`);
    console.log(`Saved the network license text to public/licenses/KataGo-Network-License.txt`);
  } catch (e) {
    if (!existsSync(dest)) {
      writeFileSync(
        dest,
        `The KataGo networks used by igo3d are distributed under the KataGo Neural Network License.\nThe full text could not be downloaded automatically (${e.message}); it is available at:\n${LICENSE_URL}\n`,
      );
    }
    console.warn(`Could not download the network license text (${e.message}). See ${LICENSE_URL}`);
  }
}

async function main() {
  const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const force = process.argv.includes('--force');
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  mkdirSync(licenseDir, { recursive: true });
  const manifestPath = join(outDir, 'models.json');
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};

  for (const [key, m] of Object.entries(MODELS)) {
    if (only.length && !only.includes(key)) continue;
    const src = join(cacheDir, `${m.name}.bin.gz`);
    const out = join(outDir, m.out);
    if (!force && existsSync(out) && manifest[key]?.info?.name === m.name) {
      console.log(`${key}: ${m.name} is already installed`);
      continue;
    }
    if (!existsSync(src)) {
      console.log(`${key}: downloading ${m.name}`);
      await download(m.url, src);
    }
    console.log(`${key}: converting to ONNX`);
    const desc = parseKataGoModel(readFileSync(src));
    const { bytes, info } = buildOnnx(desc, { fp16Weights: true });
    writeFileSync(out, bytes);
    manifest[key] = { file: m.out, bytes: statSync(out).size, source: m.url, info };
    console.log(`${key}: wrote public/models/${m.out} (${mb(bytes.length)})`);
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  await saveNetworkLicense();
  console.log('Done. Start the app with: npm run dev');
}

main().catch((e) => {
  console.error(`\nSetup failed: ${e.message}`);
  process.exit(1);
});
