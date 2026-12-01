// Builds an uncompressed ("store") .mkxpz archive in OPFS from the original
// game zip and the Korean patch zip. Runs in a worker so it can use
// FileSystemSyncAccessHandle and never holds the whole game in memory.
"use strict";
importScripts("./fflate.min.js");

const CP437_HIGH =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";

function cp437(bytes) {
  let s = "";
  for (const b of bytes) s += b < 128 ? String.fromCharCode(b) : CP437_HIGH[b - 128];
  return s;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// 7z 헤더용 가변 길이 바이트 버퍼
class ByteBuf {
  constructor() { this.a = new Uint8Array(1 << 20); this.n = 0; }
  need(k) {
    if (this.n + k <= this.a.length) return;
    let m = this.a.length * 2;
    while (m < this.n + k) m *= 2;
    const b = new Uint8Array(m);
    b.set(this.a.subarray(0, this.n));
    this.a = b;
  }
  byte(v) { this.need(1); this.a[this.n++] = v & 0xff; }
  u32(v) { this.need(4); for (let i = 0; i < 4; i++) { this.a[this.n++] = v & 0xff; v = Math.floor(v / 256); } }
  u64(v) { this.need(8); for (let i = 0; i < 8; i++) { this.a[this.n++] = v % 256; v = Math.floor(v / 256); } }
  // 7z NUMBER: 첫 바이트의 앞쪽 1비트 개수만큼 뒤에 리틀엔디언 바이트가 붙는다.
  num(v) {
    let first = 0, mask = 0x80, i;
    for (i = 0; i < 8; i++) {
      if (v < 2 ** (7 * (i + 1))) { first |= Math.floor(v / 2 ** (8 * i)) & 0xff; break; }
      first |= mask;
      mask >>= 1;
    }
    this.byte(first);
    for (let j = 0; j < i; j++) { this.byte(v % 256); v = Math.floor(v / 256); }
  }
  bytes(u8) { this.need(u8.length); this.a.set(u8, this.n); this.n += u8.length; }
  view() { return this.a.subarray(0, this.n); }
}

async function readBytes(file, start, len) {
  return new Uint8Array(await file.slice(start, start + len).arrayBuffer());
}

async function listZip(file) {
  const size = file.size;
  const tailLen = Math.min(size, 65535 + 22 + 20);
  const tail = await readBytes(file, size - tailLen, tailLen);
  const dv = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(`${file.name}: zip 파일이 아니거나 손상되었습니다.`);
  let count = dv.getUint16(eocd + 10, true);
  let cdSize = dv.getUint32(eocd + 12, true);
  let cdOff = dv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
    const loc = eocd - 20;
    if (loc >= 0 && dv.getUint32(loc, true) === 0x07064b50) {
      const z64off = Number(dv.getBigUint64(loc + 8, true));
      const z = await readBytes(file, z64off, 56);
      const zd = new DataView(z.buffer);
      count = Number(zd.getBigUint64(32, true));
      cdSize = Number(zd.getBigUint64(40, true));
      cdOff = Number(zd.getBigUint64(48, true));
    }
  }
  const cd = await readBytes(file, cdOff, cdSize);
  const cv = new DataView(cd.buffer);
  const strict = new TextDecoder("utf-8", { fatal: true });
  const loose = new TextDecoder("utf-8");
  const entries = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (cv.getUint32(p, true) !== 0x02014b50) throw new Error(`${file.name}: zip 목록이 손상되었습니다.`);
    const flags = cv.getUint16(p + 8, true);
    const method = cv.getUint16(p + 10, true);
    const crc = cv.getUint32(p + 16, true);
    let csize = cv.getUint32(p + 20, true);
    let usize = cv.getUint32(p + 24, true);
    const nlen = cv.getUint16(p + 28, true);
    const xlen = cv.getUint16(p + 30, true);
    const clen = cv.getUint16(p + 32, true);
    let loff = cv.getUint32(p + 42, true);
    const nameBytes = cd.subarray(p + 46, p + 46 + nlen);
    let name = null;
    let q = p + 46 + nlen;
    const xend = q + xlen;
    while (q + 4 <= xend) {
      const id = cv.getUint16(q, true);
      const sz = cv.getUint16(q + 2, true);
      const d = q + 4;
      if (id === 0x0001) {
        let r = d;
        if (usize === 0xffffffff) { usize = Number(cv.getBigUint64(r, true)); r += 8; }
        if (csize === 0xffffffff) { csize = Number(cv.getBigUint64(r, true)); r += 8; }
        if (loff === 0xffffffff) { loff = Number(cv.getBigUint64(r, true)); r += 8; }
      } else if (id === 0x7075 && sz > 5) {
        try { name = strict.decode(cd.subarray(d + 5, d + sz)); } catch (e) {}
      }
      q = d + sz;
    }
    if (name === null) {
      if (flags & 0x800) name = loose.decode(nameBytes);
      else {
        try { name = strict.decode(nameBytes); } catch (e) { name = cp437(nameBytes); }
      }
    }
    name = name.replace(/\\/g, "/");
    entries.push({ file, name, method, crc, csize, usize, loff, flags });
    p = xend + clen;
  }
  return entries;
}

