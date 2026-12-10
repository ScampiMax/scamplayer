'use strict';
/* Scamplayer – audio MPEG Layer II (MP2) per i file .mus, .mpg, .mp2 che il browser non sa leggere.
   All'import il file viene convertito in WAV 16 bit, tutto qui sul tablet: niente rete, funziona offline.
   Legge l'audio grezzo (anche con un'intestazione davanti, come i .MUS di Digas) e i .mpg "program stream"
   con solo audio. Se dentro c'è Layer III (MP3) restituisce l'audio così com'è, perché il browser lo legge già.
   Decoder basato su kjmp2 di Martin J. Fiedler e sul port JavaScript di jsmpeg (Dominic Szablewski, licenza MIT). */
const MP2 = (() => {
  const EXT = /\.(mus|mpg|mpeg|mp2|mpa|m2a)$/i;

  /* ---------------- tabelle ---------------- */
  const SAMPLE_RATE = [44100, 48000, 32000, 0, 22050, 24000, 16000, 0];
  const BIT_RATE = [
    32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384,   // MPEG-1 Layer II
    8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];       // MPEG-2 Layer II (LSF)
  const BR_L1 = [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448];
  const BR_L3 = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const BR_LSF_L13 = [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const BR_LSF_L1 = [32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256];
  const SFV = new Float64Array(64); for (let i = 0; i < 63; i++) SFV[i] = Math.pow(2, -i / 3) / 16384;   // fattori di scala (63 = non valido)
  const WIN = [
    0.0, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -1.0, -1.0, -1.0, -1.0, -1.5, -1.5, -2.0, -2.0, -2.5, -2.5, -3.0, -3.5, -3.5, -4.0, -4.5, -5.0, -5.5,
    -6.5, -7.0, -8.0, -8.5, -9.5, -10.5, -12.0, -13.0, -14.5, -15.5, -17.5, -19.0, -20.5, -22.5, -24.5, -26.5, -29.0, -31.5, -34.0, -36.5, -39.5, -42.5,
    -45.5, -48.5, -52.0, -55.5, -58.5, -62.5, -66.0, -69.5, -73.5, -77.0, -80.5, -84.5, -88.0, -91.5, -95.0, -98.0, -101.0, -104.0, 106.5, 109.0,
    111.0, 112.5, 113.5, 114.0, 114.0, 113.5, 112.0, 110.5, 107.5, 104.0, 100.0, 94.5, 88.5, 81.5, 73.0, 63.5, 53.0, 41.5, 28.5, 14.5, -1.0, -18.0,
    -36.0, -55.5, -76.5, -98.5, -122.0, -147.0, -173.5, -200.5, -229.5, -259.5, -290.5, -322.5, -355.5, -389.5, -424.0, -459.5, -495.5, -532.0,
    -568.5, -605.0, -641.5, -678.0, -714.0, -749.0, -783.5, -817.0, -849.0, -879.5, -908.5, -935.0, -959.5, -981.0, -1000.5, -1016.0, -1028.5,
    -1037.5, -1042.5, -1043.5, -1040.0, -1031.5, 1018.5, 1000.0, 976.0, 946.5, 911.0, 869.5, 822.0, 767.5, 707.0, 640.0, 565.5, 485.0, 397.0,
    302.5, 201.0, 92.5, -22.5, -144.0, -272.5, -407.0, -547.5, -694.0, -846.0, -1003.0, -1165.0, -1331.5, -1502.0, -1675.5, -1852.5, -2031.5,
    -2212.5, -2394.0, -2576.5, -2758.5, -2939.5, -3118.5, -3294.5, -3467.5, -3635.5, -3798.5, -3955.0, -4104.5, -4245.5, -4377.5, -4499.0,
    -4609.5, -4708.0, -4792.5, -4863.5, -4919.0, -4958.0, -4979.5, -4983.0, -4967.5, -4931.5, -4875.0, -4796.0, -4694.5, -4569.5, -4420.0,
    -4246.0, -4046.0, -3820.0, -3567.0, 3287.0, 2979.5, 2644.0, 2280.5, 1888.0, 1467.5, 1018.5, 541.0, 35.0, -499.0, -1061.0, -1650.0, -2266.5,
    -2909.0, -3577.0, -4270.0, -4987.5, -5727.5, -6490.0, -7274.0, -8077.5, -8899.5, -9739.0, -10594.5, -11464.5, -12347.0, -13241.0, -14144.5,
    -15056.0, -15973.5, -16895.5, -17820.0, -18744.5, -19668.0, -20588.0, -21503.0, -22410.5, -23308.5, -24195.0, -25068.5, -25926.5, -26767.0,
    -27589.0, -28389.0, -29166.5, -29919.0, -30644.5, -31342.0, -32009.5, -32645.0, -33247.0, -33814.5, -34346.0, -34839.5, -35295.0, -35710.0,
    -36084.5, -36417.5, -36707.5, -36954.0, -37156.5, -37315.0, -37428.0, -37496.0, 37519.0, 37496.0, 37428.0, 37315.0, 37156.5, 36954.0, 36707.5,
    36417.5, 36084.5, 35710.0, 35295.0, 34839.5, 34346.0, 33814.5, 33247.0, 32645.0, 32009.5, 31342.0, 30644.5, 29919.0, 29166.5, 28389.0,
    27589.0, 26767.0, 25926.5, 25068.5, 24195.0, 23308.5, 22410.5, 21503.0, 20588.0, 19668.0, 18744.5, 17820.0, 16895.5, 15973.5, 15056.0,
    14144.5, 13241.0, 12347.0, 11464.5, 10594.5, 9739.0, 8899.5, 8077.5, 7274.0, 6490.0, 5727.5, 4987.5, 4270.0, 3577.0, 2909.0, 2266.5, 1650.0,
    1061.0, 499.0, -35.0, -541.0, -1018.5, -1467.5, -1888.0, -2280.5, -2644.0, -2979.5, 3287.0, 3567.0, 3820.0, 4046.0, 4246.0, 4420.0, 4569.5,
    4694.5, 4796.0, 4875.0, 4931.5, 4967.5, 4983.0, 4979.5, 4958.0, 4919.0, 4863.5, 4792.5, 4708.0, 4609.5, 4499.0, 4377.5, 4245.5, 4104.5,
    3955.0, 3798.5, 3635.5, 3467.5, 3294.5, 3118.5, 2939.5, 2758.5, 2576.5, 2394.0, 2212.5, 2031.5, 1852.5, 1675.5, 1502.0, 1331.5, 1165.0,
    1003.0, 846.0, 694.0, 547.5, 407.0, 272.5, 144.0, 22.5, -92.5, -201.0, -302.5, -397.0, -485.0, -565.5, -640.0, -707.0, -767.5, -822.0,
    -869.5, -911.0, -946.5, -976.0, -1000.0, 1018.5, 1031.5, 1040.0, 1043.5, 1042.5, 1037.5, 1028.5, 1016.0, 1000.5, 981.0, 959.5, 935.0, 908.5,
    879.5, 849.0, 817.0, 783.5, 749.0, 714.0, 678.0, 641.5, 605.0, 568.5, 532.0, 495.5, 459.5, 424.0, 389.5, 355.5, 322.5, 290.5, 259.5, 229.5,
    200.5, 173.5, 147.0, 122.0, 98.5, 76.5, 55.5, 36.0, 18.0, 1.0, -14.5, -28.5, -41.5, -53.0, -63.5, -73.0, -81.5, -88.5, -94.5, -100.0, -104.0,
    -107.5, -110.5, -112.0, -113.5, -114.0, -114.0, -113.5, -112.5, -111.0, -109.0, 106.5, 104.0, 101.0, 98.0, 95.0, 91.5, 88.0, 84.5, 80.5, 77.0,
    73.5, 69.5, 66.0, 62.5, 58.5, 55.5, 52.0, 48.5, 45.5, 42.5, 39.5, 36.5, 34.0, 31.5, 29.0, 26.5, 24.5, 22.5, 20.5, 19.0, 17.5, 15.5, 14.5,
    13.0, 12.0, 10.5, 9.5, 8.5, 8.0, 7.0, 6.5, 5.5, 5.0, 4.5, 4.0, 3.5, 3.5, 3.0, 2.5, 2.5, 2.0, 2.0, 1.5, 1.5, 1.0, 1.0, 1.0, 1.0, 0.5, 0.5,
    0.5, 0.5, 0.5, 0.5];
  const D = new Float32Array(1024); D.set(WIN, 0); D.set(WIN, 512);
  // tabelle di allocazione (ISO 11172-3 B.2a-d, ISO 13818-3 B.1): passo 1 bitrate per canale -> classe
  const LUT1 = [[0, 0, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2], [0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 2, 2]];
  const TA = 27 | 64, TB = 30 | 64, TC = 8, TD = 12;
  const LUT2 = [[TC, TC, TD], [TA, TA, TA], [TB, TA, TB]];
  const LUT3 = [
    [0x44, 0x44, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34],
    [0x43, 0x43, 0x43, 0x42, 0x42, 0x42, 0x42, 0x42, 0x42, 0x42, 0x42, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31,
      0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20],
    [0x45, 0x45, 0x45, 0x45, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24,
      0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24]];
  const LUT4 = [
    [0, 1, 2, 17], [0, 1, 2, 3, 4, 5, 6, 17], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17],
    [0, 1, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], [0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17],
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]];
  const QT = [[3, 1, 5], [5, 1, 7], [7, 0, 3], [9, 1, 10], [15, 0, 4], [31, 0, 5], [63, 0, 6], [127, 0, 7], [255, 0, 8], [511, 0, 9],
    [1023, 0, 10], [2047, 0, 11], [4095, 0, 12], [8191, 0, 13], [16383, 0, 14], [32767, 0, 15], [65535, 0, 16]]
    .map(([levels, group, bits]) => ({ levels, group, bits }));

  /* ---------------- intestazione dei frame ---------------- */
  // h: 4 byte dell'intestazione -> {layer, lsf, sr, srIdx, brIdx, pad, mode, ext, crc, size} o null
  function header(b, p) {
    if (b[p] !== 0xff || (b[p + 1] & 0xe0) !== 0xe0) return null;
    const ver = (b[p + 1] >> 3) & 3, lay = 4 - ((b[p + 1] >> 1) & 3), bri = b[p + 2] >> 4, sri = (b[p + 2] >> 2) & 3;
    if (ver === 1 || ver === 0 || lay === 4 || bri === 0 || bri === 15 || sri === 3) return null;   // MPEG-2.5, free format: no
    const lsf = ver === 2, pad = (b[p + 2] >> 1) & 1, sr = SAMPLE_RATE[sri + (lsf ? 4 : 0)];
    const br = lay === 2 ? BIT_RATE[bri - 1 + (lsf ? 14 : 0)] : lay === 1 ? (lsf ? BR_LSF_L1 : BR_L1)[bri - 1] : (lsf ? BR_LSF_L13 : BR_L3)[bri - 1];
    const size = lay === 1 ? ((12000 * br / sr | 0) + pad) * 4 : lay === 3 && lsf ? (72000 * br / sr | 0) + pad : (144000 * br / sr | 0) + pad;
    return { layer: lay, lsf, sr, srIdx: sri, brIdx: bri - 1, pad, mode: b[p + 3] >> 6, ext: (b[p + 3] >> 4) & 3, crc: !(b[p + 1] & 1), size };
  }
  // primo frame valido: intestazione seguita da altre 3 coerenti (stesso layer, versione e frequenza)
  function findSync(b, from) {
    for (let p = from; p + 4 <= b.length; p++) {
      const h = header(b, p); if (!h) continue;
      let q = p + h.size, ok = 0;
      while (ok < 3) { if (q + 4 > b.length) break; const n = header(b, q); if (!n || n.layer !== h.layer || n.lsf !== h.lsf || n.sr !== h.sr) break; q += n.size; ok++; }
      if (ok === 3 || (ok > 0 && q + 4 > b.length) || (ok === 0 && p + h.size === b.length)) return p;
    }
    return -1;
  }

  /* ---------------- .mpg program stream: tiene solo i pacchetti audio ---------------- */
  function demuxPS(b) {
    const parts = []; let p = 0, n = 0, sid = -1;
    while (p + 4 <= b.length) {
      if (b[p] !== 0 || b[p + 1] !== 0 || b[p + 2] !== 1) { p++; continue; }
      const id = b[p + 3];
      if (id === 0xba) { p += (b[p + 4] & 0xc0) === 0x40 ? 14 + (b[p + 13] & 7) : 12; continue; }   // pack header MPEG-2 / MPEG-1
      if (id === 0xb9) break;
      if (id < 0xbb || p + 6 > b.length) { p += 4; continue; }
      const len = (b[p + 4] << 8) | b[p + 5], end = Math.min(b.length, p + 6 + len);
      if (id >= 0xc0 && id <= 0xdf && (sid < 0 || id === sid)) {
        sid = id; let q = p + 6;
        if ((b[q] & 0xc0) === 0x80) q += 3 + b[q + 2];               // PES MPEG-2
        else { while (b[q] === 0xff && q < end) q++; if ((b[q] & 0xc0) === 0x40) q += 2; q += (b[q] & 0xf0) === 0x20 ? 5 : (b[q] & 0xf0) === 0x30 ? 10 : 1; }   // PES MPEG-1
        if (q < end) { parts.push(b.subarray(q, end)); n += end - q; }
      }
      p = end;
    }
    const out = new Uint8Array(n); let o = 0; for (const s of parts) { out.set(s, o); o += s.length; }
    return out;
  }

  /* ---------------- decoder Layer II ---------------- */
  function Decoder() {
    this.V = [new Float32Array(1024), new Float32Array(1024)]; this.VPos = 0; this.U = new Float64Array(32);
    this.alloc = [new Array(32), new Array(32)]; this.sfi = [new Uint8Array(32), new Uint8Array(32)];
    this.sf = [[], []]; this.smp = [[], []];
    for (let c = 0; c < 2; c++) for (let i = 0; i < 32; i++) { this.sf[c][i] = [0, 0, 0]; this.smp[c][i] = [0, 0, 0]; }
  }
  // decodifica un frame da b[p]: scrive 1152 campioni in L e R, restituisce il numero di canali (0 = errore)
  Decoder.prototype.frame = function (b, p, h, L, R) {
    let pos = (p + 4) * 8;
    const end = (p + h.size) * 8;
    const read = n => { let v = 0; for (let i = 0; i < n; i++) { v = (v << 1) | ((b[pos >> 3] >> (7 - (pos & 7))) & 1); pos++; } return v; };
    if (h.crc) pos += 16;
    const mono = h.mode === 3, nch = mono ? 1 : 2;
    let bound = h.mode === 1 ? (h.ext + 1) << 2 : mono ? 0 : 32, tab3, sblimit;
    if (h.lsf) { tab3 = 2; sblimit = 30; }
    else { const t2 = LUT1[mono ? 0 : 1][h.brIdx]; tab3 = LUT2[t2][h.srIdx]; sblimit = tab3 & 63; tab3 >>= 6; }
    if (bound > sblimit) bound = sblimit;
    const A = this.alloc, SFI = this.sfi, SF = this.sf, S = this.smp;
    const ra = sb => { const t4 = LUT3[tab3][sb], q = LUT4[t4 & 15][read(t4 >> 4)]; return q ? QT[q - 1] : null; };
    for (let sb = 0; sb < bound; sb++) { A[0][sb] = ra(sb); A[1][sb] = ra(sb); }
    for (let sb = bound; sb < sblimit; sb++) A[0][sb] = A[1][sb] = ra(sb);
    for (let sb = 0; sb < sblimit; sb++) {
      for (let c = 0; c < nch; c++) if (A[c][sb]) SFI[c][sb] = read(2);
      if (mono) SFI[1][sb] = SFI[0][sb];
    }
    for (let sb = 0; sb < sblimit; sb++) {
      for (let c = 0; c < nch; c++) if (A[c][sb]) {
        const f = SF[c][sb];
        switch (SFI[c][sb]) {
          case 0: f[0] = read(6); f[1] = read(6); f[2] = read(6); break;
          case 1: f[0] = f[1] = read(6); f[2] = read(6); break;
          case 2: f[0] = f[1] = f[2] = read(6); break;
          case 3: f[0] = read(6); f[1] = f[2] = read(6); break;
        }
      }
      if (mono) { const a = SF[0][sb], z = SF[1][sb]; z[0] = a[0]; z[1] = a[1]; z[2] = a[2]; }
    }
    if (pos > end) return 0;
    const samples = (c, sb, part) => {
      const q = A[c][sb], s = S[c][sb];
      if (!q) { s[0] = s[1] = s[2] = 0; return; }
      const f = SFV[SF[c][sb][part]], L = q.levels;
      if (q.group) { let v = read(q.bits); s[0] = v % L; v = (v / L) | 0; s[1] = v % L; s[2] = (v / L) | 0; }
      else { s[0] = read(q.bits); s[1] = read(q.bits); s[2] = read(q.bits); }
      for (let k = 0; k < 3; k++) s[k] = (2 * s[k] - L + 1) / L * f;      // requantizzazione esatta (ISO 11172-3 C.1.5.2)
    };
    let out = 0;
    for (let part = 0; part < 3; part++) for (let gr = 0; gr < 4; gr++) {
      for (let sb = 0; sb < bound; sb++) { samples(0, sb, part); samples(1, sb, part); }
      for (let sb = bound; sb < sblimit; sb++) { samples(0, sb, part); const a = S[0][sb], z = S[1][sb]; z[0] = a[0]; z[1] = a[1]; z[2] = a[2]; }
      for (let sb = sblimit; sb < 32; sb++) { const a = S[0][sb], z = S[1][sb]; a[0] = a[1] = a[2] = z[0] = z[1] = z[2] = 0; }
      for (let ss = 0; ss < 3; ss++) {
        this.VPos = (this.VPos - 64) & 1023;
        for (let c = 0; c < nch; c++) {
          const V = this.V[c], U = this.U; matrix(S[c], ss, V, this.VPos); U.fill(0);
          let di = 512 - (this.VPos >> 1), vi = (this.VPos % 128) >> 1;
          while (vi < 1024) { for (let i = 0; i < 32; ++i) U[i] += D[di++] * V[vi++]; vi += 96; di += 32; }
          vi = (96 + 1024) - vi; di -= 480;
          while (vi < 1024) { for (let i = 0; i < 32; ++i) U[i] += D[di++] * V[vi++]; vi += 96; di += 32; }
          const o = c ? R : L; for (let j = 0; j < 32; j++) o[out + j] = U[j];
        }
        out += 32;
      }
    }
    return pos <= end ? nch : 0;
  };

  function matrix(s, ss, d, dp) {
    let t01, t02, t03, t04, t05, t06, t07, t08, t09, t10, t11, t12, t13, t14, t15, t16, t17, t18, t19, t20, t21, t22, t23, t24, t25, t26, t27, t28, t29, t30, t31, t32, t33;
    t01 = s[0][ss] + s[31][ss]; t02 = (s[0][ss] - s[31][ss]) * 0.500602998235;
    t03 = s[1][ss] + s[30][ss]; t04 = (s[1][ss] - s[30][ss]) * 0.505470959898;
    t05 = s[2][ss] + s[29][ss]; t06 = (s[2][ss] - s[29][ss]) * 0.515447309923;
    t07 = s[3][ss] + s[28][ss]; t08 = (s[3][ss] - s[28][ss]) * 0.53104259109;
    t09 = s[4][ss] + s[27][ss]; t10 = (s[4][ss] - s[27][ss]) * 0.553103896034;
    t11 = s[5][ss] + s[26][ss]; t12 = (s[5][ss] - s[26][ss]) * 0.582934968206;
    t13 = s[6][ss] + s[25][ss]; t14 = (s[6][ss] - s[25][ss]) * 0.622504123036;
    t15 = s[7][ss] + s[24][ss]; t16 = (s[7][ss] - s[24][ss]) * 0.674808341455;
    t17 = s[8][ss] + s[23][ss]; t18 = (s[8][ss] - s[23][ss]) * 0.744536271002;
    t19 = s[9][ss] + s[22][ss]; t20 = (s[9][ss] - s[22][ss]) * 0.839349645416;
    t21 = s[10][ss] + s[21][ss]; t22 = (s[10][ss] - s[21][ss]) * 0.972568237862;
    t23 = s[11][ss] + s[20][ss]; t24 = (s[11][ss] - s[20][ss]) * 1.16943993343;
    t25 = s[12][ss] + s[19][ss]; t26 = (s[12][ss] - s[19][ss]) * 1.48416461631;
    t27 = s[13][ss] + s[18][ss]; t28 = (s[13][ss] - s[18][ss]) * 2.05778100995;
    t29 = s[14][ss] + s[17][ss]; t30 = (s[14][ss] - s[17][ss]) * 3.40760841847;
    t31 = s[15][ss] + s[16][ss]; t32 = (s[15][ss] - s[16][ss]) * 10.1900081235;
    t33 = t01 + t31; t31 = (t01 - t31) * 0.502419286188;
    t01 = t03 + t29; t29 = (t03 - t29) * 0.52249861494;
    t03 = t05 + t27; t27 = (t05 - t27) * 0.566944034816;
    t05 = t07 + t25; t25 = (t07 - t25) * 0.64682178336;
    t07 = t09 + t23; t23 = (t09 - t23) * 0.788154623451;
    t09 = t11 + t21; t21 = (t11 - t21) * 1.06067768599;
    t11 = t13 + t19; t19 = (t13 - t19) * 1.72244709824;
    t13 = t15 + t17; t17 = (t15 - t17) * 5.10114861869;
    t15 = t33 + t13; t13 = (t33 - t13) * 0.509795579104;
    t33 = t01 + t11; t01 = (t01 - t11) * 0.601344886935;
    t11 = t03 + t09; t09 = (t03 - t09) * 0.899976223136;
    t03 = t05 + t07; t07 = (t05 - t07) * 2.56291544774;
    t05 = t15 + t03; t15 = (t15 - t03) * 0.541196100146;
    t03 = t33 + t11; t11 = (t33 - t11) * 1.30656296488;
    t33 = t05 + t03; t05 = (t05 - t03) * 0.707106781187;
    t03 = t15 + t11; t15 = (t15 - t11) * 0.707106781187;
    t03 += t15;
    t11 = t13 + t07; t13 = (t13 - t07) * 0.541196100146;
    t07 = t01 + t09; t09 = (t01 - t09) * 1.30656296488;
    t01 = t11 + t07; t07 = (t11 - t07) * 0.707106781187;
    t11 = t13 + t09; t13 = (t13 - t09) * 0.707106781187;
    t11 += t13; t01 += t11;
    t11 += t07; t07 += t13;
    t09 = t31 + t17; t31 = (t31 - t17) * 0.509795579104;
    t17 = t29 + t19; t29 = (t29 - t19) * 0.601344886935;
    t19 = t27 + t21; t21 = (t27 - t21) * 0.899976223136;
    t27 = t25 + t23; t23 = (t25 - t23) * 2.56291544774;
    t25 = t09 + t27; t09 = (t09 - t27) * 0.541196100146;
    t27 = t17 + t19; t19 = (t17 - t19) * 1.30656296488;
    t17 = t25 + t27; t27 = (t25 - t27) * 0.707106781187;
    t25 = t09 + t19; t19 = (t09 - t19) * 0.707106781187;
    t25 += t19;
    t09 = t31 + t23; t31 = (t31 - t23) * 0.541196100146;
    t23 = t29 + t21; t21 = (t29 - t21) * 1.30656296488;
    t29 = t09 + t23; t23 = (t09 - t23) * 0.707106781187;
    t09 = t31 + t21; t31 = (t31 - t21) * 0.707106781187;
    t09 += t31; t29 += t09; t09 += t23; t23 += t31;
    t17 += t29; t29 += t25; t25 += t09; t09 += t27;
    t27 += t23; t23 += t19; t19 += t31;
    t21 = t02 + t32; t02 = (t02 - t32) * 0.502419286188;
    t32 = t04 + t30; t04 = (t04 - t30) * 0.52249861494;
    t30 = t06 + t28; t28 = (t06 - t28) * 0.566944034816;
    t06 = t08 + t26; t08 = (t08 - t26) * 0.64682178336;
    t26 = t10 + t24; t10 = (t10 - t24) * 0.788154623451;
    t24 = t12 + t22; t22 = (t12 - t22) * 1.06067768599;
    t12 = t14 + t20; t20 = (t14 - t20) * 1.72244709824;
    t14 = t16 + t18; t16 = (t16 - t18) * 5.10114861869;
    t18 = t21 + t14; t14 = (t21 - t14) * 0.509795579104;
    t21 = t32 + t12; t32 = (t32 - t12) * 0.601344886935;
    t12 = t30 + t24; t24 = (t30 - t24) * 0.899976223136;
    t30 = t06 + t26; t26 = (t06 - t26) * 2.56291544774;
    t06 = t18 + t30; t18 = (t18 - t30) * 0.541196100146;
    t30 = t21 + t12; t12 = (t21 - t12) * 1.30656296488;
    t21 = t06 + t30; t30 = (t06 - t30) * 0.707106781187;
    t06 = t18 + t12; t12 = (t18 - t12) * 0.707106781187;
    t06 += t12;
    t18 = t14 + t26; t26 = (t14 - t26) * 0.541196100146;
    t14 = t32 + t24; t24 = (t32 - t24) * 1.30656296488;
    t32 = t18 + t14; t14 = (t18 - t14) * 0.707106781187;
    t18 = t26 + t24; t24 = (t26 - t24) * 0.707106781187;
    t18 += t24; t32 += t18;
    t18 += t14; t26 = t14 + t24;
    t14 = t02 + t16; t02 = (t02 - t16) * 0.509795579104;
    t16 = t04 + t20; t04 = (t04 - t20) * 0.601344886935;
    t20 = t28 + t22; t22 = (t28 - t22) * 0.899976223136;
    t28 = t08 + t10; t10 = (t08 - t10) * 2.56291544774;
    t08 = t14 + t28; t14 = (t14 - t28) * 0.541196100146;
    t28 = t16 + t20; t20 = (t16 - t20) * 1.30656296488;
    t16 = t08 + t28; t28 = (t08 - t28) * 0.707106781187;
    t08 = t14 + t20; t20 = (t14 - t20) * 0.707106781187;
    t08 += t20;
    t14 = t02 + t10; t02 = (t02 - t10) * 0.541196100146;
    t10 = t04 + t22; t22 = (t04 - t22) * 1.30656296488;
    t04 = t14 + t10; t10 = (t14 - t10) * 0.707106781187;
    t14 = t02 + t22; t02 = (t02 - t22) * 0.707106781187;
    t14 += t02; t04 += t14; t14 += t10; t10 += t02;
    t16 += t04; t04 += t08; t08 += t14; t14 += t28;
    t28 += t10; t10 += t20; t20 += t02; t21 += t16;
    t16 += t32; t32 += t04; t04 += t06; t06 += t08;
    t08 += t18; t18 += t14; t14 += t30; t30 += t28;
    t28 += t26; t26 += t10; t10 += t12; t12 += t20;
    t20 += t24; t24 += t02;
    d[dp + 48] = -t33;
    d[dp + 49] = d[dp + 47] = -t21; d[dp + 50] = d[dp + 46] = -t17; d[dp + 51] = d[dp + 45] = -t16; d[dp + 52] = d[dp + 44] = -t01;
    d[dp + 53] = d[dp + 43] = -t32; d[dp + 54] = d[dp + 42] = -t29; d[dp + 55] = d[dp + 41] = -t04; d[dp + 56] = d[dp + 40] = -t03;
    d[dp + 57] = d[dp + 39] = -t06; d[dp + 58] = d[dp + 38] = -t25; d[dp + 59] = d[dp + 37] = -t08; d[dp + 60] = d[dp + 36] = -t11;
    d[dp + 61] = d[dp + 35] = -t18; d[dp + 62] = d[dp + 34] = -t09; d[dp + 63] = d[dp + 33] = -t14;
    d[dp + 32] = -t05;
    d[dp + 0] = t05; d[dp + 31] = -t30; d[dp + 1] = t30; d[dp + 30] = -t27; d[dp + 2] = t27; d[dp + 29] = -t28;
    d[dp + 3] = t28; d[dp + 28] = -t07; d[dp + 4] = t07; d[dp + 27] = -t26; d[dp + 5] = t26; d[dp + 26] = -t23;
    d[dp + 6] = t23; d[dp + 25] = -t10; d[dp + 7] = t10; d[dp + 24] = -t15; d[dp + 8] = t15; d[dp + 23] = -t12;
    d[dp + 9] = t12; d[dp + 22] = -t19; d[dp + 10] = t19; d[dp + 21] = -t20; d[dp + 11] = t20; d[dp + 20] = -t13;
    d[dp + 12] = t13; d[dp + 19] = -t24; d[dp + 13] = t24; d[dp + 18] = -t31; d[dp + 14] = t31; d[dp + 17] = -t02;
    d[dp + 15] = t02; d[dp + 16] = 0.0;
  }

  /* ---------------- WAV ---------------- */
  function wavHeader(sr, ch, bytes) {
    const h = new DataView(new ArrayBuffer(44)), s = (o, t) => { for (let i = 0; i < 4; i++) h.setUint8(o + i, t.charCodeAt(i)); };
    s(0, 'RIFF'); h.setUint32(4, 36 + bytes, true); s(8, 'WAVE'); s(12, 'fmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true);
    h.setUint16(22, ch, true); h.setUint32(24, sr, true); h.setUint32(28, sr * ch * 2, true); h.setUint16(32, ch * 2, true); h.setUint16(34, 16, true);
    s(36, 'data'); h.setUint32(40, bytes, true);
    return h.buffer;
  }

  // b: Uint8Array del file -> { sr, ch, frames, parts: [ArrayBuffer...] (header WAV + dati) } o { mp3: offset } se è Layer III
  // onProgress(frazione) viene chiamata ogni tanto; yieldFn (async) per lasciare respirare l'interfaccia
  // sink(Int16Array interleaved, sr, ch): se c'è, l'audio esce a pezzi (per convertirlo in Opus senza tenerlo tutto in memoria)
  async function decode(b, onProgress = () => {}, yieldFn = null, sink = null) {
    if (b.length > 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0xba) b = demuxPS(b);
    let p = findSync(b, 0);
    if (p < 0) throw new Error('no MPEG audio found');
    const h0 = header(b, p);
    if (h0.layer === 3) return { mp3: p, bytes: b };
    if (h0.layer === 1) throw new Error('MPEG Layer I is not supported');
    const ch = h0.mode === 3 ? 1 : 2, sr = h0.sr, dec = new Decoder(), L = new Float32Array(1152), R = new Float32Array(1152);
    const CH = 256, parts = []; let buf = new Int16Array(1152 * ch * CH), bi = 0, frames = 0, n = 0, bad = 0;
    const flush = async () => { if (bi) { if (sink) await sink(buf.slice(0, bi), sr, ch); else parts.push(buf.slice(0, bi).buffer); bi = 0; } };
    while (p + 4 <= b.length) {
      const h = header(b, p);
      if (!h || h.layer !== 2 || h.sr !== sr || h.lsf !== h0.lsf || p + h.size > b.length) {
        if (h && h.layer === 2 && h.sr === sr && p + h.size > b.length) break;     // ultimo frame tagliato
        const q = findSync(b, p + 1); if (q < 0) break; p = q; bad++; continue;
      }
      const nc = dec.frame(b, p, h, L, R);
      if (!nc) { p++; bad++; const q = findSync(b, p); if (q < 0) break; p = q; continue; }
      const Rx = nc === 1 ? L : R;
      for (let i = 0; i < 1152; i++) {
        let l = L[i] * 32768; l = l > 32767 ? 32767 : l < -32768 ? -32768 : l;
        if (ch === 1) buf[bi++] = Math.round(l);
        else { let r = Rx[i] * 32768; r = r > 32767 ? 32767 : r < -32768 ? -32768 : r; buf[bi++] = Math.round(l); buf[bi++] = Math.round(r); }
      }
      frames++; p += h.size;
      if (++n === CH) { await flush(); n = 0; onProgress(p / b.length); if (yieldFn) await yieldFn(); }
    }
    await flush();
    const bytes = frames * 1152 * ch * 2;
    if (!sink) parts.unshift(wavHeader(sr, ch, bytes));
    return { sr, ch, frames, bad, parts };
  }

  // Blob (file .mus/.mpg/...) -> Blob WAV (o MP3 se dentro c'è Layer III)
  async function toWav(blob, onProgress = () => {}) {
    const b = new Uint8Array(await blob.arrayBuffer());
    const r = await decode(b, onProgress, () => new Promise(ok => setTimeout(ok, 0)));
    if (r.mp3 !== undefined) return new Blob([r.bytes.subarray(r.mp3)], { type: 'audio/mpeg' });
    if (!r.frames) throw new Error('no MPEG audio found');
    return new Blob(r.parts, { type: 'audio/wav' });
  }

  return { EXT, toWav, decode, header };
})();
if (typeof module !== 'undefined') module.exports = MP2;
