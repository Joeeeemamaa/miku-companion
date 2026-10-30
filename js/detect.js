// =====================================================================
//  TEXT → FEELING
//  Turns any text into "beats": one per sentence, each with an emotion,
//  an intensity and (optionally) an extra gesture. Works fully offline.
//
//  Three layers, strongest first:
//   1. explicit tags the AI writes:      [happy] / [sad:0.6]
//   2. roleplay actions:                 *giggles*  *tilts head*
//   3. a weighted lexicon + emoji + punctuation scoring of the words
// =====================================================================
import { EMOTIONS, PROPS, PROP_MODES, RIG } from './emotions.js';

// ---- 3. lexicon: [regex, emotion, weight] ----------------------------
const L = (src) => new RegExp(`(?<![\\w'])(?:${src})(?![\\w'])`, 'i');
const LEXICON = [
  // positive
  [L('happy|glad|great|nice|good|wonderful|lovely|yay|fun|enjoy(?:ed|ing)?|delighted|pleased|cheerful|awesome|cool|sweet|fantastic|perfect'), 'happy', 1],
  [L('excited|exciting|can\'?t wait|so much fun|let\'?s go|woo+|wow+|hype[d]?|amazing|incredible|epic'), 'excited', 1.3],
  [L('ha(?:ha)+|lol|lmao|rofl|hilarious|funny|cracking up|laugh(?:ing|ed)?|pff+t?'), 'laugh', 1.5],
  [L('hehe+|teehee|tease|teasing|gotcha|just kidding|jk|silly|cheeky|naughty|bet you|mwahaha'), 'playful', 1.4],
  [L('love|adore|cherish|care about|miss(?:ed)? you|darling|dear|sweetheart|precious|my favou?rite|hug|cuddle|heart'), 'love', 1.3],
  [L('shy|blush(?:ing|es)?|um+|uh+|embarrass(?:ed|ing)|bashful|you think so|stop it'), 'shy', 1.2],
  [L('kyaa+|eek+|flustered|oh my god|omg|too cute|so cute|cute'), 'flustered', 1.2],
  [L('really\\?|what\\?!?|no way|whoa+|oh!|seriously|unexpected|surpris(?:e|ed|ing)|gasp|wait what'), 'surprised', 1.3],
  [L('beautiful|gorgeous|stunning|magical|sparkl\\w*|dream|wonderland|brilliant|so pretty'), 'amazed', 1.2],
  [L('i wonder|curious|interesting|tell me|what is|how does|why do|really\\?'), 'curious', 1],
  [L('confus(?:ed|ing)|huh|what do you mean|i don\'?t (?:get|understand)|lost|weird|strange|odd'), 'confused', 1.2],
  [L('hmm+|let me think|thinking|maybe|perhaps|i guess|i suppose|probably|consider|well\\.\\.\\.'), 'thinking', 1],
  [L('sad|unhappy|sorry to hear|lonely|alone|miss|lost|cry(?:ing)?|tear[s]?|hurt|pain|depress\\w*|heartbroken|unfortunately|sigh'), 'sad', 1.2],
  [L('sob+|wa+h+|crying|bawl\\w*|devastat\\w*|can\'?t stop crying'), 'crying', 1.6],
  [L('angry|mad|furious|hate|annoy\\w*|stupid|idiot|unfair|how dare|grr+|rage|pissed'), 'angry', 1.4],
  [L('hmph|humph|whatever|fine\\.|meanie|not fair|jealous|pout\\w*|baka|tch'), 'pouty', 1.5],
  [L('scared|afraid|nervous|anxious|worried|worry|scary|creepy|terrif\\w*|panic|eep|yikes'), 'nervous', 1.3],
  [L('awkward|oops|whoops|my bad|uh oh|haha\\.\\.\\.|ehehe'), 'awkward', 1.3],
  [L('tired|sleepy|exhausted|yawn\\w*|zzz+|bed ?time|time for bed|go(?:ing)? to bed|good ?night|nap|so late'), 'tired', 1.4],
  [L('bored|boring|nothing to do|meh|dull'), 'bored', 1.4],
  [L('ugh|seriously\\.|wow\\.|great\\.|sure\\.|okay then|unimpressed|cringe'), 'deadpan', 1],
  [L('proud|confident|leave it to me|i can do it|nailed it|of course|easy|i got this|believe in|determined|let\'?s do (?:it|this)'), 'proud', 1.2],
  [L('sorry|apologi[sz]e|forgive me|my fault|i didn\'?t mean'), 'apologetic', 1.5],
  [L('thank(?:s| you)|grateful|appreciate|thx|ty'), 'grateful', 1.5],
  [L('hi+|hello|hey+|good morning|good afternoon|good evening|welcome( back)?|nice to meet|yo|hiya|howdy|bye|see you|goodbye'), 'greeting', 1.4],
  [L('yandere|mine forever|only mine|you\'?re mine|never let you go|no one else|nobody else can have you|forever and ever'), 'possessive', 2],
  [L('magic(?:al)?|spell|abracadabra|bibbidi|transform(?:ation)?|sparkle power|make a wish|enchant\w*'), 'magical', 1.4],
  [L('i will|i\'?ll do my best|won\'?t give up|let\'?s fight|bring it on|no matter what|fight(?:ing)?'), 'determined', 1.3],
  [L('innocent|who,? me|i didn\'?t do anything|wasn\'?t me|nothing to see|totally normal'), 'innocent', 1.6],
  [L('surprise for you|i have a surprise|guess what i have|mwehehe|nyehehe|scheme|prank|plotting'), 'mischievous', 1.6],
  [L('shocked|what the|horrified|unbelievable|impossible|no no no'), 'shocked', 1.5],
  [L('gross|ew+|yuck|disgust\w*|nasty|eww+'), 'disgusted', 1.6],
  [L('phew|relieved|thank goodness|what a relief|thank god'), 'relieved', 1.7],
  [L('i hope|hopefully|wish(?:ing)?|fingers crossed|someday|one day'), 'hopeful', 1.2],
  [L('jealous|who is she|who is he|who was that|other girls?|cheat\w*'), 'jealous', 1.7],
  [L('lonely|alone|nobody|all by myself|left me|don\'?t leave'), 'lonely', 1.4],
  [L('panic\w*|oh no oh no|aaa+h*|help+|what do i do|emergency'), 'panicked', 1.6],
  [L('yes|yeah|yep|yup|sure|exactly|right|agreed|absolutely|definitely|okay|ok|of course'), 'agree', 0.7],
  [L('no+|nope|nah|not really|don\'?t think so|never|disagree'), 'disagree', 0.7],
];

