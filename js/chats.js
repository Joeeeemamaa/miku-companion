// =====================================================================
//  CHATS — several saved chats per character, branches, group chats and exports.
//  Pure data helpers (no DOM, no network) so they can be tested in Node. app.js does the wiring.
//
//  A character keeps  { current, list: [chat] }  with  chat = { id, title, created, updated, messages }.
//  A group chat is a chat that also has  members: [{ c, v, name, summary }]  and  mode: 'all' | 'mention' | 'manual'.
//  A message is { role: 'user' | 'assistant', content, alts?, alt?, folded?, speaker?, name? }  (speaker = "cid.vid" in groups).
// =====================================================================
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);

export function newChat(title = 'Chat', messages = []) {
  return { id: uid(), title, created: Date.now(), updated: Date.now(), messages };
}

/** whatever was saved (nothing, an old plain message list, or the current shape) -> { current, list } */
export function normalizeChats(raw, legacyMessages = []) {
  if (raw && Array.isArray(raw.list) && raw.list.length) {
    const list = raw.list.map((c) => ({ ...newChat(), ...c, messages: Array.isArray(c.messages) ? c.messages : [] }));
    return { current: list.some((c) => c.id === raw.current) ? raw.current : list[0].id, list };
  }
  const first = newChat('Chat 1', Array.isArray(legacyMessages) ? legacyMessages : []);
  return { current: first.id, list: [first] };
}

export function uniqueTitle(list, base) {
  const taken = new Set(list.map((c) => c.title));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** a copy of the chat up to and including message `index`: a second storyline from that point */
export function branchChat(chat, index, list = []) {
  const messages = structuredClone(chat.messages.slice(0, index + 1)).map((m) => { delete m.folded; return m; });
  const out = newChat(uniqueTitle(list, `${chat.title.replace(/ \(branch.*\)$/, '')} (branch)`), messages);
  if (chat.members) { out.members = structuredClone(chat.members); out.mode = chat.mode; }
  return out;
}

const stripTags = (t) => String(t || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/\[[^\]\n]{1,40}\]/g, '').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
export const plain = stripTags;

/** a readable transcript: "Name: text" per message, emotion tags removed, *actions* kept */
export function exportText(chat, { user = 'User', char = 'Character' } = {}) {
  const head = `${chat.title} — ${new Date(chat.updated || chat.created || Date.now()).toLocaleString()}${chat.members ? '\nGroup: ' + chat.members.map((m) => m.name).join(', ') : ''}\n`;
  return head + '\n' + chat.messages.map((m) => `${m.role === 'user' ? user : m.name || char}: ${stripTags(m.content)}`).join('\n\n') + '\n';
}
export const exportJson = (chat) => JSON.stringify({ format: 'miku-companion-chat', version: 1, chat }, null, 2);

/** a chat file made by exportJson -> a fresh chat (new id), or throws a readable error */
export function parseImportedChat(text, list = []) {
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('That file is not a chat file (not valid JSON).'); }
  const c = j?.format === 'miku-companion-chat' ? j.chat : null;
  if (!c || !Array.isArray(c.messages)) throw new Error('That file is not a Miku Companion chat export.');
  const messages = c.messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string');
  const out = newChat(uniqueTitle(list, String(c.title || 'Imported chat').slice(0, 80)), messages);
  return out;
}

// ---------------------------------------------------------------- group chats
/** who answers the user's message, in order. 'all' = everyone once, starting after whoever spoke last;
 *  'mention' = the members named in the message (else the next in turn); 'manual' = nobody (use the Speak button) */
export function pickSpeakers(group, userText = '') {
  const m = group.members || [];
  if (!m.length || group.mode === 'manual') return [];
  const lastIdx = (() => { for (let i = group.messages.length - 1; i >= 0; i--) { const s = group.messages[i].speaker; if (s) return m.findIndex((x) => `${x.c}.${x.v}` === s); } return -1; })();
  const rotated = [...m.slice(lastIdx + 1), ...m.slice(0, lastIdx + 1)];
  if (group.mode === 'mention') {
    const text = String(userText).toLowerCase();
    const named = rotated.filter((x) => [x.name, ...String(x.name).split(/\s+/)].some((n) => n.length > 2 && new RegExp(`(^|[^\\p{L}])${n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u').test(text)));
    return named.length ? named : rotated.slice(0, 1);
  }
  return rotated;
}

/** the chat as one speaker's API sees it: her own lines are 'assistant', everyone else's are 'user' lines tagged with the name */
export function apiHistory(messages, { group = false, selfId = '', userLabel = 'User' } = {}) {
  if (!group) return messages.map(({ role, content }) => ({ role, content }));
  const out = messages.map((m) => {
    if (m.role === 'user') return { role: 'user', content: `${userLabel}: ${m.content}` };
    if (m.speaker === selfId) return { role: 'assistant', content: m.content };
    return { role: 'user', content: `${m.name || m.speaker || 'Someone'}: ${stripTags(m.content)}` };
  });
  if (!out.length) out.push({ role: 'user', content: '(The chat has just started. Say something to the group.)' });
  else if (out[out.length - 1].role === 'assistant') out.push({ role: 'user', content: '(Go on.)' });
  return out;
}
