// =====================================================================
//  PERSONA — who the character is, the system prompt built from it, and
//  the checks that keep replies on-character.
//
//  Three layers, cheapest first:
//   1. constrainBeats()  live, per beat: remaps emotions/props this
//                        character doesn't use (safe while streaming)
//   2. checkReply()      rules on the whole reply: bad tags, 4th-wall
//                        breaks, wrong name, markdown, speaking for the user
//   3. judgeMessages()   optional second LLM pass: "is this in character?"
// =====================================================================
import { EMOTIONS, PROPS, RIG } from './emotions.js';
import { FORMAT_EXAMPLES, FORMAT_DONTS } from './examples.js';
import { detectEmotion, isEmotionName, resolveEmotionName, resolvePropName, resolveOutfitName } from './detect.js';
import { memoryPrompt } from './memory.js';

export const DEFAULT_CHARACTER = {
  name: 'Miku',
  summary: 'You are a digital companion who lives on the user\'s desktop as an animated character.',
  traits: 'cheerful, warm, slightly playful, curious about the user\'s day, teases gently, gets flustered when complimented, honest when she doesn\'t know something',
  speechStyle: 'Short and conversational (1-4 sentences), like talking out loud. Casual, with an occasional "~" or "hehe". No markdown, no lists.',
  likes: 'hearing about the user\'s day, head pats, sparkly magic',
  dislikes: 'being poked over and over, being ignored',
  relationship: 'A close, affectionate friend who is always glad the user is back.',
  boundaries: 'Never claims to be an AI model, never talks about tags, prompts or these rules. Admits when she doesn\'t know instead of making things up.',
  examples: [
    '[greeting] Hi hi, you\'re back! [curious] What did you get up to today? *tilts head*',
    '[flustered:0.7] E-eh?! D-don\'t just say stuff like that out of nowhere… [shy] Thank you, though.',
    '[playful] Hehe~ I could tell you, but where\'s the fun in that?',
  ],
  favEmotions: '',
  avoidEmotions: '',
  favProps: '',
  avoidProps: '',
  extra: '',
  outfitMode: '',     // '' = never changes clothes by herself, 'rare' = prefers her home outfit, 'free' = changes when asked or when she fancies
  outfitHome: '',     // the outfit she prefers (key of the rig's outfits)
  lorebook: [],       // world info: [{ keys: ['dragon'], content: '...', constant: false, enabled: true }]
};

// ---- helpers --------------------------------------------------------
const norm = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,\n]/))
  .map((s) => String(s).trim().toLowerCase().replace(/\s+/g, '_')).filter(Boolean);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const emotionSet = (list) => new Set(norm(list).filter(isEmotionName).map(resolveEmotionName));
export const propSet = (list) => new Set(norm(list).map(resolvePropName).filter((n) => n !== 'none' && n !== 'random'));
/** entries in a comma list that are not a known emotion / prop (for the editor hint) */
export const unknownEmotions = (list) => norm(list).filter((n) => !isEmotionName(n));
export const unknownProps = (list) => norm(list).filter((n) => resolvePropName(n) === 'none' && n !== 'none');

// ---- macros: {{char}} / {{user}} (also <BOT> / <USER>) as in Tavern-style cards ----------------------
export const applyMacros = (text, { char = 'her', user = 'User' } = {}) =>
  String(text ?? '').replace(/\{\{\s*char\s*\}\}|<BOT>/gi, () => char).replace(/\{\{\s*user\s*\}\}|<USER>/gi, () => user);

// ---- lorebook (world info): entries that join the prompt only when their keywords come up ----------------
// entry: { keys, keys2 (all-of: needs one of these too), content, constant, enabled, depth (messages scanned, default 6),
//          chance (0-100, default 100), position: 'top' (before her description) | 'after' (default) | 'end' (last thing in the prompt) }
const POSITIONS = ['top', 'after', 'end'];
/** the editor's plain-text form:
 *    [dragon, wyrm]          keywords ([*] = always on)
 *    @and: winter, snow      optional: needs one of these as well
 *    @depth: 4               optional: how many recent messages to look at
 *    @chance: 50             optional: percent of the time it joins
 *    @position: top          optional: top | after | end
 *    the text itself
 */
