// =====================================================================
//  MIKU ACTOR — makes the Live2D model feel alive
//  Layers (bottom → top):
//    idle life  : breathing, blinking, eye darts, slow head drift, fidgets,
//                 getting bored / sleepy when left alone
//    emotion    : face sliders, head bias, overlays, arm pose (smoothly blended)
//    gestures   : one-shot nods, hops, bows… (additive)
//    speech     : text-driven lip sync (or browser TTS)
//    attention  : eyes/head follow your cursor, react to clicks / head pats
// =====================================================================
import { EMOTIONS, GESTURES, POSES, POSE_PARAMS, TOGGLES, MOUTH_OVERLAYS, NEUTRAL_FACE, IDLE_FIDGETS, PROPS, PROP_PARAMS, PROP_MODES, RIG } from './emotions.js';

// standard Cubism ids; a rig adds / overrides the rest (rig.faceParams)
const BASE_FACE_PARAMS = {
  browY: ['ParamBrowLY', 'ParamBrowRY'],
  browForm: ['ParamBrowLForm', 'ParamBrowRForm'],
  mouthForm: ['ParamMouthForm'],
};
/** a toggle entry is 'ParamId' (on = 1) or 'ParamId=0.5' */
const parseToggle = (entry) => { const [id, v] = entry.split('='); return [id, v === undefined ? 1 : parseFloat(v)]; };
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const approach = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const smooth = (t) => t * t * (3 - 2 * t);

export const DEFAULT_SETTINGS = {
  hideWatermark: true,
  outfit: '',              // key of rig.outfits ('' = the rig's first)
  followCursor: true,
  boredAfter: 60,          // seconds of no interaction → bored
  sleepyAfter: 180,        //                           → tired
  asleepAfter: 300,        //                           → falls asleep
  emotionHold: 5,          // seconds an emotion lingers after she finishes talking
  talkSpeed: 15,           // characters per second for lip sync / captions
  propHold: 20,            // seconds she keeps a prop out after it was last used
  autoProps: true,         // may pull out props on her own (emotions, talking about tools)
};

export class MikuActor {
  constructor(model, settings = {}) {
    this.model = model;
    this.core = model.internalModel?.coreModel;      // none for a picture-pack actor (see imageactor.js)
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.listeners = {};
    this.rig = RIG.current;                      // the model's parameter map (applyRig() must have run)
    this.faceParams = { ...BASE_FACE_PARAMS, ...(this.rig.faceParams || {}) };
    this.toggleParams = [...new Set([
      ...Object.values(TOGGLES).flat().map((e) => parseToggle(e)[0]),
      ...Object.values(this.rig.outfits || {}).flatMap((o) => Object.values(o.swap || {})),
    ])];

    this.idx = {};
    if (this.core) {
      // turn off the plugin's built-in idle so ours is the only one
      const im = model.internalModel;
      im.breath = undefined;
      im.eyeBlink = undefined;
      const ids = this.core._model.parameters.ids;
      for (let i = 0; i < ids.length; i++) this.idx[ids[i]] = i;
      this.values = this.core._model.parameters.values;
    }

    this.t = 0;
    this.emotion = 'neutral';
    this.intensity = 0.6;
    this.mood = 'neutral';            // what she drifts back to
    this.emotionUntil = 0;
    // being touched: `touch` is set by the app while a pointer is down ({tool, zone, fx, fy, gx, gy, speed}),
    // `tc` holds the smoothed effects (pinch spring, stroke lean, head-pat press, tickle squirm)
    this.touch = null;
    this.tc = { px: 0, py: 0, vx: 0, vy: 0, pinch: 0, stroke: 0, press: 0, tickle: 0, lx: 0, ly: 0 };
    this.face = { ...NEUTRAL_FACE };
    this.headBias = { x: 0, y: 0, z: 0 };
    this.gazeBias = { x: 0, y: 0 };
    this.idleCur = { sway: 1, tempo: 1, blink: 1, fidget: 1, bob: 0 };
    this.toggleCur = Object.fromEntries(this.toggleParams.map((p) => [p, 0]));
    this.pose = { cur: 'none', target: 'none', level: 1 };
    this.gestures = [];
    this.prop = null;            // explicit prop { name, mode, paint, until }
    this.phase = Array.from({ length: 8 }, () => Math.random() * 1000);

    this.blink = { state: 'open', t: 0, next: rand(1.5, 4), v: 1, double: false };
    this.gaze = { x: 0, y: 0, tx: 0, ty: 0, next: 1 };
    this.head = { x: 0, y: 0, z: 0 };
    this.body = { x: 0, y: 0, z: 0 };
    this.mouse = { x: 0, y: 0, at: -99 };
    this.lastInteraction = 0;
    this.nextFidget = rand(6, 12);

    this.speech = null;               // active speech job
    this.mouth = 0;
    this.talkAmount = 0;               // 0..1, fades mouth overlays out while talking

    this.base = { x: 0, y: 0, scale: 1 };
    this.unit = 1;
    this.cam = 1;
    this.offset = { x: 0, y: 0, r: 0, s: 0 };

    this._last = performance.now();
    if (this.core) model.internalModel.on('afterMotionUpdate', () => this._frame());
  }

