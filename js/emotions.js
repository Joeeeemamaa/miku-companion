// =====================================================================
//  EMOTION MAP  —  "how does she act out a feeling?" (shared by every character)
// =====================================================================
//  This is the file you tweak. Every emotion is a recipe made of:
//
//   face     – facial sliders (blended on top of neutral, scaled by intensity)
//                eyeOpen  0 (shut) … 1 (normal) … 1.5 (wide)
//                browY   -1 (lowered) … 1 (raised)
//                browForm-1 (angry/furrowed) … 1 (soft/worried)
//                mouthForm -1 (frown) … 1 (smile)
//                mouthOpen 0 … 1 (resting mouth opening when not talking)
//                cheek 0…1 (puffed cheeks), pressLip -1…1, mouthX -1…1 (lopsided),
//                funnel 0…1 ("o" mouth), shrug 0…1 (pouty lip)
//   head     – resting head angle bias in degrees  {x: turn, y: up/down, z: tilt}
//   gaze     – resting eye direction bias {x, y} in -1…1
//   toggles  – model overlays: blush, sideBlush, tears, crying, gloom, sweat,
//              squeeze (><), deadEyes, fang, wideMouth, star
//   pose     – arms: none | clasp | chest | cheeks | behindBack | openArms (only if the rig has it)
//   prop     – optional prop she holds while feeling this: { name, mode }
//              (see PROPS / PROP_MODES below; an explicit prop from chat wins)
//   gesture  – one-shot body movement played when the emotion starts
//              (see GESTURES below)
//   idle     – how she moves while holding the feeling:
//              sway (amount of head drift), tempo (speed of breathing/drift),
//              blink (blink frequency), fidget (how restless her eyes are),
//              bob (constant gentle up/down bounce, px)
//   talk     – speaking style: speed (chars/sec multiplier), mouth (open amount)
// =====================================================================

// ---------------------------------------------------------------------
//  RIG TABLES — filled by applyRig(rig). They are live objects, so every
//  importer always sees the active character's model. Parameter ids, arm
//  poses, props and outfits belong to the model: see characters/*/*/rig.js
// ---------------------------------------------------------------------
import { TAGS, TAG_BY_ID, resolveLook } from './tags.js';

export const POSES = {};
export const POSE_PARAMS = [];
export const TOGGLES = {};          // overlay name -> ['ParamId' | 'ParamId=0.5']
export const PROPS = {};
export const PROP_PARAMS = [];
export const PROP_MODES = {};
export const MOUTH_OVERLAYS = [];   // overlays that replace the mouth, faded out while she talks
export const RIG = { current: null, version: 0 };

export const NEUTRAL_FACE = {
  eyeOpen: 1, browY: 0, browForm: 0, mouthForm: 0.15, mouthOpen: 0,
  cheek: 0, pressLip: 0, mouthX: 0, funnel: 0, shrug: 0, ear: 0,
};