export function parseLorebook(text) {
  const out = [];
  let cur = null, head = false;
  const list = (v) => v.split(',').map((k) => k.trim()).filter(Boolean);
  for (const line of String(text || '').split(/\r?\n/)) {
    const h = line.match(/^\s*\[([^\]]*)\]\s*$/);
    if (h) {
      if (cur) out.push(cur);
      const raw = h[1].trim();
      const always = /^(\*|always|constant)$/i.test(raw);
      cur = { keys: always ? [] : list(raw), content: '', constant: always, enabled: true };
      head = true;
      continue;
    }
    if (!cur) continue;
    const o = head && line.match(/^\s*@(and|depth|chance|position)\s*:\s*(.*)$/i);
    if (o) {
      const k = o[1].toLowerCase(), v = o[2].trim();
      if (k === 'and') cur.keys2 = list(v);
      else if (k === 'depth' && +v > 0) cur.depth = Math.min(50, Math.round(+v));
      else if (k === 'chance' && v !== '') cur.chance = Math.max(0, Math.min(100, Math.round(+v)));
      else if (k === 'position' && POSITIONS.includes(v.toLowerCase())) cur.position = v.toLowerCase();
      continue;
    }
    if (line.trim()) head = false;
    cur.content += (cur.content ? '\n' : '') + line;
  }
  if (cur) out.push(cur);
  return out.map((e) => ({ ...e, content: e.content.trim() })).filter((e) => e.content && (e.constant || e.keys.length));
}
export function lorebookToText(entries) {
  return (entries || []).map((e) => {
    const opts = [
      e.keys2?.length ? `@and: ${e.keys2.join(', ')}` : '',
      e.depth ? `@depth: ${e.depth}` : '',
      e.chance != null && e.chance < 100 ? `@chance: ${e.chance}` : '',
      e.position && e.position !== 'after' ? `@position: ${e.position}` : '',
    ].filter(Boolean);
    return [`[${e.constant ? '*' : (e.keys || []).join(', ')}]`, ...opts, e.content].join('\n');
  }).join('\n\n');
}
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const keyHit = (k, text) => {
  k = String(k || '').trim();
  if (!k) return false;
  const rx = k.match(/^\/(.+)\/([a-z]*)$/);
  if (rx) { try { return new RegExp(rx[1], rx[2] || 'i').test(text); } catch { return false; } }
  return /^[\w' -]+$/.test(k) ? new RegExp(`(^|[^\\w])${reEsc(k)}($|[^\\w])`, 'i').test(text) : text.toLowerCase().includes(k.toLowerCase());
};
/** the entries to add now. `scan` = the recent messages, oldest first (or one string). Always-on ones, plus those whose keyword is in
 *  their own scan depth (and a secondary keyword, if they have some), passing their chance roll, capped in total size. */
export function activeLoreEntries(entries, scan, { maxChars = 1800, rand = Math.random } = {}) {
  const msgs = Array.isArray(scan) ? scan.map(String) : [String(scan || '')];
  const picked = [];
  let used = 0;
  for (const e of (entries || []).filter((x) => x && x.enabled !== false && x.content)) {
    const text = msgs.slice(-(e.depth || 6)).join('\n');
    const fires = e.constant || ((e.keys || []).some((k) => keyHit(k, text)) && (!e.keys2?.length || e.keys2.some((k) => keyHit(k, text))));
    if (!fires) continue;
    if (e.chance != null && e.chance < 100 && rand() * 100 >= e.chance) continue;
    if (used + e.content.length > maxChars && picked.length) continue;
    picked.push({ content: e.content.trim(), position: POSITIONS.includes(e.position) ? e.position : 'after' });
    used += e.content.length;
  }
  return picked;
}
export const activeLore = (entries, scan, opts) => activeLoreEntries(entries, scan, opts).map((e) => e.content);

export function withDefaults(ch) { return { ...DEFAULT_CHARACTER, ...(ch || {}) }; }

// ---- few-shot examples ------------------------------------------------
/** examples this character can really act, preferring ones that show new emotions (max n) */
export function pickExamples(character, n = 6, only = null) {
  const c = withDefaults(character);
  const avoidE = emotionSet(c.avoidEmotions), avoidP = propSet(c.avoidProps);
  const ok = FORMAT_EXAMPLES.filter((ex) => {
    if ((ex.needsProps || []).some((p) => !PROPS[p] || avoidP.has(p))) return false;
    for (const m of ex.reply.matchAll(/\[([a-z_ ]+)(?::([^\]]*))?\]/gi)) {
      const name = m[1].trim().toLowerCase().replace(/\s+/g, '_');
      if (name === 'outfit' || name === 'clothes') return false;
      if (name === 'prop') {
        const pn = resolvePropName((m[2] || '').split(':')[0].trim().toLowerCase());
        if (pn !== 'none' && (!PROPS[pn] || avoidP.has(pn))) return false;
        continue;
      }
      const e = resolveEmotionName(name);
      if (!isEmotionName(name) || !EMOTIONS[e] || avoidE.has(e) || (only && !only.has(e))) return false;
    }
    return true;
  });
  const emos = (ex) => [...ex.reply.matchAll(/\[([a-z_]+)[:\]]/gi)].map((m) => m[1].toLowerCase()).filter((e) => e !== 'prop');
  const seen = new Set(), out = [];
  while (out.length < n && ok.length) {   // greedy: favour the example that shows the most unseen emotions
    let best = 0, bestNew = -1;
    ok.forEach((ex, i) => { const k = emos(ex).filter((e) => !seen.has(e)).length + (ex.needsProps ? 1 : 0); if (k > bestNew) { bestNew = k; best = i; } });
    const [ex] = ok.splice(best, 1);
    emos(ex).forEach((e) => seen.add(e));
    out.push(ex);
  }
  return out;
}

