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
    const u8 = enc.encode(f.text);
    h.truncate(0);
    h.write(u8, { at: 0 });
    h.flush();
    h.close();
  }
}

self.onmessage = async (ev) => {
  if (ev.data.type === "write") {
    try { await writeFiles(ev.data.files); self.postMessage({ type: "done" }); }
    catch (err) { self.postMessage({ type: "error", text: String((err && err.message) || err) }); }
    return;
  }
  const { game, patches, outName, markName, markText } = ev.data;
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

    const enc = new TextEncoder();
    const central = [];
    let done = 0;
    let lastPost = 0;
    const hdr = new DataView(new ArrayBuffer(30));
    const hdrU8 = new Uint8Array(hdr.buffer);
    for (const { rel, e } of list) {
      await ensure(e.file, e.loff, e.loff + 30);
      const lh = view(e.loff, e.loff + 30);
      const lv = new DataView(lh.buffer, lh.byteOffset, 30);
      if (lv.getUint32(0, true) !== 0x04034b50) throw new Error(`${rel}: zip 데이터가 손상되었습니다.`);
      const start = e.loff + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);

      const nameU8 = enc.encode(rel);
      const hdrOff = pos;
      hdr.setUint32(0, 0x04034b50, true);
      hdr.setUint16(4, 20, true);
      hdr.setUint16(6, 0x0800, true);
      hdr.setUint16(8, 0, true);
      hdr.setUint16(10, 0, true);
      hdr.setUint16(12, 0x21, true);
      hdr.setUint32(14, e.crc, true);
      hdr.setUint32(18, e.usize, true);
      hdr.setUint32(22, e.usize, true);
      hdr.setUint16(26, nameU8.length, true);
      hdr.setUint16(28, 0, true);
      write(hdrU8);
      write(nameU8);

      let written = 0;
      if (e.method === 0) {
        // 저장(무압축) 항목은 창 단위로 그대로 복사한다.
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
      central.push({ nameU8, crc: e.crc, size: e.usize, off: hdrOff });
      done += e.usize;
      const now = Date.now();
      if (now - lastPost > 250) {
        lastPost = now;
        post({ type: "progress", done, total, name: rel });
      }
    }

    const cdStart = pos;
    for (const c of central) {
      const h = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x02014b50, true);
      h.setUint16(4, 20, true);
      h.setUint16(6, 20, true);
      h.setUint16(8, 0x0800, true);
      h.setUint16(10, 0, true);
      h.setUint16(12, 0, true);
      h.setUint16(14, 0x21, true);
      h.setUint32(16, c.crc, true);
      h.setUint32(20, c.size, true);
      h.setUint32(24, c.size, true);
      h.setUint16(28, c.nameU8.length, true);
      h.setUint32(42, c.off, true);
      write(new Uint8Array(h.buffer));
      write(c.nameU8);
    }
    const cdSize = pos - cdStart;
    const eo = new DataView(new ArrayBuffer(22));
    eo.setUint32(0, 0x06054b50, true);
    eo.setUint16(8, central.length, true);
    eo.setUint16(10, central.length, true);
    eo.setUint32(12, cdSize, true);
    eo.setUint32(16, cdStart, true);
    write(new Uint8Array(eo.buffer));
    flushOut();
    if (flushed !== pos) throw new Error("저장 크기가 맞지 않습니다.");
    ah.truncate(pos);
    ah.flush();
    ah.close();
    ah = null;
    obuf = null;
    wBuf = null;

    const mh = await root.getFileHandle(markName, { create: true });
    const mah = await mh.createSyncAccessHandle();
    const mt = enc.encode(markText + "\n" + pos);
    mah.truncate(0);
    mah.write(mt, { at: 0 });
    mah.flush();
    mah.close();
    post({ type: "done", size: pos, count: central.length });
  } catch (err) {
    try { if (ah) ah.close(); } catch (e) {}
    const msg = err && err.name === "QuotaExceededError"
      ? "휴대폰(브라우저) 저장 공간이 부족합니다. 약 1GB 이상 비워 주세요."
      : String((err && err.message) || err);
    post({ type: "error", text: msg });
  }
};
