// =====================================================================
//  Character creator API (used by serve.mjs; no dependencies).
//  Lets the app add, replace and delete picture-pack characters without anyone touching files:
//    GET    /api/characters                  → { custom: [...], builtin: [ids] }
//    PUT    /api/characters/<id>/pack        body = a .zip of pictures → unpacked to custom/characters/<id>/default/images/
//    PUT    /api/characters/<id>/card        body = JSON { name, blurb, persona, lines, images, credit } → character.json + picker entry
//    PUT    /api/characters/<id>/thumb       body = PNG for the picker card
//    DELETE /api/characters/<id>
//  Everything lands in ./custom (git-ignored), never in the shared project folders.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseImageName, TAG_BY_ID } from './js/tags.js';

const MAX_ZIP = 150e6, MAX_FILE = 30e6, MAX_TOTAL = 300e6, MAX_FILES = 400;
const idOk = (id) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(id);
const IMG = /\.(png|webp|jpe?g|gif|avif)$/i;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
class Bad extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }

// ---- a small zip reader: stored + deflate entries, no encryption, no zip64 ----
export function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Bad('That does not look like a .zip file.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Bad('Zip64 archives are not supported: make a normal .zip (fewer than 65,000 files, under 4 GB).');
  const out = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Bad('The .zip file is damaged.');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;
    out.push({ name, flags, method, csize, usize, lho });
  }
  return out.map((e) => ({
    name: e.name,
    read() {
      if (e.flags & 1) throw new Bad('The .zip is password protected: make one without a password.');
      if (e.usize > MAX_FILE) throw new Bad(`"${e.name}" is too big (limit ${MAX_FILE / 1e6} MB per picture).`);
      total += e.usize;
      if (total > MAX_TOTAL) throw new Bad('The pictures add up to too much (limit 300 MB).');
      if (buf.readUInt32LE(e.lho) !== 0x04034b50) throw new Bad('The .zip file is damaged.');
      const start = e.lho + 30 + buf.readUInt16LE(e.lho + 26) + buf.readUInt16LE(e.lho + 28);
      const raw = buf.subarray(start, start + e.csize);
      if (e.method === 0) return raw;
      if (e.method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: MAX_FILE });
      throw new Bad(`"${e.name}" uses a compression this app can't read: re-zip with the normal "Deflate" setting.`);
    },
  }));
}

/** clean up entry names, drop junk, strip one wrapping folder ("MyPack/neutral.png" or "images/neutral.png") */
export function cleanNames(entries) {
  const keep = [];
  for (const e of entries) {
    const parts = e.name.replace(/\\/g, '/').split('/').filter((s) => s && s !== '.');
    if (parts.some((s) => s === '..' || /^[a-z]:$/i.test(s))) throw new Bad(`Unsafe path in the .zip: ${e.name}`);
    if (!parts.length || parts[0] === '__MACOSX' || /^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(parts[parts.length - 1]) || parts[parts.length - 1].startsWith('._')) continue;
    keep.push({ ...e, parts });
  }
  const images = keep.filter((e) => IMG.test(e.parts[e.parts.length - 1]));
  const first = new Set(images.map((e) => e.parts[0]));
  // everything in one folder that is not itself a tag name → that is just the folder the pack was zipped from
  if (images.length && first.size === 1 && images.every((e) => e.parts.length > 1)) {
    const f = [...first][0];
    if (/^images?$/i.test(f) || !parseImageName(f + '/x.png')) for (const e of images) e.parts = e.parts.slice(1);
  }
  return { images, skipped: keep.filter((e) => !images.includes(e)).map((e) => e.parts.join('/')) };
}

