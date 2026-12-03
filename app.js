'use strict';
const VERSION = '0.2.0';
const SHORT_MAX = 120;          // secondi: sotto questa durata il file va in memoria
const $ = id => document.getElementById(id);
$('ver').textContent = VERSION;

/* ---------- audio di base ---------- */
const AC = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
const master = AC.createGain();
const an = AC.createAnalyser(); an.fftSize = 2048;
master.connect(an); an.connect(AC.destination);
const unlock = () => { if (AC.state !== 'running') AC.resume(); wake(); };
document.addEventListener('pointerdown', unlock, true);

/* ---------- archivio locale (IndexedDB) ---------- */
let db;
function openDB() {
  return new Promise((ok, ko) => {
    const r = indexedDB.open('scamplayer', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
  });
}
const tx = (mode, fn) => new Promise((ok, ko) => {
  const t = db.transaction('files', mode), s = t.objectStore('files'); const res = fn(s);
  t.oncomplete = () => ok(res && res.result); t.onerror = () => ko(t.error); t.onabort = () => ko(t.error);
});
const allMeta = () => new Promise((ok, ko) => {
  const out = [], c = db.transaction('files').objectStore('files').openCursor();
  c.onsuccess = () => { const cur = c.result; if (!cur) return ok(out); const v = cur.value; out.push({ id: v.id, name: v.name, cat: v.cat, size: v.size, dur: v.dur }); cur.continue(); };
  c.onerror = () => ko(c.error);
});
const getBlob = id => tx('readonly', s => s.get(id)).then(v => v.blob);

/* ---------- import ---------- */
const AUD = /\.(wav|mp3|m4a|aac|flac|ogg|oga|opus|aif|aiff)$/i;
function durationOf(file) {
  return new Promise(ok => {
    const a = new Audio(), u = URL.createObjectURL(file); let done = false;
    const end = d => { if (done) return; done = true; URL.revokeObjectURL(u); ok(d); };
    a.preload = 'metadata'; a.onloadedmetadata = () => end(isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => end(0); setTimeout(() => end(0), 8000); a.src = u;
  });
}
const CATS = ['Sottofondi', 'Suoni', 'Loop', 'Stacchi', 'Playlist'];
// categoria: la cartella standard più vicina nel percorso, altrimenti la cartella che contiene il file
function catOf(parts) {
  for (let i = parts.length - 2; i >= 0; i--) { const c = CATS.find(k => k.toLowerCase() === parts[i].toLowerCase()); if (c) return c; }
  return parts.length >= 2 ? parts[parts.length - 2] : 'File';
}
// entries: [{path, size, blob: () => Promise<Blob>}]
async function importEntries(entries, label) {
  entries = entries.filter(e => AUD.test(e.path) && !/(^|\/)(__MACOSX|#recycle|@eaDir)\//.test(e.path) && !/(^|\/)\._/.test(e.path));
  if (!entries.length) { toast('Nessun file audio trovato'); return; }
  const have = new Map((await allMeta()).map(m => [m.id, m.size]));
  $('imp').hidden = false;
  let n = 0, done = 0, skip = 0; const tot = entries.reduce((a, e) => a + e.size, 0) || 1;
  try {
    for (const e of entries) {
      n++;
      const parts = e.path.split('/').filter(Boolean), cat = catOf(parts), file = parts[parts.length - 1], id = cat + '/' + file;
      if (have.get(id) === e.size) { skip++; done += e.size; $('impb').style.width = (done / tot * 100) + '%'; continue; }
      $('impt').textContent = `${label} ${n}/${entries.length}: ${file} (${mb(e.size)})`;
      const blob = await e.blob();
      const dur = await durationOf(blob);
      await tx('readwrite', s => s.put({ id, name: file.replace(/\.[^.]+$/, ''), cat, size: e.size, dur, blob }));
      if (P[id]) { stopNow(P[id]); if (P[id].url) URL.revokeObjectURL(P[id].url); delete P[id]; }
      done += e.size; $('impb').style.width = (done / tot * 100) + '%';
    }
  } catch (err) { toast('Errore durante l\'import: ' + err.message); }
  $('imp').hidden = true;
  toast(`${n - skip} file importati` + (skip ? `, ${skip} già presenti e uguali` : ''));
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(showMem);
  await refresh();
}
const importFiles = list => importEntries([...list].map(f => ({ path: f.webkitRelativePath || f.name, size: f.size, blob: async () => f })), 'Copio');

/* ---------- lettura zip a pezzi: non carica mai lo zip intero in memoria ---------- */
// nomi negli zip di Windows: UTF-8 se dichiarato o valido, altrimenti codepage OEM 850
const CP850 = "\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00f8\u00a3\u00d8\u00d7\u0192\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u00ae\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb\u2591\u2592\u2593\u2502\u2524\u00c1\u00c2\u00c0\u00a9\u2563\u2551\u2557\u255d\u00a2\u00a5\u2510\u2514\u2534\u252c\u251c\u2500\u253c\u00e3\u00c3\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u00a4\u00f0\u00d0\u00ca\u00cb\u00c8\u0131\u00cd\u00ce\u00cf\u2518\u250c\u2588\u2584\u00a6\u00cc\u2580\u00d3\u00df\u00d4\u00d2\u00f5\u00d5\u00b5\u00fe\u00de\u00da\u00db\u00d9\u00fd\u00dd\u00af\u00b4\u00ad\u00b1\u2017\u00be\u00b6\u00a7\u00f7\u00b8\u00b0\u00a8\u00b7\u00b9\u00b3\u00b2\u25a0\u00a0";
function zipName(b, isUtf) {
  if (isUtf) return new TextDecoder('utf-8').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return [...b].map(c => c < 128 ? String.fromCharCode(c) : CP850[c - 128]).join(''); }
}
async function zipEntries(file) {
  const rd = async (pos, len) => new DataView(await file.slice(pos, pos + len).arrayBuffer());
  const tailLen = Math.min(file.size, 65557), tail = await rd(file.size - tailLen, tailLen);
  let eo = -1; for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eo = i; break; }
  if (eo < 0) throw new Error('non è un file zip valido');
  let count = tail.getUint16(eo + 10, true), cdSize = tail.getUint32(eo + 12, true), cdOff = tail.getUint32(eo + 16, true);
  if (count === 0xffff || cdOff === 0xffffffff) {                       // ZIP64
    const lo = eo - 20; if (lo < 0 || tail.getUint32(lo, true) !== 0x07064b50) throw new Error('zip64 non leggibile');
    const z = await rd(Number(tail.getBigUint64(lo + 8, true)), 56);
    count = Number(z.getBigUint64(32, true)); cdSize = Number(z.getBigUint64(40, true)); cdOff = Number(z.getBigUint64(48, true));
  }
  const cd = await rd(cdOff, cdSize), out = [], utf = new TextDecoder('utf-8');
  let p = 0;
  for (let k = 0; k < count && p + 46 <= cdSize; k++) {
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    const flags = cd.getUint16(p + 8, true), method = cd.getUint16(p + 10, true);
    let comp = cd.getUint32(p + 20, true), size = cd.getUint32(p + 24, true), off = cd.getUint32(p + 42, true);
    const nl = cd.getUint16(p + 28, true), el = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true);
    const nameBytes = new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl);
    const name = zipName(nameBytes, flags & 0x800).replace(/\\/g, '/');
    let e = p + 46 + nl; const eEnd = e + el;
    while (e + 4 <= eEnd) {                                              // campo extra ZIP64
      const id = cd.getUint16(e, true), len = cd.getUint16(e + 2, true); let q = e + 4;
      if (id === 1) {
        if (size === 0xffffffff) { size = Number(cd.getBigUint64(q, true)); q += 8; }
        if (comp === 0xffffffff) { comp = Number(cd.getBigUint64(q, true)); q += 8; }
        if (off === 0xffffffff) { off = Number(cd.getBigUint64(q, true)); }
      }
      e += 4 + len;
    }
    p = eEnd + cl;
    if (name.endsWith('/')) continue;
    if (method !== 0 && method !== 8) { console.warn('metodo zip non supportato', method, name); continue; }
    out.push({
      path: name, size,
      blob: async () => {
        const lh = await rd(off, 30); if (lh.getUint32(0, true) !== 0x04034b50) throw new Error('zip danneggiato: ' + name);
        const start = off + 30 + lh.getUint16(26, true) + lh.getUint16(28, true), data = file.slice(start, start + comp);
        if (method === 0) return new Blob([data]);
        return await new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      }
    });
  }
  return out;
}
async function importZip(file) {
  try { const es = await zipEntries(file); await importEntries(es, 'Estraggo'); }
  catch (e) { $('imp').hidden = true; toast('Zip: ' + e.message); }
}
$('pickz').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importZip(f); };
$('pickf').onchange = e => { importFiles(e.target.files); e.target.value = ''; };
$('pickd').onchange = e => { importFiles(e.target.files); e.target.value = ''; };
$('clear').onclick = async () => {
  if (!confirm('Cancellare tutti i file dalla memoria dell\'app?')) return;
  Object.values(P).forEach(p => stopNow(p)); await tx('readwrite', s => s.clear()); await refresh();
};