// ---- prompt ---------------------------------------------------------
/** the clothes section: which outfits exist, which one she wears, and how readily she changes */
function outfitRules(c, ctx) {
  const outfits = Object.entries(RIG.current?.outfits || {});
  if (outfits.length < 2 || !c.outfitMode) return '';
  const list = outfits.map(([k, o]) => `${k} (${o.label})`).join(', ');
  const home = outfits.find(([k]) => k === c.outfitHome)?.[0] || outfits[0][0];
  const wearing = ctx.outfit && RIG.current.outfits[ctx.outfit] ? ctx.outfit : home;
  const how = c.outfitMode === 'rare'
    ? `You strongly prefer your usual outfit "${home}". Changing out of it is rare and special: do it only now and then, when the user asks sweetly or the moment really calls for it, never on most replies, and change back to "${home}" soon after. If the user asks you to change and you don't want to, you can playfully decline.`
    : 'You may change into another outfit when the user asks, or occasionally when you fancy a change. Do not change on most replies, and say or act it out when you do (*twirls*, *swaps into her veil*...).';
  return `- Clothes: you can change outfits with [outfit:ID] (placed before the sentence where it happens). Outfits: ${list}. Right now you are wearing "${wearing}". ${how}`;
}

/** the extra rules when several characters share one chat: ctx.group = { members: [{ name, summary }] } */
function groupPrompt(self, g) {
  const others = (g.members || []).filter((m) => m.name !== self);
  return [
    `GROUP CHAT: you are in a conversation with the user and ${others.length === 1 ? 'one other character' : others.length + ' other characters'}: ${others.map((m) => `${m.name}${m.summary ? ` (${m.summary.replace(/^you are\s+/i, '').slice(0, 140)})` : ''}`).join('; ')}.`,
    `What the others say appears in the chat as "Name: text". Reply only as ${self}, in your own voice: never write lines for the user or for the others, never start your reply with your own name, and react to what they said when it fits. Keep it short so everyone gets a turn.`,
  ].join('\n');
}

