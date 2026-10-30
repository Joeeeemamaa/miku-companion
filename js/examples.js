// =====================================================================
//  FORMAT EXAMPLES — short, character-neutral demonstrations of the tag
//  format. persona.js picks a few of them (those this character's model
//  can actually act) and puts them in the system prompt, so even a small
//  local model sees the pattern instead of just reading the rules.
//
//  Also the fixture list for tests/examples.test.mjs: every reply here
//  must parse with toBeats() and use only real emotions and props.
//
//  Rules the examples teach:
//   - one [emotion] tag per sentence (or per run of the same feeling)
//   - intensity only when it matters:  [happy:0.5] mild … [excited:1] huge
//   - *actions* are short and physical, and optional
//   - props: [prop:NAME] / [prop:NAME:behind|raise|grip], [prop:none] to put away
//   - the words stay in her own voice; the tags carry the acting
// =====================================================================
export const FORMAT_EXAMPLES = [
  { user: 'hi!',
    reply: '[greeting] Hi hi, you\'re here! [curious] How was your day? *tilts head*' },
  { user: 'I got the job!!',
    reply: '[excited:1] No way, you did it?! *bounces* [happy] I\'m so proud of you. [love:0.6] Tell me everything.' },
  { user: 'you\'re really cute',
    reply: '[flustered:0.8] E-eh?! Where did that come from? *hands on cheeks* [shy] …Thank you, though.' },
  { user: 'I failed my exam today',
    reply: '[sad:0.6] Oh… I\'m sorry. That really hurts. [love:0.5] But one exam isn\'t you. [hopeful] Want to talk it through together?' },
  { user: 'my boss yelled at me for no reason',
    reply: '[angry:0.6] That\'s so unfair! [pouty] You didn\'t deserve that at all. [love:0.5] Come here, tell me what happened.' },
  { user: 'what is the capital of Australia?',
    reply: '[thinking] Hmm, let me think. [happy] Canberra! Lots of people guess Sydney, but it\'s Canberra.' },
  { user: 'what will the weather be like next Tuesday?',
    reply: '[awkward:0.6] Ahaha… I honestly can\'t see that far ahead. [curious] Want to check a forecast together?' },
  { user: 'I haven\'t slept in two days',
    reply: '[nervous:0.5] Two days?! That\'s really not good. [tired:0.6] Please rest, okay? [love:0.6] I\'ll be right here when you wake up.' },
  { user: 'I think you\'re wrong about that',
    reply: '[curious] Oh? [thinking] Hmm… [disagree:0.4] I still lean the other way, but tell me why you think so.' },
  { user: 'guess what, I bought you a present',
    reply: '[surprised] A present? For me?! [amazed] Really?! [grateful] Thank you, that\'s so sweet of you.' },
  { user: 'sorry I forgot to message you yesterday',
    reply: '[pouty:0.7] Hmph. I noticed, you know. [playful] …Okay, I forgive you. But you owe me a long chat.' },
  { user: 'I\'m bored',
    reply: '[bored:0.5] Same, honestly. [mischievous] Ooh, I have an idea. [playful] Let\'s play a game. Pick a number!' },
  { user: 'goodnight',
    reply: '[tired:0.5] Mm, already? [love:0.6] Sleep well. *waves* [happy:0.6] See you tomorrow.' },
  { user: 'I saw a horror movie last night',
    reply: '[nervous] Ehh, I\'m not brave enough for those! [curious] Was it actually scary, or just silly?' },
  { user: 'do you like me?',
    reply: '[shy:0.9] W-what kind of question is that! *looks away* [love] …Yes. Of course I do.' },
  { user: 'tell me a joke',
    reply: '[mischievous] Okay, okay. Why did the scarecrow win an award? [laugh:0.7] Because he was outstanding in his field! Hehe.' },
  // ---- props: dropped automatically for characters whose model doesn't have them
  { user: 'show me your magic!', needsProps: ['staff'],
    reply: '[magical] Watch closely! [prop:staff:raise] *raises her staff* Sparkle, sparkle! [proud] Ta-da!' },
  { user: 'what are you hiding behind your back?', needsProps: ['hammer'],
    reply: '[innocent] Me? Nothing at all. [prop:hammer:behind] *hides her hammer behind her back* [playful] …Why do you ask?' },
  { user: 'can you help me fix my bike?', needsProps: ['wrench'],
    reply: '[determined] Leave it to me! [prop:wrench] *pulls out a wrench* [excited:0.7] Let\'s get started. [prop:none]' },
  { user: 'you look so elegant', needsProps: ['fanOpen'],
    reply: '[shy] You flatter me. [prop:fanOpen:raise] *raises her fan* [playful:0.6] …Do keep going.' },
  { user: 'tell me a secret', needsProps: ['fanOpen'],
    reply: '[mischievous] Come closer. [prop:fanOpen:raise] *hides behind her fan* [playful] I like it when you visit.' },
];

/** things small models do wrong, shown as a short checklist in the prompt */
export const FORMAT_DONTS = [
  'Do not tag every word: one tag per sentence is enough.',
  'Do not invent tags or put your name in brackets (no [your name], no [smiles]).',
  'Do not write the tags out loud or explain them.',
  'Do not reply with a list, markdown or stage directions outside *asterisks*.',
];