/* ---------- player ---------- */
const P = {};   // id -> stato del player
let META = [];
const fiS = () => Math.max(0, +$('fi').value || 0), foS = () => Math.max(0, +$('fo').value || 0);

function player(m) {
  if (P[m.id]) return P[m.id];
  const g = AC.createGain(); g.gain.value = 0; g.connect(master);
  return P[m.id] = { m, g, mode: m.dur && m.dur <= SHORT_MAX ? 'buf' : 'str', state: 'idle', loop: false, offset: 0, startAt: 0, timer: 0 };
}
function pos(p) {
  if (p.mode === 'str') return p.el ? p.el.currentTime : p.offset;
  if (p.state === 'idle' || p.state === 'paused' || !p.src) return p.offset;
  const t = p.offset + AC.currentTime - p.startAt, d = p.m.dur || (p.buf && p.buf.duration) || 1;
  return p.loop ? t % d : Math.min(t, d);
}
function ramp(p, to, sec) {
  const g = p.g.gain, now = AC.currentTime;
  g.cancelScheduledValues(now); g.setValueAtTime(g.value, now);
  if (sec > 0) g.linearRampToValueAtTime(to, now + sec); else g.setValueAtTime(to, now);
}
async function startSource(p) {
  if (p.mode === 'buf') {
    if (!p.buf) p.buf = await AC.decodeAudioData(await (await getBlob(p.m.id)).arrayBuffer());
    const s = AC.createBufferSource(); s.buffer = p.buf; s.loop = p.loop; s.connect(p.g);
    s.onended = () => { if (p.src === s && (p.state === 'play')) { p.src = null; p.offset = 0; p.state = 'idle'; ramp(p, 0, 0); } };
    if (p.offset >= p.buf.duration) p.offset = 0;
    s.start(0, p.offset); p.startAt = AC.currentTime; p.src = s;
  } else {
    if (!p.el) {
      p.url = URL.createObjectURL(await getBlob(p.m.id));
      p.el = new Audio(p.url); p.el.preload = 'auto';
      p.mes = AC.createMediaElementSource(p.el); p.mes.connect(p.g);
      p.el.onended = () => { if (p.state === 'play') { p.state = 'idle'; p.offset = 0; p.el.currentTime = 0; ramp(p, 0, 0); } };
    }
    p.el.loop = p.loop; p.el.currentTime = p.offset;
    await p.el.play();
  }
}
function stopSource(p) {
  p.offset = pos(p);
  if (p.src) { try { p.src.stop(); } catch (e) {} p.src = null; }
  if (p.el) p.el.pause();
}
async function play(p) {
  clearTimeout(p.timer);
  if (p.state === 'play') return;
  const t0 = performance.now();
  if (p.state === 'fading' || p.state === 'pausing') stopSource(p);
  if (p.state === 'fading') p.offset = 0;
  ramp(p, 0, 0);
  p.state = 'play';
  try { await startSource(p); } catch (e) { p.state = 'idle'; toast('Errore: ' + e.message); return; }
  ramp(p, 1, fiS());
  p.lastStartMs = Math.round(performance.now() - t0);
}
function stopFade(p, sec = foS()) {
  if (p.state === 'idle') return;
  if (p.state === 'paused') return stopNow(p);
  clearTimeout(p.timer); p.state = 'fading'; ramp(p, 0, sec);
  p.timer = setTimeout(() => stopNow(p), sec * 1000 + 30);
}
function stopNow(p) { clearTimeout(p.timer); stopSource(p); p.offset = 0; if (p.el) p.el.currentTime = 0; p.state = 'idle'; ramp(p, 0, 0); }
function pause(p) {
  if (p.state === 'paused' || p.state === 'pausing') { play(p); return; }   // ripresa
  if (p.state !== 'play') return;
  const sec = foS(); p.state = 'pausing'; ramp(p, 0, sec);
  p.timer = setTimeout(() => { stopSource(p); p.state = 'paused'; }, sec * 1000 + 30);
}
// ripresa dalla pausa: play() con offset conservato
const _play = play;
play = async function (p) {
  if (p.state === 'paused' || p.state === 'pausing') {
    clearTimeout(p.timer); if (p.state === 'pausing') stopSource(p);
    p.state = 'play';
    try { await startSource(p); } catch (e) { p.state = 'paused'; toast('Errore: ' + e.message); return; }
    ramp(p, 1, fiS()); return;
  }
  return _play(p);
};
function seek(p, t) {
  const d = p.m.dur || 0; t = Math.max(0, Math.min(d - 0.05, t));
  if (p.mode === 'str') { p.offset = t; if (p.el) p.el.currentTime = t; return; }
  if (p.state === 'play') { stopSource(p); p.offset = t; startSource(p); } else p.offset = t;
}
function setLoop(p, on) { p.loop = on; if (p.src) p.src.loop = on; if (p.el) p.el.loop = on; }
$('stopall').onclick = () => Object.values(P).forEach(p => stopFade(p));