function findRoot(entries, re) {
  let best = null;
  for (const e of entries) {
    const m = e.name.match(re);
    if (m && (best === null || m[1].length < best.length)) best = m[1];
  }
  return best;
}

const SKIP_EXT = new Set([".exe", ".dll", ".pdf", ".lnk"]);
function skip(rel) {
  const low = rel.toLowerCase();
  const base = low.slice(low.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  const ext = dot >= 0 ? base.slice(dot) : "";
  if (SKIP_EXT.has(ext)) return true;
  if (base === "lastsave.dat" || base === "desktop.ini" || base === "thumbs.db" || base === ".ds_store") return true;
  if (low.startsWith("번역표/") || low.startsWith("__macosx/")) return true;
  if (low === "mod.json" || low === "manifest.json" || low === "읽어주세요.txt" || low === "조작법.txt") return true;
  return false;
}

async function writeFiles(files) {
  const root = await navigator.storage.getDirectory();
  const enc = new TextEncoder();
  for (const f of files) {
    let d = root;
    for (const n of f.path.slice(0, -1)) d = await d.getDirectoryHandle(n, { create: true });
    const fh = await d.getFileHandle(f.path[f.path.length - 1], { create: true });
    const h = await fh.createSyncAccessHandle();
    const u8 = f.data ? f.data : enc.encode(f.text);
    h.truncate(0);
    h.write(u8, { at: 0 });
    h.flush();
    h.close();
  }
}

// JoiPlay용: 원본과 패치를 합친 목록과 각 항목 데이터의 위치만 찾는다(데이터는 다시 압축하지 않고 그대로 이어 붙인다).
function skipJoi(rel) {
  const low = rel.toLowerCase();
  const base = low.slice(low.lastIndexOf("/") + 1);
  if (base === "desktop.ini" || base === "thumbs.db" || base === ".ds_store") return true;
  if (low.startsWith("번역표/") || low.startsWith("__macosx/")) return true;
  if (low === "mod.json" || low === "manifest.json") return true;
  return false;
}
async function scanForJoiplay(game, patches, post) {
  post({ type: "status", text: "zip 목록 읽는 중…" });
  const gameEntries = await listZip(game);
  const gameRoot = findRoot(gameEntries, /^(.*?)game\.ini$/i);
  if (gameRoot === null) throw new Error("원본 게임 zip에서 Game.ini를 찾지 못했습니다. POKEMON Z zip이 맞는지 확인해 주세요.");
  const merged = new Map();
  const addAll = (entries, root, fi) => {
    for (const e of entries) {
      if (!e.name.startsWith(root) || e.name.endsWith("/")) continue;
      const rel = e.name.slice(root.length);
      if (rel === "" || skipJoi(rel)) continue;
      merged.set(rel.toLowerCase(), { rel, e, fi });
    }
  };
  addAll(gameEntries, gameRoot, 0);
  for (let i = 0; i < patches.length; i++) {
    const pe = await listZip(patches[i]);
    let root = findRoot(pe, /^(.*?)data\/scripts\.rxdata$/i);
    if (root === null) root = findRoot(pe, /^(.*?)(?:fonts|graphics|data|audio)\/[^/]+/i);
    if (root === null) throw new Error(`${patches[i].name}: 패치 파일 구조(Data/Fonts/Graphics/Audio)를 찾지 못했습니다.`);
    addAll(pe, root, i + 1);
  }
  const list = [...merged.values()].sort((a, b) => (a.fi - b.fi) || (a.e.loff - b.e.loff));
  // 각 항목의 로컬 헤더를 큰 덩어리로 순서대로 읽어 데이터 시작 위치를 구한다.
  const WIN = 16 << 20;
  let wFile = null, wStart = 0, wBuf = new Uint8Array(0);
  const files = [game, ...patches];
  const out = [];
  let lastPost = 0;
  for (let k = 0; k < list.length; k++) {
    const { rel, e, fi } = list[k];
    const f = files[fi];
    if (!(wFile === f && e.loff >= wStart && e.loff + 30 <= wStart + wBuf.length)) {
      const len = Math.min(f.size - e.loff, WIN);
      wBuf = new Uint8Array(await f.slice(e.loff, e.loff + len).arrayBuffer());
      wFile = f; wStart = e.loff;
    }
    const lv = new DataView(wBuf.buffer, e.loff - wStart, 30);
    if (lv.getUint32(0, true) !== 0x04034b50) throw new Error(`${rel}: zip 데이터가 손상되었습니다.`);
    const start = e.loff + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);
    out.push({ rel, fi, method: e.method, crc: e.crc >>> 0, csize: e.csize, usize: e.usize, start });
    const now = Date.now();
    if (now - lastPost > 250) { lastPost = now; post({ type: "progress", done: k, total: list.length }); }
  }
  return out;
}

