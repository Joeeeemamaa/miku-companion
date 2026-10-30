// =====================================================================
//  PICTURE PACKS — a companion drawn with plain images instead of a Live2D model.
//  A pack is a folder of pictures named after the shared emotion tags (js/tags.js):
//
//    images/neutral.png            the resting look (optional: with no neutral, pictures with any other name, or else any one picture, stand in)
//    images/happy.png              one picture for [happy]
//    images/happy_2.png            more than one: she picks one at random each time
//    images/happy.talk.png         optional "mouth open" frame, shown while she speaks
//    images/angry/…                a sub-folder named after the tag works too (every file in it is a variant)
//
//  A tag with no picture borrows the nearest one (tags.js `like` chain: possessive → jealous → menacing → angry…),
//  and a character can pin any tag to another with character.json → images.emotionMap, e.g.
//  { "possessive": "angry" }  or  { "possessive": "glare.png" }.
//  ImageActor is the same actor as the Live2D one (idle life, moods, gestures, touch, speech) with the picture
//  swapped and moved instead of the parameters.
// =====================================================================
import { MikuActor } from './engine.js';
import { TAG_ALIASES, TAG_IDS, resolveLook, parseImageName, IMAGE_EXT } from './tags.js';

const EXT = IMAGE_EXT;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export { parseImageName };

async function listImages(base) {
  try {                                           // the node server (start.bat) can list the folder
    const r = await fetch('/api/list?dir=' + encodeURIComponent(base), { cache: 'no-store' });
    if (r.ok) return await r.json();
  } catch { /* fall through */ }
  try {                                           // any other server: put a list of file names in images/index.json
    const r = await fetch(base + 'index.json', { cache: 'no-store' });
    if (r.ok) return (await r.json()).filter((f) => typeof f === 'string');
  } catch { /* fall through */ }
  throw new Error(`Couldn't list the pictures in ${base}. Start the app with start.bat (Node), or add an index.json there: ["neutral.png", "happy.png", …]`);
}