const EMOJI = [
  [/[😀😃😄😁😊☺🙂😸]/u, 'happy', 1.5], [/[🤩✨🎉🥳]/u, 'excited', 1.5], [/[😂🤣😆]/u, 'laugh', 2],
  [/[😏😜😝😛🤭]/u, 'playful', 1.8], [/[🥰😍😘💕💖💗❤♥💞]/u, 'love', 1.8], [/[😳🙈]/u, 'shy', 1.8],
  [/[😲😮😯🤯😱]/u, 'surprised', 1.8], [/[🤔]/u, 'thinking', 1.8], [/[😕😵❓]/u, 'confused', 1.6],
  [/[😢😞😔🥺💔]/u, 'sad', 1.8], [/[😭]/u, 'crying', 2], [/[😠😡🤬💢]/u, 'angry', 2], [/[😤😒]/u, 'pouty', 1.8],
  [/[😨😰😬]/u, 'nervous', 1.8], [/[😅]/u, 'awkward', 1.8], [/[😴🥱💤]/u, 'tired', 2], [/[😐😑]/u, 'deadpan', 1.8],
  [/[🙏]/u, 'grateful', 1.6], [/[🪄🔮]/u, 'magical', 2], [/[🔪🪓🔨]/u, 'possessive', 1.2], [/[🤢🤮]/u, 'disgusted', 2],
  [/[😌]/u, 'relieved', 1.8], [/[😈]/u, 'mischievous', 1.8], [/[😇]/u, 'innocent', 1.8], [/[😧😦]/u, 'shocked', 1.6], [/[👋]/u, 'greeting', 1.8], [/[💪😎]/u, 'proud', 1.6], [/[🙇]/u, 'apologetic', 1.8],
];

