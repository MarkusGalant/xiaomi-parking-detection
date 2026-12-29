// Generates assets/horn.wav, two car horn honks:  npm run build:horn
import { writeFile } from 'node:fs/promises';

const RATE = 44_100;
const TONES = [415, 522]; // Hz; car horns usually combine two tones
const HARMONICS = 14;
const HONKS = [
  { start: 0, length: 0.28 },
  { start: 0.4, length: 0.75 },
]; // seconds
const DURATION = 1.25;
const FADE = 0.012;
const PEAK = 0.85;

function horn(t) {
  let sum = 0;
  for (const tone of TONES) {
    for (let n = 1; n <= HARMONICS; n++) {
      const resonance = 1 + 2.2 * Math.exp(-(((tone * n - 2_200) / 900) ** 2)); // the bell boosts ~2 kHz
      sum += (resonance / n ** 0.9) * Math.sin(2 * Math.PI * tone * n * t + n * n * 0.4);
    }
  }
  return sum;
}

function envelope(t) {
  const honk = HONKS.find(({ start, length }) => t >= start && t < start + length);
  if (!honk) return 0;
  const inside = t - honk.start;
  return Math.min(1, inside / FADE, (honk.length - inside) / (FADE * 3));
}

const samples = Float64Array.from({ length: RATE * DURATION }, (_, i) => horn(i / RATE) * envelope(i / RATE));
const gain = (PEAK * 32_767) / samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0);

const wav = Buffer.alloc(44 + samples.length * 2);
wav.write('RIFF', 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); // PCM
wav.writeUInt16LE(1, 22); // mono
wav.writeUInt32LE(RATE, 24);
wav.writeUInt32LE(RATE * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(samples.length * 2, 40);
samples.forEach((s, i) => wav.writeInt16LE(Math.round(s * gain), 44 + i * 2));

await writeFile(new URL('../assets/horn.wav', import.meta.url), wav);
