// =====================================================================
//  THE EMOTION TAGS — the fixed vocabulary every character, Live2D or picture pack, shares.
//  The AI writes these ([shy], [possessive:0.7]…), the detector produces them, packs are drawn against them.
//  They do not change per character. What changes is how a character LOOKS when she feels one:
//    - a Live2D rig can override any tag (rig.emotions), or say `like: 'angry'` ("when possessive, use my angry face")
//    - a picture pack names its images after tags, and may remap any tag (images.emotionMap)
//  `like` is the fallback chain used when a character has no look of its own for a tag: the first one that exists wins.
//  Add new tags at the end of a group, never rename or remove one.
// =====================================================================
export const TAGS = [
  // calm / baseline
  { id: 'neutral',     label: 'Neutral',     color: '#9aa7b8', like: [] },
  { id: 'content',     label: 'Content',     color: '#e8c872', like: ['happy', 'relieved', 'neutral'] },
  { id: 'relaxed',     label: 'Relaxed',     color: '#9ccfb2', like: ['relieved', 'content', 'neutral'] },
  { id: 'serious',     label: 'Serious',     color: '#8a97ad', like: ['determined', 'deadpan', 'neutral'] },
  { id: 'thinking',    label: 'Thinking',    color: '#7ab6ff', like: ['neutral'] },
  { id: 'curious',     label: 'Curious',     color: '#5ed0d0', like: ['thinking', 'neutral'] },
  { id: 'suspicious',  label: 'Suspicious',  color: '#9d8fc0', like: ['curious', 'deadpan', 'thinking'] },
  { id: 'confused',    label: 'Confused',    color: '#b6a3e0', like: ['curious', 'awkward', 'thinking'] },
  { id: 'dazed',       label: 'Dazed',       color: '#a9a9c9', like: ['confused', 'tired', 'neutral'] },
  // happy
  { id: 'happy',       label: 'Happy',       color: '#ffb84d', like: ['content', 'neutral'] },
  { id: 'excited',     label: 'Excited',     color: '#ff7a3d', like: ['happy', 'surprised'] },
  { id: 'ecstatic',    label: 'Ecstatic',    color: '#ff8f5c', like: ['excited', 'happy'] },
  { id: 'laugh',       label: 'Laughing',    color: '#ffd24d', like: ['happy', 'playful'] },
  { id: 'playful',     label: 'Playful',     color: '#ff8fc7', like: ['happy', 'mischievous'] },
  { id: 'mischievous', label: 'Mischievous', color: '#c77dff', like: ['playful', 'smug'] },
  { id: 'smug',        label: 'Smug',        color: '#d98fe6', like: ['proud', 'playful', 'mischievous'] },
  { id: 'mocking',     label: 'Mocking',     color: '#c98fb5', like: ['smug', 'playful', 'deadpan'] },
  { id: 'proud',       label: 'Proud',       color: '#e0b24d', like: ['determined', 'happy'] },
  { id: 'hopeful',     label: 'Hopeful',     color: '#9fe08f', like: ['happy', 'curious'] },
  { id: 'relieved',    label: 'Relieved',    color: '#86d9a6', like: ['happy', 'neutral'] },
  { id: 'grateful',    label: 'Grateful',    color: '#ffa0a0', like: ['happy', 'love'] },
  { id: 'innocent',    label: 'Innocent',    color: '#ffc7dd', like: ['happy', 'curious'] },
  { id: 'greeting',    label: 'Greeting',    color: '#ffcf66', like: ['happy'] },
  { id: 'agree',       label: 'Agreeing',    color: '#8ed6a0', like: ['happy', 'content'] },
  // affection
  { id: 'love',        label: 'Love',        color: '#ff5c8a', like: ['happy', 'shy'] },
  { id: 'affectionate', label: 'Affectionate', color: '#ff7aa3', like: ['love', 'happy'] },
  { id: 'smitten',     label: 'Smitten',     color: '#ff4f87', like: ['love', 'shy'] },
  { id: 'flirty',      label: 'Flirty',      color: '#ff6fae', like: ['playful', 'shy', 'love'] },
  { id: 'shy',         label: 'Shy',         color: '#ff9ab5', like: ['flustered', 'awkward'] },
  { id: 'embarrassed', label: 'Embarrassed', color: '#ff8a9e', like: ['shy', 'flustered'] },
  { id: 'flustered',   label: 'Flustered',   color: '#ff8fa3', like: ['shy', 'awkward'] },
  { id: 'longing',     label: 'Longing',     color: '#c28fd9', like: ['lonely', 'love', 'hopeful'] },
  // surprise
  { id: 'surprised',   label: 'Surprised',   color: '#ffe04d', like: ['curious', 'neutral'] },
  { id: 'amazed',      label: 'Amazed',      color: '#5ee0ff', like: ['surprised', 'excited'] },
  { id: 'shocked',     label: 'Shocked',     color: '#e0e05e', like: ['surprised', 'panicked'] },
  // sad
  { id: 'sad',         label: 'Sad',         color: '#6f8ee0', like: ['lonely', 'tired', 'neutral'] },
  { id: 'lonely',      label: 'Lonely',      color: '#7c86c9', like: ['sad', 'tired'] },
  { id: 'crying',      label: 'Crying',      color: '#5e7ad9', like: ['sad'] },
  { id: 'heartbroken', label: 'Heartbroken', color: '#5b6fbf', like: ['crying', 'sad'] },
  { id: 'apologetic',  label: 'Apologetic',  color: '#a0b4d9', like: ['sad', 'awkward'] },
  { id: 'guilty',      label: 'Guilty',      color: '#94a3c4', like: ['apologetic', 'awkward', 'sad'] },
  { id: 'resigned',    label: 'Resigned',    color: '#8f9bb0', like: ['tired', 'deadpan', 'sad'] },
  // anger
  { id: 'annoyed',     label: 'Annoyed',     color: '#e08a5e', like: ['pouty', 'angry', 'deadpan'] },
  { id: 'pouty',       label: 'Pouty',       color: '#ff9a7a', like: ['annoyed', 'angry', 'sad'] },
  { id: 'sulking',     label: 'Sulking',     color: '#d98a8a', like: ['pouty', 'sad'] },
  { id: 'angry',       label: 'Angry',       color: '#e0483d', like: ['annoyed', 'determined'] },
  { id: 'furious',     label: 'Furious',     color: '#c9302c', like: ['angry'] },
  { id: 'menacing',    label: 'Menacing',    color: '#a31f34', like: ['angry', 'determined', 'serious'] },
  { id: 'disgusted',   label: 'Disgusted',   color: '#8fb05e', like: ['annoyed', 'deadpan'] },
  { id: 'disagree',    label: 'Disagreeing', color: '#e08f5e', like: ['annoyed', 'serious'] },
  { id: 'determined',  label: 'Determined',  color: '#ff6a4d', like: ['serious', 'proud'] },
  // jealous and possessive are feelings of their own. A character who looks menacing when annoyed
  // can simply draw them with that face (rig `like: 'angry'` / a pack's images.emotionMap).
  { id: 'jealous',     label: 'Jealous',     color: '#7fbf5e', like: ['pouty', 'annoyed', 'sad'] },
  { id: 'possessive',  label: 'Possessive',  color: '#b0164f', like: ['jealous', 'menacing', 'angry'] },
  // fear and unease
  { id: 'nervous',     label: 'Nervous',     color: '#b0b05e', like: ['awkward', 'surprised'] },
  { id: 'awkward',     label: 'Awkward',     color: '#c4b05e', like: ['nervous', 'flustered'] },
  { id: 'worried',     label: 'Worried',     color: '#c0b46e', like: ['nervous', 'sad'] },
  { id: 'frightened',  label: 'Frightened',  color: '#b0b0e0', like: ['panicked', 'nervous', 'shocked'] },
  { id: 'panicked',    label: 'Panicked',    color: '#ffa04d', like: ['shocked', 'nervous'] },
  // low energy
  { id: 'tired',       label: 'Tired',       color: '#8f8fbf', like: ['bored', 'sad', 'neutral'] },
  { id: 'sleepy',      label: 'Sleepy',      color: '#8f8fd0', like: ['tired', 'bored'] },
  { id: 'bored',       label: 'Bored',       color: '#a0a0a0', like: ['tired', 'deadpan', 'neutral'] },
  { id: 'deadpan',     label: 'Deadpan',     color: '#9a9ab0', like: ['bored', 'neutral'] },
  { id: 'magical',     label: 'Magical',     color: '#ff9af0', like: ['excited', 'determined', 'happy'] },
  // idle system only: used when she is left alone, never picked from text
  { id: 'asleep',      label: 'Asleep',      color: '#4b4f7a', like: ['sleepy', 'tired', 'neutral'], hidden: true },
];

