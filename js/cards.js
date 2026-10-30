// =====================================================================
//  TAVERN / SILLYTAVERN CHARACTER CARDS  ->  this app's character card.
//  Cards come as a .json file, or as a .png picture with the card hidden in a text chunk ("chara" = v1/v2, "ccv3" = v3,
//  base64 of UTF-8 JSON). Pure functions, no DOM: used by the creator in the browser and by tests in Node.
// =====================================================================
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const b64ToText = (b64) => {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
};

/** the card JSON hidden in a PNG, or null. `bytes` is a Uint8Array. Prefers v3 ("ccv3") over v2 ("chara"). */
export function readPngCard(bytes) {
  if (bytes.length < 16 || PNG_MAGIC.some((b, i) => bytes[i] !== b)) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found = {};
  for (let p = 8; p + 12 <= bytes.length;) {
    const len = dv.getUint32(p), type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    if (type === 'tEXt') {
      const body = bytes.subarray(p + 8, p + 8 + len), z = body.indexOf(0);
      if (z > 0) {
        const key = String.fromCharCode(...body.subarray(0, z)).toLowerCase();
        if (key === 'chara' || key === 'ccv3') found[key] = String.fromCharCode(...body.subarray(z + 1));
      }
    }
    if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = found.ccv3 || found.chara;
  if (!raw) return null;
  try { return JSON.parse(b64ToText(raw)); } catch { return null; }
}

/** "{{user}}: hi\n{{char}}: hello" blocks (separated by <START>) -> the character's lines only */
export function exampleLines(mesExample) {
  const out = [];
  for (const block of String(mesExample || '').split(/<START>/i)) {
    for (const line of block.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:\{\{char\}\}|<BOT>)\s*:\s*(.+)$/i);
      if (m && m[1].trim().length > 3) out.push(m[1].trim());
    }
  }
  return out.slice(0, 12);
}

/** a Tavern lorebook ("character_book") -> [{ keys, content, constant, enabled }] */
export function convertBook(book) {
  const scanDepth = Number.isFinite(+book?.scan_depth) && +book.scan_depth > 0 ? Math.min(50, +book.scan_depth) : undefined;
  const entries = Array.isArray(book?.entries) ? book.entries : Object.values(book?.entries || {});
  return entries
    .filter((e) => e && String(e.content || '').trim() && e.enabled !== false && e.disable !== true)
    .sort((a, b) => (a.insertion_order ?? a.order ?? 0) - (b.insertion_order ?? b.order ?? 0))
    .map((e) => {
      const list = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((k) => String(k).trim()).filter(Boolean);
      const out = { keys: list(e.keys ?? e.key), content: String(e.content).trim(), constant: !!e.constant, enabled: true };
      if (e.selective && list(e.secondary_keys ?? e.keysecondary).length) out.keys2 = list(e.secondary_keys ?? e.keysecondary);
      if (scanDepth) out.depth = scanDepth;
      const ex = e.extensions || {};
      const chance = ex.useProbability === false ? 100 : Number.isFinite(+ex.probability) ? +ex.probability : e.probability;
      if (Number.isFinite(+chance) && +chance < 100 && +chance >= 0) out.chance = Math.round(+chance);
      if (e.position === 'before_char') out.position = 'top';
      return out;
    })
    .filter((e) => e.constant || e.keys.length)
    .slice(0, 100);
}

/** any Tavern card object (v1 flat, v2 / v3 wrapped) -> the wrapped shape the creator takes: { name, blurb, persona, lines, credit } */
export function tavernToCard(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('That is not a character card.');
  const d = raw.data && typeof raw.data === 'object' ? raw.data : raw;
  const name = String(d.name || raw.name || '').trim();
  if (!name) throw new Error('The card has no name.');
  const description = String(d.description || '').trim();
  const extra = [
    d.scenario ? `Scenario: ${String(d.scenario).trim()}` : '',
    d.system_prompt ? String(d.system_prompt).trim() : '',
    d.post_history_instructions ? String(d.post_history_instructions).trim() : '',
  ].filter(Boolean).join('\n\n');
  const greetings = [d.first_mes, ...(Array.isArray(d.alternate_greetings) ? d.alternate_greetings : [])].map((g) => String(g || '').trim()).filter(Boolean);
  const book = convertBook(d.character_book);
  const notes = String(d.creator_notes || '').replace(/\s+/g, ' ').trim();
  const lines = {};
  if (greetings.length) lines.first = greetings.length === 1 ? greetings[0] : greetings;
  return {
    name,
    blurb: (notes || (Array.isArray(d.tags) ? d.tags.join(', ') : '')).slice(0, 180),
    persona: {
      name,
      summary: /^\s*you are\b/i.test(description) ? description : `You are ${name}.${description ? ' ' + description : ''}`,
      traits: String(d.personality || '').trim(),
      extra,
      examples: exampleLines(d.mes_example),
      lorebook: book,
    },
    lines,
    credit: `Imported from a Tavern card${d.creator ? ' by ' + String(d.creator).slice(0, 80) : ''}.`,
  };
}

/** a File / Blob / bytes of a card (.png or .json) -> { card, picture } where picture is the Blob to use as her picture (PNG cards only) */
export async function readCardFile(file) {
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
  const fromPng = readPngCard(bytes);
  if (fromPng) return { card: tavernToCard(fromPng), picture: file instanceof Uint8Array ? bytes : file };
  let json;
  try { json = JSON.parse(new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '')); } catch { throw new Error('This file is not a character card: no card data inside the picture, and it is not a JSON file.'); }
  return { card: tavernToCard(json), picture: null };
}
