// =====================================================================
//  PERFORMER — turns text (typed, or streaming from the AI) into a
//  queue of acted beats: set emotion → play gesture → lip-sync line.
// =====================================================================
import { toBeats } from './detect.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Performer {
  constructor(actor, ui) {
    this.actor = actor;
    this.ui = ui;           // { caption(beat, shownChars), beatStarted(beat), idle() , tts(), filter(beats) }
    this.queue = [];
    this.running = false;
    this.buffer = '';
    this.lastTag = null;
    this.gen = 0;
  }

  /** act out a complete piece of text */
  perform(text) {
    this.stop();
    this.enqueue(toBeats(text));
  }

  // ---- streaming input (AI replies) ----
  beginStream() { this.stop(); this.buffer = ''; this.lastTag = null; }
  pushStream(delta) {
    this.buffer += delta;
    this._drain(false);
  }
  endStream() { this._drain(true); }

  _drain(final) {
    // drop reasoning blocks from "thinking" models
    this.buffer = this.buffer.replace(/<think>[\s\S]*?<\/think>/g, '');
    if (/<think>/.test(this.buffer) && !final) return;
    this.buffer = this.buffer.replace(/<\/?think>/g, '');
    let cut = -1;
    if (final) cut = this.buffer.length;
    else {
      // last sentence end that is not inside [..] or *..*
      let inTag = false, inAct = false;
      for (let i = 0; i < this.buffer.length; i++) {
        const c = this.buffer[i];
        if (c === '[') inTag = true; else if (c === ']') inTag = false;
        else if (c === '*') inAct = !inAct;
        else if (!inTag && !inAct && /[.!?…~\n]/.test(c) && /[\s"')\]]|$/.test(this.buffer[i + 1] ?? '')) {
          if (i + 1 < this.buffer.length) cut = i + 1; // need to see the char after to be sure
        }
      }
      if (inAct && cut > 0) { /* fine: we cut before the open action */ }
    }
    if (cut <= 0) return;
    let chunk = this.buffer.slice(0, cut);
    this.buffer = this.buffer.slice(cut);
    if (!chunk.trim()) return;
    if (this.lastTag) chunk = `[${this.lastTag.emotion}:${this.lastTag.intensity}] ` + chunk;
    const beats = toBeats(chunk);
    for (const b of beats) if (b.source === 'tag') this.lastTag = { emotion: b.emotion, intensity: b.intensity };
    this.enqueue(beats);
  }

  enqueue(beats) {
    if (this.ui.filter) beats = this.ui.filter(beats);
    this.queue.push(...beats);
    if (!this.running) this._run(this.gen);
  }

  stop() {
    this.gen++;
    this.queue = [];
    this.running = false;
    this.actor.stopSpeaking();
  }

  async _run(gen) {
    this.running = true;
    while (this.queue.length && gen === this.gen) {
      const beat = this.queue.shift();
      this.actor.setEmotion(beat.emotion, beat.intensity, { gesture: beat.gesture });
      if (beat.outfit) this.ui.outfit?.(beat.outfit);
      this._applyProp(beat);
      this.ui.beatStarted?.(beat);
      if (beat.text) {
        await this.actor.speak(beat.text, {
          tts: this.ui.tts?.(),
          onProgress: (n) => this.ui.caption?.(beat, n),
        });
        if (gen !== this.gen) break;
        await sleep(/[?!]$/.test(beat.text) ? 260 : 180);
      } else {
        this.ui.caption?.(beat, 0);
        await sleep(1300);
      }
    }
    if (gen === this.gen) { this.running = false; this.ui.idle?.(); }
  }

  _applyProp(beat) {
    const a = this.actor;
    const p = beat.prop;
    if (p && !(p.auto && !a.settings.autoProps)) {
      a.setProp(p.name, p.mode, { paint: beat.emotion === 'possessive' || p.paint });
    } else if (a.prop) {
      a.touchProp();
      // feisty feelings while armed → give it a swing
      if (['angry', 'determined', 'excited', 'possessive', 'proud'].includes(beat.emotion) && a.prop.mode === 'hold' && Math.random() < 0.6) a.playGesture('swing', 0.8);
    }
  }

  get busy() { return this.running || this.queue.length > 0; }
}
