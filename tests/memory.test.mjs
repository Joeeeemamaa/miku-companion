// node tests/memory.test.mjs
// Outfit tags, the clothes rules in the prompt, and the memory helpers.
import fs from 'node:fs';
import { applyRig } from '../js/emotions.js';
import { toBeats } from '../js/detect.js';
import { buildSystemPrompt, withDefaults, checkReply, sanitize } from '../js/persona.js';
import { emptyMemory, captureFacts, addFacts, memoryPrompt, foldDue, foldMessages, parseMemory, TRIGGER, KEEP } from '../js/memory.js';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  FAIL', m); } else console.log('  ok  ', m); };

// the Live2D characters are not part of the shared skeleton: skip the rig-dependent checks there
if (!fs.existsSync(new URL('../characters/miku/retrynow/character.json', import.meta.url))) { console.log('skipped: needs the Live2D character packs'); process.exit(0); }

async function load(c, v) {
  const dir = new URL(`../characters/${c}/${v}/`, import.meta.url);
  const cfg = JSON.parse(fs.readFileSync(new URL('character.json', dir)));
  applyRig((await import(new URL(cfg.rig, dir).href)).default);
  return withDefaults(cfg.persona);
}

console.log('Magical Miku');
let p = await load('miku', 'retrynow');
ok(toBeats('[shy] Hm. [outfit:uniform] *changes into her uniform* Okay.').some((b) => b.outfit === 'uniform'), 'outfit:uniform parses (beat.outfit)');
ok(toBeats('[outfit:school] Fine.').some((b) => b.outfit === 'uniform'), 'alias school -> uniform');
ok(toBeats('[outfit:magical]').some((b) => b.outfit === 'miku' && b.text === ''), 'silent outfit beat');
ok(!toBeats('[outfit:pajamas] Hi.').some((b) => b.outfit), 'unknown outfit ignored');
let sys = buildSystemPrompt(p, '', { outfit: 'miku' });
ok(/Clothes: you can change outfits with \[outfit:ID\]/.test(sys) && /rare/.test(sys) && /wearing "miku"/.test(sys), 'prompt has the rare-change clothes rule');
ok(checkReply('[outfit:uniform] [happy] Hi.', p).issues.every((i) => i.code !== 'badtag'), 'outfit tag is not a bad tag');
ok(sanitize('[outfit:nope] [happy] Hi.', p) === '[happy] Hi.' && sanitize('[outfit:school] Hi.', p).includes('[outfit:school]'), 'sanitize keeps only real outfits');

console.log('Ink-Wash Miku');
p = await load('miku', 'kyoki');
ok(toBeats('[outfit:veil] *puts on her gauze*').some((b) => b.outfit === 'gauze'), 'alias veil -> gauze');
sys = buildSystemPrompt(p, '', { outfit: 'open' });
ok(/occasionally when you fancy a change/.test(sys), 'prompt has the free clothes rule');
ok(!/Clothes:/.test(buildSystemPrompt({ ...p, outfitMode: '' }, '', {})), 'no clothes rule without a policy');

console.log('Memory');
const m = emptyMemory();
captureFacts(m, "Hi! My name is sam. I really like green tea. I hate loud music, and my birthday is June 3rd.");
ok(m.facts.includes('Their name is Sam'), 'name');
ok(m.facts.some((f) => /^Likes green tea/.test(f)), 'likes');
ok(m.facts.some((f) => /^Dislikes \/ fears loud music/.test(f)), 'dislikes');
ok(m.facts.some((f) => /^Birthday: June 3rd/.test(f)), 'birthday');
ok(captureFacts(m, 'I like green tea') === 0, 'no duplicates');
addFacts(m, Array.from({ length: 40 }, (_, i) => 'fact number ' + i));
ok(m.facts.length === 30 && m.facts.at(-1) === 'fact number 39', 'fact list is capped, newest kept');
m.summary = 'They talked about tea.';
const mp = buildSystemPrompt(p, '', { memory: m });
ok(/REMEMBERS/.test(mp) && /Earlier conversations: They talked about tea\./.test(mp), 'memory block reaches the prompt');
ok(memoryPrompt(emptyMemory(), p) === '' && !/REMEMBERS/.test(buildSystemPrompt(p)), 'empty memory adds nothing');

const hist = Array.from({ length: TRIGGER + 4 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: i % 2 ? '[happy] reply ' + i : 'msg ' + i }));
const due = foldDue(hist);
ok(due.length === hist.length - KEEP && due[0] === hist[0], 'folds all but the newest KEEP once past TRIGGER');
due.forEach((x) => { x.folded = true; });
ok(foldDue(hist).length === 0, 'folded messages are not folded again');
const msgs = foldMessages(emptyMemory(), due.slice(0, 2), p);
ok(msgs[1].content.includes('User: msg 0') && !msgs[1].content.includes('[happy]'), 'fold prompt has the talk without tags');
ok(parseMemory('```json\n{"summary":"s","facts":["a b c","d e f"]}\n```')?.facts.length === 2, 'parses a fenced JSON answer');
ok(parseMemory('nope') === null && parseMemory('{"summary":1}') === null, 'rejects junk');

console.log(fails ? `\n${fails} FAILED` : '\nall good');
process.exit(fails ? 1 : 0);