self.onmessage = async (ev) => {
  if (ev.data.type === "joiscan") {
    try {
      const entries = await scanForJoiplay(ev.data.game, ev.data.patches, (m) => self.postMessage(m));
      self.postMessage({ type: "scanned", entries });
    } catch (err) {
      self.postMessage({ type: "error", text: String((err && err.message) || err) });
    }
    return;
  }
  if (ev.data.type === "write") {
    try {
      await writeFiles(ev.data.files || []);
      const root = await navigator.storage.getDirectory();
      for (const p of ev.data.removes || []) {
        try {
          let d = root;
          for (const n of p.slice(0, -1)) d = await d.getDirectoryHandle(n);
          await d.removeEntry(p[p.length - 1]);
        } catch (e) {}
      }
      self.postMessage({ type: "done" });
    }
    catch (err) { self.postMessage({ type: "error", text: String((err && err.message) || err) }); }
    return;
  }
  const { game, patches, outName, markName, markText, saveDir, oldNames } = ev.data;
  const post = (m) => self.postMessage(m);
  let ah = null;
  try {
    post({ type: "status", text: "zip 목록 읽는 중…" });
    const gameEntries = await listZip(game);
    const gameRoot = findRoot(gameEntries, /^(.*?)game\.ini$/i);
    if (gameRoot === null || !gameEntries.some((e) => e.name.toLowerCase() === (gameRoot + "data/scripts.rxdata").toLowerCase()))
      throw new Error("원본 게임 zip에서 Game.ini와 Data/Scripts.rxdata를 찾지 못했습니다. POKEMON Z zip이 맞는지 확인해 주세요.");

    const merged = new Map();
    const addAll = (entries, root) => {
      for (const e of entries) {
        if (!e.name.startsWith(root) || e.name.endsWith("/")) continue;
        const rel = e.name.slice(root.length);
        if (rel === "" || skip(rel)) continue;
        merged.set(rel.toLowerCase(), { rel, e });
      }
    };
    addAll(gameEntries, gameRoot);
    const gameCount = merged.size;
    let patchCount = 0;
    for (const patch of patches) {
      const pe = await listZip(patch);
      let root = findRoot(pe, /^(.*?)data\/scripts\.rxdata$/i);
      if (root === null) root = findRoot(pe, /^(.*?)(?:fonts|graphics|data|audio)\/[^/]+/i);
      if (root === null) throw new Error(`${patch.name}: 패치 파일 구조(Data/Fonts/Graphics/Audio)를 찾지 못했습니다.`);
      const before = merged.size;
      addAll(pe, root);
      patchCount += pe.filter((e) => e.name.startsWith(root) && !e.name.endsWith("/")).length;
    }

    // 원본 zip 안의 저장 순서(로컬 헤더 위치)대로 처리해야 큰 덩어리로 순서대로 읽을 수 있다.
    const list = [...merged.values()];
    const fileOrder = new Map([[game, 0]]);
    patches.forEach((p, i) => fileOrder.set(p, i + 1));
    list.sort((a, b) => (fileOrder.get(a.e.file) - fileOrder.get(b.e.file)) || (a.e.loff - b.e.loff));
    let total = 0;
    for (const { e } of list) total += e.usize;
    post({ type: "status", text: `파일 ${list.length}개 (원본 ${gameCount}, 패치 ${patchCount}) 합치는 중…` });

    const root = await navigator.storage.getDirectory();
    try { await root.removeEntry(markName); } catch (e) {}
    const fh = await root.getFileHandle(outName, { create: true });
    ah = await fh.createSyncAccessHandle();
    ah.truncate(0);

    // ---- 출력: 8MB씩 모아서 쓴다 ----
    let pos = 0;          // 출력 파일에서의 논리적 위치(버퍼 포함)
    let flushed = 0;      // 실제로 디스크에 쓴 바이트
    const OUT = 8 << 20;
    let obuf = new Uint8Array(OUT);
    let olen = 0;
    const flushOut = () => {
      let off = 0;
      while (off < olen) {
        const n = ah.write(obuf.subarray(off, olen), { at: flushed });
        if (n <= 0) throw new Error("저장 공간에 쓰지 못했습니다. 휴대폰 저장 공간을 확인해 주세요.");
        flushed += n;
        off += n;
      }
      olen = 0;
    };
    const write = (u8) => {
      if (u8.length >= OUT) {
        flushOut();
        let off = 0;
        while (off < u8.length) {
          const n = ah.write(u8.subarray(off), { at: flushed });
          if (n <= 0) throw new Error("저장 공간에 쓰지 못했습니다. 휴대폰 저장 공간을 확인해 주세요.");
          flushed += n;
          off += n;
        }
      } else {
        if (olen + u8.length > OUT) flushOut();
        obuf.set(u8, olen);
        olen += u8.length;
      }
      pos += u8.length;
    };

    // ---- 입력: 16MB 창으로 순서대로 읽는다 ----
    const WIN = 16 << 20;
    let wFile = null, wStart = 0, wBuf = new Uint8Array(0);
    const ensure = async (file, start, end) => {
      if (wFile === file && start >= wStart && end <= wStart + wBuf.length) return;
      const len = Math.min(file.size - start, Math.max(WIN, end - start));
      wBuf = new Uint8Array(await file.slice(start, start + len).arrayBuffer());
      wFile = file;
      wStart = start;
      if (end > wStart + wBuf.length) throw new Error(`${file.name}: zip 데이터가 잘려 있습니다.`);
    };
    const view = (start, end) => wBuf.subarray(start - wStart, end - wStart);

    // ---- 7z(무압축, 비고형) 묶음으로 쓴다 ----
    // 엔진(PhysFS)은 zip이면 파일 정보를 볼 때마다 디스크의 로컬 헤더를 다시 읽어 시작이 매우 느리다.
    // 7z는 목록을 한 번에 읽어 메모리에 두므로 훨씬 빠르다. 크기 0인 파일은 7z 판독기가 열지 못해 세이브 폴더에 따로 둔다.
    const files = [];   // { name, size, crc }
    const empties = [];
    write(new Uint8Array(32));   // 시그니처 헤더 자리(마지막에 채운다)
    let done = 0;
    let lastPost = 0;
    for (const { rel, e } of list) {
      if (e.usize === 0) { empties.push(rel); continue; }
      await ensure(e.file, e.loff, e.loff + 30);
      const lh = view(e.loff, e.loff + 30);
      const lv = new DataView(lh.buffer, lh.byteOffset, 30);
      if (lv.getUint32(0, true) !== 0x04034b50) throw new Error(`${rel}: zip 데이터가 손상되었습니다.`);
      const start = e.loff + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);

      let written = 0;
      if (e.method === 0) {
        let off = start;
        const end = start + e.csize;
        while (off < end) {
          const piece = Math.min(end - off, WIN);
          await ensure(e.file, off, off + piece);
          const u8 = view(off, off + piece);
          write(u8);
          written += u8.length;
          off += piece;
        }
      } else if (e.method === 8) {
        await ensure(e.file, start, start + e.csize);
        const out = fflate.inflateSync(view(start, start + e.csize), { out: new Uint8Array(e.usize) });
        write(out);
        written = out.length;
      } else {
        throw new Error(`${rel}: 지원하지 않는 압축 방식(${e.method})입니다.`);
      }
      if (written !== e.usize) throw new Error(`${rel}: 압축 해제 크기가 맞지 않습니다.`);
      files.push({ name: rel, size: e.usize, crc: e.crc >>> 0 });
      done += e.usize;
      const now = Date.now();
      if (now - lastPost > 250) {
        lastPost = now;
        post({ type: "progress", done, total, name: rel });
      }
    }

    const N = files.length;
    const h = new ByteBuf();
    h.byte(0x01);                 // kHeader
    h.byte(0x04);                 // kMainStreamsInfo
    h.byte(0x06); h.num(0); h.num(N);          // kPackInfo, PackPos, NumPackStreams
    h.byte(0x09); for (const f of files) h.num(f.size);
    h.byte(0x00);
    h.byte(0x07); h.byte(0x0b); h.num(N); h.byte(0);   // kUnPackInfo, kFolder, NumFolders, External
    for (let i = 0; i < N; i++) { h.byte(0x01); h.byte(0x01); h.byte(0x00); }   // 코더 1개, Copy
    h.byte(0x0c); for (const f of files) h.num(f.size);
    h.byte(0x00);
    h.byte(0x08); h.byte(0x0a); h.byte(1);     // kSubStreamsInfo, kCRC, AllAreDefined
    for (const f of files) h.u32(f.crc);
    h.byte(0x00);
    h.byte(0x00);                 // kMainStreamsInfo 끝
    h.byte(0x05); h.num(N);       // kFilesInfo
    let namesLen = 1;
    for (const f of files) namesLen += (f.name.length + 1) * 2;
    h.byte(0x11); h.num(namesLen); h.byte(0);
    h.need(namesLen);
    for (const f of files) {
      for (let i = 0; i < f.name.length; i++) { const c = f.name.charCodeAt(i); h.a[h.n++] = c & 0xff; h.a[h.n++] = c >>> 8; }
      h.a[h.n++] = 0; h.a[h.n++] = 0;
    }
    h.byte(0x00);                 // kFilesInfo 끝
    h.byte(0x00);                 // kHeader 끝
    const hdrBytes = h.view();
    const hdrOff = pos;
    write(hdrBytes);
    flushOut();
    if (flushed !== pos) throw new Error("저장 크기가 맞지 않습니다.");

    const sig = new ByteBuf();
    sig.bytes(new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04]));
    const sh = new ByteBuf();
    sh.u64(hdrOff - 32);
    sh.u64(hdrBytes.length);
    sh.u32(crc32(hdrBytes));
    sig.u32(crc32(sh.view()));
    sig.bytes(sh.view());
    if (ah.write(sig.view(), { at: 0 }) !== 32) throw new Error("저장 공간에 쓰지 못했습니다.");
    ah.truncate(pos);
    ah.flush();
    ah.close();
    ah = null;
    obuf = null;
    wBuf = null;

    // 크기 0인 파일은 세이브 폴더(게임 폴더 위에 겹쳐 보이는 곳)에 둔다. 이미 있으면 건드리지 않는다.
    const enc = new TextEncoder();
    for (const rel of empties) {
      let d = root;
      for (const n of [...saveDir, ...rel.split("/").slice(0, -1)]) d = await d.getDirectoryHandle(n, { create: true });
      const base = rel.split("/").pop();
      try { await d.getFileHandle(base); } catch (e) { await d.getFileHandle(base, { create: true }); }
    }
    for (const old of oldNames || []) { try { await root.removeEntry(old); } catch (e) {} }

    const mh = await root.getFileHandle(markName, { create: true });
    const mah = await mh.createSyncAccessHandle();
    const mt = enc.encode(markText + "\n" + pos);
    mah.truncate(0);
    mah.write(mt, { at: 0 });
    mah.flush();
    mah.close();
    post({ type: "done", size: pos, count: files.length });
  } catch (err) {
    try { if (ah) ah.close(); } catch (e) {}
    const msg = err && err.name === "QuotaExceededError"
      ? "휴대폰(브라우저) 저장 공간이 부족합니다. 약 1GB 이상 비워 주세요."
      : String((err && err.message) || err);
    post({ type: "error", text: msg });
  }
};