// ---- 2. roleplay actions: *giggles* --------------------------------
const ACTIONS = [
  [/cast|spell|magic/i, { emotion: 'magical' }],
  [/whistl|innocent/i, { emotion: 'innocent' }],
  [/smile(?:s)? sweetly|eyes darken|tilts? (?:her|my) head (?:creepily|slowly)/i, { emotion: 'possessive' }],
  [/giggl|chuckl|snicker/i, { emotion: 'laugh', gesture: 'giggle' }],
  [/laugh/i, { emotion: 'laugh', gesture: 'giggle' }],
  [/smirk|grin|wink|tease/i, { emotion: 'playful' }],
  [/smile|beam/i, { emotion: 'happy' }],
  [/blush/i, { emotion: 'shy' }],
  [/hands? (?:on|to) (?:her |my )?cheeks|squeal|kya/i, { emotion: 'flustered' }],
  [/hug|cuddle|hand (?:on|to) (?:her |my )?(?:chest|heart)/i, { emotion: 'love' }],
  [/gasp|blink(?:s)? in surprise|jump(?:s)? back/i, { emotion: 'surprised' }],
  [/eyes (?:sparkle|shine)|starry/i, { emotion: 'amazed' }],
  [/tilts? (?:her |my )?head/i, { emotion: 'curious', gesture: 'tilt' }],
  [/scratch(?:es)? (?:her |my )?head|confus/i, { emotion: 'confused' }],
  [/think|ponder|hmm/i, { emotion: 'thinking' }],
  [/sniff|sad|look(?:s)? down|frown/i, { emotion: 'sad' }],
  [/cr(?:y|ies)|sob|tear/i, { emotion: 'crying' }],
  [/glare|fume|clench|stomp/i, { emotion: 'angry' }],
  [/pout|huff|cross(?:es)? (?:her |my )?arms|puff/i, { emotion: 'pouty' }],
  [/fidget|tremble|shiver|gulp|nervous/i, { emotion: 'nervous' }],
  [/sweat|awkward/i, { emotion: 'awkward' }],
  [/yawn|stretch/i, { emotion: 'tired', gesture: 'stretch' }],
  [/sigh/i, { gesture: 'sigh' }],
  [/nod/i, { emotion: 'agree', gesture: 'doubleNod' }],
  [/shak(?:e|es) (?:her |my )?head/i, { emotion: 'disagree', gesture: 'shake' }],
  [/bow/i, { emotion: 'apologetic', gesture: 'bow' }],
  [/wave|waves/i, { emotion: 'greeting', gesture: 'bounce' }],
  [/jump|hop|bounce/i, { emotion: 'excited', gesture: 'hop' }],
  [/lean(?:s)? (?:in|closer)/i, { emotion: 'love', gesture: 'leanIn' }],
  [/look(?:s)? away|avert/i, { emotion: 'shy', gesture: 'lookAway' }],
  [/puff(?:s)? (?:out )?(?:her |my )?chest|proud/i, { emotion: 'proud' }],
];

const NEGATORS = /\b(?:not|no|never|n't|don'?t|doesn'?t|isn'?t|wasn'?t|aren'?t|can'?t|won'?t|hardly)\b/i;
const INTENSIFIERS = /\b(?:so|very|really|super|extremely|totally|incredibly|truly|absolutely|soo+)\b/i;
const NEGATED_FLIP = { hopeful: 'sad', jealous: 'neutral', lonely: 'neutral',  happy: 'sad', excited: 'bored', love: 'sad', amazed: 'deadpan', proud: 'nervous', sad: 'neutral', angry: 'neutral', nervous: 'neutral', bored: 'neutral' };

export function scoreText(text) {
  const scores = {};
  const add = (e, w) => { scores[e] = (scores[e] || 0) + w; };
  const clauses = text.split(/[,;]/);
  for (const clause of clauses) {
    for (const [re, emo, w] of LEXICON) {
      const m = clause.match(re);
      if (!m) continue;
      const before = clause.slice(Math.max(0, m.index - 22), m.index);
      let weight = w;
      if (INTENSIFIERS.test(before)) weight *= 1.5;
      if (NEGATORS.test(before) && NEGATED_FLIP[emo] !== undefined) add(NEGATED_FLIP[emo], weight * 0.8);
      else add(emo, weight);
    }
  }
  for (const [re, emo, w] of EMOJI) if (re.test(text)) add(emo, w);
  // kaomoji
  if (/\^_*\^|\^\^|:D|:\)|\(:|owo|uwu|>w</i.test(text)) add('happy', 1.2);
  if (/;\)|;p|:p/i.test(text)) add('playful', 1.4);
  if (/:\(|T_T|;_;|QAQ/i.test(text)) add('sad', 1.4);
  if (/>_<|><|>\/\/</.test(text)) add('flustered', 1.6);
  if (/o_o|O_O|:o/i.test(text)) add('surprised', 1.4);
  // punctuation & shape
  const bangs = (text.match(/!/g) || []).length;
  const caps = (text.match(/\b[A-Z]{3,}\b/g) || []).length;
  if (/\?!|!\?/.test(text)) add('surprised', 1.2);
  if (/\?\s*$/.test(text) && !scores.confused && !scores.surprised) add('curious', 0.7);
  if (/\.\.\.|…/.test(text)) { add('thinking', 0.4); if (scores.sad) add('sad', 0.4); }
  if (/~/.test(text)) add('playful', 0.5);
  return { scores, bangs, caps };
}

