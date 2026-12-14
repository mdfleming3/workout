// Records every Yoga Nidra line in client/index.html with Kokoro (am_michael, 0.85x) as MP3,
// into client/voice/, plus client/voice/manifest.json mapping line text -> file.
// Usage (from tools/voice): npm install, then node render.mjs ../../client
import { KokoroTTS } from 'kokoro-js';
import { Mp3Encoder } from '@breezystack/lamejs';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const client = process.argv[2];
const html = readFileSync(join(client, 'index.html'), 'utf8');
const start = html.indexOf('const BODY_RIGHT');
const end = html.indexOf('/**', html.indexOf('function nidraPlan'));
const NIDRA_LENGTHS = [15, 20, 30, 45];
const nidraPlan = new Function(`${html.slice(start, end)}; return nidraPlan;`)();
const testLine = html.match(/const NIDRA_TEST = '([^']+)'/)?.[1];

const texts = new Set(testLine ? [testLine] : []);
for (const m of NIDRA_LENGTHS) nidraPlan(m).lines.forEach((l) => texts.add(l.text));
console.log(texts.size, 'lines');

const out = join(client, 'voice');
mkdirSync(out, { recursive: true });
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'fp32', device: 'cpu' });

function mp3(samples, rate) {
  // Trim near-silence at the ends, leave 60 ms, and fade the edges.
  const thr = 0.004;
  let a = 0, b = samples.length - 1;
  while (a < b && Math.abs(samples[a]) < thr) a++;
  while (b > a && Math.abs(samples[b]) < thr) b--;
  const pad = Math.round(rate * 0.06);
  const s = samples.slice(Math.max(0, a - pad), Math.min(samples.length, b + pad));
  const fade = Math.round(rate * 0.02);
  for (let i = 0; i < fade && i < s.length; i++) { s[i] *= i / fade; s[s.length - 1 - i] *= i / fade; }
  const pcm = Int16Array.from(s, (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32767))));
  const enc = new Mp3Encoder(1, rate, 48);
  const parts = [];
  for (let i = 0; i < pcm.length; i += 1152) parts.push(enc.encodeBuffer(pcm.subarray(i, i + 1152)));
  parts.push(enc.flush());
  return Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
}

const manifest = {};
for (const text of texts) {
  const file = createHash('sha1').update(`am_michael|0.85|${text}`).digest('hex').slice(0, 12) + '.mp3';
  manifest[text] = file;
  if (existsSync(join(out, file))) continue;
  const audio = await tts.generate(text, { voice: 'am_michael', speed: 0.85 });
  writeFileSync(join(out, file), mp3(audio.audio, audio.sampling_rate));
  process.stdout.write('.');
}
const keep = new Set([...Object.values(manifest), 'manifest.json']);
for (const f of readdirSync(out)) if (!keep.has(f)) unlinkSync(join(out, f));
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log('\ndone', Object.keys(manifest).length);
