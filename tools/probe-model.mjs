// node tools/probe-model.mjs path/to/model.model3.json [--rig]
// Lists the parameters of a Live2D model (names from its .cdi3.json, else from its .exp3.json files) grouped by what they probably do,
// so a new rig.js starts from a draft instead of a blank page. With --rig it prints a draft rig.js. Nothing is written to disk.
import fs from 'node:fs';
import path from 'node:path';

const file = process.argv[2];
const wantRig = process.argv.includes('--rig');
if (!file) { console.log('usage: node tools/probe-model.mjs path/to/model.model3.json [--rig]'); process.exit(1); }
const dir = path.dirname(file);
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const m3 = readJson(file);
const R = m3.FileReferences || {};

// ---- gather parameters: id -> name
const params = new Map();
if (R.DisplayInfo) {
  try { for (const p of readJson(path.join(dir, R.DisplayInfo)).Parameters || []) params.set(p.Id, p.Name || ''); } catch { /* no names */ }
}
const exps = (R.Expressions || []).map((e) => e.File);
for (const f of exps) {
  try { for (const p of readJson(path.join(dir, f)).Parameters || []) if (!params.has(p.Id)) params.set(p.Id, '(from ' + path.basename(f) + ')'); } catch { /* skip */ }
}
// some models put the same advert / credit text in every parameter name: such names say nothing, so only the ids are used
const seen = new Map();
for (const n of params.values()) seen.set(n, (seen.get(n) || 0) + 1);
for (const [id, n] of params) if (seen.get(n) > 5) params.set(id, '');
if (!params.size) { console.log('No parameter names found (no .cdi3.json and no .exp3.json). Probe in the browser console instead: see templates/live2d/README.md.'); process.exit(0); }

// ---- what Cubism models share: the app already drives these
const STANDARD = /^Param(Angle[XYZ]|Eye[LR](Open|Smile)|EyeBall[XY]|Brow[LR](Y|X|Angle|Form)|Mouth(Form|OpenY|X)?|Cheek|BodyAngle[XYZ]|BreathNormal|Breath|HairFront|HairSide|HairBack|JawOpen|MouthSmile|TongueOut|CheekPuff|MouthPucker|MouthFunnel|MouthPressLipOpen|MouthShrug|BrowInnerUp)$/i;

// each rule: [role, regex over "id name"]. First match wins, so the order matters.
const RULES = [
  ['watermark', /water ?mark|logo|水印|signature/i],
  ['blush', /blush|红晕|脸红|害羞|rouge|love\d*$|cheek ?red/i],
  ['tears', /tear|cry|sob|泪|哭|涙/i],
  ['star', /star|星/i],
  ['heart', /heart|爱心|ハート|心/i],
  ['sweat', /sweat|汗/i],
  ['gloom', /gloom|dark|shadow|黑线|暗|阴/i],
  ['deadEyes', /dead|blank|empty|无神|空洞|white ?eye/i],
  ['angryMark', /anger|angry|怒|生气|vein/i],
  ['fang', /fang|tooth|teeth|虎牙|牙/i],
  ['tongue', /tongue|舌/i],
  ['blood', /blood|血/i],
  ['pose (arms / hands)', /pose|hand|arm|finger|手|臂/i],
  ['prop / item', /staff|weapon|knife|fan\b|sword|prop|item|tool|道具|lollipop|candy|棒/i],
  ['outfit / clothes', /cloth|dress|outfit|uniform|jacket|coat|skirt|hat|cap|ribbon|衣|服|帽|裙/i],
  ['ears / tail', /ear|tail|耳|尾/i],
  ['hair / physics', /hair|physics|phy|发|摇/i],
  ['expression switch', /switch|exp|emoj|face|表情|切换/i],
];
const groups = new Map(), standard = [], unknown = [];
for (const [id, name] of params) {
  if (STANDARD.test(id)) { standard.push(id); continue; }
  const hit = RULES.find(([, re]) => re.test(id + ' ' + name));
  if (!hit) { unknown.push([id, name]); continue; }
  if (!groups.has(hit[0])) groups.set(hit[0], []);
  groups.get(hit[0]).push([id, name]);
}

console.log(`${path.basename(file)}: ${params.size} parameters (${standard.length} standard ones the app already drives)\n`);
for (const [role, list] of groups) {
  console.log(`# ${role}`);
  for (const [id, name] of list) console.log(`   ${id.padEnd(28)} ${name}`);
}
if (unknown.length) {
  console.log('\n# not recognised (try each in the browser: see the README, "finding what a parameter does")');
  for (const [id, name] of unknown.slice(0, 120)) console.log(`   ${id.padEnd(28)} ${name}`);
  if (unknown.length > 120) console.log(`   ... and ${unknown.length - 120} more`);
}
if (!wantRig) { console.log('\nAdd --rig to print a draft rig.js.'); process.exit(0); }

// ---- a draft rig: only what was recognised, everything else left as comments to fill in
const id1 = (role) => groups.get(role)?.[0]?.[0];
const lines = [];
const tog = (name, ids, note = '') => lines.push(ids.length ? `    ${name}: [${ids.map((i) => `'${i}'`).join(', ')}],${note}` : `    // ${name}: ['ParamX'],   // not found: add it if the model has one`);
lines.push('export default {', `  id: 'my-model',`, '  poses: { none: {} },        // add arm poses here: { cheeks: { ParamHandsOnCheeks: 1 } }', '  poseParams: [],             // every parameter any pose touches', '  toggles: {');
tog('blush', groups.get('blush')?.slice(0, 1).map(([i]) => i) || []);
tog('sideBlush', groups.get('blush')?.slice(0, 1).map(([i]) => i + '=0.5') || []);
tog('tears', groups.get('tears')?.slice(0, 1).map(([i]) => i) || []);
tog('crying', groups.get('tears')?.slice(0, 1).map(([i]) => i) || []);
tog('squeeze', ['ParamEyeLSmile', 'ParamEyeRSmile'].filter((i) => params.has(i)), '   // closed ^ ^ eyes');
tog('star', groups.get('star')?.slice(0, 1).map(([i]) => i) || []);
tog('heart', groups.get('heart')?.slice(0, 1).map(([i]) => i) || []);
tog('sweat', groups.get('sweat')?.slice(0, 1).map(([i]) => i) || []);
tog('gloom', groups.get('gloom')?.slice(0, 1).map(([i]) => i) || []);
tog('deadEyes', groups.get('deadEyes')?.slice(0, 1).map(([i]) => i) || []);
tog('fang', groups.get('fang')?.slice(0, 1).map(([i]) => i) || []);
lines.push('  },', '  props: {},  propParams: [],  propModes: {},', '  layout: { faceX: 0.5, faceY: 0.2, faceRX: 0.08, faceRY: 0.08, headEnd: 0.3, hitX: [0.25, 0.75], upperScale: 2, top: 0.04, centerX: 0.5 },   // estimate, then adjust by eye', '  emotions: {},', '};');
console.log('\n// ---- draft rig.js (the ids were guessed from names: check each one) ----\n' + lines.join('\n'));
void id1;