export function detectEmotion(text) {
  const { scores, bangs, caps } = scoreText(text);
  let best = 'neutral', bestScore = 0;
  for (const [e, s] of Object.entries(scores)) if (s > bestScore && EMOTIONS[e]) { best = e; bestScore = s; }
  // excitement amplification: lots of "!" turns happy into excited
  if (best === 'happy' && (bangs >= 2 || caps)) best = 'excited';
  let intensity = Math.min(1, 0.45 + bestScore * 0.22 + bangs * 0.08 + caps * 0.1);
  if (best === 'neutral') intensity = 0.5;
  // yes/no words alone are weak; prefer them only as a nod/shake gesture
  let gesture;
  if ((best === 'agree' || best === 'disagree') && bestScore < 1) {
    gesture = best === 'agree' ? 'nod' : 'shake';
  } else if (best !== 'agree' && scores.agree && /^\s*(yes|yeah|yep|sure|okay|ok|of course)\b/i.test(text)) gesture = 'nod';
  else if (best !== 'disagree' && scores.disagree && /^\s*(no|nope|nah)\b/i.test(text)) gesture = 'shake';
  return { emotion: best, intensity, gesture, scores };
}

// ---- 1+2+3: split a whole reply into acted beats --------------------
/** which outfit of the active rig a word means ('school' -> 'uniform'), or null */
export function resolveOutfitName(word) {
  const key = (x) => String(x || '').toLowerCase().replace(/[^a-z]/g, '');
  const w = key(word);
  if (!w) return null;
  for (const [k, o] of Object.entries(RIG.current?.outfits || {})) {
    if (key(k) === w || key(o.label) === w || (o.aliases || []).some((a) => key(a) === w)) return k;
  }
  return null;
}

const TAG_RE = /\[([a-z_ ]+)(?::\s*([0-9.]+))?\]/gi;

