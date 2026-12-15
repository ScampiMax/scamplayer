'use strict';
/* Scamplayer – motore audio e libreria file.
   L'interfaccia tiene lo "stato" (cosa suona, a che punto, fade…); il motore lo segue a ogni tick:
   avvia, ferma, regola il volume e riporta all'interfaccia la posizione reale dell'audio. */
const Engine = (() => {
  const SHORT_MAX = 120;                       // s: sotto questa durata il file va decodificato in memoria
  const AC = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  const master = AC.createGain(); master.connect(AC.destination);
  /* Sblocco dell'audio. Android/Chrome lo sblocca già al primo pointerdown; iPad/iPhone (Safari) vuole un tocco "completo"
     (touchend/click), parte anche "interrupted" (chiamate, Siri…) e lascia suonare i tag <audio> solo se sbloccati con un tocco. */
  const WEBKIT = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Android|Edg/.test(navigator.userAgent);
  // registro degli errori audio (ultimi 40), visibile in Options › Audio test: serve a capire i problemi sull'iPad
  const note = (...a) => { console.warn(...a); try { const L = JSON.parse(localStorage.getItem('scamplayer-log') || '[]'); L.push(new Date().toLocaleTimeString() + ' ' + a.map(x => x instanceof Error || (x && x.name && x.message) ? x.name + ': ' + x.message : typeof x === 'string' ? x : JSON.stringify(x)).join(' ')); localStorage.setItem('scamplayer-log', JSON.stringify(L.slice(-40))); } catch (e) {} };
  const IOS = /iP(ad|hone|od)/.test(navigator.userAgent) || /[?&]ios=1/.test(location.search) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}   // iOS 16.4+: suona anche con l'iPad in silenzioso
  const SILENT = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQIAAAAAAA==';
  const elPool = []; let blessing = 0, kicked = false;
  // iOS mette Web Audio nella categoria "ambient" (muta) finché non suona un vero tag <audio>: un <audio> muto in loop
  // tiene la sessione su "playback" e così suonano anche i buffer (stesso trucco di unmute.js)
  let keep = null;
  const silentLoop = () => {
    if (!keep) { const sr = 8000, n = sr / 2, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), w = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
      keep = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))); keep.loop = true; keep.setAttribute('playsinline', ''); keep.setAttribute('x-webkit-airplay', 'deny'); }
    if (keep.paused) keep.play().catch(() => {});
  };
  const unlock = () => {
    if (AC.state !== 'running') AC.resume().catch(() => {});
    if (IOS) {
      silentLoop();
      // Safari: un buffer muto suonato dentro il tocco tiene sveglia la scheda audio
      if (!kicked || AC.state !== 'running') { try { const s = AC.createBufferSource(); s.buffer = AC.createBuffer(1, 1, 22050); s.connect(AC.destination); s.start(0); kicked = true; } catch (e) {} }
      // tag <audio> "benedetti" da un tocco: servono per i file lunghi, che suonano in streaming
      while (elPool.length + blessing < 6) { blessing++; const el = new Audio(SILENT); el.play().then(() => { el.pause(); elPool.push(el); }, () => {}).finally(() => blessing--); }
    }
    wake();
  };
  ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'].forEach(t => document.addEventListener(t, unlock, true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && AC.state !== 'running') AC.resume().catch(() => {}); });
  const audioEl = u => { const el = IOS && elPool.length ? elPool.shift() : new Audio(); el.preload = 'auto'; el.src = u; return el; };

  /* ---------------- libreria (IndexedDB) ---------------- */
  let db = null, META = new Map();
  const ready = new Promise((ok, ko) => {
    const r = indexedDB.open('scamplayer', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'id' });
    r.onsuccess = () => { db = r.result; loadMeta().then(ok, ko); };
    r.onerror = () => ko(r.error);
  });
  const tx = (mode, fn) => new Promise((ok, ko) => {
    const t = db.transaction('files', mode), res = fn(t.objectStore('files'));
    t.oncomplete = () => ok(res && res.result); t.onerror = () => ko(t.error); t.onabort = () => ko(t.error);
  });
  function loadMeta() {
    return new Promise((ok, ko) => {
      const m = new Map(), c = db.transaction('files').objectStore('files').openCursor();
      c.onsuccess = () => { const cur = c.result; if (!cur) { META = m; return ok(m); } const v = cur.value; m.set(v.id, { id: v.id, name: v.name, cat: v.cat, size: v.size, dur: v.dur, prj: v.prj || null, tab: !!v.tab, ref: v.ref || null }); cur.continue(); };
      c.onerror = () => ko(c.error);
    });
  }
  // orig: per i file convertiti (.mus, .mpg…) restituisce il file originale, se c'è ancora (serve per rimandarlo al Synology)
  // un suono copiato da un altro progetto non duplica il file: ref punta al record che lo contiene
  const getBlob = (id, orig) => tx('readonly', s => s.get(id)).then(v => { if (!v) throw new Error('file not found: ' + id); if (v.ref && !v.blob) return getBlob(v.ref, orig); return orig && v.src || v.blob; });
  const rootOf = id => { const m = META.get(id); return m && m.ref || id; };

  const AUD = /\.(wav|mp3|m4a|aac|flac|ogg|oga|opus|aif|aiff|mus|mpg|mpeg|mp2|mpa|m2a)$/i;
  // cartelle: nome interno -> nome della cartella sul NAS e negli zip (1.M-Beds, 2.Sounds… o solo il numero)
  const CATS = ['Sottofondi', 'Suoni', 'Loop', 'Stacchi', 'Playlist'];
  const FOLDERS = { Sottofondi: 'M-Beds', Suoni: 'Sounds', Loop: 'Loops', Stacchi: 'Breaks', Playlist: 'P-List' };
  const ALIAS = { Sottofondi: ['m-beds', 'mbeds', 'm beds', 'music beds', 'sottofondi'], Suoni: ['sounds', 'suoni'], Loop: ['loops', 'loop'], Stacchi: ['breaks', 'stacchi'], Playlist: ['p-list', 'plist', 'p list', 'playlist'] };
  function folderCat(f) {
    const t = String(f).normalize('NFKC').toLowerCase().trim();
    // solo un numero, con qualsiasi segno intorno: 1, 01, 001, (4), 4), 4 -, #5
    if (!/\p{L}/u.test(t)) { const d = t.match(/\d+/g); return d && d.length === 1 ? CATS[+d[0] - 1] || null : null; }
    // nome, anche con il numero davanti: 1.M-Beds, 01 - Sounds, 3_Loops, (4) Breaks; trattini e spazi non contano
    const key = x => x.replace(/[^\p{L}]/gu, '');
    const b = key(t.replace(/^[^\p{L}]*/u, ''));
    return CATS.find(c => ALIAS[c].some(a => key(a) === b)) || null;
  }
  // la cartella di categoria più vicina al file; null se il file non è in nessuna delle cinque
  function catOf(parts) {
    for (let i = parts.length - 2; i >= 0; i--) { const c = folderCat(parts[i]); if (c) return { cat: c, ci: i }; }
    return null;
  }
  const okPath = p => !/(^|\/)(__MACOSX|#recycle|@eaDir)\//.test(p) && !/(^|\/)\._/.test(p);
  // divide le voci di uno zip (o di una scelta di file): progetti salvati, suoni nelle cartelle, suoni sciolti
  function classify(entries) {
    const json = [], placed = [], loose = [];
    for (const e of entries) {
      if (!okPath(e.path)) continue;
      if (/\.scamplayer\.json$/i.test(e.path)) { json.push(e); continue; }
      if (!AUD.test(e.path)) continue;
      const parts = e.path.split('/').filter(Boolean), c = catOf(parts);
      if (c) placed.push({ e, parts, cat: c.cat, ci: c.ci }); else loose.push({ e, parts });
    }
    return { json, placed, loose };
  }
  function durationOf(blob) {
    return new Promise(ok => {
      const a = new Audio(), u = URL.createObjectURL(blob); let done = false;
      const end = d => { if (done) return; done = true; URL.revokeObjectURL(u); ok(d); };
      a.preload = 'metadata'; a.onloadedmetadata = () => end(isFinite(a.duration) ? a.duration : 0);
      a.onerror = () => end(0); setTimeout(() => end(0), 8000); a.src = u;
    });
  }
  // items: [{e:{path,size,blob()}, parts, cat, ci}] (da classify, o sciolti con la cartella scelta); onProgress(testo, frazione)
  // prjOf(item) -> id del progetto; tab: file aggiunti dal tablet; opus: kbit/s per convertire gli MP2 in Opus invece che in WAV (0 = WAV)
  async function importEntries(items, onProgress = () => {}, prjOf = () => null, tab = false, opus = 0) {
    await ready;
    const tot = items.reduce((a, x) => a + x.e.size, 0) || 1, added = [], updated = [], seen = [], prjs = new Set(), failed = [], ids = {};
    let n = 0, done = 0, skip = 0;
    for (const it of items) {
      const e = it.e, cat = it.cat, file = it.parts[it.parts.length - 1];
      n++;
      const prj = prjOf(it); if (prj === false) continue;
      let id = (prj ? prj + '/' : '') + cat + '/' + file; const lg = META.get(cat + '/' + file); if (prj && !META.has(id) && lg && lg.prj === prj) id = lg.id; seen.push(id); ids[e.path] = id; if (prj) prjs.add(prj);
      const old = META.get(id);
      if (old && old.size === e.size && WEBKIT && await zipJunk(id)) old.size = -1;   // salvato rotto da una versione vecchia: si rifà
      if (old && old.size === e.size) { skip++; done += e.size; if (old.tab && !tab) { const v = await tx('readonly', s => s.get(id)); v.tab = false; delete v.src; await tx('readwrite', s => s.put(v)); old.tab = false; } onProgress(`${n}/${items.length}: ${file} (già presente)`, done / tot); continue; }
      onProgress(`${n}/${items.length}: ${file}`, done / tot);
      let blob = await e.blob(), src = null;
      if (MP2.EXT.test(file)) {      // audio MPEG (MP2) che il browser non legge: convertito qui in WAV o in Opus, senza rete
        const pf = f => onProgress(`${n}/${items.length}: ${file} (converting to ${opus ? 'Opus' : 'WAV'} ${Math.round(f * 100)}%)`, (done + f * e.size) / tot);
        try { src = blob; blob = opus ? await OPUS.fromMP2(src, opus, pf) : await MP2.toWav(src, pf); }
        catch (err) { failed.push(file + ': ' + err.message); done += e.size; continue; }
      } else if (opus && /\.wav$/i.test(file)) {   // WAV in Opus, se scelto: niente copia dell'originale, lo scopo è risparmiare spazio
        const w = await wavInfo(blob);
        if (w && w.ch <= 2) try { blob = await OPUS.fromWav(blob, w, opus, f => onProgress(`${n}/${items.length}: ${file} (converting to Opus ${Math.round(f * 100)}%)`, (done + f * e.size) / tot)); } catch (err) { console.warn('opus', file, err); }
      }
      if (old) await detach([id]);
      let oi = null; try { if (await OPUS.isOpus(blob)) oi = await OPUS.index(blob); } catch (x) {}
      const dur = oi ? oi.dur : await durationOf(blob), name = file.replace(/\.[^.]+$/, '');
      await tx('readwrite', s => s.put(Object.assign({ id, name, cat, size: e.size, dur, blob, prj, tab }, src ? { src } : {})));
      META.set(id, { id, name, cat, size: e.size, dur, prj, tab, ref: null }); bufs.delete(id); urls.delete(id); oidx.delete(id); WAVES.forEach((v, k) => { if (k.startsWith(id + '|')) WAVES.delete(k); });
      (old ? updated : added).push(id); done += e.size; onProgress(`${n}/${items.length}: ${file}`, done / tot);
    }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    return { added, updated, skipped: skip, total: items.length, seen, prjs: [...prjs], failed, ids };
  }
  const zipJunk = async id => { try { const h = new Uint8Array(await (await getBlob(id)).slice(0, 4).arrayBuffer()); return h[0] === 80 && h[1] === 75 && h[2] === 3 && h[3] === 4; } catch (e) { return false; } };
  // prima di cancellare o sovrascrivere un record, le copie che puntano a lui prendono il file
  async function detach(ids) {
    const gone = new Set(ids);
    for (const id of ids) {
      const refs = [...META.values()].filter(m => m.ref === id && !gone.has(m.id)); if (!refs.length) continue;
      const v = await tx('readonly', s => s.get(id)); if (!v) continue;
      const h = refs[0], hv = await tx('readonly', s => s.get(h.id));
      hv.blob = v.blob; if (v.src) hv.src = v.src; delete hv.ref; await tx('readwrite', s => s.put(hv)); h.ref = null;
      for (const r of refs.slice(1)) { const rv = await tx('readonly', s => s.get(r.id)); rv.ref = h.id; await tx('readwrite', s => s.put(rv)); r.ref = h.id; }
    }
  }
  // il file da mettere in uno zip: l'originale (.mus…) se c'è, altrimenti il WAV convertito con il nome giusto
  async function exportBlob(id) {
    const v = await tx('readonly', s => s.get(rootOf(id))); if (!v) throw new Error('file not found: ' + id);
    const name = id.split('/').pop();
    if (v.src) return { blob: v.src, name };
    const t = v.blob.type || '', op = /opus/.test(t);
    if (!MP2.EXT.test(name) && !(op && !/\.(opus|ogg|oga)$/i.test(name))) return { blob: v.blob, name };
    return { blob: v.blob, name: name.replace(/\.[^.]+$/, '') + (op ? '.opus' : /mpeg/.test(t) ? '.mp3' : '.wav') };
  }
  // i suoni (tra ids) che sul tablet sono WAV: [{id, size}], una volta sola per file anche se copiato in più progetti
  async function wavList(ids) {
    await ready; const out = [], seen = new Set();
    for (const id of ids) { const r = rootOf(id); if (seen.has(r)) continue; seen.add(r);
      try { const w = await wavInfo(await getBlob(r)); if (w && w.ch <= 2) out.push({ id: r, size: w.size + w.off, dur: (META.get(r) || {}).dur || 0 }); } catch (e) {} }
    return out;
  }
  // converte in Opus suoni già sul tablet (WAV); restituisce {done, failed, before, after} in byte
  async function toOpus(ids, kbps, onProgress = () => {}) {
    await ready; const list = await wavList(ids), tot = list.reduce((a, x) => a + x.size, 0) || 1, failed = []; let acc = 0, before = 0, after = 0, n = 0;
    for (const x of list) {
      const name = x.id.split('/').pop(); n++;
      try {
        const v = await tx('readonly', s => s.get(x.id)), w = await wavInfo(v.blob);
        const ob = await OPUS.fromWav(v.blob, w, kbps, f => onProgress(`${n}/${list.length}: ${name}`, (acc + f * x.size) / tot));
        const v2 = await tx('readonly', s => s.get(x.id)); if (!v2 || v2.blob.size !== v.blob.size) throw new Error('changed meanwhile');
        v2.blob = ob; await tx('readwrite', s => s.put(v2));
        before += v.blob.size; after += ob.size;
        for (const m of META.values()) if (m.id === x.id || m.ref === x.id) { bufs.delete(m.id); urls.delete(m.id); oidx.delete(m.id); }
        regs.forEach((_, k) => { if (k.startsWith(x.id + '|')) regs.delete(k); });
      } catch (e) { failed.push(name + ': ' + e.message); }
      acc += x.size;
    }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    return { done: list.length - failed.length, failed, before, after };
  }
  // copia suoni in un altro progetto (stessa cartella); restituisce {vecchio id: nuovo id}
  async function copyTo(ids, prj) {
    await ready; const map = {};
    for (const id of ids) {
      const m = META.get(id); if (!m) continue;
      if (m.prj === prj) { map[id] = id; continue; }
      let nid = prj + '/' + m.cat + '/' + id.split('/').pop();
      const ex = META.get(nid);
      if (ex && (rootOf(nid) === rootOf(id) || ex.size === m.size)) { map[id] = nid; continue; }
      if (ex) { let k = 2; const b = id.split('/').pop(), d = b.lastIndexOf('.'); do nid = prj + '/' + m.cat + '/' + (d > 0 ? b.slice(0, d) + ' (' + k + ')' + b.slice(d) : b + ' (' + k + ')'); while (META.has(nid) && k++); }
      const r = { id: nid, name: m.name, cat: m.cat, size: m.size, dur: m.dur, prj, tab: false, ref: rootOf(id) };
      await tx('readwrite', s => s.put(r)); META.set(nid, r); map[id] = nid;
    }
    return map;
  }
  async function remove(ids) { await ready; await detach(ids); for (const id of ids) { await tx('readwrite', s => s.delete(id)); META.delete(id); bufs.delete(id); urls.delete(id); oidx.delete(id); } }
  async function setCat(ids, cat) { await ready; for (const id of ids) { const v = await tx('readonly', s => s.get(id)); if (!v) continue; v.cat = cat; await tx('readwrite', s => s.put(v)); META.get(id).cat = cat; } }
  async function setPrj(ids, prj) { await ready; for (const id of ids) { const v = await tx('readonly', s => s.get(id)); if (!v) continue; v.prj = prj; await tx('readwrite', s => s.put(v)); META.get(id).prj = prj; } }
  const fromFiles = list => [...list].map(f => ({ path: f.webkitRelativePath || f.name, size: f.size, blob: async () => f }));

  /* zip letto a pezzi dalla directory centrale: mai caricato tutto in memoria (store/deflate, ZIP64) */
  const CP850 = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ";
  function zipName(b, isUtf) {
    if (isUtf) return new TextDecoder('utf-8').decode(b);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return [...b].map(c => c < 128 ? String.fromCharCode(c) : CP850[c - 128]).join(''); }
  }
  async function zipEntries(file) {
    const rd = async (pos, len) => new DataView(await file.slice(pos, pos + len).arrayBuffer());
    const tailLen = Math.min(file.size, 65557), tail = await rd(file.size - tailLen, tailLen);
    let eo = -1; for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eo = i; break; }
    if (eo < 0) throw new Error('not a valid zip file');
    let count = tail.getUint16(eo + 10, true), cdSize = tail.getUint32(eo + 12, true), cdOff = tail.getUint32(eo + 16, true);
    if (count === 0xffff || cdOff === 0xffffffff) {
      const lo = eo - 20; if (lo < 0 || tail.getUint32(lo, true) !== 0x07064b50) throw new Error('zip64 not supported');
      const z = await rd(Number(tail.getBigUint64(lo + 8, true)), 56);
      count = Number(z.getBigUint64(32, true)); cdSize = Number(z.getBigUint64(40, true)); cdOff = Number(z.getBigUint64(48, true));
    }
    const cd = await rd(cdOff, cdSize), out = [];
    let p = 0;
    for (let k = 0; k < count && p + 46 <= cdSize; k++) {
      if (cd.getUint32(p, true) !== 0x02014b50) break;
      const flags = cd.getUint16(p + 8, true), method = cd.getUint16(p + 10, true);
      let comp = cd.getUint32(p + 20, true), size = cd.getUint32(p + 24, true), off = cd.getUint32(p + 42, true);
      const nl = cd.getUint16(p + 28, true), el = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true);
      const name = zipName(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl), flags & 0x800).replace(/\\/g, '/');
      let e = p + 46 + nl; const eEnd = e + el;
      while (e + 4 <= eEnd) {
        const id = cd.getUint16(e, true), len = cd.getUint16(e + 2, true); let q = e + 4;
        if (id === 1) {
          if (size === 0xffffffff) { size = Number(cd.getBigUint64(q, true)); q += 8; }
          if (comp === 0xffffffff) { comp = Number(cd.getBigUint64(q, true)); q += 8; }
          if (off === 0xffffffff) off = Number(cd.getBigUint64(q, true));
        }
        e += 4 + len;
      }
      p = eEnd + cl;
      if (name.endsWith('/') || (method !== 0 && method !== 8)) continue;
      out.push({ path: name, size, blob: async () => {
        const lh = await rd(off, 30); if (lh.getUint32(0, true) !== 0x04034b50) throw new Error('damaged zip: ' + name);
        const start = off + 30 + lh.getUint16(26, true) + lh.getUint16(28, true), data = file.slice(start, start + comp);
        // Safari: un pezzo (slice) di file salvato in IndexedDB viene riletto dall'inizio del file intero (lo zip, "PK…"):
        // si copia in memoria, così si salva un file vero
        if (method === 0) return WEBKIT ? new Blob([await data.arrayBuffer()]) : new Blob([data]);
        return await new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      } });
    }
    return out;
  }

  /* ---------------- voci ---------------- */
  const bufs = new Map(), urls = new Map();
  const buffer = id => { if (!bufs.has(id)) bufs.set(id, getBlob(id).then(async b => { try { return await AC.decodeAudioData(await b.arrayBuffer()); } catch (e) { const oi = IOS ? await opusOf(id, b) : null; if (!oi) throw e; return toBuf(await OPUS.range(b, oi, 0, oi.dur)); } }).catch(e => { bufs.delete(id); throw e; })); return bufs.get(id); };
  // iPad/iPhone: Safari non legge i nostri Ogg Opus (né decodeAudioData né <audio>), ma WebCodecs sì: i file lunghi in Opus
  // si decodificano a tratti di 20 s, messi in fila uno dopo l'altro
  // brani lunghi decodificati interi (iOS, formati non WAV/Opus): ne teniamo in memoria pochi
  const bigs = new Map();
  const bigBuf = id => {
    if (!bigs.has(id)) { if (bigs.size >= 2) bigs.delete(bigs.keys().next().value); bigs.set(id, getBlob(id).then(b => b.arrayBuffer()).then(a => AC.decodeAudioData(a)).catch(e => { bigs.delete(id); throw e; })); }
    else { const v = bigs.get(id); bigs.delete(id); bigs.set(id, v); }
    return bigs.get(id);
  };
  // anche i WAV lunghi su iOS vanno a tratti: i tag <audio> partiti senza un tocco (automix) possono restare muti
  const iosOpus = async id => { if (!IOS) return false; if (await opusOf(id)) return true; try { const w = await wavInfo(await getBlob(id)); return !!w && w.ch <= 8; } catch (e) { return false; } };
  // file Opus (Ogg): indice dei pacchetti, per decodificare solo i tratti che servono; null se il file non è Opus
  const oidx = new Map();
  const opusOf = (id, blob) => {
    const k = rootOf(id);
    if (!oidx.has(k)) { if (oidx.size >= 8) oidx.delete(oidx.keys().next().value); oidx.set(k, (blob ? Promise.resolve(blob) : getBlob(id)).then(async b => typeof AudioDecoder !== 'undefined' && await OPUS.isOpus(b) ? OPUS.index(b) : null).catch(() => null)); }
    return oidx.get(k);
  };
  const toBuf = r => { const ab = AC.createBuffer(r.ch.length, r.ch[0].length, r.sr); r.ch.forEach((d, c) => ab.copyToChannel(d, c)); return ab; };
  // suoni brevi in Opus: si decodificano in sottofondo quando si apre il progetto, così il primo tocco parte subito
  // (decodificare 2 minuti di Opus su un tablet può prendere quasi un secondo; un WAV si legge molto più in fretta)
  let warmTok = 0;
  async function warm(ids) {
    const t = ++warmTok; await ready;
    for (const id of new Set(ids)) {
      if (t !== warmTok) return;
      const m = META.get(id); if (!m || !(m.dur <= SHORT_MAX) || bufs.has(id)) continue;
      try { if (await OPUS.isOpus(await getBlob(id))) await buffer(id); } catch (e) {}
    }
  }
  const urlOf = async id => { if (!urls.has(id)) urls.set(id, URL.createObjectURL(await getBlob(id))); return urls.get(id); };
  const metaDur = q => (META.get(q.fid) || {}).dur || q.d || 0;

  // tratto di un WAV letto direttamente dal file: {buf, base}
  async function wavRange(blob, w, r0, r1) {
    const fb = w.ch * w.bits / 8, bs = w.bits / 8, f0 = Math.floor(r0 * w.sr + 1e-6), nf = Math.max(1, Math.min(Math.ceil((r1 - r0) * w.sr), Math.floor(w.size / fb) - f0));
    const dv = new DataView(await blob.slice(w.off + f0 * fb, w.off + (f0 + nf) * fb).arrayBuffer());
    const ab = AC.createBuffer(w.ch, nf, w.sr), chs = []; for (let c = 0; c < w.ch; c++) chs.push(ab.getChannelData(c));
    for (let i = 0; i < nf; i++) for (let c = 0; c < w.ch; c++) { const o = i * fb + c * bs; let v;
      if (w.f === 3) v = bs === 8 ? dv.getFloat64(o, true) : dv.getFloat32(o, true);
      else if (bs === 2) v = dv.getInt16(o, true) / 32768; else if (bs === 3) v = ((dv.getUint8(o) | dv.getUint8(o + 1) << 8 | dv.getInt8(o + 2) << 16)) / 8388608;
      else if (bs === 4) v = dv.getInt32(o, true) / 2147483648; else v = (dv.getUint8(o) - 128) / 128;
      chs[c][i] = v; }
    return { buf: ab, base: f0 / w.sr };
  }
  // file lunghi con loop: si carica in memoria solo il tratto dall'inizio del loop all'OUT
  const REG_MAX = 240, regs = new Map();
  function region(fid, r0, r1) {
    const k = fid + '|' + r0 + '|' + r1;
    if (!regs.has(k)) {
      if (regs.size >= 4) regs.delete(regs.keys().next().value);
      regs.set(k, (async () => {
        const blob = await getBlob(fid), oi = await opusOf(fid, blob);
        if (oi) { const r = await OPUS.range(blob, oi, r0, r1); return { buf: toBuf(r), base: r.t0 }; }
        const w = await wavInfo(blob);
        if (w) return wavRange(blob, w, r0, r1);
        const m = META.get(fid), bps = blob.size / (m.dur || 1), a = Math.max(0, Math.floor((r0 - 0.5) * bps));
        const ab = await AC.decodeAudioData(await blob.slice(a, Math.ceil((r1 + 0.5) * bps)).arrayBuffer());
        return { buf: ab, base: a / bps };
      })().catch(e => { regs.delete(k); throw e; }));
    }
    return regs.get(k);
  }

  class Voice {
    constructor(q) {
      this.q = q; this.fid = q.fid; this.tok = 0; this.running = false; this.loop = false;
      this.mode = metaDur(q) <= SHORT_MAX ? 'buf' : 'str';
      this.g = AC.createGain(); this.g.gain.value = 0;
      this.an = AC.createAnalyser(); this.an.fftSize = 512; this.tbuf = new Float32Array(512);
      this.g.connect(this.an); this.g.connect(master);
    }
    async start(offset, loop, lin, lout) {
      const t = ++this.tok; this.startOff = offset; this.loop = loop; this.lin = lin; this.lout = lout; this.fresh = offset <= lin + 0.01;
      try {
        // iOS: i brani lunghi che non si leggono a tratti (MP3, M4A…) suonerebbero con un tag <audio>, che iOS tiene muto
        // se parte senza un tocco (automix): si decodificano interi in memoria
        if (IOS && this.mode === 'str' && !(await iosOpus(this.fid))) this.mode = 'big';
        if (t !== this.tok) return;
        if (this.mode !== 'str') {
          const b = this.mode === 'big' ? await bigBuf(this.fid) : await buffer(this.fid); if (t !== this.tok) return;
          this.buf = b; this.lout = Math.min(lout, b.duration); this.xf = Math.max(0, Math.min(+this.q.xf || 0, (this.lout - this.lin) / 2));
          this.segs = [];
          if (this.xf > 0.01) this.seg(Math.min(offset, b.duration - 0.01), AC.currentTime, false);
          else {
            const s = AC.createBufferSource(); s.buffer = b; s.loop = loop; s.loopStart = lin; s.loopEnd = this.lout;
            s.connect(this.g); s.start(0, Math.min(offset, b.duration - 0.01)); this.src = s;
            this.startAt = AC.currentTime; this.startOff = offset;
          }
        } else {
          const q = this.q, rEnd = Math.min(q.out, q.lout + 30), useReg = q.loop && q.lout - q.lin <= REG_MAX - 30 && q.lout > q.lin + 0.5;
          let R = null; const rp = useReg ? region(this.fid, q.lin, rEnd) : null;
          if (rp && offset >= lin - 0.01) { try { R = await rp; } catch (e) { note('regione', e); } if (t !== this.tok) return; }
          if (R) { this.regOn(R, lout); this.seg(Math.max(0, offset - R.base), AC.currentTime, 0); }
          else if (await iosOpus(this.fid) && await this.chunks(offset, AC.currentTime + 0.03, t).then(() => true, e => { note('opus chunks', this.fid, e); this.ck = null; return false; })) { if (t !== this.tok) return; }
          else {
            if (t !== this.tok) return;
            const u = await urlOf(this.fid); if (t !== this.tok) return;
            const el = audioEl(u);
            this.mes = AC.createMediaElementSource(el); this.eg = AC.createGain(); this.mes.connect(this.eg); this.eg.connect(this.g);
            el.currentTime = offset; await el.play(); if (t !== this.tok) { el.pause(); return; }
            this.el = el;
            if (rp) rp.then(R2 => { if (t === this.tok) this.handoff(R2, t, lout); }).catch(e => note('regione', e));
          }
        }
        this.t0 = AC.currentTime; this.running = true;
        if (IOS) note('start', this.fid, this.mode, this.ck ? 'chunks' : this.el ? 'audio-el' : this.src ? 'buffer' : 'region', 'at ' + offset.toFixed(1), 'ctx ' + AC.state, 'pool ' + elPool.length);
      } catch (e) { note('audio', this.fid, e); this.failed = e; }
    }
    // streaming a tratti decodificati (iOS + Opus): pos dal punto del file, at dal tempo di AC
    async chunks(pos, at, t) {
      const C = 20, blob = await getBlob(this.fid), oi = await opusOf(this.fid, blob), w = oi ? null : await wavInfo(blob);
      const fdur = oi ? oi.dur : w.size / (w.ch * w.bits / 8) / w.sr;
      const get = async (a, z) => { if (oi) { const r = await OPUS.range(blob, oi, a, z); return { buf: toBuf(r), base: r.t0 }; } return wavRange(blob, w, a, z); };
      const ck = this.ck = this.ck || []; let next = pos;
      const one = async () => {
        const end = this.loop && next < this.lout ? Math.min(this.lout, fdur) : fdur;
        if (next >= end - 0.005) { if (this.loop && this.lout > this.lin + 0.5) next = this.lin; else return false; }
        const t1 = Math.min(next + C, end);
        const R = await get(next, t1); if (t !== this.tok) return false;
        const r = { t0: R.base }, b = R.buf, src = AC.createBufferSource(); src.buffer = b; src.connect(this.g);
        const st = Math.max(at, AC.currentTime + 0.01), skip = st - at; src.start(st, Math.min(skip + (next - r.t0), b.duration));
        ck.push({ s: src, at: st, off: next + skip }); while (ck.length > 4) ck.shift();
        at = st + b.duration - (next - r.t0) - skip; next = r.t0 + b.duration; return true;
      };
      if (!(await one())) return;
      const pump = async () => {
        if (t !== this.tok) return;
        if (at - AC.currentTime < 8) { try { if (!(await one())) return; } catch (e) { note('audio', this.fid, e); return; } }
        this.ctm = setTimeout(pump, 500);
      };
      this.ctm = setTimeout(pump, 500);
    }
    // loop con crossfade: ogni giro è una sorgente nuova che entra mentre la precedente sfuma (potenza costante)
    seg(off, at, fadeIn) {
      const s = AC.createBufferSource(), sg = AC.createGain(); s.buffer = this.buf; s.connect(sg); sg.connect(this.g);
      const C = 24, up = new Float32Array(C), dn = new Float32Array(C);
      for (let i = 0; i < C; i++) { const x = i / (C - 1); up[i] = Math.sin(x * Math.PI / 2); dn[i] = Math.cos(x * Math.PI / 2); }
      const fd = typeof fadeIn === 'number' ? fadeIn : this.xf;
      if (fadeIn && fd > 0) { sg.gain.setValueAtTime(0, at); sg.gain.setValueCurveAtTime(up, at, fd); }
      s.start(at, off); const g = { s, sg, at, off, dn }; this.segs.push(g);
      s.onended = () => { try { s.disconnect(); sg.disconnect(); } catch (e) {} if (this.segs) this.segs = this.segs.filter(x => x !== g); };
      this.plan();
    }
    plan() {
      clearTimeout(this.ptm); if (!this.segs || !this.segs.length) return;
      if (!this.loop) { this.tailOut(); return; }
      const cur = this.segs[this.segs.length - 1], endAt = cur.at + (this.lout - cur.off), nextAt = endAt - this.xf;
      if (nextAt <= AC.currentTime + 0.02) return;
      const tok = this.tok;
      this.ptm = setTimeout(() => {
        if (tok !== this.tok || !this.loop || this.segs[this.segs.length - 1] !== cur) return;
        cur.sg.gain.cancelScheduledValues(nextAt); cur.sg.gain.setValueCurveAtTime(cur.dn, nextAt, this.xf);
        cur.stopAt = endAt + 0.05; try { cur.s.stop(cur.stopAt); } catch (e) {}
        this.seg(this.lin, nextAt, true);
      }, Math.max(0, (nextAt - AC.currentTime - 0.4) * 1000));
    }
    // uscito dal loop, se l'OUT è oltre il tratto in memoria si torna allo streaming con un crossfade
    tailOut() {
      if (!this.buf || this.base == null || !this.segs || !this.segs.length || this.el) return;
      const regEnd = this.base + this.buf.duration; if (regEnd >= this.q.out - 0.3) return;
      const cur = this.segs[this.segs.length - 1], endAt = cur.at + (this.buf.duration - cur.off), tok = this.tok;
      clearTimeout(this.ttm);
      this.ttm = setTimeout(async () => {
        if (tok !== this.tok || this.loop || this.segs[this.segs.length - 1] !== cur) return;
        if (await iosOpus(this.fid)) { this.chunks(regEnd, endAt, tok); return; }
        const u = await urlOf(this.fid), el = audioEl(u);
        const mes = AC.createMediaElementSource(el), eg = AC.createGain(); eg.gain.value = 0; mes.connect(eg); eg.connect(this.g);
        el.currentTime = this.pos() + 0.15; await el.play().catch(() => {});
        if (tok !== this.tok) { el.pause(); return; }
        const now = AC.currentTime; eg.gain.setValueAtTime(0, now); eg.gain.linearRampToValueAtTime(1, now + 0.3);
        cur.sg.gain.cancelScheduledValues(now); cur.sg.gain.setValueAtTime(cur.sg.gain.value, now); cur.sg.gain.linearRampToValueAtTime(0, now + 0.3);
        const segs = this.segs; this.segs = null; this.buf = null; this.base = 0; this.lin = this.q.lin; this.lout = this.q.lout;
        this.el = el; this.mes = mes; this.eg = eg;
        setTimeout(() => segs.forEach(x => { try { x.s.stop(); } catch (e) {} }), 400);
      }, Math.max(0, (endAt - AC.currentTime - 2) * 1000));
    }
    regOn(R, lout) {
      this.buf = R.buf; this.base = R.base; this.segs = this.segs || [];
      this.lin = this.lin - R.base; this.lout = Math.min(lout - R.base, R.buf.duration);
      this.xf = Math.max(0, Math.min(+this.q.xf || 0, (this.lout - this.lin) / 2));
    }
    // dallo streaming al tratto in memoria con un crossfade breve, poco prima dell'inizio del loop
    handoff(R, t, lout) {
      const linF = this.lin, outF = this.q.out;
      this.hot = setInterval(() => {
        if (t !== this.tok || !this.el) { clearInterval(this.hot); return; }
        const ct = this.el.currentTime; if (linF - ct > 0.35) return;
        clearInterval(this.hot);
        const T = Math.max(linF, ct + 0.15); if (T >= outF - 0.2) return;
        const at = AC.currentTime + (T - ct), el = this.el, eg = this.eg, mes = this.mes;
        this.regOn(R, lout); this.seg(T - R.base, at, 0.12);
        eg.gain.setValueAtTime(1, at); eg.gain.linearRampToValueAtTime(0, at + 0.12);
        setTimeout(() => { if (this.el === el) this.el = null; el.pause(); el.removeAttribute('src'); el.load(); try { mes.disconnect(); eg.disconnect(); } catch (e) {} }, (at - AC.currentTime + 0.3) * 1000);
      }, 40);
    }
    pos() {
      const t = this.rawPos();
      return Number.isFinite(t) ? t : (this.startOff ?? this.q.in ?? 0);
    }
    rawPos() {
      const now = AC.currentTime;
      if (this.ck && this.ck.length && this.ck[0].at <= now) { let g = this.ck[0]; for (const x of this.ck) if (x.at <= now) g = x; return g.off + now - g.at; }
      if (this.ck && this.ck.length && !(this.segs && this.segs.length)) return this.ck[0].off;   // primo tratto non ancora partito
      if (this.segs && !this.segs.length && !this.src && !this.el && this.buf) return this.q.out;    // giri con crossfade finiti: il brano è finito
      if (this.segs && this.segs.length) { let g = null; for (const x of this.segs) if (x.at <= now) g = x; if (g || !this.el) { g = g || this.segs[0]; return (this.base || 0) + g.off + now - g.at; } }
      if (this.el) return this.el.currentTime;
      let t = this.startOff + AC.currentTime - this.startAt;
      if (this.loop && t >= this.lout) t = this.lin + (t - this.lin) % (this.lout - this.lin);
      return t;
    }
    setLoop(loop) {
      if (loop === this.loop) return;
      if (this.segs) {
        this.loop = loop; if (this.el) return;
        if (loop) { this.plan(); return; }
        clearTimeout(this.ptm); const now = AC.currentTime;
        // giro successivo già programmato ma non ancora partito: lo tolgo e il giro in corso prosegue fino alla fine
        const pend = this.segs.filter(x => x.at > now);
        if (pend.length) { pend.forEach(x => { try { x.s.stop(); } catch (e) {} }); this.segs = this.segs.filter(x => x.at <= now);
          const cur = this.segs[this.segs.length - 1]; if (cur) { cur.sg.gain.cancelScheduledValues(now); cur.sg.gain.setValueAtTime(1, now); try { cur.s.stop(now + 3600 * 24); } catch (e) {} } }
        this.tailOut();
        return;
      }
      if (this.el) { this.loop = loop; return; }
      if (this.src) { this.startOff = this.pos(); this.startAt = AC.currentTime; this.src.loop = loop; }
      this.loop = loop;
    }
    seekIfLooped() { if (this.el && !this.segs && this.loop && this.el.currentTime >= this.lout - 0.03) this.el.currentTime = this.lin; }
    gain(v) { this.g.gain.setTargetAtTime(v, AC.currentTime, 0.03); }
    level() { if (!this.running) return 0; this.an.getFloatTimeDomainData(this.tbuf); let pk = 0; for (const x of this.tbuf) { const a = x < 0 ? -x : x; if (a > pk) pk = a; } return pk; }
    stop(fade = 0.05) {
      this.tok++; const g = this.g.gain, now = AC.currentTime;
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + fade);
      const src = this.src, el = this.el, mes = this.mes, segs = (this.segs || []).concat(this.ck || []); this.ck = null; clearTimeout(this.ctm); this.running = false; this.src = this.el = null; this.segs = null; clearTimeout(this.ptm); clearTimeout(this.ttm); clearInterval(this.hot);
      setTimeout(() => {
        try { src && src.stop(); } catch (e) {}
        segs.forEach(x => { try { x.s.stop(); } catch (e) {} });
        if (el) { el.pause(); el.removeAttribute('src'); el.load(); }
        try { mes && mes.disconnect(); this.g.disconnect(); this.an.disconnect(); } catch (e) {}
      }, fade * 1000 + 60);
    }
  }

  /* ---------------- sincronizzazione con l'interfaccia ---------------- */
  const SOUND = new Set(['play', 'loop', 'fading', 'pausing', 'resuming', 'ending']);
  const voices = new Map();                       // oggetto cue/pad -> Voice
  const dbOf = v => v <= 0 ? -Infinity : v >= .83 ? (v - .83) / .17 * 6 : v >= .55 ? (v - .83) / .28 * 10 : v >= .3 ? -10 - (.55 - v) / .25 * 10 : -20 - (.3 - v) / .3 * 40;
  const lin = db => db === -Infinity ? 0 : Math.pow(10, db / 20);
  const elapsedMode = o => o.state === 'loop' || o.state === 'ending' || (['fading', 'pausing', 'resuming'].includes(o.state) && o.loop);

  function sync(ch, effL) {
    const want = new Map();
    ch.forEach(c => {
      if (c.kind === 'list') { const q = c.cues[c.i]; if (q && q.fid && SOUND.has(c.state)) want.set(q, { c, o: c, list: true }); }
      else (c.pads || []).forEach(p => { if (p.fid && SOUND.has(p.state)) want.set(p, { c, o: p }); });
    });
    for (const [q, v] of voices) if (!want.has(q)) {
      try {
        if (v.tail) {   // coda dell'automix: finisce all'OUT, alla scadenza fissata quando è partito il brano dopo, o se il canale non suona più
          const c = v.c, off = c && (c.kind === 'list' ? !SOUND.has(c.state) || c.state === 'pausing' : false);
          if (!v.running || off || AC.currentTime >= v.tailEnd || !(v.pos() < q.out - 0.03)) { v.stop(off ? 0.3 : 0.05); voices.delete(q); }
          continue;
        }
        const c = v.c, swap = v.list && SOUND.has(c.state) && c.cues[c.i] !== q;   // «Prossimo» mentre suona: sfuma il vecchio
        v.stop(swap ? 1.0 : 0.05);
      } catch (e) { note('sync stop', e); try { v.stop(0.05); } catch (x) {} }
      voices.delete(q);
    }
    // sicurezza: un canale lista non suona mai più di un brano più una coda d'automix
    const per = new Map();
    for (const [q, v] of voices) if (v.list) { const a = per.get(v.c) || []; a.push([q, v]); per.set(v.c, a); }
    for (const [c, a] of per) {
      const tails = a.filter(([, v]) => v.tail), mains = a.filter(([q, v]) => !v.tail && q !== c.cues[c.i]);
      tails.sort((x, y) => (y[1].tailAt || 0) - (x[1].tailAt || 0)).slice(1).concat(mains).forEach(([q, v]) => { note('extra voice stopped', q.fid, v.tail ? 'tail' : 'main'); v.stop(0.3); voices.delete(q); });
    }
    for (const [q, w] of want) try {
      const o = w.o, D = q.out - q.in, el = elapsedMode(o), E = !w.list && q.pe > q.in && q.pe < q.out ? q.pe : q.out;   // pad Speech: fine reale (pe)
      const loop = w.list ? (effL(w.c) && o.state !== 'ending') : (o.state === 'loop' || (o.loop && ['fading', 'pausing', 'resuming'].includes(o.state)));
      let v = voices.get(q);
      if (v && v.tail) { v.stop(0.3); voices.delete(q); v = null; }
      if (!v) {
        v = new Voice(q); v.c = w.c; v.list = !!w.list; voices.set(q, v);
        const off = el ? q.in + o.left : Math.max(q.in, E - o.left);
        v.start(Math.max(q.in, Math.min(q.out - 0.02, off)), loop, q.in, q.out);
      } else {
        v.setLoop(loop);
        if (v.running) {
          v.seekIfLooped();
          const p = v.pos();
          o.left = el ? Math.max(0, p - q.in) % (D || 1) : Math.max(0, E - p);
        }
      }
      // volume: fader canale × fader del pad × guadagno del suono × inviluppo
      let env = 1;
      if (o.state === 'fading') env = o.fade ? Math.max(0, o.fadeLeft / o.fade) : 0;
      else if (o.state === 'pausing') env = Math.max(0, o.pz / (o.pzT || q.pf || 1));
      else if (o.state === 'resuming') env = Math.min(1, 1 - o.pz / (q.rf || 1));
      if (q.fi > 0 && v.fresh && v.running) env *= Math.min(1, (AC.currentTime - v.t0) / q.fi);
      if (q.fo > 0 && !el && !loop) env *= Math.min(1, o.left / q.fo);
      // pad: il livello del suono parte già sul suo faderino (lv), quindi non si moltiplica due volte
      const g = lin(dbOf(w.c.vol)) * (w.list ? lin((q.gain || 0) + (q.ag || 0)) : lin(dbOf(o.lv ?? .83)) * lin(q.ag || 0)) * env * (q.dk ? 1 : DUCK);
      v.gain(Math.max(0, g));
    } catch (e) { note('sync', q && q.fid, e); }
  }
  let DUCK = 1; const setDuck = g => { DUCK = g; };
  // coda dell'automix: il brano vecchio finisce sotto il nuovo, ma con una scadenza (al massimo il tratto d'automix + 1,5 s,
  // mai oltre 35 s) e sfumando fino a zero, così due brani non possono restare sovrapposti; una sola coda per canale
  const tail = q => {
    const v = voices.get(q); if (!v || !v.running) return;
    const now = AC.currentTime, left = Math.max(0, Math.min(q.out - v.pos(), (+q.mix || 0) + 1.5, 35));
    for (const [q2, v2] of voices) if (v2 !== v && v2.tail && v2.c === v.c) { v2.stop(0.3); voices.delete(q2); }
    v.tail = true; v.tailAt = now; v.tailEnd = now + left;
    const g = v.g.gain; g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + Math.max(0.05, left));
  };
  const killTails = (fade = 0.05, c = null) => { for (const [q, v] of voices) if (v.tail && (!c || v.c === c)) { v.stop(fade); voices.delete(q); } };
  const voiceLevel = q => { const v = voices.get(q); return v ? v.level() : 0; };
  const chLevel = c => { let m = 0; for (const v of voices.values()) if (v.c === c) m = Math.max(m, v.level()); return m; };
  const failed = q => { const v = voices.get(q); return v && v.failed; };

  /* ---------------- analisi per l'automix: inizio e fine a −40 dB ---------------- */
  const AN_KEY = 'scamplayer-analisi'; let ANC = {};
  try { ANC = JSON.parse(localStorage.getItem(AN_KEY) || '{}'); } catch (e) {}
  if (IOS) for (const k in ANC) if (ANC[k] && ANC[k].fail) delete ANC[k];   // iPad: analisi fallite con le versioni vecchie, si riprovano
  const THR = Math.pow(10, -40 / 20);
  const firstAbove = (x, sr) => { for (let i = 0; i < x.length; i++) if (x[i] > THR) return i / sr; return null; };
  const lastAbove = (x, sr) => { for (let i = x.length - 1; i >= 0; i--) if (x[i] > THR) return i / sr; return null; };
  const peaks = ab => { const n = ab.length, out = new Float32Array(n); for (let c = 0; c < ab.numberOfChannels; c++) { const d = ab.getChannelData(c); for (let i = 0; i < n; i++) { const v = d[i] < 0 ? -d[i] : d[i]; if (v > out[i]) out[i] = v; } } return out; };
  async function wavInfo(blob) {
    const dv = new DataView(await blob.slice(0, Math.min(blob.size, 1 << 20)).arrayBuffer());
    if (dv.getUint32(0, false) !== 0x52494646 || dv.getUint32(8, false) !== 0x57415645) return null;
    let p = 12, fmt = null, data = null;
    while (p + 8 <= dv.byteLength) {
      const id = dv.getUint32(p, false), sz = dv.getUint32(p + 4, true);
      if (id === 0x666d7420) { let f = dv.getUint16(p + 8, true); if (f === 0xfffe) f = dv.getUint16(p + 32, true); fmt = { f, ch: dv.getUint16(p + 10, true), sr: dv.getUint32(p + 12, true), bits: dv.getUint16(p + 22, true) }; }
      if (id === 0x64617461) { data = { off: p + 8, size: Math.min(sz, blob.size - p - 8) }; break; }
      p += 8 + sz + (sz & 1);
    }
    return fmt && data && (fmt.f === 1 || fmt.f === 3) ? Object.assign(fmt, data) : null;
  }
  async function wavPeaks(blob, w, t0, sec) {
    const fb = w.ch * w.bits / 8, f0 = Math.max(0, Math.floor(t0 * w.sr)), nf = Math.min(Math.floor(sec * w.sr), Math.floor(w.size / fb) - f0);
    const dv = new DataView(await blob.slice(w.off + f0 * fb, w.off + (f0 + nf) * fb).arrayBuffer()), out = new Float32Array(nf), bs = w.bits / 8;
    for (let i = 0; i < nf; i++) { let m = 0; for (let c = 0; c < w.ch; c++) { const o = i * fb + c * bs; let v;
      if (w.f === 3) v = bs === 8 ? dv.getFloat64(o, true) : dv.getFloat32(o, true);
      else if (bs === 2) v = dv.getInt16(o, true) / 32768; else if (bs === 3) v = ((dv.getUint8(o) | dv.getUint8(o + 1) << 8 | dv.getInt8(o + 2) << 16)) / 8388608;
      else if (bs === 4) v = dv.getInt32(o, true) / 2147483648; else v = (dv.getUint8(o) - 128) / 128;
      if (v < 0) v = -v; if (v > m) m = v; } out[i] = m; }
    return out;
  }
  // inviluppo in blocchi da 50 ms (dB interi): primi 90 s e ultimi 61 s, salvato in forma compatta
  const BLK = 0.05;
  const env = (x, sr) => { const n = Math.floor(sr * BLK), out = []; for (let i = 0; i < x.length; i += n) { let m = 0; const e = Math.min(x.length, i + n); for (let j = i; j < e; j++) if (x[j] > m) m = x[j]; out.push(m > 0 ? Math.max(-127, Math.round(20 * Math.log10(m))) : -127); } return out; };
  const pack = a => a.map(v => String.fromCharCode(48 - v)).join(''), unpack = s => [...s].map(c => 48 - c.charCodeAt(0));
  async function analyze(id) {
    await ready; const m = META.get(id); if (!m) return null;
    const key = 'v2|' + rootOf(id) + '|' + m.size;
    if (ANC[key]) { const r = ANC[key]; return r.fail ? null : { dur: r.dur, h: unpack(r.h), t: unpack(r.t), t0: r.t0, blk: BLK }; }
    const blob = await getBlob(id), dur = m.dur; let h, t, t0;
    try {
      const oi = await opusOf(id, blob);
      if (oi) { const R = [[0, 90], [Math.max(0, dur - 61), dur]], x = R.map(([a, b]) => new Float32Array(Math.max(1, Math.ceil((b - a) * OPUS.SR))));
        await OPUS.decode(blob, oi, R, (i, d, at) => { const o = x[i]; for (const ch of d) for (let k = 0; k < ch.length && at + k < o.length; k++) { const v = ch[k] < 0 ? -ch[k] : ch[k]; if (v > o[at + k]) o[at + k] = v; } });
        t0 = R[1][0]; h = env(x[0], OPUS.SR); t = env(x[1], OPUS.SR); }
      else if (blob.size < 60e6) { const ab = await AC.decodeAudioData(await blob.arrayBuffer()), x = peaks(ab), sr = ab.sampleRate; t0 = Math.max(0, dur - 61);
        h = env(x.subarray(0, Math.floor(90 * sr)), sr); t = env(x.subarray(Math.floor(t0 * sr)), sr); }
      else {
        const w = await wavInfo(blob); t0 = Math.max(0, dur - 61);
        if (w) { h = env(await wavPeaks(blob, w, 0, 90), w.sr); t = env(await wavPeaks(blob, w, t0, 62), w.sr); }
        else {
          const bps = blob.size / (dur || 1);
          const ha = await AC.decodeAudioData(await blob.slice(0, Math.ceil(bps * 90)).arrayBuffer());
          const ta = await AC.decodeAudioData(await blob.slice(Math.max(0, blob.size - Math.ceil(bps * 62))).arrayBuffer());
          h = env(peaks(ha), ha.sampleRate); t = env(peaks(ta), ta.sampleRate); t0 = Math.max(0, dur - ta.duration);
        }
      }
    } catch (e) { note('analysis', id, e); ANC[key] = { fail: 1 }; try { localStorage.setItem(AN_KEY, JSON.stringify(ANC)); } catch (x) {} return null; }
    ANC[key] = { dur, h: pack(h), t: pack(t), t0 }; try { localStorage.setItem(AN_KEY, JSON.stringify(ANC)); } catch (e) {}
    return { dur, h, t, t0, blk: BLK };
  }

  /* ---------------- loudness (EBU R128 / ITU BS.1770, integrated) ---------------- */
  function kw(fs) {
    let K = Math.tan(Math.PI * 1681.974450955533 / fs); const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416), Q1 = 0.7071752369554196;
    let a0 = 1 + K / Q1 + K * K; const s1 = [(Vh + Vb * K / Q1 + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q1 + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q1 + K * K) / a0];
    K = Math.tan(Math.PI * 38.13547087602444 / fs); const Q2 = 0.5003270373238773; a0 = 1 + K / Q2 + K * K; const s2 = [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q2 + K * K) / a0];
    return [s1, s2];
  }
  function meter(fs, nch) {
    const [s1, s2] = kw(fs), st = Array.from({ length: nch }, () => new Float64Array(8)), sub = Math.round(fs * 0.1), subs = []; let acc = 0, n = 0, pk = 0;
    return {
      push(chs, len) {
        for (let i = 0; i < len; i++) { let e = 0;
          for (let c = 0; c < nch; c++) { const x = chs[c][i], a = x < 0 ? -x : x; if (a > pk) pk = a; const z = st[c];
            const y1 = s1[0] * x + s1[1] * z[0] + s1[2] * z[1] - s1[3] * z[2] - s1[4] * z[3]; z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y1;
            const y2 = y1 - 2 * z[4] + z[5] - s2[3] * z[6] - s2[4] * z[7]; z[5] = z[4]; z[4] = y1; z[7] = z[6]; z[6] = y2; e += y2 * y2; }
          acc += e; if (++n === sub) { subs.push(acc / sub); acc = 0; n = 0; } }
      },
      result() {
        const bl = []; for (let i = 0; i + 3 < subs.length; i++) bl.push((subs[i] + subs[i + 1] + subs[i + 2] + subs[i + 3]) / 4);
        const L = p => -0.691 + 10 * Math.log10(p), ab = bl.filter(p => p > 0 && L(p) > -70); if (!ab.length) return null;
        const rel = L(ab.reduce((a, b) => a + b, 0) / ab.length) - 10, g = ab.filter(p => L(p) > rel); if (!g.length) return null;
        return { lu: Math.round(L(g.reduce((a, b) => a + b, 0) / g.length) * 10) / 10, pk: pk > 0 ? Math.round(20 * Math.log10(pk) * 10) / 10 : -99 };
      }
    };
  }
  async function loudness(id) {
    await ready; const m = META.get(id); if (!m) return null;
    const key = 'lu1|' + rootOf(id) + '|' + m.size; if (ANC[key]) return ANC[key].fail ? null : ANC[key];
    let r = null;
    try {
      const blob = await getBlob(id), oi = await opusOf(id, blob);
      if (oi) { const M = meter(OPUS.SR, oi.ch); await OPUS.decode(blob, oi, [[0, oi.dur]], (_, d) => M.push(d, d[0].length)); r = M.result(); }
      else if (blob.size < 60e6) { const ab = await AC.decodeAudioData(await blob.arrayBuffer()), nch = Math.min(ab.numberOfChannels, 6), M = meter(ab.sampleRate, nch);
        M.push(Array.from({ length: nch }, (_, c) => ab.getChannelData(c)), ab.length); r = M.result(); }
      else { const w = await wavInfo(blob); if (w) { const fb = w.ch * w.bits / 8, bs = w.bits / 8, tot = Math.floor(w.size / fb), step = w.sr * 10, M = meter(w.sr, w.ch), chs = Array.from({ length: w.ch }, () => new Float32Array(step));
        for (let f0 = 0; f0 < tot; f0 += step) { const nf = Math.min(step, tot - f0), dv = new DataView(await blob.slice(w.off + f0 * fb, w.off + (f0 + nf) * fb).arrayBuffer());
          for (let i = 0; i < nf; i++) for (let c = 0; c < w.ch; c++) { const o = i * fb + c * bs; let v;
            if (w.f === 3) v = bs === 8 ? dv.getFloat64(o, true) : dv.getFloat32(o, true);
            else if (bs === 2) v = dv.getInt16(o, true) / 32768; else if (bs === 3) v = ((dv.getUint8(o) | dv.getUint8(o + 1) << 8 | dv.getInt8(o + 2) << 16)) / 8388608;
            else if (bs === 4) v = dv.getInt32(o, true) / 2147483648; else v = (dv.getUint8(o) - 128) / 128; chs[c][i] = v; }
          M.push(chs, nf); await new Promise(res => setTimeout(res, 0)); }
        r = M.result(); } }
    } catch (e) { note('loudness', id, e); }
    ANC[key] = r || { fail: 1 }; try { localStorage.setItem(AN_KEY, JSON.stringify(ANC)); } catch (e) {}
    return r;
  }

  /* ---------------- schermo acceso ---------------- */
  let lock = null;
  async function wake() {
    if (lock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } catch (e) {}
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });


  /* ---------------- forma d'onda per la scheda di modifica ---------------- */
  // restituisce N valori di picco (0..1) tra t0 e t1 secondi del file
  const WAVES = new Map();
  const binPk = (x, sr, t0, t1, N, from = 0) => { const out = new Float32Array(N), w = (t1 - t0) / N;
    for (let i = 0; i < N; i++) { const a = Math.max(0, Math.floor((t0 + i * w - from) * sr)), b = Math.min(x.length, Math.ceil((t0 + (i + 1) * w - from) * sr)); let m = 0; for (let j = a; j < b; j++) if (x[j] > m) m = x[j]; out[i] = m; }
    return out; };
  async function wave(id, t0, t1, N) {
    await ready; const m = META.get(id); if (!m) return null; const dur = m.dur || 0;
    t0 = Math.max(0, t0); t1 = Math.min(dur, t1); if (!(t1 > t0)) return null;
    const whole = t0 === 0 && t1 === dur, key = id + '|' + N;
    if (whole && WAVES.has(key)) return WAVES.get(key);
    let out;
    if (dur <= SHORT_MAX) { const ab = await buffer(id); out = binPk(peaks(ab), ab.sampleRate, t0, t1, N); }
    else {
      const blob = await getBlob(id), oi = await opusOf(id, blob), w = oi ? null : await wavInfo(blob), span = t1 - t0;
      if (oi && span <= 180) { const r = await OPUS.range(blob, oi, t0, t1), x = new Float32Array(r.ch[0].length); for (const d of r.ch) for (let k = 0; k < d.length; k++) { const v = d[k] < 0 ? -d[k] : d[k]; if (v > x[k]) x[k] = v; } out = binPk(x, r.sr, t0, t1, N, r.t0); }
      else if (oi && span <= 900) { const bw = span / N * OPUS.SR; out = new Float32Array(N);    // fino a 15 minuti: tutto il tratto in un passaggio
        await OPUS.decode(blob, oi, [[t0, t1]], (_, d, at) => { for (const ch of d) for (let k = 0; k < ch.length; k++) { const i = Math.min(N - 1, Math.floor((at + k) / bw)), v = ch[k] < 0 ? -ch[k] : ch[k]; if (v > out[i]) out[i] = v; } }); }
      else if (oi) { const K = Math.min(N, 400), pk = new Float32Array(K), st = span / K, look = Math.min(st, 0.25);
        await OPUS.decode(blob, oi, Array.from({ length: K }, (_, i) => [t0 + i * st, t0 + i * st + look]), (i, d) => { let mm = pk[i]; for (const ch of d) for (const v of ch) { const a = v < 0 ? -v : v; if (a > mm) mm = a; } pk[i] = mm; });
        out = new Float32Array(N); for (let i = 0; i < N; i++) out[i] = pk[Math.min(K - 1, Math.floor(i * K / N))]; }
      else if (w && span <= 180) out = binPk(await wavPeaks(blob, w, t0, span), w.sr, t0, t1, N, t0);
      else if (w) { out = new Float32Array(N); const st = span / N, look = Math.min(st, 0.25);
        for (let i = 0; i < N; i++) { const x = await wavPeaks(blob, w, t0 + i * st, look); let mm = 0; for (const v of x) if (v > mm) mm = v; out[i] = mm; } }
      else {
        const bps = blob.size / (dur || 1);
        if (span <= 180) { const a = Math.max(0, Math.floor((t0 - 1) * bps)), ab = await AC.decodeAudioData(await blob.slice(a, Math.ceil((t1 + 1) * bps)).arrayBuffer());
          out = binPk(peaks(ab), ab.sampleRate, t0, t1, N, a / bps); }
        else { const K = Math.min(N, 300), pk = new Float32Array(K), st = span / K;
          for (let i = 0; i < K; i++) { try { const a = Math.floor((t0 + i * st) * bps), ab = await AC.decodeAudioData(await blob.slice(a, a + Math.max(16384, Math.ceil(bps * 0.6))).arrayBuffer()); const x = peaks(ab); let mm = 0; for (const v of x) if (v > mm) mm = v; pk[i] = mm; } catch (e) { pk[i] = i ? pk[i - 1] : 0; } }
          out = new Float32Array(N); for (let i = 0; i < N; i++) out[i] = pk[Math.min(K - 1, Math.floor(i * K / N))]; }
      }
    }
    if (whole) WAVES.set(key, out);
    return out;
  }

  /* ---------------- ascolto di prova dalla scheda di modifica ---------------- */
  let pv = null;
  function preview(q, from, loop) { stopPreview(); pv = new Voice(q); pv.c = null; pv.start(Math.max(0, from), !!loop, q.lin ?? q.in, q.lout ?? q.out); return pv; }
  function stopPreview() { if (pv) { pv.stop(0.08); pv = null; } }
  const previewPos = () => pv && pv.running ? (pv.seekIfLooped(), pv.pos()) : null;
  const previewGain = g => pv && pv.gain(g);
  const previewOn = () => !!pv;

  return { note, LOOP_MAX: REG_MAX - 30, SHORT_MAX, warm, wavList, toOpus, remove, setPrj, setCat, getBlob, wave, preview, stopPreview, previewPos, previewGain, previewOn, analyze, loudness, setDuck, tail, killTails, ready, meta: () => [...META.values()], metaOf: id => META.get(id), importEntries, classify, folderCat, AUD, FOLDERS, copyTo, exportBlob, fromFiles, zipEntries, sync, voiceLevel, chLevel, failed, CATS, ctx: AC };
})();