export const EMOTIONS = {
  neutral: {
    label: 'Neutral', color: '#9aa7b8',
    face: { mouthForm: 0.2 },
    idle: { sway: 1, tempo: 1, blink: 1, fidget: 1 },
  },
  happy: {
    label: 'Happy', color: '#ffb84d',
    face: { mouthForm: 1, browY: 0.4, browForm: 0.5, eyeOpen: 0.95 },
    head: { z: 4, y: 2 }, toggles: ['sideBlush'], gesture: 'bounce',
    idle: { sway: 1.3, tempo: 1.2, blink: 1, fidget: 1, bob: 1.5 },
    talk: { speed: 1.1, mouth: 1 },
  },
  excited: {
    label: 'Excited', color: '#ff7a3d',
    face: { mouthForm: 1, browY: 1, eyeOpen: 1.3, mouthOpen: 0.4 },
    head: { y: 6 }, toggles: ['star', 'sideBlush', 'wideMouth'], pose: 'clasp', gesture: 'hop',
    idle: { sway: 1.6, tempo: 1.6, blink: 0.7, fidget: 1.5, bob: 3 },
    talk: { speed: 1.3, mouth: 1.15 },
  },
  laugh: {
    label: 'Laugh', color: '#ffd23d',
    face: { mouthForm: 1, browY: 0.5, browForm: 0.6, eyeOpen: 0.6, mouthOpen: 0.6 },
    head: { y: 5, z: -5 }, toggles: ['wideMouth', 'sideBlush', 'squeeze'], gesture: 'giggle',
    idle: { sway: 1.5, tempo: 1.5, blink: 0.5, fidget: 0.7, bob: 2 },
    talk: { speed: 1.2, mouth: 1.1 },
  },
  playful: {
    label: 'Playful / smug', color: '#c86bff',
    face: { mouthForm: 0.9, browY: 0.2, browForm: -0.3, eyeOpen: 0.75, mouthX: 0.4 },
    head: { z: 9, x: -6 }, gaze: { x: 0.2 }, toggles: ['fang'], gesture: 'wiggle',
    idle: { sway: 1.3, tempo: 1.1, blink: 0.9, fidget: 0.8 },
    talk: { speed: 1.05, mouth: 0.95 },
  },
  love: {
    label: 'Affection', color: '#ff6fae',
    face: { mouthForm: 1, browForm: 1, browY: 0.2, eyeOpen: 0.7 },
    head: { z: 10, y: -2 }, toggles: ['blush'], pose: 'chest', gesture: 'leanIn',
    idle: { sway: 0.9, tempo: 0.8, blink: 0.9, fidget: 0.5 },
    talk: { speed: 0.9, mouth: 0.85 },
  },
  shy: {
    label: 'Shy', color: '#ff9ac1',
    face: { mouthForm: 0.5, browForm: 1, browY: 0.3, eyeOpen: 0.75, pressLip: 0.4 },
    head: { y: -10, x: -8, z: 6 }, gaze: { x: -0.5, y: -0.6 }, toggles: ['blush'], pose: 'clasp', gesture: 'lookAway',
    idle: { sway: 0.7, tempo: 0.9, blink: 1.3, fidget: 1.6 },
    talk: { speed: 0.85, mouth: 0.7 },
  },
  flustered: {
    label: 'Flustered', color: '#ff4f8b',
    face: { mouthForm: 0.4, browForm: 1, browY: 0.6, mouthOpen: 0.3 },
    head: { y: -6, z: -6 }, toggles: ['blush', 'squeeze', 'sweat'], pose: 'cheeks', gesture: 'shiver',
    idle: { sway: 1.4, tempo: 1.8, blink: 1, fidget: 2, bob: 1 },
    talk: { speed: 1.35, mouth: 0.9 },
  },
  surprised: {
    label: 'Surprised', color: '#4dd8ff',
    face: { eyeOpen: 1.45, browY: 1, browForm: 0.3, mouthOpen: 0.55, funnel: 0.8, mouthForm: 0 },
    head: { y: 8 }, gesture: 'recoil',
    idle: { sway: 0.5, tempo: 1.3, blink: 0.3, fidget: 0.6 },
    talk: { speed: 1.15, mouth: 1.1 },
  },
  amazed: {
    label: 'Amazed / starstruck', color: '#5cf2c4',
    face: { eyeOpen: 1.35, browY: 0.9, mouthForm: 0.8, mouthOpen: 0.4 },
    head: { y: 7, z: 4 }, toggles: ['star', 'sideBlush'], pose: 'clasp', gesture: 'hop',
    idle: { sway: 1.2, tempo: 1.3, blink: 0.5, fidget: 0.6, bob: 1.5 },
    talk: { speed: 1.15, mouth: 1 },
  },
  curious: {
    label: 'Curious', color: '#6fb4ff',
    face: { eyeOpen: 1.15, browY: 0.6, browForm: 0.2, mouthForm: 0.3 },
    head: { z: 12, x: 5 }, gesture: 'tilt',
    idle: { sway: 1, tempo: 1, blink: 0.9, fidget: 1.2 },
  },
  confused: {
    label: 'Confused', color: '#8c9cff',
    face: { browY: 0.3, browForm: -0.4, mouthForm: -0.1, mouthX: -0.7, eyeOpen: 0.95 },
    head: { z: -14, x: -4 }, toggles: ['sweat'], gesture: 'tilt',
    idle: { sway: 0.9, tempo: 0.9, blink: 1.2, fidget: 1.4 },
    talk: { speed: 0.9 },
  },
  thinking: {
    label: 'Thinking', color: '#7aa0c4',
    face: { browY: 0.2, browForm: -0.2, mouthForm: 0, pressLip: 0.7, mouthX: 0.4, eyeOpen: 0.9 },
    head: { x: 10, y: 6, z: 5 }, gaze: { x: 0.7, y: 0.8 }, gesture: 'ponder',
    idle: { sway: 0.6, tempo: 0.7, blink: 0.7, fidget: 0.4 },
    talk: { speed: 0.85, mouth: 0.8 },
  },
  sad: {
    label: 'Sad', color: '#5d7bd6',
    face: { mouthForm: -0.8, browForm: 1, browY: -0.4, eyeOpen: 0.65 },
    head: { y: -12, z: -4 }, gaze: { y: -0.6 }, toggles: ['tears'], gesture: 'droop',
    idle: { sway: 0.5, tempo: 0.65, blink: 1.2, fidget: 0.4 },
    talk: { speed: 0.75, mouth: 0.7 },
  },
  crying: {
    label: 'Crying', color: '#3f63c9',
    face: { mouthForm: -1, browForm: 1, browY: -0.2, mouthOpen: 0.35 },
    head: { y: -14 }, toggles: ['crying', 'blush'], pose: 'cheeks', gesture: 'sob',
    idle: { sway: 0.8, tempo: 1.4, blink: 1, fidget: 0.3, bob: 1 },
    talk: { speed: 0.8, mouth: 0.8 },
  },
  angry: {
    label: 'Angry', color: '#ff4040',
    face: { browForm: -1, browY: -0.8, mouthForm: -1, eyeOpen: 0.85, pressLip: 0.3 },
    head: { y: -6 }, toggles: ['gloom', 'fang'], gesture: 'stomp',
    idle: { sway: 0.6, tempo: 1.4, blink: 0.6, fidget: 0.5 },
    talk: { speed: 1.2, mouth: 1.1 },
  },
  pouty: {
    label: 'Pouty / annoyed', color: '#ff7f6b',
    face: { browForm: -0.7, browY: -0.4, mouthForm: -0.5, cheek: 1, shrug: 0.8, eyeOpen: 0.8 },
    head: { x: -14, y: 3, z: -5 }, gaze: { x: 0.7 }, toggles: ['sideBlush'], gesture: 'huff',
    idle: { sway: 0.6, tempo: 1, blink: 0.8, fidget: 0.6 },
    talk: { speed: 1.05, mouth: 0.8 },
  },
  nervous: {
    label: 'Nervous / scared', color: '#a3b14a',
    face: { browForm: 1, browY: 0.7, mouthForm: -0.3, eyeOpen: 1.2, pressLip: 0.5 },
    head: { y: -4 }, toggles: ['sweat'], pose: 'clasp', gesture: 'shiver',
    idle: { sway: 0.8, tempo: 1.7, blink: 1.6, fidget: 2.2 },
    talk: { speed: 1.25, mouth: 0.75 },
  },
  awkward: {
    label: 'Awkward', color: '#c9b458',
    face: { mouthForm: 0.5, browForm: 1, browY: 0.4, mouthX: 0.6, eyeOpen: 0.9 },
    head: { z: 7, x: 6 }, gaze: { x: -0.6 }, toggles: ['sweat'], gesture: 'lookAway',
    idle: { sway: 0.9, tempo: 1.1, blink: 1.3, fidget: 1.5 },
  },
  tired: {
    label: 'Tired / sleepy', color: '#8a7fa8',
    face: { eyeOpen: 0.35, browForm: 0.6, browY: -0.3, mouthForm: 0 },
    head: { y: -10, z: 9 }, gesture: 'sigh',
    idle: { sway: 1.2, tempo: 0.5, blink: 0.6, fidget: 0.2 },
    talk: { speed: 0.7, mouth: 0.6 },
  },
  bored: {
    label: 'Bored', color: '#7e8794',
    face: { eyeOpen: 0.6, mouthForm: -0.2, browY: -0.3, cheek: 0.4 },
    head: { x: 12, z: 8 }, gaze: { x: 0.8, y: 0.3 }, gesture: 'sigh',
    idle: { sway: 1.1, tempo: 0.6, blink: 1, fidget: 0.3 },
  },
  deadpan: {
    label: 'Deadpan / unimpressed', color: '#5c6470',
    face: { eyeOpen: 0.6, mouthForm: -0.3, browY: -0.2, pressLip: 0.5 },
    toggles: ['deadEyes'],
    idle: { sway: 0.2, tempo: 0.8, blink: 0.5, fidget: 0.1 },
    talk: { speed: 0.9, mouth: 0.6 },
  },
  proud: {
    label: 'Proud / determined', color: '#ffa31a',
    face: { mouthForm: 0.8, browForm: -0.4, browY: 0.3, eyeOpen: 0.9 },
    head: { y: 10, z: -3 }, toggles: ['fang'], pose: 'chest', gesture: 'nod',
    idle: { sway: 0.8, tempo: 1.1, blink: 0.8, fidget: 0.5 },
    talk: { speed: 1.05, mouth: 1 },
  },
  apologetic: {
    label: 'Apologetic', color: '#9b8ad6',
    face: { mouthForm: -0.2, browForm: 1, browY: 0.3, eyeOpen: 0.8 },
    head: { y: -10, z: 5 }, gaze: { y: -0.3 }, toggles: ['sweat'], pose: 'chest', gesture: 'bow',
    idle: { sway: 0.6, tempo: 0.9, blink: 1.2, fidget: 0.8 },
    talk: { speed: 0.9, mouth: 0.8 },
  },
  grateful: {
    label: 'Grateful', color: '#f7a8c8',
    face: { mouthForm: 1, browForm: 1, eyeOpen: 0.5 },
    head: { y: -4, z: 7 }, toggles: ['blush'], pose: 'chest', gesture: 'bow',
    idle: { sway: 0.9, tempo: 0.9, blink: 0.9, fidget: 0.5 },
  },
  greeting: {
    label: 'Greeting', color: '#57d68d',
    face: { mouthForm: 1, browY: 0.7, eyeOpen: 1.1, mouthOpen: 0.2 },
    head: { z: 8, y: 4 }, toggles: ['sideBlush'], gesture: 'bounce',
    idle: { sway: 1.2, tempo: 1.2, blink: 1, fidget: 0.8, bob: 1 },
  },
  agree: {
    label: 'Agree (yes)', color: '#5fc96b',
    face: { mouthForm: 0.8, browY: 0.3 },
    gesture: 'doubleNod',
    idle: { sway: 1, tempo: 1.1, blink: 1, fidget: 0.8 },
  },
  disagree: {
    label: 'Disagree (no)', color: '#d86a5a',
    face: { mouthForm: -0.3, browForm: -0.3, browY: -0.2 },
    gesture: 'shake',
    idle: { sway: 0.8, tempo: 1, blink: 1, fidget: 0.8 },
  },
  // ---- extra feelings that use the rest of the model ----
  possessive: {
    label: 'Possessive', color: '#b0164f',
    face: { mouthForm: 1, eyeOpen: 1.25, browForm: 0.4, browY: 0.2 },
    head: { z: 18, y: -4 }, toggles: ['blush', 'deadEyes', 'gloom'], pose: 'cheeks', gesture: 'creep',
    prop: { name: 'random', mode: 'behind', paint: true },
    idle: { sway: 0.5, tempo: 0.6, blink: 0.25, fidget: 0.1 },
    talk: { speed: 0.8, mouth: 0.8 },
  },
  magical: {
    label: 'Magical', color: '#ff8de0',
    face: { mouthForm: 1, browY: 0.8, eyeOpen: 1.2, mouthOpen: 0.3 },
    head: { y: 8, z: -6 }, toggles: ['star', 'sideBlush'], gesture: 'cast',
    prop: { name: 'staff', mode: 'raise' },
    idle: { sway: 1.2, tempo: 1.3, blink: 0.6, fidget: 0.6, bob: 2 },
    talk: { speed: 1.1, mouth: 1 },
  },
  determined: {
    label: 'Determined', color: '#ff6a1a',
    face: { mouthForm: 0.3, browForm: -0.8, browY: -0.3, eyeOpen: 1, pressLip: 0.5 },
    head: { y: -2 }, toggles: ['fang'], gesture: 'nod',
    prop: { name: 'staff', mode: 'grip' },
    idle: { sway: 0.5, tempo: 1.2, blink: 0.6, fidget: 0.3 },
    talk: { speed: 1.05, mouth: 1.05 },
  },
  innocent: {
    label: 'Innocent', color: '#ffc6dd',
    face: { mouthForm: 0.8, browForm: 0.8, browY: 0.5, eyeOpen: 1.15 },
    head: { z: 12, y: 3 }, pose: 'behindBack', gesture: 'tilt',
    idle: { sway: 1.1, tempo: 1, blink: 1.1, fidget: 0.6, bob: 0.8 },
    talk: { speed: 1, mouth: 0.85 },
  },
  mischievous: {
    label: 'Mischievous', color: '#9f45ff',
    face: { mouthForm: 1, browForm: -0.5, eyeOpen: 0.7, mouthX: 0.6 },
    head: { z: -10, x: 8, y: -3 }, gaze: { x: -0.3 }, toggles: ['fang'], gesture: 'wiggle',
    prop: { name: 'random', mode: 'behind' },
    idle: { sway: 1, tempo: 1, blink: 0.8, fidget: 1.1 },
  },
  shocked: {
    label: 'Shocked', color: '#3a4a7a',
    face: { eyeOpen: 1.5, browY: 1, browForm: 1, mouthOpen: 0.7, mouthForm: -0.6 },
    head: { y: 6 }, toggles: ['gloom', 'sweat'], gesture: 'recoil',
    idle: { sway: 0.2, tempo: 1.6, blink: 0.1, fidget: 0.2 },
    talk: { speed: 1.2, mouth: 1.1 },
  },
  disgusted: {
    label: 'Disgusted', color: '#7c9a3a',
    face: { mouthForm: -1, browForm: -0.8, browY: -0.5, eyeOpen: 0.65, mouthX: -0.6, shrug: 0.5 },
    head: { x: -12, y: 4, z: -6 }, gaze: { x: 0.5 }, toggles: ['gloom'], gesture: 'flinch',
    idle: { sway: 0.5, tempo: 0.9, blink: 0.8, fidget: 0.4 },
  },
  relieved: {
    label: 'Relieved', color: '#7dd3a8',
    face: { mouthForm: 0.8, browForm: 1, eyeOpen: 0.55 },
    head: { y: -4, z: 5 }, toggles: ['sweat'], pose: 'chest', gesture: 'sigh',
    idle: { sway: 0.9, tempo: 0.8, blink: 1, fidget: 0.4 },
  },
  hopeful: {
    label: 'Hopeful', color: '#ffd98a',
    face: { mouthForm: 0.6, browForm: 1, browY: 0.6, eyeOpen: 1.2 },
    head: { y: 7, z: 6 }, gaze: { y: 0.4 }, toggles: ['star'], pose: 'clasp', gesture: 'leanIn',
    idle: { sway: 0.9, tempo: 1, blink: 0.8, fidget: 0.5 },
  },
  jealous: {
    label: 'Jealous', color: '#5aa35a',
    face: { mouthForm: -0.6, browForm: -0.6, browY: -0.3, eyeOpen: 0.7, cheek: 0.7, shrug: 0.6 },
    head: { x: 10, y: -4, z: 6 }, gaze: { x: -0.8 }, toggles: ['gloom', 'sideBlush'], pose: 'clasp', gesture: 'huff',
    idle: { sway: 0.6, tempo: 0.9, blink: 0.7, fidget: 0.8 },
  },
  lonely: {
    label: 'Lonely', color: '#6a7fb8',
    face: { mouthForm: -0.4, browForm: 1, eyeOpen: 0.6 },
    head: { y: -12, x: 8, z: 8 }, gaze: { x: 0.5, y: -0.6 }, toggles: ['tears'], pose: 'clasp', gesture: 'droop',
    idle: { sway: 0.5, tempo: 0.6, blink: 1.1, fidget: 0.3 },
    talk: { speed: 0.75, mouth: 0.65 },
  },
  panicked: {
    label: 'Panicked', color: '#e8c22a',
    face: { eyeOpen: 1.4, browForm: 1, browY: 1, mouthOpen: 0.6, mouthForm: -0.4 },
    head: { y: 3 }, toggles: ['sweat', 'squeeze', 'sideBlush'], pose: 'cheeks', gesture: 'panic',
    idle: { sway: 1.8, tempo: 2.2, blink: 1.5, fidget: 2.5, bob: 2 },
    talk: { speed: 1.5, mouth: 1 },
  },
  // not picked from text — used by the idle system when you leave her alone
  asleep: {
    label: 'Asleep', color: '#4b4f7a', hidden: true,
    face: { eyeOpen: 0, mouthForm: 0.2, browForm: 0.5, mouthOpen: 0.1 },
    head: { y: -16, z: 12, x: 4 }, pose: 'clasp',
    idle: { sway: 0.7, tempo: 0.4, blink: 0, fidget: 0, bob: 1.5 },
  },
};