/* ---------- interfaccia elenco ---------- */
const fmt = s => { s = Math.max(0, s || 0); const m = Math.floor(s / 60), x = Math.floor(s % 60); return m + ':' + String(x).padStart(2, '0'); };
const mb = b => b > 1e9 ? (b / 1e9).toFixed(2) + ' GB' : (b / 1e6).toFixed(1) + ' MB';
async function refresh() {
  META = await allMeta(); META.sort((a, b) => a.cat.localeCompare(b.cat) || a.id.localeCompare(b.id, 'it', { numeric: true }));
  const L = $('list'); L.innerHTML = '';
  if (!META.length) { L.innerHTML = '<p class="hint">Nessun file. Usa «+ File» o «+ Cartella».</p>'; showMem(); return; }
  let cat = null;
  for (const m of META) {
    if (m.cat !== cat) { cat = m.cat; L.insertAdjacentHTML('beforeend', `<div class="cat">${esc(cat)}</div>`); }
    const p = player(m);
    const d = document.createElement('div'); d.className = 'tr'; d.dataset.id = m.id;
    d.innerHTML = `<div><div class="nm">${esc(m.name)}<span class="badge ${p.mode}">${p.mode === 'buf' ? 'in memoria' : 'streaming'}</span></div>
      <div class="mt">${fmt(m.dur)} · ${mb(m.size)}<span class="st"></span></div></div>
      <div class="bt"><button data-a="play" aria-label="Play">▶</button><button data-a="pause" aria-label="Pausa">❚❚</button><button data-a="stop" aria-label="Stop">■</button><button data-a="loop" aria-pressed="false" aria-label="Loop">⟳</button></div>
      <div class="sk"><span class="e1">0:00</span><div class="bar"><i></i></div><span>${fmt(m.dur)}</span></div>`;
    L.appendChild(d);
  }
  showMem();
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
$('list').addEventListener('click', e => {
  const b = e.target.closest('button[data-a]'); if (!b) return;
  const p = P[b.closest('.tr').dataset.id], a = b.dataset.a;
  if (a === 'play') play(p); else if (a === 'stop') stopFade(p); else if (a === 'pause') pause(p);
  else if (a === 'loop') { setLoop(p, !p.loop); b.setAttribute('aria-pressed', p.loop); }
});
let scrub = null;
$('list').addEventListener('pointerdown', e => {
  const bar = e.target.closest('.bar'); if (!bar) return;
  const p = P[bar.closest('.tr').dataset.id]; bar.setPointerCapture(e.pointerId);
  const at = ev => { const r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * (p.m.dur || 0); };
  scrub = { p, bar, t: at(e) };
  const mv = ev => { scrub.t = at(ev); };
  const up = () => { bar.removeEventListener('pointermove', mv); seek(p, scrub.t); scrub = null; };
  bar.addEventListener('pointermove', mv); bar.addEventListener('pointerup', up, { once: true }); bar.addEventListener('pointercancel', up, { once: true });
});
function tick() {
  document.querySelectorAll('.tr').forEach(d => {
    const p = P[d.dataset.id]; if (!p) return;
    const t = scrub && scrub.p === p ? scrub.t : pos(p), D = p.m.dur || 1;
    d.querySelector('.bar i').style.width = Math.min(100, t / D * 100) + '%';
    d.querySelector('.e1').textContent = fmt(t);
    d.classList.toggle('on', p.state === 'play' || p.state === 'fading');
    d.classList.toggle('pz', p.state === 'paused' || p.state === 'pausing');
    const st = { idle: '', play: ' · in corso', fading: ' · sfuma', pausing: ' · va in pausa', paused: ' · in pausa' }[p.state] + (p.lastStartMs != null ? ` · avvio ${p.lastStartMs} ms` : '');
    const s = d.querySelector('.st'); if (s.textContent !== st) s.textContent = st;
  });
  const buf = new Float32Array(an.fftSize); an.getFloatTimeDomainData(buf);
  let pk = 0; for (const v of buf) pk = Math.max(pk, Math.abs(v));
  const db_ = pk > 0 ? 20 * Math.log10(pk) : -Infinity;
  $('mt').style.width = Math.max(0, Math.min(100, (db_ + 60) / 60 * 100)) + '%';
  $('mdb').textContent = isFinite(db_) ? db_.toFixed(1) + ' dB' : '−∞';
}
setInterval(tick, 100);

/* ---------- informazioni e latenza ---------- */
function showInfo() {
  const ms = v => v == null || isNaN(v) ? 'n.d.' : (v * 1000).toFixed(1) + ' ms';
  $('info').innerHTML = `<dt>Frequenza</dt><dd>${AC.sampleRate} Hz</dd><dt>Latenza base</dt><dd>${ms(AC.baseLatency)}</dd><dt>Latenza uscita</dt><dd>${ms(AC.outputLatency)}</dd><dt>Stato audio</dt><dd>${AC.state}</dd>`;
}
setInterval(showInfo, 1000); showInfo();

const WORKLET = `class R extends AudioWorkletProcessor{constructor(){super();this.arm=0;this.thr=1;this.pk=0;this.n=0;this.port.onmessage=e=>{this.arm=e.data.from;this.thr=e.data.thr}}
process(ins){const x=ins[0]&&ins[0][0];if(!x)return true;for(let i=0;i<x.length;i++){const v=Math.abs(x[i]);if(v>this.pk)this.pk=v;if(this.arm&&currentFrame+i>=this.arm&&v>this.thr){this.port.postMessage({hit:currentFrame+i});this.arm=0}}
this.n+=x.length;if(this.n>=4800){this.port.postMessage({pk:this.pk});this.pk=0;this.n=0}return true}}registerProcessor('rec',R)`;
let rec = null;
async function setupRec() {
  if (rec) return rec;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  await AC.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' })));
  const src = AC.createMediaStreamSource(stream), node = new AudioWorkletNode(AC, 'rec'), mute = AC.createGain(); mute.gain.value = 0;
  src.connect(node); node.connect(mute); mute.connect(AC.destination);
  rec = { node, pk: 0, stream };
  node.port.onmessage = e => { if (e.data.pk != null) rec.pk = e.data.pk; if (e.data.hit != null && rec.onhit) rec.onhit(e.data.hit); };
  return rec;
}
function clickBuffer() {
  const n = Math.round(AC.sampleRate * 0.004), b = AC.createBuffer(1, n, AC.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (i % 20 < 10 ? 0.9 : -0.9) * (1 - i / n);
  return b;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
$('lat').onclick = async () => {
  const out = $('latr'); out.textContent = 'Preparo il microfono…';
  try {
    await AC.resume(); const r = await setupRec();
    await sleep(600); const noise = r.pk; const thr = Math.max(0.03, noise * 4);
    const cb = clickBuffer(), res = [];
    for (let k = 0; k < 5; k++) {
      out.textContent = `Click ${k + 1}/5…`;
      const t0 = AC.currentTime + 0.25, f0 = Math.round(t0 * AC.sampleRate);
      const hit = new Promise(ok => { r.onhit = ok; setTimeout(() => ok(null), 1500); });
      r.node.port.postMessage({ from: f0, thr });
      const s = AC.createBufferSource(); s.buffer = cb; s.connect(AC.destination); s.start(t0);
      const h = await hit; r.onhit = null; r.node.port.postMessage({ from: 0, thr: 1 });
      if (h != null) res.push((h - f0) / AC.sampleRate * 1000);
      await sleep(500);
    }
    if (!res.length) { out.textContent = 'Click non rilevati: alza il volume e riprova'; return; }
    res.sort((a, b) => a - b); const med = res[Math.floor(res.length / 2)];
    out.innerHTML = `${med.toFixed(0)} ms <small style="font-size:13px;color:var(--dim);font-weight:400">andata e ritorno (${res.length}/5 rilevati: ${res.map(v => v.toFixed(0)).join(', ')})</small>`;
  } catch (e) { out.textContent = 'Errore: ' + e.message; }
};
const CLICK = clickBuffer();
$('tap').addEventListener('pointerdown', () => { AC.resume(); const s = AC.createBufferSource(); s.buffer = CLICK; s.connect(master); s.start(); });

/* ---------- memoria ---------- */
async function showMem() {
  const tot = META.reduce((a, m) => a + m.size, 0);
  let h = `<dt>File</dt><dd>${META.length} · ${mb(tot)}</dd>`;
  if (navigator.storage && navigator.storage.estimate) {
    const e = await navigator.storage.estimate();
    h += `<dt>Usata</dt><dd>${mb(e.usage || 0)}</dd><dt>Disponibile</dt><dd>${mb(e.quota || 0)}</dd>`;
  }
  const per = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  h += `<dt>Persistente</dt><dd style="color:${per ? 'var(--grn)' : 'var(--yel)'}">${per ? 'sì' : 'no'}</dd>`;
  $('mem').innerHTML = h;
}
$('persist').onclick = async () => {
  const ok = navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false;
  toast(ok ? 'Memoria persistente concessa' : 'Non concessa: installa l\'app sulla Home e riprova'); showMem();
};

/* ---------- schermo acceso ---------- */
let lock = null;
async function wake() {
  if (lock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') { if (!('wakeLock' in navigator)) $('wl').textContent = 'non supportato'; return; }
  try { lock = await navigator.wakeLock.request('screen'); $('wl').textContent = 'sì'; lock.addEventListener('release', () => { lock = null; $('wl').textContent = 'no'; }); }
  catch (e) { $('wl').textContent = 'no (' + e.name + ')'; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });

/* ---------- varie ---------- */
function toast(t) { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => e.classList.remove('on'), 2600); }
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
openDB().then(d => { db = d; return refresh(); }).catch(e => toast('Archivio non disponibile: ' + e.message));