export function unpackPack(zipBuf, imagesDir) {
  const { images, skipped } = cleanNames(readZip(zipBuf));
  if (!images.length) throw new Bad('No pictures found in the .zip (png, webp, jpg, gif or avif).');
  if (images.length > MAX_FILES) throw new Bad(`Too many pictures (${images.length}, limit ${MAX_FILES}).`);
  const tags = new Set(), ignored = [], files = [];
  let neutral = null, fallback = null;
  const loose = [];
  for (const e of images) {
    const rel = e.parts.join('/');
    const info = parseImageName(rel);
    if (!info) { loose.push({ rel, e }); continue; }
    tags.add(info.tag);
    if (info.tag === 'neutral' && !info.talk && !neutral) neutral = rel;
    if (!info.talk && !fallback) fallback = rel;
    files.push({ rel, data: e.read() });
  }
  // no neutral picture: pictures with other names become the default look (picked at random), so even one picture of any name works
  if (!neutral && loose.length) {
    for (const l of loose) files.push({ rel: l.rel, data: l.e.read() });
    neutral = loose[0].rel;
    tags.add('neutral');
  } else {
    ignored.push(...loose.map((l) => l.rel));
    if (!neutral) neutral = fallback;           // only other feelings drawn: the first one stands in for the rest
  }
  if (!neutral) throw new Bad('No usable picture in the .zip (a picture that only shows an open mouth, like happy.talk.png, needs a normal one too).');
  fs.rmSync(imagesDir, { recursive: true, force: true });
  for (const f of files) {
    const dest = path.join(imagesDir, ...f.rel.split('/'));
    if (!dest.startsWith(imagesDir + path.sep)) throw new Bad('Unsafe path in the .zip.');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, f.data);
  }
  return { files: files.length, tags: [...tags].sort(), neutral, defaultOnly: !tags.size || (tags.size === 1 && tags.has('neutral')), ignored: ignored.slice(0, 30), skipped: skipped.slice(0, 30) };
}

// ---- the character card ----
const PERSONA_TEXT = ['name', 'summary', 'traits', 'speechStyle', 'likes', 'dislikes', 'relationship', 'boundaries', 'extra', 'favEmotions', 'avoidEmotions', 'favProps', 'avoidProps'];
const LINE_KEYS = ['first', 'back', 'wake', 'error', 'noProps', 'pokeTwice'];
const LINE_LISTS = ['pat', 'poke', 'pokeMany', 'stroke', 'cheek', 'strokeBody', 'pinch', 'tickle', 'cheekPoke'];
const strList = (v, max, n) => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).map((s) => str(s, max)).filter(Boolean).slice(0, n);

export function buildCard(body, id) {
  const per = body.persona && typeof body.persona === 'object' ? body.persona : {};
  const persona = {};
  for (const k of PERSONA_TEXT) persona[k] = str(per[k] ?? (k === 'name' ? body.name : ''), k === 'summary' || k === 'extra' ? 6000 : 3000);
  persona.examples = strList(per.examples, 700, 12);
  Object.assign(persona, { outfitMode: '', outfitHome: '', outfitRevertMin: 0 });
  const name = str(body.name, 60) || persona.name;
  if (!name) throw new Bad('The persona needs a "name".');
  if (!persona.summary) throw new Bad('The persona needs a "summary" (who she is and what she looks like).');
  persona.name = persona.name || name;

  const ln = body.lines && typeof body.lines === 'object' ? body.lines : {};
  const lines = {
    first: `[greeting] Hi! I'm ${name}. [happy] It's nice to meet you.`, back: '[happy] Oh, you\'re back!', wake: '[surprised] Oh! [shy] I dozed off.',
    pat: ['[happy] Hehe, that\'s nice.'], poke: ['[curious] Hm?'], pokeTwice: '[surprised] Twice!', pokeMany: ['[angry:0.5] Okay, okay, enough!'],
    error: '[apologetic] I can\'t reach my brain. Could you check the AI settings?', noProps: '[curious] I have nothing to hold.',
  };
  for (const k of LINE_KEYS) if (str(ln[k], 600)) lines[k] = str(ln[k], 600);
  for (const k of LINE_LISTS) { const l = strList(ln[k], 600, 12); if (l.length) lines[k] = l; }

  const im = body.images && typeof body.images === 'object' ? body.images : {};
  const emotionMap = {};
  for (const [t, v] of Object.entries(im.emotionMap && typeof im.emotionMap === 'object' ? im.emotionMap : {})) {
    if (typeof v === 'string' && v.length < 120 && (TAG_BY_ID[t] || t === 'yandere')) emotionMap[t] = v;
  }
  const layout = {};
  for (const k of ['faceX', 'faceY', 'faceRX', 'faceRY', 'headEnd', 'upperScale', 'top', 'centerX']) if (Number.isFinite(+im.layout?.[k])) layout[k] = +im.layout[k];
  if (Array.isArray(im.layout?.hitX) && im.layout.hitX.length === 2 && im.layout.hitX.every((x) => Number.isFinite(+x))) layout.hitX = im.layout.hitX.map(Number);
  const cfg = {
    id: 'default', type: 'images', thumb: 'thumb.png',
    credit: str(body.credit, 600) || 'Added with the in-app character creator.',
    images: { dir: 'images', emotionMap, layout, align: im.align === 'center' ? 'center' : 'bottom' },
    frame: { frame: 'upper', zoom: 1 },
    persona, lines,
  };
  return { cfg, name, blurb: str(body.blurb, 200) };
}

