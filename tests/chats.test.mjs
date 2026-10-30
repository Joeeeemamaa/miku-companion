// node tests/chats.test.mjs — saved chats, branches, exports, group turns, lorebook options and the sampler settings
import { newChat, normalizeChats, uniqueTitle, branchChat, exportText, exportJson, parseImportedChat, pickSpeakers, apiHistory } from '../js/chats.js';
import { parseLorebook, lorebookToText, activeLoreEntries, buildSystemPrompt, withDefaults } from '../js/persona.js';
import { convertBook } from '../js/cards.js';
import { buildCard } from '../creator-api.mjs';
import { Brain } from '../js/chat.js';

let bad = 0;
const ok = (c, m) => { console.log(c ? '  ok   ' : '  FAIL ', m); if (!c) bad++; };

// ---- saved chats
const old = [{ role: 'user', content: 'hi' }, { role: 'assistant', content: '[happy] hello' }];
let chats = normalizeChats(null, old);
ok(chats.list.length === 1 && chats.list[0].messages.length === 2 && chats.current === chats.list[0].id, 'an old plain history becomes "Chat 1"');
ok(normalizeChats(chats).list[0].id === chats.list[0].id, 'a saved set of chats is kept as it is');
ok(normalizeChats({ current: 'gone', list: chats.list }).current === chats.list[0].id, 'a missing current chat falls back to the first');
ok(normalizeChats(undefined, undefined).list[0].messages.length === 0, 'nothing saved gives one empty chat');
ok(uniqueTitle([{ title: 'Chat 1' }, { title: 'Chat 2' }], 'Chat 1') === 'Chat 1 2', 'titles stay unique');

// ---- branching
const long = newChat('Story', [
  { role: 'user', content: 'a' }, { role: 'assistant', content: 'b', alts: ['b', 'b2'], alt: 0 }, { role: 'user', content: 'c', folded: true }, { role: 'assistant', content: 'd' },
]);
const br = branchChat(long, 1, [long]);
ok(br.messages.length === 2 && br.id !== long.id && /branch/.test(br.title), 'a branch keeps the messages up to the chosen one');
br.messages[1].content = 'changed';
ok(long.messages[1].content === 'b' && br.messages[1].alts[1] === 'b2', 'a branch is a real copy (editing it leaves the original alone), alternatives included');
ok(!('folded' in branchChat(long, 2, []).messages[2]), 'the "already in memory" flag is not copied');

// ---- exports
const t = exportText({ title: 'Story', created: 0, updated: 0, messages: [{ role: 'user', content: 'Hello' }, { role: 'assistant', content: '[happy] Hi there! *waves* [curious] And you?' }] }, { user: 'Sam', char: 'Vael' });
ok(/Sam: Hello/.test(t) && /Vael: Hi there! \*waves\* And you\?/.test(t) && !/\[happy\]/.test(t), 'text export: names, no emotion tags, actions kept');
const back = parseImportedChat(exportJson(long), []);
ok(back.messages.length === 4 && back.messages[1].alts.length === 2 && back.id !== long.id, 'a .json export imports as a new chat with its alternatives');
let err = ''; try { parseImportedChat('{"nope":1}', []); } catch (e) { err = e.message; }
ok(/not a Miku Companion chat/.test(err), 'importing something else is refused politely');
try { parseImportedChat('garbage', []); } catch (e) { err = e.message; }
ok(/not valid JSON/.test(err), 'importing garbage is refused politely');

// ---- group chats
const A = { c: 'a', v: 'default', name: 'Alice Wonder', summary: 's' }, B = { c: 'b', v: 'default', name: 'Bob', summary: 's' }, C = { c: 'c', v: 'default', name: 'Cleo', summary: 's' };
const g = { members: [A, B, C], mode: 'all', messages: [] };
ok(pickSpeakers(g, 'hi').map((m) => m.name).join() === 'Alice Wonder,Bob,Cleo', 'everyone answers, starting with the first member');
g.messages = [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'x', speaker: 'b.default', name: 'Bob' }];
ok(pickSpeakers(g, 'hi').map((m) => m.name).join() === 'Cleo,Alice Wonder,Bob', 'the next round starts after whoever spoke last');
g.mode = 'mention';
ok(pickSpeakers(g, 'what do you think, alice?').map((m) => m.name).join() === 'Alice Wonder', 'only the named member answers (a first name is enough)');
ok(pickSpeakers(g, 'anyone there').map((m) => m.name).join() === 'Cleo', 'nobody named: the next in turn answers');
ok(pickSpeakers(g, 'Bobby and cleopatra').length === 1, 'a name inside a longer word does not count');
g.mode = 'manual';
ok(pickSpeakers(g, 'hi').length === 0, 'manual mode: nobody answers by itself');