export const TAG_IDS = TAGS.map((t) => t.id);
export const TAG_BY_ID = Object.fromEntries(TAGS.map((t) => [t.id, t]));

/** words that mean a tag without being one (the old name `yandere` lives on here) */
export const TAG_ALIASES = { yandere: 'possessive', obsessive: 'possessive', clingy: 'possessive' };

/**
 * Which look stands in for `tag`: the tag itself, else the first of its `like` chain (followed outwards)
 * that `has(id)` accepts, else 'neutral', else null.
 */
export function resolveLook(tag, has) {
  tag = TAG_ALIASES[tag] || tag;
  const seen = new Set();
  const queue = [tag];
  while (queue.length) {
    const t = queue.shift();
    if (seen.has(t)) continue;
    seen.add(t);
    if (has(t)) return t;
    queue.push(...(TAG_BY_ID[t]?.like || []));
  }
  return has('neutral') ? 'neutral' : null;
}

// ---- picture-pack file names ------------------------------------------------------------------
export const IMAGE_EXT = /\.(png|webp|jpe?g|gif|avif)$/i;
const TALK = new Set(['talk', 'talking', 'open', 'speak', 'speaking', 'mouth']);

/** "happy_2.png" → { tag: 'happy', talk: false };  "angry/glare.talk.png" → { tag: 'angry', talk: true };  unknown names → null */
export function parseImageName(rel) {
  if (!IMAGE_EXT.test(rel)) return null;
  const parts = rel.replace(IMAGE_EXT, '').split('/').filter(Boolean);
  const tokens = (parts.length > 1 ? parts[0] + '.' + parts.slice(1).join('.') : parts[0]).toLowerCase().split(/[._\-\s]+/).filter(Boolean);
  const tag = TAG_ALIASES[tokens[0]] || tokens[0];
  if (!TAG_BY_ID[tag]) return null;
  return { tag, talk: tokens.slice(1).some((t) => TALK.has(t)) };
}