/** load a pack folder: { size:{W,H}, resolve(tag) → {tag, still:[tex], talk:[tex]}, has(tag), tags } */
export async function loadImagePack(dir, cfg = {}) {
  const base = dir + (cfg.dir || 'images').replace(/^\/+|\/+$/g, '') + '/';
  const files = await listImages(base);
  const pool = new Map();                        // tag → { still: [url], talk: [url] }
  const byName = new Map();                      // "glare.png" → url (for emotionMap entries that name a file)
  for (const f of files) {
    const rel = f.replace(/^\/+/, ''), url = base + rel.split('/').map(encodeURIComponent).join('/');   // names may hold spaces or #
    byName.set(rel.toLowerCase(), url);
    const info = parseImageName(rel);
    if (!info) continue;
    const e = pool.get(info.tag) || { still: [], talk: [] };
    e[info.talk ? 'talk' : 'still'].push(url);
    pool.set(info.tag, e);
  }
  // the default look: neutral pictures, else pictures with any other name, else the first feeling that has a picture
  // (so a pack of a single picture, called anything, works: she just never changes)
  if (!pool.get('neutral')?.still.length) {
    const loose = files.filter((f) => IMAGE_EXT.test(f) && !parseImageName(f.replace(/^\/+/, ''))).map((f) => base + f.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/'));
    const any = [...pool.values()].find((e) => e.still.length);
    const still = loose.length ? loose : any ? [...any.still] : [];
    if (!still.length) throw new Error(`${base} has no pictures. Put at least one picture there (any name).`);
    const e = pool.get('neutral') || { still: [], talk: [] };
    e.still = still; pool.set('neutral', e);
  }

  const urls = [...new Set([...pool.values()].flatMap((e) => [...e.still, ...e.talk]).concat([...byName.values()]))];
  const tex = new Map();
  await Promise.all(urls.map(async (u) => { try { tex.set(u, await PIXI.Texture.fromURL(u)); } catch (e) { console.warn('picture skipped:', u, e); } }));
  const get = (u) => tex.get(u);
  const ref = get(pool.get('neutral').still[0]);
  const size = { W: ref.width, H: ref.height };

  const emotionMap = cfg.emotionMap || {};
  const has = (id) => !!pool.get(id)?.still.some(get);
  const look = (tag) => {
    const mapped = emotionMap[tag] ?? emotionMap[TAG_ALIASES[tag]];
    if (mapped && EXT.test(mapped) && byName.has(mapped.toLowerCase())) return { tag, still: [get(byName.get(mapped.toLowerCase()))].filter(Boolean), talk: [] };
    const t = resolveLook(mapped && !EXT.test(mapped) ? mapped : tag, has) || 'neutral';
    const e = pool.get(t);
    return { tag: t, still: e.still.map(get).filter(Boolean), talk: e.talk.map(get).filter(Boolean) };
  };
  /** the feelings this pack draws itself (own picture, or pinned to another by emotionMap), plus neutral */
  const owned = () => new Set(TAG_IDS.filter((t) => t === 'neutral' || pool.get(t)?.still.some(get) || (emotionMap[t] && look(t).still.length)));
  return { size, look, has, owned, tags: [...pool.keys()], count: urls.length, dir: base };
}

/** the PIXI object the app puts on stage: two stacked sprites so a change of picture can cross-fade */
export function createImageModel(pack, cfg = {}) {
  const box = new PIXI.Container();
  box.pack = pack;
  box.back = new PIXI.Sprite(); box.front = new PIXI.Sprite();
  for (const s of [box.back, box.front]) { s.anchor.set(0.5); box.addChild(s); }
  box.align = cfg.align === 'center' ? 'center' : 'bottom';
  return box;
}

export class ImageActor extends MikuActor {
  constructor(box, settings, ticker) {
    super(box, settings);                        // no Live2D core: the base class only runs its shared state
    this.pack = box.pack;
    this.size = { ...box.pack.size };
    this._look = null; this._tex = null; this._fade = 1; this._variant = 0; this._reroll = true;
    this._ticker = ticker;
    this._tick = () => this._frame();
    ticker.add(this._tick);
  }

  destroy() { this._ticker.remove(this._tick); }

  setEmotion(name, intensity, opts) {
    this._reroll = true;                         // a new beat may show a different picture of the same feeling
    super.setEmotion(name, intensity, opts);
  }

  layout(w, h, mode = 'upper', zoom = 1) {
    this.size = { ...this.pack.size };
    this.view = { w, h, mode, zoom };
    this._applyCamera(this.cam ?? 1);
  }

  _setTexture(sprite, tex) {
    sprite.texture = tex;
    const { W, H } = this.size;
    const k = Math.min(W / tex.width, H / tex.height);
    sprite.scale.set(k);
    sprite.x = 0;
    sprite.y = this.model.align === 'bottom' ? (H - tex.height * k) / 2 : 0;   // pictures of other shapes stand on the same floor
  }

  /** runs after the shared frame logic has moved the container: head sway, touch squash, and the picture itself */
  _afterFrame(dt) {
    const m = this.model, u = this.unit, tc = this.tc;
    m.x += this.head.x * 0.4 * u;
    m.y += this.head.y * -0.5 * u;
    m.rotation += this.head.z * 0.004;
    m.scale.y *= 1 - 0.025 * tc.press - 0.012 * tc.pinch;
    m.scale.x *= 1 + 0.012 * tc.press;

    // which picture for this feeling
    const look = this.pack.look(this.emotion);
    const lookKey = look.tag + ':' + look.still.length;
    if (lookKey !== this._lookKey) { this._lookKey = lookKey; this._look = look; this._reroll = true; }
    if (this._reroll && this._look) {
      this._reroll = false;
      const n = this._look.still.length;
      this._variant = n > 1 ? (this._variant + 1 + Math.floor(Math.random() * (n - 1))) % n : 0;
    }
    const L = this._look;
    if (!L || !L.still.length) return;
    const talking = this.speech && L.talk.length && this.mouthOpenNow > 0.4;
    const want = talking ? L.talk[this._variant % L.talk.length] : L.still[this._variant % L.still.length];
    if (want !== this._tex) {
      if (this._tex) { this._setTexture(this.model.back, this._tex); this._fade = talking || this._wasTalking ? 0.7 : 0; }
      this._setTexture(this.model.front, want);
      this._tex = want; this._wasTalking = talking;
    } else this._wasTalking = talking;
    this._fade = Math.min(1, this._fade + dt / 0.16);
    this.model.front.alpha = this._fade;
    this.model.back.alpha = this._fade < 1 ? 1 : 0;
    // no mouth-open frame: a tiny nod of the whole picture while she talks
    if (this.speech && !L.talk.length) this.model.scale.y *= 1 + 0.01 * clamp(this.mouthOpenNow, 0, 1);
  }
}