const msgs = [{ role: 'user', content: 'hello all' }, { role: 'assistant', content: '[happy] Hi! *waves*', speaker: 'a.default', name: 'Alice Wonder' }, { role: 'assistant', content: 'Hm.', speaker: 'b.default', name: 'Bob' }];
const forBob = apiHistory(msgs, { group: true, selfId: 'b.default', userLabel: 'Sam' });
ok(forBob[0].content === 'Sam: hello all' && forBob[1].role === 'user' && forBob[1].content === 'Alice Wonder: Hi! *waves*' && forBob[2].role === 'assistant', 'group: others\' lines are tagged "Name: …", tags stripped, own lines stay assistant');
ok(apiHistory(msgs, { group: true, selfId: 'b.default' }).at(-1).role === 'user', 'group: the history always ends on a user turn (a "go on" is added)');
ok(apiHistory([], { group: true, selfId: 'a.default' })[0].role === 'user', 'group: an empty chat still gives something to answer');
ok(apiHistory(msgs).length === 3 && apiHistory(msgs)[1].content.startsWith('[happy]'), 'a normal chat is passed through untouched');
const gp = buildSystemPrompt(withDefaults({ name: 'Bob', summary: 'You are Bob.' }), '', { group: { members: [A, B, C] } });
ok(/GROUP CHAT/.test(gp) && /Alice Wonder/.test(gp) && /Cleo/.test(gp) && /Reply only as Bob/.test(gp) && !/\(.*Bob.*\); Cleo/.test(gp), 'the group rules name the others, not yourself');

// ---- full lorebook options
const book = parseLorebook('[dragon]\n@and: winter, snow\n@depth: 2\n@chance: 40\n@position: end\nVael sleeps.\n\n[*]\n@position: top\nIt is cold.');
ok(book[0].keys2.join() === 'winter,snow' && book[0].depth === 2 && book[0].chance === 40 && book[0].position === 'end' && book[1].position === 'top', 'the editor reads @and / @depth / @chance / @position');
ok(parseLorebook(lorebookToText(book)).map((e) => JSON.stringify(e)).join() === book.map((e) => JSON.stringify(e)).join(), 'options round-trip through the text form');
ok(parseLorebook('[a]\nplain\n@depth: not an option here').length === 1 && parseLorebook('[a]\nplain\n@depth: 3')[0].content.includes('@depth'), '@ lines only count right under the header');
const one = [{ keys: ['dragon'], keys2: ['winter'], content: 'X' }];
ok(activeLoreEntries(one, ['a dragon', 'it is winter']).length === 1 && activeLoreEntries(one, ['a dragon']).length === 0, 'a secondary keyword must show up too');
ok(activeLoreEntries([{ keys: ['dragon'], depth: 1, content: 'X' }], ['dragon', 'x', 'y']).length === 0 && activeLoreEntries([{ keys: ['dragon'], depth: 3, content: 'X' }], ['dragon', 'x', 'y']).length === 1, 'scan depth limits how far back it looks');
ok(activeLoreEntries([{ keys: ['a'], chance: 40, content: 'X' }], 'a', { rand: () => 0.3 }).length === 1 && activeLoreEntries([{ keys: ['a'], chance: 40, content: 'X' }], 'a', { rand: () => 0.5 }).length === 0, 'chance rolls against a percentage');
const pos = buildSystemPrompt(withDefaults({ name: 'Bob', summary: 'You are Bob.', lorebook: [{ keys: [], constant: true, content: 'TOPFACT', position: 'top' }, { keys: [], constant: true, content: 'ENDFACT', position: 'end' }, { keys: [], constant: true, content: 'MIDFACT' }] }), '', {});
ok(pos.indexOf('TOPFACT') < pos.indexOf('You are Bob') && pos.indexOf('You are Bob') < pos.indexOf('MIDFACT') && pos.indexOf('MIDFACT') < pos.indexOf('ACTING RULES') && pos.indexOf('ACTING RULES') < pos.indexOf('ENDFACT'), 'position: top, after (default) and end land in the right places');
const tb = convertBook({ scan_depth: 5, entries: [{ keys: ['a'], secondary_keys: ['b'], selective: true, content: 'x', position: 'before_char', extensions: { probability: 50 } }, { keys: ['c'], secondary_keys: ['z'], selective: false, content: 'y' }] });
ok(tb[0].keys2[0] === 'b' && tb[0].depth === 5 && tb[0].chance === 50 && tb[0].position === 'top' && !tb[1].keys2, 'Tavern books: secondary keys (when selective), scan depth, probability, position');
const built = buildCard({ name: 'N', persona: { summary: 's', lorebook: book } }).cfg.persona.lorebook;
ok(built[0].keys2.length === 2 && built[0].chance === 40 && built[0].position === 'end' && built[1].position === 'top', 'a saved card keeps the lorebook options');

// ---- sampler settings and the prompt preview
const s = { character: withDefaults({ name: 'Bob', summary: 'You are Bob.' }), temperature: 0.8, topP: 1, frequencyPenalty: 0, presencePenalty: 0 };
const brain = new Brain(() => s, () => ({}));
ok(JSON.stringify(brain.sampling()) === '{"temperature":0.8}', 'samplers at their defaults send only the temperature');
Object.assign(s, { temperature: 1.1, topP: 0.9, frequencyPenalty: 0.5, presencePenalty: 0.2 });
ok(JSON.stringify(brain.sampling()) === '{"temperature":1.1,"top_p":0.9,"frequency_penalty":0.5,"presence_penalty":0.2}', 'changed samplers are sent');
const pm = brain.messages([{ role: 'user', content: 'hi' }], { nudge: 'go on' });
ok(pm[0].role === 'system' && /You are Bob/.test(pm[0].content) && pm.at(-1).content === 'go on' && pm.length === 3, 'the preview is exactly the request: system prompt, chat, then the continue nudge');

console.log(bad ? `\n${bad} failed` : '\nall good');
process.exit(bad ? 1 : 0);
