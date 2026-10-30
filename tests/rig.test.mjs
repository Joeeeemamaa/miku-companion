// node tests/rig.test.mjs — every Live2D rig (the ones in characters/ and the template) points only at things that exist
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applyRig, EMOTIONS, TOGGLES, POSES, PROPS, PROP_MODES } from '../js/emotions.js';
import { TAGS } from '../js/tags.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let bad = 0;
const ok = (c, m) => { console.log(c ? '  ok   ' : '  FAIL ', m); if (!c) bad++; };

const rigs = [['template', path.join(root, 'templates', 'live2d', 'rig.template.js')]];
const chars = path.join(root, 'characters');
for (const c of fs.readdirSync(chars, { withFileTypes: true })) {
  if (!c.isDirectory()) continue;
  for (const v of fs.readdirSync(path.join(chars, c.name), { withFileTypes: true })) {
    const f = path.join(chars, c.name, v.name, 'rig.js');
    if (v.isDirectory() && fs.existsSync(f)) rigs.push([`${c.name}/${v.name}`, f]);
  }
}

for (const [name, file] of rigs) {
  const rig = (await import(pathToFileURL(file).href)).default;
  console.log(name);
  const raw = structuredClone(rig.emotions || {});
  applyRig(rig);
  const tagIds = new Set(TAGS.map((t) => t.id));
  ok(!!rig.id, 'has an id');
  ok(Object.keys(rig.emotions || {}).every((k) => tagIds.has(k) || k === 'yandere'), 'emotion tweaks use real tags only');
  const L = rig.layout || {};
  ok(['faceX', 'faceY', 'faceRX', 'faceRY', 'headEnd'].every((k) => Number.isFinite(L[k])) && Array.isArray(L.hitX) && L.hitX.length === 2, 'layout has the face and hit values');
  ok(Object.values(PROP_MODES).every((m) => m.pose === 'none' || m.pose in POSES), 'every prop mode points at a pose that exists');
  const poseIds = new Set(rig.poseParams || []);
  ok(Object.values(rig.poses || {}).every((p) => Object.keys(p).every((id) => poseIds.has(id))), 'poseParams lists every parameter a pose touches');
  const propIds = new Set(rig.propParams || []);
  ok(Object.values(rig.props || {}).every((p) => Object.keys(p.params || {}).every((id) => propIds.has(id))), 'propParams lists every parameter a prop touches');
  ok(Object.values(rig.props || {}).every((p) => { try { new RegExp(p.words || '(?!)', 'i'); return true; } catch { return false; } }), 'prop word patterns are valid regular expressions');
  // after applyRig nothing in an emotion may point at a toggle / pose / prop the model lacks
  ok(Object.values(EMOTIONS).every((e) => (e.toggles || []).every((t) => t in TOGGLES) && (!e.pose || e.pose in POSES) && (!e.prop || e.prop.name === 'random' || e.prop.name in PROPS)), 'no feeling points at something this model lacks');
  const dropped = new Set(Object.entries(raw).filter(([, o]) => o === null).map(([n]) => n));
  ok(TAGS.every((t) => EMOTIONS[t.id] || dropped.has(t.id)), 'every tag has a look (or was dropped on purpose)');
  const outs = Object.values(rig.outfits || {});
  ok(outs.every((o) => o.label && o.params && typeof o.params === 'object'), 'outfits have a label and params');
}

// the character card template must be readable by the app's own card builder
const card = JSON.parse(fs.readFileSync(path.join(root, 'templates', 'live2d', 'character.template.json'), 'utf8'));
console.log('character.template.json');
ok(card.persona?.summary && card.lines?.first && card.model && card.rig, 'has persona, lines, model and rig');
ok(['morning', 'afternoon', 'evening', 'night'].every((k) => card.lines[k]), 'has the time-of-day greetings');

console.log(bad ? `\n${bad} failed` : '\nall good');
process.exit(bad ? 1 : 0);
