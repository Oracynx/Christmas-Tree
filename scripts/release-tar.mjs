#!/usr/bin/env node
// Minimal, dependency-free PAX/USTAR tar.gz writer used by scripts/build-release.mjs.
//
// Why not the system `tar`? The release is often built on Windows, where bsdtar
// records every file as 0666 (no executable bit) and npm workspaces are NTFS
// junctions. Writing the archive ourselves gives deterministic modes, explicit
// PAX paths, no symlinks and identical output on Windows / Linux / macOS.
//
// Supports regular files and directories (the release package contains no
// symlinks). Long / non-ASCII paths are encoded with PAX extended headers.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BLOCK = 512;

function writeOctal(buf, offset, length, value) {
  const s = value.toString(8);
  if (s.length > length - 1) throw new Error(`tar field overflow: ${value} does not fit in ${length} bytes`);
  buf.write(s.padStart(length - 1, '0'), offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

function writeAscii(buf, offset, length, value) {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length > length) throw new Error(`tar field overflow: "${value}" does not fit in ${length} bytes`);
  bytes.copy(buf, offset);
}

function buildHeader({ name, mode, size, mtime, type }) {
  const buf = Buffer.alloc(BLOCK, 0);
  writeAscii(buf, 0, 100, name);
  writeOctal(buf, 100, 8, mode);
  writeOctal(buf, 108, 8, 0);
  writeOctal(buf, 116, 8, 0);
  writeOctal(buf, 124, 12, size);
  writeOctal(buf, 136, 12, mtime);
  buf.fill(0x20, 148, 156); // checksum field is summed as spaces
  buf.write(type, 156, 1, 'ascii');
  buf.write('ustar\0', 257, 6, 'ascii');
  buf.write('00', 263, 2, 'ascii');
  writeOctal(buf, 329, 8, 0);
  writeOctal(buf, 337, 8, 0);
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) sum += buf[i];
  buf.write(sum.toString(8).padStart(6, '0'), 148, 6, 'ascii');
  buf[154] = 0;
  buf[155] = 0x20;
  return buf;
}

function paxRecord(key, value) {
  const payload = ` ${key}=${value}\n`;
  const payloadBytes = Buffer.byteLength(payload);
  let digits = 1;
  let total = digits + payloadBytes;
  while (String(total).length !== digits) {
    digits = String(total).length;
    total = digits + payloadBytes;
  }
  return `${total}${payload}`;
}

function padToBlock(buf) {
  const rem = buf.length % BLOCK;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(BLOCK - rem, 0)]);
}

function safeAsciiBasename(entryPath) {
  const base = path.posix.basename(entryPath.replace(/\/+$/, '')) || 'entry';
  const ascii = base.replace(/[^\x20-\x7e]/g, '_').replace(/[/\\]/g, '_');
  return ascii.slice(0, 80) || 'entry';
}

function entryNeedsPax(entryPath) {
  if (Buffer.byteLength(entryPath, 'utf8') > 100) return true;
  // eslint-disable-next-line no-control-regex
  return /[^\x20-\x7e]/.test(entryPath);
}

/**
 * @param {object} options
 * @param {string} options.rootDir      Directory whose contents become the archive entries.
 * @param {string} options.outFile      Destination .tar.gz path.
 * @param {string} options.prefix       Top-level directory inside the archive (e.g. "christmas-tree-1.1.0").
 * @param {(relPosix: string, isDir: boolean) => number} [options.modeFor]
 * @param {number} [options.mtime]      Unix seconds applied to every entry (deterministic builds).
 * @param {number} [options.gzipLevel]
 * @returns {{fileCount:number, dirCount:number, entryCount:number, fileBytes:number, tarBytes:number, gzipBytes:number}}
 */
export function createTarGz({ rootDir, outFile, prefix, modeFor, mtime, gzipLevel = 9 }) {
  const rootAbs = path.resolve(rootDir);
  if (!fs.existsSync(rootAbs) || !fs.statSync(rootAbs).isDirectory()) {
    throw new Error(`createTarGz: rootDir is not a directory: ${rootAbs}`);
  }
  const cleanPrefix = String(prefix || '').replace(/^\/+|\/+$/g, '');
  if (!cleanPrefix || cleanPrefix.includes('..')) throw new Error(`createTarGz: invalid prefix: ${prefix}`);
  const when = Number.isFinite(mtime) ? Math.floor(mtime) : Math.floor(Date.now() / 1000);
  const modeForEntry = typeof modeFor === 'function' ? modeFor : (_rel, isDir) => (isDir ? 0o755 : 0o644);

  /** @type {{rel:string, abs:string, dir:boolean, mode:number}[]} */
  const entries = [];
  const walk = (absDir, relDir) => {
    const names = fs.readdirSync(absDir).sort();
    for (const name of names) {
      const abs = path.join(absDir, name);
      const rel = relDir ? `${relDir}/${name}` : name;
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) {
        throw new Error(`createTarGz: symlinks are not supported (${rel}); dereference or replace it before packaging`);
      }
      if (st.isDirectory()) {
        entries.push({ rel, abs, dir: true, mode: modeForEntry(rel, true) });
        walk(abs, rel);
      } else if (st.isFile()) {
        entries.push({ rel, abs, dir: false, mode: modeForEntry(rel, false) });
      } else {
        throw new Error(`createTarGz: unsupported filesystem entry: ${rel}`);
      }
    }
  };
  walk(rootAbs, '');

  const chunks = [];
  let fileCount = 0;
  let dirCount = 0;
  let fileBytes = 0;

  const pushEntry = (entryPath, { dir, mode, content }) => {
    const entryName = dir ? `${entryPath.replace(/\/+$/, '')}/` : entryPath;
    if (entryNeedsPax(entryName)) {
      const paxContent = Buffer.from(paxRecord('path', entryName), 'utf8');
      const paxName = `PaxHeaders.0/${safeAsciiBasename(entryName)}`;
      chunks.push(buildHeader({ name: paxName, mode: 0o644, size: paxContent.length, mtime: when, type: 'x' }));
      chunks.push(padToBlock(paxContent));
      const placeholder = safeAsciiBasename(entryName).replace(/\/+$/, '') || 'entry';
      chunks.push(buildHeader({ name: placeholder, mode, size: content ? content.length : 0, mtime: when, type: dir ? '5' : '0' }));
      if (content && content.length > 0) chunks.push(padToBlock(content));
    } else {
      chunks.push(buildHeader({ name: entryName, mode, size: content ? content.length : 0, mtime: when, type: dir ? '5' : '0' }));
      if (content && content.length > 0) chunks.push(padToBlock(content));
    }
  };

  // Top-level directory entry first.
  pushEntry(cleanPrefix, { dir: true, mode: 0o755, content: null });
  dirCount += 1;

  for (const entry of entries) {
    const entryPath = `${cleanPrefix}/${entry.rel}`;
    if (entry.dir) {
      pushEntry(entryPath, { dir: true, mode: entry.mode, content: null });
      dirCount += 1;
    } else {
      const content = fs.readFileSync(entry.abs);
      pushEntry(entryPath, { dir: false, mode: entry.mode, content });
      fileCount += 1;
      fileBytes += content.length;
    }
  }

  // End-of-archive: two zero blocks.
  chunks.push(Buffer.alloc(BLOCK * 2, 0));
  const tar = Buffer.concat(chunks);
  const gz = zlib.gzipSync(tar, { level: gzipLevel });

  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(outFile, gz);

  return {
    fileCount,
    dirCount,
    entryCount: fileCount + dirCount,
    fileBytes,
    tarBytes: tar.length,
    gzipBytes: gz.length,
  };
}