export function toBeats(text) {
  const beats = [];
  let carry = null; // tag/action that applies to the next sentence
  // tokenise into tags, actions and plain text
  const tokens = [];
  const re = /(\[[a-z_ ]+(?::\s*[a-z0-9._ ]+){0,2}\])|(\*[^*\n]{1,80}\*)/gi;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) tokens.push({ t: 'text', v: text.slice(last, m.index) });
    if (m[1]) {
      const parts = m[1].slice(1, -1).split(':').map((x) => x.trim().toLowerCase());
      if (parts[0] === 'outfit' || parts[0] === 'clothes') {
        const id = resolveOutfitName(parts[1]);
        if (id) tokens.push({ t: 'outfit', v: id });
      } else if (parts[0] === 'prop' || parts[0] === 'item') {
        tokens.push({ t: 'prop', v: { name: resolvePropName(parts[1] || 'none'), mode: parts[2] || 'hold' } });
      } else {
        const name = parts[0].replace(/\s+/g, '_');
        const i = parseFloat(parts[1]);
        tokens.push({ t: 'tag', v: resolveEmotionName(name), i: isNaN(i) ? null : i });
      }
    } else tokens.push({ t: 'action', v: m[2].slice(1, -1) });
    last = re.lastIndex;
  }
  if (last < text.length) tokens.push({ t: 'text', v: text.slice(last) });

  for (const tok of tokens) {
    if (tok.t === 'tag') { carry = { ...(carry || {}), emotion: tok.v, intensity: tok.i ?? 0.85, fromTag: true }; continue; }
    if (tok.t === 'prop') { carry = { ...(carry || {}), prop: tok.v }; continue; }
    if (tok.t === 'outfit') { carry = { ...(carry || {}), outfit: tok.v }; continue; }
    if (tok.t === 'action') {
      let hit = null;
      const pa = propFromAction(tok.v);
      if (pa) carry = { ...(carry || {}), prop: pa };
      for (const [re2, val] of ACTIONS) if (re2.test(tok.v)) { hit = val; break; }
      if (!hit && pa) hit = {}; // a pure prop action still shows as an action
      if (pa && pa.mode === 'raise' && pa.name === 'staff' && !hit.emotion) hit = { ...hit, emotion: 'magical' };
      if (hit) {
        carry = { ...(carry || {}), ...(carry?.fromTag ? { gesture: hit.gesture } : hit), action: tok.v };
        if (!carry.intensity) carry.intensity = 0.85;
      }
      continue;
    }
    // split plain text into sentences, keep punctuation
    const sentences = tok.v.match(/[^.!?…~\n]+(?:[.!?…~]+|\n|$)/g) || [];
    for (let s of sentences) {
      s = s.replace(/\s+/g, ' ').trim();
      if (!s || /^[.!?…~\s]+$/.test(s)) continue;
      const det = detectEmotion(s);
      const beat = { text: s, emotion: det.emotion, intensity: det.intensity, gesture: det.gesture, source: 'words' };
      const wp = propFromWords(s);
      if (wp) beat.prop = { ...wp, auto: true };
      if (carry) {
        if (carry.emotion) { beat.emotion = carry.emotion; beat.source = carry.fromTag ? 'tag' : 'action'; }
        if (carry.intensity) beat.intensity = Math.max(carry.intensity, carry.fromTag ? 0 : beat.intensity);
        if (carry.gesture) beat.gesture = carry.gesture;
        if (carry.action) beat.action = carry.action;
        if (carry.prop) beat.prop = carry.prop;
        if (carry.outfit) beat.outfit = carry.outfit;
        // AI tags persist until the next tag, actions/props/outfits only for one sentence
        carry = carry.fromTag ? { emotion: carry.emotion, intensity: carry.intensity, fromTag: true } : null;
      }
      beats.push(beat);
    }
  }
  // an action with no following text still gets acted out silently
  if (carry && (carry.action || carry.prop || carry.outfit || (carry.emotion && !carry.fromTag))) {
    beats.push({ text: '', emotion: carry.emotion || 'neutral', intensity: carry.intensity || 0.8, gesture: carry.gesture, action: carry.action, prop: carry.prop, outfit: carry.outfit, source: carry.fromTag ? 'tag' : 'action' });
  }
  return beats;
}

const ALIASES = {
  joy: 'happy', joyful: 'happy', cheerful: 'happy', smile: 'happy', smiling: 'happy',
  excitement: 'excited', hyper: 'excited', laughing: 'laugh', giggle: 'laugh', funny: 'laugh',
  smug: 'playful', teasing: 'playful', tease: 'playful', scheming: 'mischievous', sneaky: 'mischievous', devious: 'mischievous',
  affection: 'love', affectionate: 'love', loving: 'love', caring: 'love', warm: 'love',
  embarrassed: 'shy', bashful: 'shy', blush: 'shy', blushing: 'shy',
  overwhelmed: 'flustered', surprise: 'surprised', shock: 'shocked', horrified: 'shocked', stunned: 'shocked',
  starstruck: 'amazed', amazement: 'amazed', wonder: 'amazed', awe: 'amazed', impressed: 'amazed',
  interested: 'curious', puzzled: 'confused', thoughtful: 'thinking', think: 'thinking', pondering: 'thinking',
  sadness: 'sad', upset: 'sad', disappointed: 'sad', melancholy: 'lonely', alone: 'lonely', isolated: 'lonely', cry: 'crying', sobbing: 'crying',
  anger: 'angry', mad: 'angry', furious: 'angry', annoyed: 'pouty', pout: 'pouty', grumpy: 'pouty', envious: 'jealous', envy: 'jealous',
  scared: 'nervous', afraid: 'nervous', anxious: 'nervous', worried: 'nervous', fear: 'nervous',
  embarrassing: 'awkward', sheepish: 'awkward', sleepy: 'tired', exhausted: 'tired',
  unimpressed: 'deadpan', flat: 'deadpan', sarcastic: 'deadpan', confident: 'proud', resolute: 'determined', fierce: 'determined', brave: 'determined',
  sorry: 'apologetic', apology: 'apologetic', thankful: 'grateful', thanks: 'grateful', hello: 'greeting', greet: 'greeting', wave: 'greeting',
  yes: 'agree', nod: 'agree', no: 'disagree', calm: 'neutral', normal: 'neutral',
  yandere: 'possessive', obsessive: 'possessive', clingy: 'possessive', creepy: 'possessive', crazy: 'possessive', unhinged: 'possessive',
  magic: 'magical', sparkly: 'magical', casting: 'magical', spellcasting: 'magical', ready: 'determined',
  sweet: 'innocent', angelic: 'innocent', disgust: 'disgusted', grossed_out: 'disgusted', relief: 'relieved',
  hope: 'hopeful', wishful: 'hopeful', panic: 'panicked', frantic: 'panicked', scared_stiff: 'panicked',
};
export function isEmotionName(name) { return !!(EMOTIONS[name] || ALIASES[name]); }
export function resolveEmotionName(name) {
  if (EMOTIONS[name]) return name;
  if (ALIASES[name]) return ALIASES[name];
  return 'neutral';
}

