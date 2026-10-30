// node tests/tags.test.mjs — the fixed emotion tags, their fallbacks and picture-pack file names
import { TAGS, TAG_BY_ID, resolveLook } from '../js/tags.js';
import { parseImageName } from '../js/imageactor.js';
import { applyRig, EMOTIONS } from '../js/emotions.js';

let bad = 0;
const ok = (c, m) => { console.log(c ? '  ok   ' : '  FAIL ', m); if (!c) bad++; };

ok(new Set(TAGS.map((t) => t.id)).size === TAGS.length, 'tag ids are unique');
ok(TAGS.every((t) => t.like.every((l) => TAG_BY_ID[l])), 'every fallback names a real tag');
ok(TAGS.every((t) => t.id === 'neutral' || t.like.length), 'every tag but neutral has a fallback');

// a pack that only has a few pictures
const has = (set) => (id) => set.includes(id);
ok(resolveLook('possessive', has(['neutral', 'angry'])) === 'angry', 'possessive falls back to angry');
ok(resolveLook('possessive', has(['neutral', 'angry', 'jealous'])) === 'jealous', 'possessive prefers jealous when it exists');
ok(resolveLook('yandere', has(['neutral', 'possessive'])) === 'possessive', 'yandere is an alias of possessive');
ok(resolveLook('worried', has(['neutral', 'sad'])) === 'sad', 'worried falls back to sad');
ok(resolveLook('menacing', has(['neutral'])) === 'neutral', 'anything falls back to neutral');
ok(resolveLook('happy', has(['sad'])) === null, 'no neutral and no match gives nothing');
ok(TAGS.every((t) => resolveLook(t.id, has(['neutral'])) === 'neutral' || t.id === 'neutral'), 'a neutral-only pack can show every tag');

// file names
const p = (n) => JSON.stringify(parseImageName(n));
ok(p('happy.png') === '{"tag":"happy","talk":false}', 'happy.png');
ok(p('Happy_2.PNG') === '{"tag":"happy","talk":false}', 'Happy_2.PNG (case, variant number)');
ok(p('happy.talk.png') === '{"tag":"happy","talk":true}', 'happy.talk.png is a speaking frame');
ok(p('angry/glare.png') === '{"tag":"angry","talk":false}', 'a sub-folder is the tag');
ok(p('angry/glare_open.webp') === '{"tag":"angry","talk":true}', 'sub-folder speaking frame');
ok(p('yandere.png') === '{"tag":"possessive","talk":false}', 'old name yandere maps to possessive');
ok(p('readme.txt') === 'null' && p('banana.png') === 'null', 'other files and unknown names are ignored');

// a Live2D rig never loses a tag it didn't drop
applyRig({ poses: { none: {} }, toggles: {}, props: {}, emotions: { possessive: { like: 'angry' }, excited: null } });
ok(EMOTIONS.possessive.face && JSON.stringify(EMOTIONS.possessive.face) === JSON.stringify(EMOTIONS.angry.face), 'rig `like` copies the other look');
ok(!EMOTIONS.excited, 'a dropped tag stays dropped');
ok(TAGS.filter((t) => t.id !== 'excited').every((t) => EMOTIONS[t.id]), 'every other tag exists for the rig');

console.log(bad ? `\n${bad} failed` : '\nall good');
process.exit(bad ? 1 : 0);
