// =====================================================================
//  Character creator API (used by serve.mjs; no dependencies).
//  Lets the app add, replace and delete picture-pack characters without anyone touching files:
//    GET    /api/characters                  → { custom: [...], builtin: [ids] }
//    PUT    /api/characters/<id>/pack        body = a .zip of pictures → unpacked to custom/characters/<id>/default/images/
//    PUT    /api/characters/<id>/card        body = JSON { name, blurb, persona, lines, images, credit } → character.json + picker entry
//    PUT    /api/characters/<id>/thumb       body = PNG for the picker card
//    DELETE /api/characters/<id>
//    GET    /api/characters/<id>/export      -> <id>.mikupack: ONE file holding the persona card, the pictures and the thumbnail
//    PUT    /api/characters/import           body = a .mikupack -> added as a new character (a free id is picked)
//  Everything lands in ./custom (git-ignored), never in the shared project folders.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseImageName, TAG_BY_ID } from './js/tags.js';

const MAX_ZIP = 150e6, MAX_FILE = 30e6, MAX_TOTAL = 300e6, MAX_FILES = 400;
const idOk = (id) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(id);
const IMG = /\.(png|webp|jpe?g|gif|avif)$/i;
const slug = (name) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'character';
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
  return unpackEntries(cleanNames(readZip(zipBuf)), imagesDir);
}