// ---------------------------------------------------------------------
//  GESTURES — one-shot movements. Keys are [time 0..1, channels].
//  Channels: ax/ay/az = head angles (deg), bx/bz = body angles,
//            y = vertical px offset (negative = up), x = horizontal px,
//            r = whole-body rotation (deg), s = scale delta (0.02 = +2%),
//            eye = eye-open offset, mouth = mouth-open offset, cheek, breath
//  osc: true marks back-and-forth gestures (shiver, panic, sob…): they are not retriggered while a recent one is still settling,
//  because restarting them every sentence reads as vibrating.
//  Missing channels at a key count as 0. Values are added on top of
//  everything else, so gestures layer over any emotion.
// ---------------------------------------------------------------------
export const GESTURES = {
  nod:       { dur: 0.7, keys: [[0, {}], [0.3, { ay: -14 }], [0.6, { ay: 4 }], [1, {}]] },
  doubleNod: { dur: 1.0, keys: [[0, {}], [0.2, { ay: -13 }], [0.4, { ay: 3 }], [0.6, { ay: -11 }], [0.8, { ay: 2 }], [1, {}]] },
  shake:     { dur: 1.1, keys: [[0, {}], [0.15, { ax: -16 }], [0.38, { ax: 15 }], [0.6, { ax: -12 }], [0.8, { ax: 7 }], [1, {}]] },
  tilt:      { dur: 0.8, keys: [[0, {}], [0.45, { az: 8, y: -2 }], [1, {}]] },
  bounce:    { dur: 0.9, keys: [[0, {}], [0.2, { y: -14, s: 0.008 }], [0.4, { y: 2, s: -0.004 }], [0.6, { y: -9 }], [0.8, { y: 1 }], [1, {}]] },
  hop:       { dur: 0.75, keys: [[0, {}], [0.12, { y: 6, s: -0.01 }], [0.4, { y: -32, s: 0.012, ay: 8 }], [0.75, { y: 4, s: -0.006 }], [1, {}]] },
  giggle:    { osc: true, dur: 1.4, keys: [[0, {}], [0.1, { az: 5, y: -4 }], [0.22, { az: -4, y: 1 }], [0.34, { az: 5, y: -4 }], [0.46, { az: -4, y: 1 }], [0.58, { az: 4, y: -3 }], [0.7, { az: -3 }], [1, {}]] },
  wiggle:    { osc: true, dur: 1.2, keys: [[0, {}], [0.2, { az: 10, r: 1.2, x: 4 }], [0.45, { az: -9, r: -1.2, x: -4 }], [0.7, { az: 6, r: 0.6, x: 2 }], [1, {}]] },
  leanIn:    { dur: 1.6, keys: [[0, {}], [0.35, { s: 0.035, ay: -6, y: 6 }], [0.7, { s: 0.03, ay: -4, y: 5 }], [1, {}]] },
  lookAway:  { dur: 1.6, keys: [[0, {}], [0.25, { ax: -18, az: 5 }], [0.7, { ax: -16, az: 4 }], [1, {}]] },
  shiver:    { osc: true, dur: 1.1, keys: [[0, {}], [0.2, { x: 0.5 }], [0.4, { x: -0.5 }], [0.6, { x: 0.4 }], [0.8, { x: -0.2 }], [1, {}]] },
  recoil:    { dur: 0.9, keys: [[0, {}], [0.12, { ay: 14, y: -12, s: 0.015, eye: 0.3 }], [0.5, { ay: 6, y: -2 }], [1, {}]] },
  ponder:    { dur: 1.8, keys: [[0, {}], [0.3, { az: 6, ax: 6 }], [0.6, { az: 3, ax: 9 }], [1, {}]] },
  droop:     { dur: 1.6, keys: [[0, {}], [0.5, { ay: -8, y: 5, breath: 0.5 }], [1, {}]] },
  sob:       { osc: true, dur: 1.5, keys: [[0, {}], [0.15, { y: -3, ay: 3 }], [0.3, { y: 2, ay: -4 }], [0.45, { y: -3, ay: 3 }], [0.6, { y: 2, ay: -4 }], [1, {}]] },
  stomp:     { dur: 0.8, keys: [[0, {}], [0.2, { y: -10 }], [0.35, { y: 5, s: -0.008, ay: -6 }], [0.55, { y: -4 }], [0.7, { y: 3 }], [1, {}]] },
  huff:      { dur: 1.0, keys: [[0, {}], [0.25, { ax: -10, ay: 6, cheek: 0.6 }], [0.6, { ax: -6, cheek: 0.4 }], [1, {}]] },
  sigh:      { dur: 2.0, keys: [[0, {}], [0.3, { breath: 1, ay: 5, y: -2 }], [0.65, { ay: -9, y: 4, eye: -0.3 }], [1, {}]] },
  bow:       { dur: 1.4, keys: [[0, {}], [0.35, { ay: -22, y: 10, s: -0.01 }], [0.65, { ay: -20, y: 9 }], [1, {}]] },
  flinch:    { dur: 0.6, keys: [[0, {}], [0.15, { ay: -10, y: 6, s: -0.02, eye: -0.6 }], [1, {}]] },
  // used by the idle system for little "alive" moments
  glance:    { dur: 1.8, keys: [[0, {}], [0.2, { ax: 14 }], [0.75, { ax: 12 }], [1, {}]] },
  stretch:   { dur: 2.4, keys: [[0, {}], [0.35, { y: -6, ay: 10, s: 0.008, breath: 1, eye: -0.5 }], [0.6, { y: -6, ay: 10, eye: -0.5 }], [1, {}]] },
  creep:     { dur: 2.2, keys: [[0, {}], [0.5, { az: 10, ay: -4, s: 0.02 }], [0.8, { az: 12, ay: -5, s: 0.025 }], [1, {}]] },
  cast:      { dur: 1.2, keys: [[0, {}], [0.15, { y: 6, s: -0.01 }], [0.4, { y: -26, s: 0.02, ay: 10 }], [0.7, { y: -6, ay: 6 }], [1, {}]] },
  panic:     { osc: true, dur: 1.4, keys: [[0, {}], [0.2, { x: -1.2, ax: -3 }], [0.45, { x: 1.2, ax: 3 }], [0.7, { x: -0.8, ax: -2 }], [0.88, { x: 0.4, ax: 1 }], [1, {}]] },
  // prop moves
  present:   { dur: 0.9, keys: [[0, {}], [0.3, { y: -10, s: 0.02, ay: 6, az: -5 }], [0.6, { y: -2, s: 0.01 }], [1, {}]] },
  swing:     { dur: 1.0, keys: [[0, {}], [0.25, { r: -3, x: -8, ax: -12, az: -8 }], [0.45, { r: 4, x: 10, ax: 14, az: 8, y: 4 }], [0.7, { r: 1, x: 3, ax: 4 }], [1, {}]] },
  peek:      { dur: 1.6, keys: [[0, {}], [0.3, { x: 6, az: 14, ax: 8, r: 1.5 }], [0.7, { x: 6, az: 14, ax: 8, r: 1.5 }], [1, {}]] },
  headPat:   { dur: 1.2, keys: [[0, {}], [0.2, { ay: -8, y: 3, eye: -0.7 }], [0.4, { ay: -5, az: 3, eye: -0.7 }], [0.6, { ay: -8, az: -3, eye: -0.7 }], [1, {}]] },
};

