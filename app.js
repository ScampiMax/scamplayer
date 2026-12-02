'use strict';
const VERSION = '0.1.0';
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
async function importFiles(list) {
  const files = [...list].filter(f => AUD.test(f.name) || (f.type || '').startsWith('audio/'));
  if (!files.length) { toast('Nessun file audio trovato'); return; }
  $('imp').hidden = false;
  let n = 0, bytes = 0; const tot = files.reduce((a, f) => a + f.size, 0);
  for (const f of files) {
    $('impt').textContent = `Copio ${++n}/${files.length}: ${f.name} (${mb(f.size)})`;
    const parts = (f.webkitRelativePath || '').split('/');
    const cat = parts.length >= 3 ? parts[parts.length - 2] : 'File';
    const dur = await durationOf(f);
    const id = cat + '/' + f.name;
    await tx('readwrite', s => s.put({ id, name: f.name.replace(/\.[^.]+$/, ''), cat, size: f.size, dur, blob: f }));
    bytes += f.size; $('impb').style.width = (bytes / tot * 100) + '%';
  }
  $('imp').hidden = true; toast(`${files.length} file copiati`);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(showMem);
  await refresh();
}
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
