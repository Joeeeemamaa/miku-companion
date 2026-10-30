// node tests/examples.test.mjs
// Checks the few-shot examples against every character: tags are real, replies parse into beats,
// and the system prompt only carries examples that character can act.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { applyRig, EMOTIONS, PROPS } from '../js/emotions.js';
import { toBeats, isEmotionName, resolvePropName } from '../js/detect.js';
import { FORMAT_EXAMPLES } from '../js/examples.js';
import { buildSystemPrompt, pickExamples, withDefaults, checkReply } from '../js/persona.js';

let fails = 0;
const fail = (m) => { fails++; console.log('  FAIL', m); };

const index = JSON.parse(fs.readFileSync(new URL('../characters/index.json', import.meta.url)));
for (const c of index.characters) for (const v of c.versions) {
  const dir = new URL(`../characters/${c.id}/${v.id}/`, import.meta.url);
  const cfg = JSON.parse(fs.readFileSync(new URL('character.json', dir)));
  const rig = cfg.type === 'images' ? { poses: { none: {} }, toggles: {}, props: {} } : (await import(new URL(cfg.rig, dir).href)).default;
  applyRig(rig);
  const persona = withDefaults(cfg.persona);
  console.log(`\n${c.name} / ${v.name}`);

  const picked = pickExamples(persona);
  console.log(`  ${picked.length} examples in the prompt (${buildSystemPrompt(persona).length} chars total)`);
  if (picked.length < 4) fail('fewer than 4 usable examples');

  for (const ex of FORMAT_EXAMPLES) {
    const beats = toBeats(ex.reply);
    if (!beats.length) fail(`no beats: ${ex.reply}`);
    if (!beats.some((b) => b.source === 'tag')) fail(`no tagged beat: ${ex.reply}`);
    // tags must be real for this model, for every example that went into its prompt (a rig may remove emotions, e.g. 'magical')
    if (picked.includes(ex)) for (const m of ex.reply.matchAll(/\[([a-z_ ]+)(?::([^\]]*))?\]/gi)) {
      const n = m[1].trim().toLowerCase().replace(/\s+/g, '_');
      if (n === 'prop') continue;
      if (!isEmotionName(n)) fail(`unknown emotion [${n}]`);
    }
    if (checkReply(ex.reply, persona).issues.some((i) => i.hard)) fail(`example trips the fourth-wall check: ${ex.reply}`);
  }
  // everything picked must be actable by this model
  for (const ex of picked) for (const p of ex.needsProps || []) if (!PROPS[p]) fail(`picked example needs missing prop ${p}`);
  for (const p of ['staff', 'hammer', 'wrench', 'fanOpen']) console.log(`  prop ${p}: ${PROPS[p] ? 'yes' : 'no'}`);
}
console.log(fails ? `\n${fails} failure(s)` : '\nall good');
process.exit(fails ? 1 : 0);
