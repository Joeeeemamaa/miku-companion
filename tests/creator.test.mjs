// node tests/creator.test.mjs — the character creator: zip reading, folder wrapping, name checks and the persona card
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { unpackPack, buildCard, exportPack, readMikupack, writeZip, handleCharacters } from '../creator-api.mjs';

let bad = 0;
const ok = (c, m) => { console.log(c ? '  ok   ' : '  FAIL ', m); if (!c) bad++; };
const throws = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };

/** a minimal .zip writer (deflate or stored) so the test needs no tools */
function zip(entries, method = 8) {
  const parts = [], central = [];
  let off = 0;
  for (const [name, data] of entries) {
    const raw = Buffer.from(data), comp = method === 8 ? zlib.deflateRawSync(raw) : raw, nb = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nb.length, 26);
    parts.push(lh, nb, comp);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    central.push(ch, nb);
    off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'creator-'));
const png = 'fakepng';

let d = tmp();
let r = unpackPack(zip([['neutral.png', png], ['happy.png', png], ['happy_2.png', png], ['happy.talk.png', png], ['readme.txt', 'x'], ['banana.png', png]]), path.join(d, 'images'));
ok(r.files === 4 && r.neutral === 'neutral.png', 'unpacks the pictures and finds neutral');
ok(r.tags.join() === 'happy,neutral', 'reports the tags it found');
ok(r.ignored.join() === 'banana.png' && r.skipped.join() === 'readme.txt', 'says which files it ignored');
ok(fs.readFileSync(path.join(d, 'images', 'happy.talk.png'), 'utf8') === png, 'file contents survive');

d = tmp();
r = unpackPack(zip([['MyPack/neutral.png', png], ['MyPack/shy.png', png]], 0), path.join(d, 'images'));
ok(r.neutral === 'neutral.png' && fs.existsSync(path.join(d, 'images', 'shy.png')), 'one wrapping folder is stripped (stored entries too)');

d = tmp();
r = unpackPack(zip([['images/neutral.png', png], ['images/angry/glare.png', png]]), path.join(d, 'images'));
ok(r.neutral === 'neutral.png' && r.tags.includes('angry'), 'an "images" folder is stripped, tag sub-folders are kept');

d = tmp();
r = unpackPack(zip([['neutral.png', png], ['angry/glare.png', png]]), path.join(d, 'images'));
ok(fs.existsSync(path.join(d, 'images', 'angry', 'glare.png')), 'a tag folder at the top is not mistaken for a wrapper');

d = tmp();
r = unpackPack(zip([['__MACOSX/._neutral.png', png], ['neutral.png', png], ['.DS_Store', 'x']]), path.join(d, 'images'));
ok(r.files === 1, 'macOS junk is dropped');

r = unpackPack(zip([['happy.png', png], ['sad.png', png]]), path.join(tmp(), 'images'));
ok(r.neutral === 'happy.png' && r.files === 2, 'a pack without neutral still works: the first picture stands in');
d = tmp();
r = unpackPack(zip([['me.png', png]]), path.join(d, 'images'));
ok(r.neutral === 'me.png' && r.defaultOnly && fs.existsSync(path.join(d, 'images', 'me.png')), 'one picture with any name is enough');
r = unpackPack(zip([['a.png', png], ['b.png', png]]), path.join(tmp(), 'images'));
ok(r.files === 2 && r.ignored.length === 0, 'several unnamed pictures are all kept as default looks');
ok(/usable/.test(throws(() => unpackPack(zip([['happy.talk.png', png]]), path.join(tmp(), 'images')))), 'only a mouth-open frame is refused');
ok(/zip/i.test(throws(() => unpackPack(Buffer.from('hello'), path.join(tmp(), 'images')))), 'a non-zip is refused');
ok(/No pictures/.test(throws(() => unpackPack(zip([['a.txt', 'x']]), path.join(tmp(), 'images')))), 'a zip with no pictures is refused');
ok(/Unsafe/.test(throws(() => unpackPack(zip([['../evil.png', png], ['neutral.png', png]]), path.join(tmp(), 'images')))), 'path traversal is refused');