async function bodyBuffer(req, max) {
  const chunks = []; let n = 0;
  for await (const d of req) { n += d.length; if (n > max) throw new Bad('That file is too big.', 413); chunks.push(d); }
  return Buffer.concat(chunks);
}

/** returns true when the request was for /api/characters */
export async function handleCharacters(req, res, p, root) {
  if (!p.startsWith('/api/characters')) return false;
  const reply = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const customDir = path.join(root, 'custom', 'characters');
  const indexFile = path.join(customDir, 'index.json');
  const readIndex = () => { try { return JSON.parse(fs.readFileSync(indexFile, 'utf8')); } catch { return { characters: [] }; } };
  const builtin = () => { try { return JSON.parse(fs.readFileSync(path.join(root, 'characters', 'index.json'), 'utf8')).characters.map((c) => c.id); } catch { return []; } };
  try {
    if (req.method === 'GET' && p === '/api/characters') return reply(200, { custom: readIndex().characters || [], builtin: builtin() }), true;
    const m = p.match(/^\/api\/characters\/([^/]+)(?:\/(pack|card|thumb))?$/);
    if (!m) throw new Bad('not found', 404);
    const id = m[1], what = m[2];
    if (!idOk(id)) throw new Bad('Character ids use lowercase letters, numbers and dashes only.');
    if (builtin().includes(id)) throw new Bad(`"${id}" is one of the built-in characters: pick another name.`, 409);
    const verDir = path.join(customDir, id, 'default');

    if (req.method === 'DELETE' && !what) {
      fs.rmSync(path.join(customDir, id), { recursive: true, force: true });
      const idx = readIndex(); idx.characters = (idx.characters || []).filter((c) => c.id !== id);
      fs.writeFileSync(indexFile, JSON.stringify(idx, null, 2));
      return reply(200, { ok: true }), true;
    }
    if (req.method !== 'PUT' || !what) throw new Bad('not found', 404);
    const buf = await bodyBuffer(req, what === 'pack' ? MAX_ZIP : 12e6);
    if (what === 'pack') {
      const report = unpackPack(buf, path.join(verDir, 'images'));
      return reply(200, { ok: true, ...report }), true;
    }
    if (what === 'thumb') {
      if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new Bad('The thumbnail must be a PNG.');
      fs.mkdirSync(verDir, { recursive: true });
      fs.writeFileSync(path.join(verDir, 'thumb.png'), buf);
      return reply(200, { ok: true }), true;
    }
    // card
    let body;
    try { body = JSON.parse(buf.toString('utf8')); } catch { throw new Bad('The persona is not valid JSON.'); }
    if (!fs.existsSync(path.join(verDir, 'images'))) throw new Bad('Upload the pictures .zip first.');
    const { cfg, name, blurb } = buildCard(body, id);
    fs.writeFileSync(path.join(verDir, 'character.json'), JSON.stringify(cfg, null, 2));
    const idx = readIndex(); idx.characters = idx.characters || [];
    const entry = { id, name, blurb, versions: [{ id: 'default', name, blurb }] };
    const at = idx.characters.findIndex((c) => c.id === id);
    if (at >= 0) idx.characters[at] = entry; else idx.characters.push(entry);
    fs.mkdirSync(customDir, { recursive: true });
    fs.writeFileSync(indexFile, JSON.stringify(idx, null, 2));
    return reply(200, { ok: true, id, name }), true;
  } catch (e) {
    if (e instanceof Bad) return reply(e.code, { error: e.message }), true;
    console.error(e);
    return reply(500, { error: 'Something went wrong while saving: ' + (e.message || e) }), true;
  }
}