const rawPicture = (b) => b.length > 12 && ((b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) || (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'));
/** one picture instead of a .zip: it becomes her default look */
function saveRawPicture(buf, imagesDir) {
  const ext = buf[0] === 0x89 ? 'png' : buf[0] === 0xff ? 'jpg' : 'webp';
  fs.rmSync(imagesDir, { recursive: true, force: true });
  fs.mkdirSync(imagesDir, { recursive: true });
  fs.writeFileSync(path.join(imagesDir, `picture.${ext}`), buf);
  return { files: 1, tags: ['neutral'], neutral: `picture.${ext}`, defaultOnly: true, ignored: [], skipped: [] };
}

function unpackEntries({ images, skipped }, imagesDir) {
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

// ---- .mikupack: one zip with  mikupack.json (marker) / card.json (name, blurb, persona, lines, images, credit) / thumb.png / images/...
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** entries: [[name, Buffer]] -> a normal deflate .zip */
export function writeZip(entries) {
  const parts = [], central = [];
  let off = 0;
  for (const [name, data] of entries) {
    const raw = Buffer.from(data), comp = zlib.deflateRawSync(raw), nb = Buffer.from(name, 'utf8'), crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nb.length, 26);
    parts.push(lh, nb, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    central.push(ch, nb);
    off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

export const PACK_FORMAT = 'miku-companion-pack';

/** the folder custom/characters/<id>/default -> the bytes of its .mikupack */
export function exportPack(verDir, entry) {
  const cfgFile = path.join(verDir, 'character.json');
  if (!fs.existsSync(cfgFile)) throw new Bad('That character has no saved card.', 404);
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  if (cfg.type !== 'images') throw new Bad('Only picture characters can be packed into a single file.');
  const card = { name: entry.name, blurb: entry.blurb || '', credit: cfg.credit, persona: cfg.persona, lines: cfg.lines, images: cfg.images };
  const out = [
    ['mikupack.json', Buffer.from(JSON.stringify({ format: PACK_FORMAT, version: 1, id: entry.id, name: entry.name, exported: new Date().toISOString() }, null, 2))],
    ['card.json', Buffer.from(JSON.stringify(card, null, 2))],
  ];
  const thumb = path.join(verDir, 'thumb.png');
  if (fs.existsSync(thumb)) out.push(['thumb.png', fs.readFileSync(thumb)]);
  const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name), rel + e.name + '/') : out.push(['images/' + rel + e.name, fs.readFileSync(path.join(d, e.name))]); };
  walk(path.join(verDir, 'images'), '');
  return writeZip(out);
}

/** a .mikupack -> { meta, card, thumb, pics } or a readable error */
export function readMikupack(buf) {
  const files = readZip(buf);
  const norm = (n) => n.replace(/\\/g, '/');
  const get = (n) => files.find((f) => norm(f.name) === n);
  let meta;
  try { meta = JSON.parse(get('mikupack.json').read().toString('utf8')); } catch { throw new Bad('This is not a Miku Companion character file (.mikupack).'); }
  if (!meta || meta.format !== PACK_FORMAT) throw new Bad('This is not a Miku Companion character file (.mikupack).');
  if (meta.version !== 1) throw new Bad(`This character file is from a newer version of the app (format ${meta.version}). Update the app and try again.`);
  const cardFile = get('card.json');
  if (!cardFile) throw new Bad('The character file has no card.json.');
  let card;
  try { card = JSON.parse(cardFile.read().toString('utf8')); } catch { throw new Bad('The card inside the character file is damaged.'); }
  const pics = cleanNames(files.filter((f) => norm(f.name).startsWith('images/')).map((f) => ({ name: norm(f.name).slice(7), read: f.read })));
  const th = get('thumb.png');
  return { meta, card, thumb: th ? th.read() : null, pics };
}

// ---- the character card ----
const PERSONA_TEXT = ['name', 'summary', 'traits', 'speechStyle', 'likes', 'dislikes', 'relationship', 'boundaries', 'extra', 'favEmotions', 'avoidEmotions', 'favProps', 'avoidProps'];
const LINE_KEYS = ['first', 'back', 'wake', 'error', 'noProps', 'pokeTwice'];
const LINE_LISTS = ['morning', 'afternoon', 'evening', 'night', 'pat', 'poke', 'pokeMany', 'stroke', 'cheek', 'strokeBody', 'pinch', 'tickle', 'cheekPoke'];
const strList = (v, max, n) => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).map((s) => str(s, max)).filter(Boolean).slice(0, n);

export function buildCard(body, id) {
  const per = body.persona && typeof body.persona === 'object' ? body.persona : {};
  const persona = {};
  for (const k of PERSONA_TEXT) persona[k] = str(per[k] ?? (k === 'name' ? body.name : ''), k === 'summary' || k === 'extra' ? 6000 : 3000);
  persona.examples = strList(per.examples, 700, 12);
  persona.lorebook = (Array.isArray(per.lorebook) ? per.lorebook : []).slice(0, 100).map((e) => ({
    keys: strList(e?.keys, 80, 12), content: str(e?.content, 2500), constant: !!e?.constant, enabled: e?.enabled !== false,
    ...(strList(e?.keys2, 80, 12).length ? { keys2: strList(e.keys2, 80, 12) } : {}),
    ...(Number.isFinite(+e?.depth) && +e.depth > 0 ? { depth: Math.min(50, Math.round(+e.depth)) } : {}),
    ...(Number.isFinite(+e?.chance) && +e.chance >= 0 && +e.chance < 100 ? { chance: Math.round(+e.chance) } : {}),
    ...(['top', 'end'].includes(e?.position) ? { position: e.position } : {}),
  })).filter((e) => e.content && (e.constant || e.keys.length));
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
  // a first message can be long (Tavern cards), and a list of them means one is picked at random
  const firsts = strList(ln.first, 4000, 12);
  if (firsts.length) lines.first = firsts.length === 1 ? firsts[0] : firsts;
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
    if (req.method === 'PUT' && p === '/api/characters/import') {
      const { meta, card, thumb, pics } = readMikupack(await bodyBuffer(req, MAX_ZIP));
      if (!pics.images.length) throw new Bad('The character file contains no pictures.');
      const name = str(card.name, 60) || str(meta.name, 60);
      const base = slug(str(meta.id, 40) || name);
      let id = base, n = 2;
      const taken = () => builtin().includes(id) || id === 'import' || (readIndex().characters || []).some((c) => c.id === id);
      while (taken()) id = `${base.slice(0, 36)}-${n++}`;
      const { cfg, name: nm, blurb } = buildCard({ ...card, name }, id);      // the same sanitising as a hand-made card
      const dir = path.join(customDir, id, 'default');
      const report = unpackEntries(pics, path.join(dir, 'images'));
      fs.writeFileSync(path.join(dir, 'character.json'), JSON.stringify(cfg, null, 2));
      if (thumb && thumb.length > 8 && thumb.readUInt32BE(0) === 0x89504e47) fs.writeFileSync(path.join(dir, 'thumb.png'), thumb);
      const idx = readIndex(); idx.characters = idx.characters || [];
      idx.characters.push({ id, name: nm, blurb, versions: [{ id: 'default', name: nm, blurb }] });
      fs.mkdirSync(customDir, { recursive: true });
      fs.writeFileSync(indexFile, JSON.stringify(idx, null, 2));
      return reply(200, { ok: true, id, name: nm, files: report.files, tags: report.tags, hasThumb: !!thumb }), true;
    }
    const m = p.match(/^\/api\/characters\/([^/]+)(?:\/(pack|card|thumb|export))?$/);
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
    if (req.method === 'GET' && what === 'export') {
      const entry = (readIndex().characters || []).find((c) => c.id === id);
      if (!entry) throw new Bad('No such character.', 404);
      const zip = exportPack(verDir, entry);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': zip.length, 'content-disposition': `attachment; filename="${id}.mikupack"`, 'cache-control': 'no-store' });
      res.end(zip);
      return true;
    }
    if (req.method !== 'PUT' || !what || what === 'export') throw new Bad('not found', 404);
    const buf = await bodyBuffer(req, what === 'pack' ? MAX_ZIP : 12e6);
    if (what === 'pack') {
      const report = rawPicture(buf) ? saveRawPicture(buf, path.join(verDir, 'images')) : unpackPack(buf, path.join(verDir, 'images'));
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