// the persona card
let c = buildCard({ name: 'Luna', persona: { summary: 'You are Luna.', traits: 'dreamy', examples: ['[happy] hi'], bogus: 'x' }, images: { emotionMap: { possessive: 'angry', nonsense: 'x' }, layout: { faceX: 0.4, evil: 9 } } });
ok(c.cfg.type === 'images' && c.cfg.persona.name === 'Luna' && c.cfg.persona.traits === 'dreamy', 'card: persona fields are copied');
ok(!('bogus' in c.cfg.persona), 'card: unknown persona fields are dropped');
ok(c.cfg.images.emotionMap.possessive === 'angry' && !c.cfg.images.emotionMap.nonsense, 'card: emotionMap keeps real tags only');
ok(c.cfg.images.layout.faceX === 0.4 && !('evil' in c.cfg.images.layout), 'card: layout keeps known numbers only');
ok(/Luna/.test(c.cfg.lines.first) && c.cfg.lines.pat.length === 1, 'card: missing lines get friendly defaults');
c = buildCard({ name: 'A', persona: { summary: 's' }, lines: { first: '[happy] custom', pat: ['[shy] a', '[shy] b'] } });
ok(c.cfg.lines.first === '[happy] custom' && c.cfg.lines.pat.length === 2, 'card: given lines win');
ok(/summary/.test(throws(() => buildCard({ name: 'A', persona: {} }))), 'card: a summary is required');
ok(/name/.test(throws(() => buildCard({ persona: { summary: 's' } }))), 'card: a name is required');

// ---- .mikupack: export one character, import it into a fresh app folder
const fakeRes = () => { const r = { code: 0, body: null, head: {} }; r.writeHead = (c, h) => { r.code = c; r.head = h || {}; }; r.end = (b) => { r.body = b; }; return r; };
const call = async (root, method, url, body) => { const req = Object.assign((async function* () { if (body) yield body; })(), { method, url, headers: {} }); const res = fakeRes(); await handleCharacters(req, res, url, root); return res; };
const appRoot = tmp(); fs.mkdirSync(path.join(appRoot, 'characters'), { recursive: true });
fs.writeFileSync(path.join(appRoot, 'characters', 'index.json'), JSON.stringify({ characters: [{ id: 'miku' }] }));
let res = await call(appRoot, 'PUT', '/api/characters/luna/pack', zip([['neutral.png', png], ['happy.png', png], ['happy_2.png', png], ['my pic.png', png]]));
res = await call(appRoot, 'PUT', '/api/characters/luna/card', Buffer.from(JSON.stringify({ name: 'Luna', blurb: 'b', persona: { summary: 'You are Luna.', traits: 'dreamy' }, lines: { pat: ['[shy] hi'] }, images: { emotionMap: { possessive: 'angry' } } })));
ok(res.code === 200, 'setup: a character was made');
res = await call(appRoot, 'GET', '/api/characters/luna/export');
ok(res.code === 200 && /luna\.mikupack/.test(res.head['content-disposition']) && Buffer.isBuffer(res.body), 'export gives one .mikupack file');
const packBytes = res.body;
const back = readMikupack(packBytes);
ok(back.meta.format === 'miku-companion-pack' && back.card.persona.traits === 'dreamy' && back.pics.images.length >= 3, 'the file holds marker, card and pictures');
const other = tmp(); fs.mkdirSync(path.join(other, 'characters'), { recursive: true });
fs.writeFileSync(path.join(other, 'characters', 'index.json'), JSON.stringify({ characters: [{ id: 'luna' }] }));   // "luna" is taken there
res = await call(other, 'PUT', '/api/characters/import', packBytes);
const made = JSON.parse(res.body);
ok(res.code === 200 && made.id === 'luna-2' && made.files >= 3, 'import into another app folder picks a free id');
const cfg2 = JSON.parse(fs.readFileSync(path.join(other, 'custom', 'characters', made.id, 'default', 'character.json'), 'utf8'));
ok(cfg2.type === 'images' && cfg2.persona.traits === 'dreamy' && cfg2.images.emotionMap.possessive === 'angry' && cfg2.lines.pat[0] === '[shy] hi', 'persona, lines and emotion map survive the trip');
ok(fs.existsSync(path.join(other, 'custom', 'characters', made.id, 'default', 'images', 'happy_2.png')), 'pictures survive the trip');
ok(JSON.parse(fs.readFileSync(path.join(other, 'custom', 'characters', 'index.json'), 'utf8')).characters.some((c) => c.id === 'luna-2'), 'the picker entry is added');
res = await call(other, 'PUT', '/api/characters/import', zip([['neutral.png', png]]));
ok(res.code === 400 && /not a Miku Companion/.test(JSON.parse(res.body).error), 'a plain zip is refused with a clear message');
res = await call(other, 'PUT', '/api/characters/import', writeZip([['mikupack.json', Buffer.from(JSON.stringify({ format: 'miku-companion-pack', version: 9 }))]]));
ok(res.code === 400 && /newer version/.test(JSON.parse(res.body).error), 'a newer format is refused politely');

console.log(bad ? `\n${bad} failed` : '\nall good');
process.exit(bad ? 1 : 0);