  on(evt, fn) { (this.listeners[evt] ||= []).push(fn); }
  emit(evt, data) { (this.listeners[evt] || []).forEach((f) => f(data)); }

  // ---------------------------------------------------------------- API
  /** Switch feeling. intensity 0..1. opts: {gesture, hold (s), silent} */
  setEmotion(name, intensity = 0.8, opts = {}) {
    const e = EMOTIONS[name] ? name : 'neutral';
    const changed = e !== this.emotion;
    this.emotion = e;
    this.intensity = clamp(intensity, 0.3, 1);
    this.emotionUntil = this.t + (opts.hold ?? this.settings.emotionHold);
    this.emotionFromMood = false;
    const g = opts.noGesture ? null : opts.gesture || ((changed || Math.random() < 0.2) ? EMOTIONS[e].gesture : null);
    if (g) this.playGesture(g, 0.6 + 0.4 * this.intensity);
    this.emit('emotion', { name: e, intensity: this.intensity });
  }

  playGesture(name, scale = 1) {
    const g = GESTURES[name];
    if (!g) return;
    // back-and-forth gestures: let the last one settle instead of restarting it
    if (g.osc && this.gestures.some((x) => x.g === g && this.t - x.t0 < g.dur + 2.5)) return;
    // don't stack the same gesture twice
    this.gestures = this.gestures.filter((x) => x.g !== g);
    this.gestures.push({ g, name, t0: this.t, scale });
  }

  /** Mark that the user did something (resets boredom / wakes her). */
  poke() {
    const wasAsleep = this.mood === 'asleep' || this.emotion === 'asleep';
    this.lastInteraction = this.t;
    if (this.mood !== 'neutral') {
      this.mood = 'neutral';
      if (wasAsleep) this.setEmotion('surprised', 0.7, { hold: 1.5 });
      else if (this.emotion === 'bored' || this.emotion === 'tired') this.setEmotion('neutral', 0.6, { hold: 0 });
    }
  }

  /** a push at a face-relative point: her head gives way and springs back */
  nudge(fx, fy, force = 1) { this.tc.vx -= clamp(fx, -1.5, 1.5) * 7 * force; this.tc.vy -= clamp(fy, -1.5, 1.5) * 7 * force; }

  lookAt(nx, ny) { // normalized -1..1 relative to her face
    this.mouse.x = clamp(nx, -1.2, 1.2);
    this.mouse.y = clamp(ny, -1.2, 1.2);
    this.mouse.at = this.t;
  }