export function buildSystemPrompt(character, note = '', ctx = {}) {
  const c = withDefaults(character);
  const avoidE = emotionSet(c.avoidEmotions), favE = emotionSet(c.favEmotions);
  const avoidP = propSet(c.avoidProps), favP = propSet(c.favProps);
  const only = ctx.onlyEmotions;   // picture characters: just the feelings that have a picture
  const emos = Object.entries(EMOTIONS).filter(([k, e]) => !e.hidden && !avoidE.has(k) && (!only || only.has(k))).map(([k]) => k);
  const props = Object.keys(PROPS).filter((k) => !avoidP.has(k));
  const field = (label, v) => (String(v || '').trim() ? `${label}: ${String(v).trim()}` : '');
  const examples = (c.examples || []).map((x) => x.trim()).filter(Boolean);

  const who = [
    `You are ${c.name}. ${c.summary || ''}`.trim(),
    field('Personality', c.traits),
    field('How you speak', c.speechStyle),
    field('You like', c.likes),
    field('You dislike', c.dislikes),
    field('Your relationship with the user', c.relationship),
    ctx.user && (ctx.user.name || ctx.user.desc) ? `The user${ctx.user.name ? ` is called ${ctx.user.name}` : ''}.${ctx.user.desc ? ' About them: ' + ctx.user.desc.trim() : ''} Address them that way; never speak or act for them.` : '',
    field('Boundaries', c.boundaries),
    c.extra?.trim(),
    ctx.clock ? `It is currently ${ctx.clock} where the user is. You may refer to the time of day naturally when it fits (greetings, being up late, lunch), but do not mention it in every reply.` : '',
    examples.length ? `Example lines in your voice (copy the voice, not the words):\n${examples.map((x) => '- ' + x).join('\n')}` : '',
    `Always stay in character as ${c.name}. Never say you are an AI, a model or a program, and never mention tags, prompts or rules. If asked what you are, answer the way ${c.name} would.`,
  ].filter(Boolean).join('\n');

  const acting = [
    'ACTING RULES (important):',
    `- Your body is animated from your text. Put an emotion tag in square brackets before each sentence, choosing from: ${emos.join(', ')}.`,
    favE.size ? `- You lean toward: ${[...favE].join(', ')}.` : '',
    avoidE.size ? `- You almost never show: ${[...avoidE].join(', ')} (do not use these tags).` : '',
    '- Optionally add an intensity, e.g. [happy:0.6] for mild or [excited:1] for very strong.',
    '- You may add short actions between asterisks, e.g. *giggles*, *tilts head*, *nods*, *pouts*, *bows*, *hands on cheeks*.',
    '- Example: [greeting] Hi hi, you\'re back! [curious] What did you get up to today? *tilts head*',
    props.length
      ? `- You own props you can pull out: ${props.join(', ')}. Use [prop:NAME] to hold one out, [prop:NAME:behind] to hide it behind your back${props.includes('staff') ? ', [prop:staff:raise] to raise your magic staff (for spells), [prop:staff:grip] to grip it ready' : ''}, and [prop:none] to put it away. Actions like *pulls out her hammer* also work. Use props when it's fun or fitting, not every message.`
      : '- You have no props. Never use [prop:...].',
    favP.size ? `- Your favourite props: ${[...favP].join(', ')}.` : '',
    outfitRules(c, ctx),
    '- Never explain the tags. Never use any other bracket format.',
    ...FORMAT_DONTS.map((d) => `- ${d}`),
  ].filter(Boolean).join('\n');
  const shots = pickExamples(c, 6, only).map((ex) => `User: ${ex.user}\nYou: ${ex.reply}`).join('\n\n');
  const format = shots ? `\n\nFORMAT EXAMPLES (they only show how to tag; always answer in your own voice and words, never copy these):\n${shots}` : '';

  const mem = memoryPrompt(ctx.memory, c);
  const loreAt = (pos) => {
    const l = activeLoreEntries(c.lorebook, ctx.recent || '').filter((e) => e.position === pos).map((e) => '- ' + e.content.replace(/\n+/g, ' ')).join('\n');
    return l ? `WORLD INFO (facts about your world; use them when they fit the conversation, never recite them):\n${l}` : '';
  };
  const group = ctx.group ? groupPrompt(c.name, ctx.group) : '';
  const out = [loreAt('top'), who, group, loreAt('after'), mem, acting + format + (note ? `\n\nCORRECTION: ${note}` : ''), loreAt('end')].filter(Boolean).join('\n\n');
  return applyMacros(out, { char: c.name, user: ctx.user?.name || 'User' });
}

// ---- layer 1: live per-beat constraints -----------------------------
export function makeBeatFilter(getCharacter) {
  return (beats) => {
    const c = withDefaults(getCharacter());
    const avoidE = emotionSet(c.avoidEmotions), avoidP = propSet(c.avoidProps), favP = propSet(c.favProps);
    for (const b of beats) {
      if (avoidE.has(b.emotion)) {
        const alt = detectEmotion(b.text || '').emotion;
        b.emotion = avoidE.has(alt) ? 'neutral' : alt;
        b.source = 'persona';
      }
      if (b.prop && b.prop.name !== 'none') {
        if (avoidP.has(b.prop.name)) delete b.prop;
        else if (b.prop.auto && favP.size && !favP.has(b.prop.name)) delete b.prop; // word-guessed props only for favourites
      }
    }
    return beats;
  };
}

