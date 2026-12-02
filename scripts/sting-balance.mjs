// Measures how loud the Showdown runway stingers sit over the music bed.
// Usage: FF_URL=http://localhost:5173/ node scripts/sting-balance.mjs
// Plays to the runway walk, taps the master bus with an analyser and compares
// the loudest 20 ms frame right after each walker's "boom-clap" stinger with the
// typical (median) bed level between stingers.
import { chromium } from 'playwright-core';

const url = process.env.FF_URL || 'http://localhost:5173/';
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--autoplay-policy=no-user-gesture-required'],
});
const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
await page.addInitScript(() => {
  const orig = AudioContext.prototype.createGain;
  AudioContext.prototype.createGain = function (...args) {
    const node = orig.apply(this, args);
    if (!window.__ffMaster) window.__ffMaster = node;
    return node;
  };
});
await page.goto(url, { waitUntil: 'networkidle' });
await page.locator('[data-act="open-show"]').click();
await page.waitForSelector('.gs-p-lobby');
await page.locator('[data-act="gs-start"]').click();
await page.waitForSelector('.gs-p-intro');
await page.locator('[data-act="gs-dress"]').click();
await page.waitForSelector('.gs-p-dress');
await page.locator('[data-act="gs-ready"]').click();
await page.waitForSelector('.gs-p-walk');
const res = await page.evaluate(
  () =>
    new Promise((done) => {
      const master = window.__ffMaster;
      const an = master.context.createAnalyser();
      an.fftSize = 1024;
      master.connect(an);
      const buf = new Float32Array(an.fftSize);
      const spec = new Float32Array(an.frequencyBinCount);
      const hz = master.context.sampleRate / an.fftSize;
      const frames = [];
      const marks = [];
      const card = document.querySelector('.gs-namecard');
      new MutationObserver(() => card.classList.contains('show') && marks.push(performance.now())).observe(card, { attributes: true });
      const t0 = performance.now();
      const id = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        an.getFloatFrequencyData(spec);
        // Drum band: kick body + clap/snare crack (40-250 Hz and 900-2500 Hz), as summed power.
        let drum = 0;
        spec.forEach((d, k) => {
          const f = k * hz;
          if ((f >= 40 && f <= 250) || (f >= 900 && f <= 2500)) drum += Math.pow(10, d / 10);
        });
        frames.push([performance.now(), Math.sqrt(sum / buf.length), drum]);
        if (performance.now() - t0 > 9000) {
          clearInterval(id);
          done({ frames, marks });
        }
      }, 20);
    }),
);
const db = (x) => 20 * Math.log10(Math.max(x, 1e-6));
const stingPeaks = [];
const bed = [];
const drumPeaks = [];
const drumBed = [];
for (const [i, m] of res.marks.entries()) {
  const next = res.marks[i + 1] ?? m + 1900;
  const win = res.frames.filter(([t]) => t >= m && t < m + 400).map(([, v]) => v);
  if (win.length) stingPeaks.push(Math.max(...win));
  const dwin = res.frames.filter(([t]) => t >= m && t < m + 400).map((f) => f[2]);
  if (dwin.length) drumPeaks.push(Math.max(...dwin));
  drumBed.push(...res.frames.filter(([t]) => t >= m + 900 && t < next - 50).map((f) => f[2]));
  bed.push(...res.frames.filter(([t]) => t >= m + 900 && t < next - 50).map(([, v]) => v));
}
bed.sort((a, b) => a - b);
const bedMed = bed[Math.floor(bed.length / 2)] ?? 0;
const bedP90 = bed[Math.floor(bed.length * 0.9)] ?? 0;
const sting = stingPeaks.reduce((a, b) => a + b, 0) / Math.max(1, stingPeaks.length);
drumBed.sort((a, b) => a - b);
const p10 = (x) => 10 * Math.log10(Math.max(x, 1e-12));
const drumSting = drumPeaks.reduce((a, b) => a + b, 0) / Math.max(1, drumPeaks.length);
const drumBedP90 = drumBed[Math.floor(drumBed.length * 0.9)] ?? 0;
console.log(
  JSON.stringify({
    walkers: res.marks.length,
    bedMedianDb: +db(bedMed).toFixed(1),
    bedP90Db: +db(bedP90).toFixed(1),
    stingPeakDb: +db(sting).toFixed(1),
    stingOverBedDb: +(db(sting) - db(bedP90)).toFixed(1),
    drumStingDb: +p10(drumSting).toFixed(1),
    drumBedP90Db: +p10(drumBedP90).toFixed(1),
    drumOverBedDb: +(p10(drumSting) - p10(drumBedP90)).toFixed(1),
  }),
);
await browser.close();
