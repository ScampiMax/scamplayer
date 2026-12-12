'use strict';
/* Scamplayer – Opus in contenitore Ogg.
   All'import i file MP2 (.mus, .mpg…) possono essere convertiti in Opus invece che in WAV: occupano circa 6 volte meno.
   Codifica con WebCodecs (AudioEncoder, Chrome/Edge), tutto sul tablet e senza rete; il file .opus/.ogg lo scriviamo qui.
   Per i file lunghi (loop, forma d'onda, analisi) si decodifica solo il tratto che serve con AudioDecoder,
   perché un pezzo di Ogg tagliato a caso non si può passare a decodeAudioData come si fa con WAV e MP3. */
const OPUS = (() => {
  const SR = 48000, PREROLL = 3840;            // Opus decodifica sempre a 48 kHz; 80 ms prima del punto voluto per stabilizzarsi
  const TYPE = 'audio/ogg; codecs=opus';

  async function supported() {
    try {
      if (typeof AudioEncoder === 'undefined' || typeof AudioDecoder === 'undefined') return false;
      const c = { codec: 'opus', sampleRate: SR, numberOfChannels: 2 };
      return (await AudioEncoder.isConfigSupported(Object.assign({ bitrate: 192000 }, c))).supported && (await AudioDecoder.isConfigSupported(c)).supported;
    } catch (e) { return false; }
  }

  /* ---------------- Ogg ---------------- */
  const CRC = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; CRC[i] = r >>> 0; }
  const crc = b => { let c = 0; for (let i = 0; i < b.length; i++) c = ((c << 8) ^ CRC[((c >>> 24) ^ b[i]) & 255]) >>> 0; return c; };
  function page(packets, granule, flags, serial, seq) {
    const lace = []; for (const p of packets) { let n = p.length; while (n >= 255) { lace.push(255); n -= 255; } lace.push(n); }
    const body = packets.reduce((a, p) => a + p.length, 0), out = new Uint8Array(27 + lace.length + body), dv = new DataView(out.buffer);
    out.set([79, 103, 103, 83], 0); out[5] = flags;
    dv.setUint32(6, granule % 4294967296, true); dv.setUint32(10, Math.floor(granule / 4294967296), true);
    dv.setUint32(14, serial, true); dv.setUint32(18, seq, true); out[26] = lace.length; out.set(lace, 27);
    let o = 27 + lace.length; for (const p of packets) { out.set(p, o); o += p.length; }
    dv.setUint32(22, crc(out), true);
    return out;
  }
  function opusHead(ch, pre, inRate) {
    const h = new Uint8Array(19), dv = new DataView(h.buffer);
    h.set([79, 112, 117, 115, 72, 101, 97, 100], 0); h[8] = 1; h[9] = ch; dv.setUint16(10, pre, true); dv.setUint32(12, inRate, true);
    return h;
  }
  function opusTags() {
    const v = new TextEncoder().encode('Scamplayer'), t = new Uint8Array(8 + 4 + v.length + 4), dv = new DataView(t.buffer);
    t.set([79, 112, 117, 115, 84, 97, 103, 115], 0); dv.setUint32(8, v.length, true); t.set(v, 12);
    return t;
  }
  // campioni (a 48 kHz) di un pacchetto Opus, dal byte TOC
  function packetSamples(p) {
    if (!p.length) return 0;
    const toc = p[0], cfg = toc >> 3, c = toc & 3;
    const fs = cfg < 12 ? [480, 960, 1920, 2880][cfg & 3] : cfg < 16 ? [480, 960][cfg & 1] : [120, 240, 480, 960][cfg & 3];
    const n = c === 0 ? 1 : c < 3 ? 2 : (p.length > 1 ? p[1] & 63 : 0);
    return fs * n;
  }

  /* ---------------- codifica -> Ogg Opus ---------------- */
  // push(dati interleaved, formato 's16'|'f32', sr, ch) a pezzi, poi finish(): Blob Ogg Opus
  function encoder(kbps) {
    let enc = null, err = null, head = null, ch = 0, sr = 0, frames = 0, ts = 0;
    const pkts = [];
    const start = (r, c) => {
      sr = r; ch = c;
      enc = new AudioEncoder({ output: (k, m) => { const d = new Uint8Array(k.byteLength); k.copyTo(d); pkts.push(d); if (m && m.decoderConfig && m.decoderConfig.description && !head) head = new Uint8Array(m.decoderConfig.description.buffer || m.decoderConfig.description); }, error: e => { err = e; } });
      enc.configure({ codec: 'opus', sampleRate: sr, numberOfChannels: ch, bitrate: Math.round(kbps * 1000 * (ch === 1 ? 0.5 : 1)), opus: { complexity: 10, frameDuration: 20000 } });
    };
    const feed = async (pcm, fmt, r, c) => {
      if (!enc) start(r, c);
      if (err) throw err;
      const n = pcm.length / c;
      enc.encode(new AudioData({ format: fmt, sampleRate: r, numberOfFrames: n, numberOfChannels: c, timestamp: Math.round(ts), data: pcm }));
      ts += n * 1e6 / r;
      while (enc.encodeQueueSize > 4) await new Promise(ok => setTimeout(ok, 0));
      return n;
    };
    return {
      push: async (pcm, fmt, r, c) => { frames += await feed(pcm, fmt, r, c); },
      started: () => !!enc,
      async finish() {
        if (!enc) throw new Error('no audio');
        // un po' di silenzio in fondo: l'encoder è in ritardo di pre-skip campioni, senza questo l'ultimo pezzetto andrebbe perso
        await feed(new Float32Array(Math.ceil(sr * 0.04) * ch), 'f32', sr, ch);
        await enc.flush(); enc.close(); if (err) throw err;
        let pre = 312;
        if (head && head.length >= 12 && head[0] === 79 && head[4] === 72) pre = head[10] | head[11] << 8;
        const total = Math.round(frames * SR / sr) + pre;      // posizione finale (granule) = campioni veri + pre-skip
        const serial = (Math.random() * 4294967295) >>> 0, out = [];
        let seq = 0, g = 0, cur = [], segs = 0;
        out.push(page([opusHead(ch, pre, sr)], 0, 2, serial, seq++));
        out.push(page([opusTags()], 0, 0, serial, seq++));
        for (let i = 0; i < pkts.length; i++) {
          const p = pkts[i], ns = Math.floor(p.length / 255) + 1;
          if (cur.length && (segs + ns > 255 || cur.length >= 50)) { out.push(page(cur, Math.min(g, total), 0, serial, seq++)); cur = []; segs = 0; }
          if (g >= total) break;
          cur.push(p); segs += ns; g += packetSamples(p);
        }
        out.push(page(cur, total, 4, serial, seq++));
        return new Blob(out, { type: TYPE });
      }
    };
  }
  // blob: file .mus/.mpg…; kbps: bitrate stereo. Restituisce un Blob Ogg Opus (o MP3 se dentro c'è Layer III)
  async function fromMP2(blob, kbps = 192, onProgress = () => {}) {
    const b = new Uint8Array(await blob.arrayBuffer()), E = encoder(kbps);
    const r = await MP2.decode(b, f => onProgress(f * 0.98), () => new Promise(ok => setTimeout(ok, 0)), (pcm, sr, ch) => E.push(pcm, 's16', sr, ch));
    if (r.mp3 !== undefined) return new Blob([r.bytes.subarray(r.mp3)], { type: 'audio/mpeg' });
    if (!r.frames || !E.started()) throw new Error('no MPEG audio found');
    const out = await E.finish(); onProgress(1); return out;
  }
  // blob WAV; w: {f (1 PCM, 3 float), ch, sr, bits, off, size} come lo legge il motore. Solo mono e stereo
  async function fromWav(blob, w, kbps = 192, onProgress = () => {}) {
    if (w.ch > 2 || !(await AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: w.sr, numberOfChannels: w.ch, bitrate: kbps * 1000 })).supported) throw new Error('this WAV can\'t be converted to Opus');
    const E = encoder(kbps), bs = w.bits / 8, fb = bs * w.ch, tot = Math.floor(w.size / fb), step = w.sr * 2;
    for (let f0 = 0; f0 < tot; f0 += step) {
      const nf = Math.min(step, tot - f0), dv = new DataView(await blob.slice(w.off + f0 * fb, w.off + (f0 + nf) * fb).arrayBuffer()), n = nf * w.ch;
      let pcm;
      if (w.f === 1 && bs === 2) { pcm = new Int16Array(n); for (let i = 0; i < n; i++) pcm[i] = dv.getInt16(i * 2, true); await E.push(pcm, 's16', w.sr, w.ch); }
      else {
        pcm = new Float32Array(n);
        for (let i = 0; i < n; i++) { const o = i * bs;
          pcm[i] = w.f === 3 ? (bs === 8 ? dv.getFloat64(o, true) : dv.getFloat32(o, true)) : bs === 3 ? (dv.getUint8(o) | dv.getUint8(o + 1) << 8 | dv.getInt8(o + 2) << 16) / 8388608
            : bs === 4 ? dv.getInt32(o, true) / 2147483648 : (dv.getUint8(o) - 128) / 128; }
        await E.push(pcm, 'f32', w.sr, w.ch);
      }
      onProgress((f0 + nf) / tot * 0.98);
    }
    const out = await E.finish(); onProgress(1); return out;
  }

  /* ---------------- lettura: indice dei pacchetti ---------------- */
  const OGGS = [79, 103, 103, 83];
  async function isOpus(blob) {
    if (!blob || blob.size < 47) return false;
    const h = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
    if (!OGGS.every((v, i) => h[i] === v)) return false;
    const o = 27 + h[26]; return o + 8 <= h.length && String.fromCharCode(...h.subarray(o, o + 8)) === 'OpusHead';
  }
  // {ch, pre, n, off, len, s (campione di inizio, pre-skip compreso), parts (pacchetti divisi tra due pagine), total, dur}
  async function index(blob) {
    const b = new Uint8Array(await blob.arrayBuffer());
    let p = 0, ch = 0, pre = 0, fam = 0, np = 0, s = 0, last = 0, pend = null, head = null;
    const off = [], len = [], st = [], parts = new Map();
    while (p + 27 <= b.length) {
      if (b[p] !== 79 || b[p + 1] !== 103 || b[p + 2] !== 103 || b[p + 3] !== 83) { p++; continue; }
      const nseg = b[p + 26], dv = new DataView(b.buffer, b.byteOffset + p);
      const gr = dv.getUint32(6, true) + dv.getUint32(10, true) * 4294967296;
      let o = p + 27 + nseg;
      if (o > b.length) break;
      for (let i = 0; i < nseg; i++) {
        const L = b[p + 27 + i];
        if (!pend) pend = [[o, 0]];
        pend[pend.length - 1][1] += L; o += L;
        if (L < 255) {                                      // pacchetto completo
          const segs = pend; pend = null;
          if (np === 0) { head = b.slice(segs[0][0], segs[0][0] + segs[0][1]); ch = b[segs[0][0] + 9]; pre = b[segs[0][0] + 10] | b[segs[0][0] + 11] << 8; fam = b[segs[0][0] + 18]; }
          else if (np > 1) {
            const k = off.length, first = b.subarray(segs[0][0], segs[0][0] + Math.min(2, segs[0][1]));
            off.push(segs[0][0]); len.push(segs.reduce((a, x) => a + x[1], 0)); st.push(s);
            if (segs.length > 1) parts.set(k, segs);
            s += packetSamples(segs.length > 1 && first.length < 2 ? new Uint8Array([first[0], b[segs[1][0]]]) : first);
          }
          np++;
        }
      }
      if (pend) pend.push([o, 0]);                         // il pacchetto continua nella pagina dopo
      if (dv.getUint32(10, true) !== 0xffffffff) last = gr;   // −1: nessun pacchetto finisce qui
      p = o;
    }
    if (np < 2 || !ch) throw new Error('not an Opus file');
    if (fam !== 0 || ch > 2) throw new Error('Opus with more than 2 channels is not supported');
    const total = Math.max(0, Math.min(last || s, s) - pre);
    return { ch, pre, n: off.length, off, len, s: st, parts, total, dur: total / SR, head };
  }

  /* ---------------- decodifica di tratti ---------------- */
  // campioni float per canale da un AudioData; Safari può non saper convertire il formato: si legge quello nativo
  function pcm(ad, a, n, ch) {
    try { const out = []; for (let c = 0; c < ch; c++) { const d = new Float32Array(n); ad.copyTo(d, { planeIndex: c, frameOffset: a, frameCount: n, format: 'f32-planar' }); out.push(d); } return out; }
    catch (x) {
      const f = ad.format, nc = ad.numberOfChannels, planar = /planar/.test(f), T = /^s16/.test(f) ? Int16Array : /^s32/.test(f) ? Int32Array : /^u8/.test(f) ? Uint8Array : Float32Array;
      const k = T === Int16Array ? 1 / 32768 : T === Int32Array ? 1 / 2147483648 : 1, z = T === Uint8Array ? 128 : 0, sc = T === Uint8Array ? 1 / 128 : k;
      const out = Array.from({ length: ch }, () => new Float32Array(n));
      if (planar) for (let c = 0; c < ch; c++) { const src = new T(ad.numberOfFrames); ad.copyTo(src, { planeIndex: Math.min(c, nc - 1) }); for (let i = 0; i < n; i++) out[c][i] = (src[a + i] - z) * sc; }
      else { const src = new T(ad.numberOfFrames * nc); ad.copyTo(src, { planeIndex: 0 }); for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) out[c][i] = (src[(a + i) * nc + Math.min(c, nc - 1)] - z) * sc; }
      return out;
    }
  }
  const SAFARI = typeof navigator !== 'undefined' && /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent);
  // ranges: [[t0, t1], …] in secondi; onData(i, canali Float32Array[], campione di partenza dentro il tratto i)
  // Chrome rifà i tempi in uscita come una linea continua dal primo pacchetto: per questo ogni tratto ha il suo giro (flush + reset)
  async function decode(blob, idx, ranges, onData) {
    let err = null, m = null;
    const cfg = { codec: 'opus', sampleRate: SR, numberOfChannels: idx.ch };
    // Safari: se non accetta la configurazione nuda, le si dà l'intestazione OpusHead del file
    if (SAFARI && idx.head) { try { if (!(await AudioDecoder.isConfigSupported(cfg)).supported) cfg.description = idx.head; } catch (x) { cfg.description = idx.head; } }
    const dec = new AudioDecoder({
      output: ad => {
        try {
          if (!m) return;
          const raw = Math.round(ad.timestamp * SR / 1e6), a = Math.max(0, m.s0 - raw), e = Math.min(ad.numberOfFrames, m.s1 - raw);
          if (e > a) {
            onData(m.ri, pcm(ad, a, e - a, idx.ch), raw + a - m.s0);
          }
        } catch (x) { err = x; } finally { ad.close(); }
      },
      error: e => { err = e; }
    });
    const S = idx.s, find = v => { let lo = 0, hi = idx.n; while (lo < hi) { const k = (lo + hi) >> 1; if (S[k] < v) lo = k + 1; else hi = k; } return lo; };
    try {
      for (let ri = 0; ri < ranges.length; ri++) {
        const s0 = idx.pre + Math.max(0, Math.floor(ranges[ri][0] * SR)), s1 = idx.pre + Math.min(idx.total, Math.ceil(ranges[ri][1] * SR));
        if (s1 <= s0) continue;
        if (dec.state === 'configured') { await dec.flush(); dec.reset(); }
        dec.configure(cfg); m = { ri, s0, s1 };
        let i = Math.max(0, find(s0 - PREROLL) - 1); const j = Math.min(idx.n, find(s1));
        // si legge dal file solo il tratto che serve, a blocchi
        while (i < j) {
          const k = Math.min(j, i + 500), a = idx.off[i], z = idx.parts.has(k - 1) ? (x => x[x.length - 1][0] + x[x.length - 1][1])(idx.parts.get(k - 1)) : idx.off[k - 1] + idx.len[k - 1];
          const buf = new Uint8Array(await blob.slice(a, z).arrayBuffer());
          for (; i < k; i++) {
            if (err) throw err;
            let d;
            if (idx.parts.has(i)) { d = new Uint8Array(idx.len[i]); let o = 0; for (const [po, pl] of idx.parts.get(i)) { d.set(buf.subarray(po - a, po - a + pl), o); o += pl; } }
            else d = buf.subarray(idx.off[i] - a, idx.off[i] - a + idx.len[i]);
            dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(S[i] * 1e6 / SR), data: d }));
            if (dec.decodeQueueSize > 64) await new Promise(ok => setTimeout(ok, 0));
          }
        }
      }
      if (dec.state === 'configured') await dec.flush();
    } finally { if (dec.state !== 'closed') dec.close(); }
    if (err) throw err;
  }
  // un tratto intero in memoria: {ch: Float32Array[], t0 (s), sr}
  async function range(blob, idx, t0, t1) {
    t0 = Math.max(0, t0); t1 = Math.min(idx.dur, t1);
    const n = Math.max(1, Math.ceil(t1 * SR) - Math.floor(t0 * SR)), chs = Array.from({ length: idx.ch }, () => new Float32Array(n));
    await decode(blob, idx, [[t0, t1]], (_, d, at) => { for (let c = 0; c < d.length; c++) { if (at + d[c].length > n) d[c] = d[c].subarray(0, n - at); chs[c].set(d[c], at); } });
    return { ch: chs, t0: Math.floor(t0 * SR) / SR, sr: SR };
  }

  return { TYPE, SR, supported, fromMP2, fromWav, isOpus, index, decode, range, packetSamples };
})();
if (typeof module !== 'undefined') module.exports = OPUS;