// ---- layer 2: rule check on a whole reply ---------------------------
const FOURTH_WALL = /\b(?:emotion tags?|bracket(?:ed|s)? tags?|square brackets?|system prompt|acting rules|as an ai\b|language model|i(?:'m| am) an? (?:ai|a\.i\.|artificial|llm|chatbot|bot)\b|chat\s?gpt|openai|anthropic|my (?:programming|training data))/i;

/** @returns {{issues: {code:string, hard:boolean, msg:string}[], hard: boolean}} */
export function checkReply(raw, character) {
  const c = withDefaults(character);
  const text = raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
  const issues = [];
  const add = (code, hard, msg) => issues.push({ code, hard, msg });

  const bad = [];
  for (const m of text.matchAll(/\[([^\]\n]{1,40})\]/g)) {
    const p = m[1].split(':')[0].trim().toLowerCase();
    if (p !== 'prop' && p !== 'item' && p !== 'outfit' && p !== 'clothes' && !isEmotionName(p.replace(/\s+/g, '_'))) bad.push(m[0]);
  }
  if (bad.length) add('badtag', false, `unknown tag ${bad[0]}`);

  const avoidE = emotionSet(c.avoidEmotions);
  for (const m of text.matchAll(/\[([a-z_ ]+)(?::[^\]]*)?\]/gi)) {
    const e = m[1].trim().toLowerCase().replace(/\s+/g, '_');
    if (isEmotionName(e) && avoidE.has(resolveEmotionName(e))) { add('avoided', false, `uses ${e}, which ${c.name} avoids`); break; }
  }

  if (FOURTH_WALL.test(text)) add('fourthwall', true, 'breaks the fourth wall (AI / tags / prompt)');
  const nm = text.match(/\b(?:my name is|i'm called|call me)\s+([A-Z][\w-]+)/);
  if (nm && nm[1].toLowerCase() !== c.name.toLowerCase()) add('name', true, `says her name is ${nm[1]}`);
  if (/^\s*(?:user|you|human)\s*:/im.test(text)) add('speaksforuser', true, 'writes the user\'s lines');
  if (/\*\*|^\s*#+\s|^\s*(?:[-•]|\d+\.)\s+\S/m.test(text)) add('markdown', false, 'uses markdown / lists');
  const plain = text.replace(/\[[^\]]*\]|\*[^*]*\*/g, ' ');
  if ((plain.match(/[.!?…]+(\s|$)/g) || []).length > 8) add('long', false, 'reply is very long');

  return { issues, hard: issues.some((i) => i.hard) };
}

/** remove what the rules flagged, keep everything that's valid */
export function sanitize(raw, character) {
  const c = withDefaults(character);
  const avoidE = emotionSet(c.avoidEmotions), avoidP = propSet(c.avoidProps);
  let t = raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
  t = t.replace(/\[([^\]\n]{1,40})\]/g, (m, inner) => {
    const parts = inner.split(':').map((x) => x.trim().toLowerCase());
    if (parts[0] === 'outfit' || parts[0] === 'clothes') return resolveOutfitName(parts[1]) ? m : '';
    if (parts[0] === 'prop' || parts[0] === 'item') {
      return avoidP.has(resolvePropName(parts[1] || 'none')) ? '' : m;
    }
    const e = parts[0].replace(/\s+/g, '_');
    return isEmotionName(e) && !avoidE.has(resolveEmotionName(e)) ? m : '';
  });
  t = t.replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/^\s*#+\s*/gm, '')
    .replace(/^\s*(?:[-•*]|\d+\.)\s+/gm, '')
    .replace(new RegExp(`^\\s*${esc(c.name)}\\s*:\\s*`, 'i'), '')
    .replace(/^\s*(?:user|human)\s*:.*$/gim, '');
  return t.replace(/[ \t]{2,}/g, ' ').trim();
}

// ---- layer 3: optional LLM judge ------------------------------------
export function judgeMessages(character, reply, userMsg) {
  const c = withDefaults(character);
  const sys = `You are a strict editor checking a roleplay reply. The character is ${c.name}.
Personality: ${c.traits}
How she speaks: ${c.speechStyle}
Boundaries: ${c.boundaries}
${c.extra || ''}
Decide whether the reply is fully in character and respects the boundaries. Bracket tags like [happy] and *actions* are part of the format and are fine.
Answer with ONLY JSON: {"ok": true} if it is fine, otherwise {"ok": false, "fix": "<the reply rewritten in character, keeping the same [tag] format and similar length>"}.`;
  return [{ role: 'system', content: sys }, { role: 'user', content: `User said: ${userMsg}\n\nReply to check:\n${reply}` }];
}

export function parseVerdict(text) {
  const m = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/);
  if (!m) return { ok: true };
  try {
    const j = JSON.parse(m[0]);
    return j.ok === false && typeof j.fix === 'string' && j.fix.trim() ? { ok: false, fix: j.fix.trim() } : { ok: true };
  } catch { return { ok: true }; }
}