  /**
   * Lip-sync a line. Resolves when finished.
   * opts.onProgress(nChars) for captions, opts.tts = {voice, rate, pitch} to speak aloud.
   */
  speak(text, opts = {}) {
    this.stopSpeaking();
    this.poke();
    const talk = { speed: 1, mouth: 1, ...(EMOTIONS[this.emotion].talk || {}) };
    if (opts.tts && 'speechSynthesis' in window) return this._speakTTS(text, talk, opts);
    // build a char timeline
    const cps = this.settings.talkSpeed * talk.speed;
    const steps = [];
    let time = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      let dur = 1 / cps, open = 0;
      if (/[aeiouyáéíóúあいうえおアイウエオ]/i.test(c)) open = rand(0.6, 1);
      else if (/[bmp]/i.test(c)) open = 0;
      else if (/[a-z]/i.test(c)) open = rand(0.15, 0.4);
      else if (/[぀-ヿ一-鿿가-힯]/.test(c)) { open = rand(0.5, 1); dur *= 2.2; }
      else if (/[,;:]/.test(c)) dur = 0.22;
      else if (/[.!?…]/.test(c)) dur = 0.32;
      else if (c === ' ') open = 0.08;
      steps.push({ at: time, open: open * talk.mouth });
      time += dur;
      // a little head bob on emphasis
      if (c === '!') steps[steps.length - 1].bob = true;
    }
    return new Promise((resolve) => {
      this.speech = { kind: 'text', steps, i: 0, t0: this.t, total: time, resolve, onProgress: opts.onProgress, len: text.length };
    });
  }

  _speakTTS(text, talk, opts) {
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text.replace(/[*~]/g, ''));
      const t = opts.tts;
      if (t.voice) u.voice = t.voice;
      u.rate = (t.rate || 1) * Math.min(1.3, Math.max(0.75, talk.speed));
      u.pitch = t.pitch ?? 1.35;
      const job = { kind: 'tts', resolve, onProgress: opts.onProgress, len: text.length, talking: false, mouthAmp: talk.mouth, t0: this.t, total: text.length / 12 + 2 };
      let done = false;
      const finish = () => { if (done) return; done = true; job.onProgress?.(job.len); if (this.speech === job) this.speech = null; resolve(); };
      job.finish = finish;
      u.onstart = () => { job.talking = true; };
      u.onboundary = (ev) => { job.onProgress?.(ev.charIndex + (ev.charLength || 1)); };
      u.onend = finish; u.onerror = finish;
      this.speech = job;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
      setTimeout(finish, (job.total * 2.5) * 1000); // safety net
    });
  }

  stopSpeaking() {
    if (!this.speech) return;
    const s = this.speech;
    this.speech = null;
    if (s.kind === 'tts') { speechSynthesis.cancel(); s.finish?.(); }
    else { s.onProgress?.(s.len); s.resolve(); }
  }

  get isSpeaking() { return !!this.speech; }

  setOutfit(o) { this.settings.outfit = o; }
  /** change clothes with a little magic: she sparkles and fades, swaps at the midpoint, fades back */
  changeOutfit(id) {
    if (!this.rig.outfits?.[id] || id === this.settings.outfit) return;
    this._xf = { t0: this.t, id, swapped: false };
    this.playGesture('cast', 0.9);
  }
  _outfit() { const os = this.rig.outfits; return os ? os[this.settings.outfit] || Object.values(os)[0] : null; }

  /**
   * Give her a prop. name: key of PROPS, 'random', or 'none' to put it away.
   * mode: hold | behind | raise | grip.  opts: { hold (s), paint, silent }
   */
  setProp(name, mode = 'hold', opts = {}) {
    if (!name || name === 'none') { if (this.prop) this.emit('prop', null); this.prop = null; return; }
    if (name === 'random') { const ks = Object.keys(PROPS).filter((k) => !k.startsWith('staff')); name = ks[(Math.random() * ks.length) | 0]; }
    if (!PROPS[name]) return;
    if (!PROP_MODES[mode]) mode = 'hold';
    if (PROP_MODES[mode].only && !PROP_MODES[mode].only.includes(name)) mode = 'hold';
    const changed = !this.prop || this.prop.name !== name || this.prop.mode !== mode;
    this.prop = { name, mode, paint: !!opts.paint, until: this.t + (opts.hold ?? this.settings.propHold) };
    if (changed && !opts.silent) this.playGesture(mode === 'behind' ? 'peek' : mode === 'raise' ? 'cast' : 'present', 0.8);
    this.emit('prop', this.prop);
  }
  /** keep the current prop out a little longer */
  touchProp() { if (this.prop) this.prop.until = Math.max(this.prop.until, this.t + this.settings.propHold); }

  /** what is she holding right now (explicit prop, else the emotion's prop) */
  activeProp() {
    if (this._outfit()?.noProps) return null; // e.g. the school uniform has no prop arms
    if (this.prop) return this.prop;
    const ep = EMOTIONS[this.emotion].prop;
    if (ep && this.settings.autoProps) {
      if (!this._emoProp || this._emoProp.emotion !== this.emotion) {
        let name = ep.name;
        if (name === 'random') { const ks = Object.keys(PROPS).filter((k) => !k.startsWith('staff')); name = ks[(Math.random() * ks.length) | 0]; }
        this._emoProp = { emotion: this.emotion, name, mode: ep.mode, paint: !!ep.paint, until: 0 };
      }
      this._emoProp.until = this.t + this.settings.propHold; // keep it out a while after the mood passes
      // hiding behind it, she lowers it now and then to peek out (the blush shows), then hides again
      const pk = this.rig.propPeek;
      if (pk && ep.mode === 'raise' && this.activeFacePeek(pk)) return null;
      return this._emoProp;
    }
    // the mood changed: she keeps the prop out for a bit instead of dropping it at once
    // (an emotion that explicitly has no prop, e.g. yandere, puts it away)
    if (this._emoProp && ep !== null && this.t < this._emoProp.until && this.settings.autoProps) {
      if (this.speech) this._emoProp.until = Math.max(this._emoProp.until, this.t + 4);
      return this._emoProp;
    }
    return null;
  }

  /** true while she is lowering her hiding prop to peek (rig.propPeek = { every: [min, max] s, for: s }) */
  activeFacePeek(pk) {
    if (this._peekNext === undefined || this._peekEmotion !== this.emotion) { this._peekEmotion = this.emotion; this._peekEnd = 0; this._peekNext = this.t + rand(...pk.every); }
    if (this.t >= this._peekNext) { this._peekEnd = this.t + pk.for; this._peekNext = this._peekEnd + rand(...pk.every); }
    return this.t < this._peekEnd;
  }

  // ---------------------------------------------------------------- layout
  layout(w, h, mode = 'upper', zoom = 1) {
    const m = this.model;
    m.scale.set(1);
    const H = m.height / m.scale.y, W = m.width / m.scale.x;
    m.anchor.set(0.5, 0.5);
    this.size = { W, H };
    this.view = { w, h, mode, zoom };
    this._applyCamera(this.cam ?? 1);
  }
  // camera: eases wider while she holds a prop so you can see it
  _applyCamera(k) {
    if (!this.view) return;
    const { w, h, mode, zoom } = this.view, H = this.size.H, W = this.size.W;
    const L = this.rig.layout || {};
    // hard limit: the widest shot is the whole model (full body, or the whole bust for a bust model) fitted to the view
    const fit = Math.min((h * 0.94) / H, (w * 0.94) / W);
    const upper = (h * (L.upperScale ?? 2.05)) / H;
    this.zoomMin = fit / upper;
    let s;
    if (mode === 'full') { s = fit; this.base.y = h * 0.5; }
    else {
      s = Math.max(fit, upper * zoom * k);
      // keep the top of her head near the top of the screen, but never float above the floor in wide shots;
      // the closer the shot gets to the widest one, the more she is simply centred
      const close = h * 0.04 + (0.5 - (L.top ?? 0.035)) * H * s, floor = h - (0.5 - 0.02) * H * s;
      const t = upper > fit ? Math.min(1, Math.max(0, (s - fit) / (upper - fit))) : 1;   // 0 at the widest shot, 1 at her default framing
      this.base.y = h * 0.5 + (Math.max(close, floor) - h * 0.5) * t;
    }
    this.base.scale = s;
    this.base.x = w / 2 - ((L.centerX ?? 0.5) - 0.5) * W * s;   // centerX: where, across the model, she actually stands
    this.unit = (H * s) / 1400; // gesture px are authored for a ~1400px-tall body
  }

  /** Is a screen point over her head / body? returns 'head' | 'body' | null */
  hitTest(x, y) {
    const m = this.model, s = this.base.scale * (1 + this.offset.s);
    const L = this.rig.layout || {};
    const lx = (x - m.x) / s / this.size.W + 0.5;
    const ly = (y - m.y) / s / this.size.H + 0.5;
    const [x0, x1] = L.hitX || [0.25, 0.75];
    if (lx < x0 || lx > x1 || ly < 0 || ly > 1) return null;
    if (ly < (L.headEnd ?? 0.2)) return 'head';
    return 'body';
  }
  /**
   * What is under a screen point: { zone, fx, fy } or null.
   * zone: 'cheekL' | 'cheekR' (her left / right as you see them: screen side) | 'face' | 'head' (hair, forehead) | 'body'.
   * fx, fy are face-relative (the face ellipse edge is 1; y grows downwards).
   */
  faceRel(x, y) {
    const f = this.facePoint(), L = this.rig.layout || {};
    return { fx: (x - f.x) / ((L.faceRX ?? 0.06) * f.scale), fy: (y - f.y) / ((L.faceRY ?? 0.065) * f.scale) };
  }
  touchZone(x, y) {
    const hit = this.hitTest(x, y);
    if (!hit) return null;
    const { fx, fy } = this.faceRel(x, y);
    let zone = hit;
    if (fx * fx + fy * fy <= 1) zone = Math.abs(fx) > 0.32 && fy > -0.35 ? (fx < 0 ? 'cheekL' : 'cheekR') : fy < -0.55 ? 'head' : 'face';
    return { zone, fx, fy };
  }
  /** screen position of her face, used for gaze */
  facePoint() {
    const m = this.model, s = this.base.scale;
    const L = this.rig.layout || {};
    return { x: m.x + ((L.faceX ?? 0.5) - 0.5) * this.size.W * s, y: m.y + ((L.faceY ?? 0.14) - 0.5) * this.size.H * s, scale: s * this.size.H };
  }

  // ---------------------------------------------------------------- frame
  _frame() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this._last) / 1000);
    this._last = now;
    this.t += dt;
    const t = this.t;
    const S = this.settings;

    // ---------- mood: boredom → sleep
    const idleFor = t - this.lastInteraction;
    if (!this.speech) {
      this.mood = idleFor > S.asleepAfter ? 'asleep' : idleFor > S.sleepyAfter ? 'tired' : idleFor > S.boredAfter ? 'bored' : 'neutral';
      if ((t > this.emotionUntil || this.emotionFromMood) && this.emotion !== this.mood) {
        this.setEmotion(this.mood, 0.7, { hold: 0, noGesture: this.mood === 'neutral' });
        this.emotionFromMood = true;
      }
    }

    // ---------- blend emotion targets
    const E = EMOTIONS[this.emotion];
    const I = this.intensity;
    const faceT = { ...NEUTRAL_FACE };
    for (const k in E.face || {}) faceT[k] = NEUTRAL_FACE[k] + (E.face[k] - NEUTRAL_FACE[k]) * (0.35 + 0.65 * I);
    for (const k in faceT) this.face[k] = approach(this.face[k], faceT[k], 7, dt);
    const hb = E.head || {}, gb = E.gaze || {};
    for (const k of ['x', 'y', 'z']) this.headBias[k] = approach(this.headBias[k], (hb[k] || 0) * (0.5 + 0.5 * I), 4, dt);
    for (const k of ['x', 'y']) this.gazeBias[k] = approach(this.gazeBias[k], gb[k] || 0, 5, dt);
    const idleT = { sway: 1, tempo: 1, blink: 1, fidget: 1, bob: 0, ...(E.idle || {}) };
    for (const k in idleT) this.idleCur[k] = approach(this.idleCur[k], idleT[k], 2, dt);
    const ic = this.idleCur;

    // overlays
    const O = this._outfit();
    const toggleT = Object.fromEntries(this.toggleParams.map((p) => [p, 0]));
    for (const name of E.toggles || []) for (const entry of TOGGLES[name] || []) { const [id, v] = parseToggle(entry); toggleT[id] = Math.max(toggleT[id], v); }
    // outfit change: fade out, swap, fade in, with a flash of stars
    let xfStar = 0, xfAlpha = 1;
    if (this._xf) {
      const p = (t - this._xf.t0) / 1.1;
      if (p >= 0.45 && !this._xf.swapped) { this._xf.swapped = true; this.settings.outfit = this._xf.id; this.emit('outfit', this._xf.id); }
      xfAlpha = p < 0.45 ? 1 - 0.9 * (p / 0.45) : p < 1 ? 0.1 + 0.9 * ((p - 0.45) / 0.55) : 1;
      xfStar = Math.sin(Math.PI * clamp(p, 0, 1));
      if (p >= 1) this._xf = null;
    }
    if (xfStar > 0.01) for (const entry of TOGGLES.star || []) { const [id, v] = parseToggle(entry); toggleT[id] = Math.max(toggleT[id], v * xfStar); }
    // touch: blush rises while she is caressed, pinched or patted
    const tc = this.tc, T = this.touch;
    const blushT = Math.max(tc.stroke * 0.8, tc.pinch * 0.7, tc.press * 0.5, tc.tickle * 0.4);
    if (blushT > 0.01) for (const entry of TOGGLES.blush || []) { const [id, v] = parseToggle(entry); toggleT[id] = Math.max(toggleT[id], v * blushT); }
    for (const [from, to] of Object.entries(O?.swap || {})) { toggleT[to] = toggleT[from]; toggleT[from] = 0; }
    for (const p of this.toggleParams) this.toggleCur[p] = approach(this.toggleCur[p], toggleT[p], 9, dt);

    // pose: fade out old, then fade in new (avoids ghost double-arms)
    // (the uniform outfit only has its own "open arms" pose — the other arm poses are Miku's gloves)
    if (this.prop && t > this.prop.until && !this.speech) this.setProp('none');
    const prop = this.activeProp();
    let poseName = E.pose || 'none';
    if (O?.openArmsFor) poseName = O.openArmsFor.includes(this.emotion) ? 'openArms' : 'none';
    else if (poseName === 'openArms') poseName = POSES.clasp ? 'clasp' : 'none';
    if (prop) poseName = PROP_MODES[prop.mode].pose;
    // the "key" includes the prop so swapping props also fades the arms out and back in
    this.pose.target = poseName + (prop ? '|' + prop.name + (prop.paint ? '*' : '') : '');
    // a character who always carries something (rig.restProp) reports how she holds it from the pose she is in
    const rp = this.rig.restProp;
    if (rp) {
      const held = prop && prop.name !== rp.name ? null : (rp.labels[poseName] ?? rp.labels.none);
      const hk = held ? rp.name + '|' + held : '';
      if (hk !== this._heldKey) { this._heldKey = hk; this.emit('held', held ? { name: rp.name, label: held } : null); }
    }
    if (this.pose.cur !== this.pose.target) {
      this.pose.level -= dt * 8;
      if (this.pose.level <= 0) { this.pose.level = 0; this.pose.cur = this.pose.target; }
    } else this.pose.level = Math.min(1, this.pose.level + dt * 8);

    // ---------- gestures
    const G = { ax: 0, ay: 0, az: 0, bx: 0, bz: 0, x: 0, y: 0, r: 0, s: 0, eye: 0, mouth: 0, cheek: 0, breath: 0 };
    this.gestures = this.gestures.filter((a) => {
      const p = (t - a.t0) / a.g.dur;
      if (p >= 1) return false;
      const keys = a.g.keys;
      let i = 0;
      while (i < keys.length - 2 && p > keys[i + 1][0]) i++;
      const [p0, k0] = keys[i], [p1, k1] = keys[i + 1];
      const f = smooth(clamp((p - p0) / (p1 - p0), 0, 1));
      for (const ch in G) G[ch] += ((k0[ch] || 0) + ((k1[ch] || 0) - (k0[ch] || 0)) * f) * a.scale;
      return true;
    });

    // ---------- touch
    const down = !!T && T.down;
    const pinching = down && T.tool === 'pinch' && T.grab;
    // the pinched cheek follows the pointer; a spring brings it back with a little wobble when let go
    const pullT = pinching ? { x: clamp((T.fx - T.gx) / 1.1, -1, 1), y: clamp((T.fy - T.gy) / 1.1, -1, 1) } : { x: 0, y: 0 };
    for (const a of ['x', 'y']) {
      tc['v' + a] += ((pullT[a] - tc['p' + a]) * 90 - tc['v' + a] * 11) * dt;
      tc['p' + a] += tc['v' + a] * dt;
    }
    tc.pinch = approach(tc.pinch, pinching ? 1 : 0, pinching ? 12 : 5, dt);
    tc.stroke = approach(tc.stroke, down && T.tool === 'stroke' && T.zone !== 'body' ? 1 : 0, 3, dt);
    tc.press = approach(tc.press, down && T.tool === 'pat' && T.zone !== 'body' ? 1 : 0, 10, dt);
    tc.tickle = approach(tc.tickle, down && T.tool === 'tickle' ? Math.min(1, T.speed / 900) : 0, 4, dt);
    // she leans into the hand that strokes her
    tc.lx = approach(tc.lx, down && T.tool === 'stroke' ? clamp(T.fx, -1.5, 1.5) : 0, 4, dt);
    tc.ly = approach(tc.ly, down && T.tool === 'stroke' ? clamp(T.fy, -1.5, 1.5) : 0, 4, dt);
    if (T) T.speed *= Math.exp(-dt * 6);
    const squirm = Math.sin(t * 9) * tc.tickle;
    G.x += tc.px * 20; G.y += tc.py * 10;
    G.eye -= tc.pinch * 0.5 + tc.stroke * 0.55 + tc.press * 0.6 + tc.tickle * 0.3;
    G.cheek += tc.pinch * 0.8;
    G.ax += tc.px * 16 + tc.lx * 9;
    G.ay += -tc.py * 9 - tc.press * 12 - tc.ly * 4;
    G.az += -tc.px * 7 - tc.lx * 9 + squirm * 4;
    G.bz += squirm * 1.2;
    G.mouth += tc.tickle * 0.35;

    // ---------- idle fidgets
    if (!this.speech && this.gestures.length === 0 && t > this.nextFidget && this.emotion !== 'asleep') {
      if (ic.fidget > 0.15) this.playGesture(IDLE_FIDGETS[(Math.random() * IDLE_FIDGETS.length) | 0], rand(0.4, 0.8));
      this.nextFidget = t + rand(7, 16) / Math.max(0.3, ic.fidget);
    }

    // ---------- breathing
    const breathPeriod = 3.6 / ic.tempo;
    const breath = 0.5 + 0.5 * Math.sin((t / breathPeriod) * Math.PI * 2);

    // ---------- head drift (layered sines = cheap smooth noise)
    const n = (i, f) => Math.sin(t * f * ic.tempo + this.phase[i]) * 0.6 + Math.sin(t * f * 2.3 * ic.tempo + this.phase[i + 1]) * 0.4;
    const drift = { x: n(0, 0.31) * 7 * ic.sway, y: n(2, 0.23) * 4 * ic.sway, z: n(4, 0.19) * 5 * ic.sway };

    // ---------- gaze: saccades, or follow the cursor
    const following = S.followCursor && t - this.mouse.at < 2.5 && this.emotion !== 'asleep';
    if (following) {
      this.gaze.tx = this.mouse.x; this.gaze.ty = this.mouse.y;
    } else if (t > this.gaze.next) {
      const big = Math.random() < 0.2 * ic.fidget;
      this.gaze.tx = this.gazeBias.x + (big ? rand(-0.8, 0.8) : rand(-0.25, 0.25) * ic.fidget);
      this.gaze.ty = this.gazeBias.y + (big ? rand(-0.5, 0.5) : rand(-0.15, 0.15) * ic.fidget);
      this.gaze.next = t + rand(0.5, 3.2) / Math.max(0.4, ic.fidget);
      if (Math.random() < 0.5) { this.gaze.tx = this.gazeBias.x; this.gaze.ty = this.gazeBias.y; } // look back at you
    }
    this.gaze.x = approach(this.gaze.x, this.gaze.tx, following ? 12 : 25, dt); // saccades are fast
    this.gaze.y = approach(this.gaze.y, this.gaze.ty, following ? 12 : 25, dt);

    // head follows gaze a bit, lags behind
    const att = following ? 1 : 0.35;
    const headT = {
      x: this.headBias.x + drift.x + this.gaze.x * 18 * att + G.ax,
      y: this.headBias.y + drift.y + this.gaze.y * 12 * att + G.ay + (breath - 0.5) * 1.2,
      z: this.headBias.z + drift.z - this.gaze.x * this.gaze.y * 6 * att + G.az,
    };
    for (const k of ['x', 'y', 'z']) this.head[k] = approach(this.head[k], headT[k], 6, dt);
    this.body.x = approach(this.body.x, this.head.x * 0.3 + G.bx, 3, dt);
    this.body.y = approach(this.body.y, this.head.y * 0.25, 3, dt);
    this.body.z = approach(this.body.z, this.head.z * 0.3 + G.bz, 3, dt);

    // ---------- blinking
    const b = this.blink;
    b.t += dt;
    if (b.state === 'open' && b.t > b.next && ic.blink > 0.05) { b.state = 'closing'; b.t = 0; }
    if (b.state === 'closing') { b.v = 1 - b.t / 0.07; if (b.t >= 0.07) { b.state = 'closed'; b.t = 0; } }
    if (b.state === 'closed') { b.v = 0; if (b.t >= 0.05) { b.state = 'opening'; b.t = 0; } }
    if (b.state === 'opening') {
      b.v = smooth(clamp(b.t / 0.13, 0, 1));
      if (b.t >= 0.13) {
        b.state = 'open'; b.t = 0; b.v = 1;
        if (!b.double && Math.random() < 0.18) { b.double = true; b.next = 0.12; }
        else { b.double = false; b.next = rand(1.8, 5.5) / Math.max(0.2, ic.blink); }
      }
    }
    if (b.state === 'open') b.v = 1;
    const eyeOpen = clamp((this.face.eyeOpen + G.eye) * b.v, 0, 1.5);

    // ---------- mouth / speech
    let speakOpen = 0;
    const sp = this.speech;
    if (sp && sp.kind === 'text') {
      const el = t - sp.t0;
      while (sp.i < sp.steps.length - 1 && sp.steps[sp.i + 1].at <= el) {
        sp.i++;
        if (sp.steps[sp.i].bob) this.playGesture('nod', 0.35);
        sp.onProgress?.(sp.i + 1);
      }
      speakOpen = sp.steps[sp.i]?.open || 0;
      if (el >= sp.total) { this.speech = null; sp.onProgress?.(sp.len); sp.resolve(); speakOpen = 0; }
    } else if (sp && sp.kind === 'tts' && sp.talking) {
      speakOpen = clamp(0.5 + 0.5 * Math.sin(t * 22) * Math.sin(t * 9.3 + 1), 0, 1) * sp.mouthAmp;
    }
    this.mouth = approach(this.mouth, speakOpen, 28, dt);
    this.talkAmount = approach(this.talkAmount, sp ? 1 : 0, 8, dt);
    const mouthOpen = clamp(Math.max(this.face.mouthOpen * (1 - this.talkAmount * 0.6), this.mouth) + G.mouth, 0, 1);

    // ---------- write parameters (Live2D only: a picture-pack actor reads this.face / this.mouth / eyeOpen itself)
    this.eyeOpenNow = eyeOpen; this.mouthOpenNow = mouthOpen; this.breathNow = breath;
    if (this.core) this._writeParams(eyeOpen, mouthOpen, breath, G, tc, S);

    // ---------- camera follows the prop
    const camT = prop && this.view?.mode !== 'full' ? (this.rig.propCamera ?? 0.66) : 1;
    if (Math.abs(this.cam - camT) > 0.001) { this.cam = approach(this.cam, camT, 2.5, dt); this._applyCamera(this.cam); }

    // ---------- whole-sprite motion (hops, bob, breathing)
    const bob = -Math.abs(Math.sin(t * Math.PI * 1.7 * ic.tempo)) * ic.bob;
    const m = this.model;
    const s = this.base.scale * (1 + G.s + (breath - 0.5) * 0.004);
    m.scale.set(s);
    m.alpha = xfAlpha;
    m.x = this.base.x + G.x * this.unit;
    m.y = this.base.y + (G.y + bob) * this.unit;
    m.rotation = (G.r * Math.PI) / 180;
    this.offset.s = G.s;
    this._afterFrame?.(dt, G);
  }

  _writeParams(eyeOpen, mouthOpen, breath, G, tc, S) {
    const t = this.t, O = this._outfit();
    const set = (id, v) => { const i = this.idx[id]; if (i !== undefined) this.values[i] = v; };
    set('ParamAngleX', clamp(this.head.x, -30, 30));
    set('ParamAngleY', clamp(this.head.y, -30, 30));
    set('ParamAngleZ', clamp(this.head.z, -30, 30));
    set('ParamBodyAngleX', clamp(this.body.x, -10, 10));
    set('ParamBodyAngleY', clamp(this.body.y, -10, 10));
    set('ParamBodyAngleZ', clamp(this.body.z, -10, 10));
    set('ParamEyeBallX', clamp(this.gaze.x, -1, 1));
    set('ParamEyeBallY', clamp(this.gaze.y, -1, 1));
    set('ParamEyeLOpen', eyeOpen);
    set('ParamEyeROpen', eyeOpen);
    set('ParamBreath', clamp(breath + G.breath, 0, 1));
    const F = { ...this.face, mouthX: this.face.mouthX + tc.px * tc.pinch * 0.9, mouthForm: this.face.mouthForm + tc.stroke * 0.5 + tc.tickle * 0.4 - tc.pinch * 0.3 };
    for (const k in this.faceParams) for (const id of this.faceParams[k]) set(id, F[k] + (k === 'cheek' ? G.cheek : 0));
    set('ParamMouthOpenY', mouthOpen);
    for (const [id, k] of Object.entries(this.rig.mouthExtra || {})) set(id, mouthOpen * k);
    for (const p of this.toggleParams) {
      let v = this.toggleCur[p];
      if (MOUTH_OVERLAYS.includes(p)) v *= 1 - this.talkAmount;
      set(p, v);
    }
    const [curPose, curPropRaw] = this.pose.cur.split('|');
    const poseVals = POSES[curPose] || {};
    for (const p of POSE_PARAMS) set(p, (poseVals[p] || 0) * this.pose.level);
    // props: staff variants are switched on/off instantly while the arms are faded out
    const curProp = curPropRaw ? curPropRaw.replace('*', '') : null;
    const propVals = curProp && PROPS[curProp] ? PROPS[curProp].params : (this.rig.poseExtras?.[curPose] || {});
    for (const p of PROP_PARAMS) set(p, propVals[p] ?? this.rig.propDefaults?.[p] ?? 0);
    if (this.rig.paintParam) set(this.rig.paintParam, curPropRaw && curPropRaw.endsWith('*') ? 1 : 0);
    // outfit params: everything off, then the chosen outfit on
    for (const o of Object.values(this.rig.outfits || {})) for (const id of Object.keys(o.params || {})) set(id, 0);
    for (const [id, v] of Object.entries(O?.params || {})) set(id, v);
    if (this.rig.watermarkParam) set(this.rig.watermarkParam, S.hideWatermark ? (this.rig.watermarkValue ?? 1) : 0);
    // the model's own looping animations (sparkles, falling tears / petals)
    for (const l of this.rig.loops || []) {
      if (l.samples) {   // a sampled curve from the model's motion file: { dur, fps, samples }
        const k = ((t % l.dur) * l.fps) % l.samples.length, i = Math.floor(k), n = l.samples.length;
        set(l.id, l.samples[i] + (l.samples[(i + 1) % n] - l.samples[i]) * (k - i));
      } else set(l.id, (l.from || 0) + ((t * l.rate) % l.span));
    }
  }
}
