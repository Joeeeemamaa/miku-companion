// =====================================================================
//  MEMORY — what a character remembers about the user, kept per character.
//
//   facts    short durable things about the user ("Their name is Sam", "Likes tea")
//   summary  a few sentences about older conversations that no longer fit in the context
//
//  Facts are caught offline with a few patterns as you chat. Once the chat
//  grows past TRIGGER unfolded messages, the oldest ones are folded into the
//  summary (and more facts) by one short LLM call: foldMessages() / parseMemory().
//  Messages that were folded get `folded: true` in the history so nothing is summarised twice.
// =====================================================================
export const KEEP = 16;        // newest messages that are never folded
export const TRIGGER = 32;     // fold when this many unfolded messages have piled up
export const MAX_FACTS = 30;

export const emptyMemory = () => ({ summary: '', facts: [], updated: 0 });
export const withMemory = (m) => ({ ...emptyMemory(), ...(m || {}), facts: [...(m?.facts || [])] });

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().replace(/[.!?,;:\s]+$/, '');
const key = (s) => clean(s).toLowerCase();

/** add facts, skipping duplicates and capping the list (the oldest go first) */
export function addFacts(mem, facts) {
  const seen = new Set(mem.facts.map(key));
  let added = 0;
  for (const f of facts) {
    const t = clean(f).slice(0, 140);
    if (t.length < 3 || seen.has(key(t))) continue;
    seen.add(key(t)); mem.facts.push(t); added++;
  }
  if (mem.facts.length > MAX_FACTS) mem.facts.splice(0, mem.facts.length - MAX_FACTS);
  return added;
}

const PATTERNS = [
  [/\b(?:my name is|call me|i['’]m called|everyone calls me)\s+([A-Za-z][\w'-]{1,20})/i, (m) => `Their name is ${m[1][0].toUpperCase() + m[1].slice(1)}`],
  [/\bi\s+(?:really\s+|absolutely\s+)?(?:love|like|enjoy|adore)\s+([^.!?,\n]{2,40})/i, (m) => `Likes ${clean(m[1])}`],
  [/\bi\s+(?:really\s+)?(?:hate|dislike|can['’]t stand|am afraid of|['’]m afraid of|['’]m scared of)\s+([^.!?,\n]{2,40})/i, (m) => `Dislikes / fears ${clean(m[1])}`],
  [/\bmy\s+(?:birthday|bday)\s+is\s+([^.!?\n]{2,25})/i, (m) => `Birthday: ${clean(m[1])}`],
  [/\bi\s+live\s+in\s+([^.!?,\n]{2,30})/i, (m) => `Lives in ${clean(m[1])}`],
  [/\bi\s+(?:work|am working)\s+(?:as|at|in)\s+([^.!?,\n]{2,35})/i, (m) => `Works ${clean(m[0].match(/(?:as|at|in)/i)[0])} ${clean(m[1])}`],
  [/\bmy\s+(?:favou?rite\s+\w+(?:\s+\w+)?)\s+is\s+([^.!?,\n]{2,30})/i, (m) => `Their ${clean(m[0].replace(/^my\s+/i, '').replace(/\s+is\s+.*$/i, ''))} is ${clean(m[1])}`],
];

/** cheap, offline: pick facts out of one thing the user typed. returns how many were new */
export function captureFacts(mem, userText) {
  const out = [];
  for (const sentence of String(userText || '').split(/(?<=[.!?\n])\s+/)) {
    for (const [re, make] of PATTERNS) { const m = sentence.match(re); if (m) out.push(make(m)); }
  }
  return addFacts(mem, out);
}

/** the block added to the system prompt ('' when there is nothing to remember) */
export function memoryPrompt(mem, character) {
  if (!mem || (!mem.facts?.length && !mem.summary?.trim())) return '';
  const name = character?.name || 'you';
  return [
    `WHAT ${name.toUpperCase()} REMEMBERS (your own memory of the user and your past talks: let it show naturally, don't recite it, and never claim to remember anything that isn't listed here):`,
    mem.facts.length ? `About the user:\n${mem.facts.map((f) => '- ' + f).join('\n')}` : '',
    mem.summary?.trim() ? `Earlier conversations: ${mem.summary.trim()}` : '',
  ].filter(Boolean).join('\n');
}

const plain = (s) => String(s || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/\[[^\]\n]{1,40}\]/g, '').replace(/\s+/g, ' ').trim();

/** messages not yet folded, and which of them are due now (all but the newest KEEP) */
export const unfolded = (history) => history.filter((m) => !m.folded);
export function foldDue(history) {
  const u = unfolded(history);
  return u.length > TRIGGER ? u.slice(0, u.length - KEEP) : [];
}

/** the one-shot request that merges old messages into the memory */
export function foldMessages(mem, msgs, character) {
  const name = character?.name || 'the character';
  const talk = msgs.map((m) => `${m.role === 'user' ? 'User' : name}: ${plain(m.content)}`).join('\n');
  const sys = `You keep the long-term memory of ${name}, a character who chats with one user. Merge the new conversation into her memory.
Rules:
- "summary": at most 120 words, past tense, what happened and was discussed between them (moods, plans, shared jokes). Keep the important parts of the old summary.
- "facts": short durable facts about the USER only (name, likes, dislikes, people, job, plans, things they told ${name}). At most ${MAX_FACTS}, one short sentence each. Keep still-true old facts, drop ones that were contradicted.
- Never invent anything that is not in the text.
Answer with ONLY JSON: {"summary": "...", "facts": ["...", "..."]}`;
  const user = `Old summary: ${mem.summary || '(none)'}\nOld facts:\n${mem.facts.map((f) => '- ' + f).join('\n') || '(none)'}\n\nNew conversation:\n${talk}`;
  return [{ role: 'system', content: sys }, { role: 'user', content: user }];
}

/** read the model's JSON answer; null when it is unusable */
export function parseMemory(text) {
  const m = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    if (typeof j.summary !== 'string' || !Array.isArray(j.facts)) return null;
    return { summary: j.summary.trim().slice(0, 1200), facts: j.facts.map(clean).filter((f) => f.length > 2) };
  } catch { return null; }
}