// ---- props --------------------------------------------------------
// word patterns per prop, rebuilt whenever a different character's rig is applied
let propRes = [], propResFor = -1;
function propPatterns() {
  if (propResFor !== RIG.version) {
    propRes = Object.entries(PROPS).filter(([, p]) => p.words).map(([k, p]) => [k, new RegExp(`(?<![\\w'])(?:${p.words})(?![\\w'])`, 'i')]);
    propResFor = RIG.version;
  }
  return propRes;
}
const PROP_ALIASES = { bat: 'baseballbat', baseball_bat: 'baseballbat', knife: 'utilityknife', utility_knife: 'utilityknife', box_cutter: 'utilityknife',
  stun_baton: 'stunbaton', baton: 'stunbaton', taser: 'stunbaton', wand: 'staff', magic_staff: 'staff', staff_upside_down: 'staffFlipped',
  upside_down_staff: 'staffFlipped', flipped_staff: 'staffFlipped', spade: 'shovel', spanner: 'wrench', nothing: 'none', away: 'none' };
export function resolvePropName(n) {
  n = n.replace(/\s+/g, '_');
  if (n === 'none' || n === 'random') return n;
  const keyMatch = Object.keys(PROPS).find((k) => k.toLowerCase() === n.replace(/_/g, ''));
  return keyMatch || PROP_ALIASES[n] || 'none';
}
function findProp(text) {
  for (const [k, re] of propPatterns()) if (re.test(text)) return k;
  if (PROPS.staff && /\b(?:staff|wand)\b/i.test(text)) return 'staff';
  return null;
}
function propMode(text) {
  if (/hid(?:e|es|ing)|behind (?:her|my) back|conceal/i.test(text)) return 'behind';
  if (/grip|both hands|ready|brace|stance|guard/i.test(text)) return 'grip';
  if (/raise|lift|hold(?:s)? (?:it )?up|overhead|cast|twirl|point/i.test(text)) return 'raise';
  return 'hold';
}
/** *pulls out a hammer* / *hides the axe behind her back* / *puts it away* */
export function propFromAction(text) {
  if (/put(?:s|ting)? (?:\w+ ){0,3}away|stow|drop(?:s|ping)?\b|set(?:s)? (?:it|\w+) down|tuck(?:s)? (?:it )?away|lower(?:s)? (?:her|my|the)/i.test(text)) return { name: 'none' };
  let name = findProp(text);
  if (!name && PROPS.staff && /cast|spell|magic/i.test(text)) name = 'staff';
  if (!name && Object.keys(PROPS).some((k) => !k.startsWith('staff')) && /(?:pull|take|whip|bring)s? out|grab|hid(?:e|es) something|reach(?:es)? behind/i.test(text)) name = 'random';
  if (!name) return null;
  return { name, mode: propMode(text) };
}
/** talking about a tool → she pulls it out (only for clear mentions) */
export function propFromWords(text) {
  const name = findProp(text);
  if (!name) return null;
  return { name, mode: name === 'staff' && /magic|spell|cast/i.test(text) ? 'raise' : 'hold' };
}
