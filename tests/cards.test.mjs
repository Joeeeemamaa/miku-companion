// node tests/cards.test.mjs — Tavern cards, macros, user persona and the lorebook
import zlib from 'node:zlib';
import { readPngCard, tavernToCard, exampleLines, convertBook, readCardFile } from '../js/cards.js';
import { applyMacros, parseLorebook, lorebookToText, activeLore, buildSystemPrompt, withDefaults } from '../js/persona.js';
import { buildCard } from '../creator-api.mjs';

let bad = 0;
const ok = (c, m) => { console.log(c ? '  ok   ' : '  FAIL ', m); if (!c) bad++; };

// a minimal valid PNG with a tEXt chunk holding the card (like SillyTavern writes it)
const crc = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }; })();
const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
const png = (key, obj) => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  const idat = zlib.deflateSync(Buffer.from([0, 255, 0, 0]));
  const text = Buffer.concat([Buffer.from(key + '\0', 'latin1'), Buffer.from(Buffer.from(JSON.stringify(obj), 'utf8').toString('base64'), 'latin1')]);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('tEXt', text), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]));
};

const v2 = {
  spec: 'chara_card_v2',
  data: {
    name: 'Vael', description: 'A tall dragon-blooded knight in {{user}}\'s service.', personality: 'proud, loyal', scenario: '{{char}} guards the northern pass.',
    first_mes: '*bows* Welcome, {{user}}.', alternate_greetings: ['*looks up* Ah, {{user}}.', ''], creator: 'someone', creator_notes: 'A knight.',
    mes_example: '<START>\n{{user}}: Hello?\n{{char}}: *nods* I hear you, traveler.\n<START>\n{{user}}: Why?\n{{char}}: Because the pass must be held, always.',
    system_prompt: 'Stay in a medieval tone.',
    character_book: { entries: [
      { keys: ['dragon', 'wyrm'], content: 'Dragons sleep under the mountain.', enabled: true, insertion_order: 2 },
      { keys: [], content: 'It is winter.', constant: true, enabled: true, insertion_order: 1 },
      { keys: ['off'], content: 'disabled', enabled: false },
      { keys: ['empty'], content: '   ' },
    ] },
  },
};

const fromPng = readPngCard(png('chara', v2));
ok(fromPng?.data?.name === 'Vael', 'a card is read out of a PNG text chunk');
ok(readPngCard(png('ccv3', { spec: 'chara_card_v3', data: { name: 'Three' } }))?.data?.name === 'Three', 'a v3 ("ccv3") card is read too');
ok(readPngCard(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])) === null, 'a non-PNG gives null');
ok(readPngCard(new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IEND', Buffer.alloc(0))]))) === null, 'a PNG without a card gives null');
ok(readPngCard(png('chara', { name: 'ünï ✨' }))?.name === 'ünï ✨', 'UTF-8 names survive');

const card = tavernToCard(fromPng);
ok(card.name === 'Vael' && /^You are Vael\./.test(card.persona.summary), 'the persona summary starts with "You are Vael."');
ok(card.persona.traits === 'proud, loyal' && /Scenario: \{\{char\}\} guards/.test(card.persona.extra) && /medieval/.test(card.persona.extra), 'personality, scenario and system prompt are kept');
ok(Array.isArray(card.lines.first) && card.lines.first.length === 2, 'first message + alternate greetings become the greetings (blank ones dropped)');
ok(card.persona.examples.length === 2 && card.persona.examples[0].startsWith('*nods*'), 'example dialogue keeps the character\'s lines only');
ok(card.persona.lorebook.length === 2 && card.persona.lorebook[0].constant && card.persona.lorebook[1].keys.includes('wyrm'), 'lorebook: ordered, disabled and empty entries dropped');
ok(tavernToCard({ name: 'Flat', description: 'You are a cat.', first_mes: 'Meow.' }).persona.summary === 'You are a cat.', 'a v1 flat card works, and "You are…" descriptions are not doubled');
let err = null; try { tavernToCard({}); } catch (e) { err = e.message; }
ok(/no name/.test(err), 'a card without a name is refused');
const rf = await readCardFile(png('chara', v2));
ok(rf.card.name === 'Vael' && rf.picture, 'readCardFile: a PNG card brings its picture along');
const rj = await readCardFile(new TextEncoder().encode(JSON.stringify(v2)));
ok(rj.card.name === 'Vael' && rj.picture === null, 'readCardFile: a JSON card has no picture');
err = null; try { await readCardFile(new TextEncoder().encode('hello')); } catch (e) { err = e.message; }
ok(/not a character card/.test(err), 'readCardFile: garbage is refused politely');

// the card goes through the server-side builder unchanged
const built = buildCard(card).cfg;
ok(built.persona.lorebook.length === 2 && built.lines.first.length === 2, 'buildCard keeps the lorebook and the list of greetings');

// macros
ok(applyMacros('Hi {{user}}, I am {{char}}. <USER> <BOT>', { char: 'Vael', user: 'Sam' }) === 'Hi Sam, I am Vael. Sam Vael', 'macros: {{char}} {{user}} <BOT> <USER}');

// lorebook text editor + matching
const text = lorebookToText(card.persona.lorebook);
const back = parseLorebook(text);
ok(back.length === 2 && back[0].constant && back[1].keys.join() === 'dragon,wyrm', 'lorebook text form round-trips');
const lore = [{ keys: ['dragon'], content: 'D' }, { keys: ['/^kn[iy]ght$/'], content: 'regex' }, { keys: ['Mount Doom'], content: 'M' }, { constant: true, keys: [], content: 'C' }, { keys: ['x'], content: 'off', enabled: false }];
ok(activeLore(lore, 'I saw a Dragon today').join() === 'D,C', 'matches whole words, case-insensitive, plus always-on entries');
ok(activeLore(lore, 'dragonfly').join() === 'C', 'a key inside another word does not match');
ok(activeLore(lore, 'the mount doom!').includes('M'), 'multi-word keys match');
ok(activeLore([{ keys: ['a'], content: 'x'.repeat(1500) }, { keys: ['a'], content: 'y'.repeat(1500) }], 'a').length === 1, 'the lorebook is capped in size');

// the prompt
const ch = withDefaults(card.persona);
const prompt = buildSystemPrompt(ch, '', { user: { name: 'Sam', desc: 'a wandering bard' }, recent: 'tell me about the dragon' });
ok(/Dragons sleep under the mountain/.test(prompt) && /It is winter/.test(prompt), 'prompt: a matching entry and the always-on entry are in');
ok(!/Dragons sleep/.test(buildSystemPrompt(ch, '', { recent: 'hello there' })) && /It is winter/.test(buildSystemPrompt(ch, '', { recent: 'hello' })), 'prompt: entries stay out until their keyword comes up');
ok(/called Sam/.test(prompt) && /wandering bard/.test(prompt), 'prompt: your persona is in');
ok(/in Sam's service/.test(prompt) && !/\{\{/.test(prompt), 'prompt: {{user}} / {{char}} are filled in everywhere');
ok(!/The user is called/.test(buildSystemPrompt(ch, '', {})) && /User's service/.test(buildSystemPrompt(ch, '', {})), 'prompt: with no persona the name falls back to "User"');

console.log(bad ? `\n${bad} failed` : '\nall good');
process.exit(bad ? 1 : 0);