// What the idle system can do on its own when nothing is happening.
export const IDLE_FIDGETS = ['glance', 'tilt', 'stretch', 'nod'];

// ---------------------------------------------------------------------
//  applyRig — switch the active model's tables and per-model emotion tweaks
//  rig.emotions: { name: { ...fields } }  merged over the shared recipe;
//  a field set to null is removed, an emotion set to null is removed.
// ---------------------------------------------------------------------
const BASE_EMOTIONS = structuredClone(EMOTIONS);
const fill = (obj, src) => { for (const k of Object.keys(obj)) delete obj[k]; Object.assign(obj, src || {}); };

export function applyRig(rig) {
  fill(POSES, rig.poses); fill(TOGGLES, rig.toggles); fill(PROPS, rig.props); fill(PROP_MODES, rig.propModes);
  POSE_PARAMS.splice(0, POSE_PARAMS.length, ...(rig.poseParams || []));
  PROP_PARAMS.splice(0, PROP_PARAMS.length, ...(rig.propParams || []));
  MOUTH_OVERLAYS.splice(0, MOUTH_OVERLAYS.length, ...(rig.mouthOverlays || []));

  fill(EMOTIONS, structuredClone(BASE_EMOTIONS));
  for (const [name, o] of Object.entries(rig.emotions || {})) {
    if (o === null) { delete EMOTIONS[name]; continue; }
    // `like: 'angry'` = "when she feels this, use her angry look" (any other keys then tweak it)
    const base = o.like && EMOTIONS[o.like] ? structuredClone(EMOTIONS[o.like]) : null;
    const e = base ? { ...base, label: TAG_BY_ID[name]?.label || name, color: TAG_BY_ID[name]?.color || base.color } : EMOTIONS[name] || { label: name, color: '#9aa7b8' };
    for (const [k, v] of Object.entries(o)) {
      if (k === 'like') continue;
      if (v === null) delete e[k];
      else e[k] = (k === 'face' || k === 'idle' || k === 'talk') && e[k] ? { ...e[k], ...v } : v;
    }
    EMOTIONS[name] = e;
  }
  // the tag list is fixed: a tag this character has no look for borrows the nearest one (see tags.js),
  // unless her rig dropped it on purpose (null): then she simply never uses it
  const dropped = new Set(Object.entries(rig.emotions || {}).filter(([, o]) => o === null).map(([n]) => n));
  for (const t of TAGS) {
    if (EMOTIONS[t.id] || dropped.has(t.id)) continue;
    const from = resolveLook(t.id, (id) => !!EMOTIONS[id] && !dropped.has(id));
    if (!from) continue;
    EMOTIONS[t.id] = { ...structuredClone(EMOTIONS[from]), label: t.label, color: t.color, hidden: t.hidden };
  }
  // drop anything this model can't draw
  const hasRandom = Object.keys(PROPS).some((k) => !k.startsWith('staff'));
  for (const e of Object.values(EMOTIONS)) {
    if (e.pose && !POSES[e.pose]) delete e.pose;
    if (e.toggles) e.toggles = e.toggles.filter((t) => TOGGLES[t]);
    const p = e.prop;
    if (p && !((p.name === 'random' ? hasRandom : PROPS[p.name]) && PROP_MODES[p.mode])) delete e.prop;
  }
  RIG.current = rig;
  RIG.version++;
}
