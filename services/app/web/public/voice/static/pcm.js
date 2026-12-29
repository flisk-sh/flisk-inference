// The microphone as 16 kHz mono sound, in pieces of 40 ms. Browsers give 44.1 or 48 kHz; asking for 16 kHz directly is silent on some.
// The method is the one in web/index.html of https://github.com/dkaraush/tinyasr (Apache-2.0).
class Pcm extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.at = 0; this.before = 0; this.beforeSmooth = 0; this.out = []; }
  process(inputs) {
    const c = inputs[0][0];
    if (!c) return true;
    const n = c.length, smooth = new Float32Array(n);
    for (let j = 0; j < n; j++) smooth[j] = this.step >= 2 ? ((j ? c[j - 1] : this.before) + c[j] + (j + 1 < n ? c[j + 1] : c[j])) / 3 : c[j];
    let t = this.at;
    while (t < n - 1) {
      const k = Math.floor(t), a = k < 0 ? this.beforeSmooth : smooth[k];
      this.out.push(a + (smooth[k + 1] - a) * (t - k));
      t += this.step;
    }
    this.at = t - n; this.before = c[n - 1]; this.beforeSmooth = smooth[n - 1];
    if (this.out.length >= 640) { const x = Float32Array.from(this.out); this.out = []; this.port.postMessage(x, [x.buffer]); }
    return true;
  }
}
registerProcessor("pcm", Pcm);
