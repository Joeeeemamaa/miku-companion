import { EMOTIONS, GESTURES, PROPS, PROP_MODES, RIG, applyRig } from './emotions.js';
import { toBeats } from './detect.js';
import { MikuActor } from './engine.js';
import { Performer } from './performer.js';
import { Brain, PROVIDERS, normalizeBase } from './chat.js';
import { TAGS } from './tags.js';
import { readCardFile } from './cards.js';
import { newChat, normalizeChats, uniqueTitle, branchChat, exportText, exportJson, parseImportedChat, pickSpeakers, apiHistory } from './chats.js';
import { ImageActor, loadImagePack, createImageModel } from './imageactor.js';
import { emptyMemory, withMemory, captureFacts, addFacts, foldDue, foldMessages, parseMemory, KEEP } from './memory.js';
import { applyMacros, parseLorebook, lorebookToText, withDefaults, makeBeatFilter, checkReply, sanitize, judgeMessages, parseVerdict, unknownEmotions, unknownProps } from './persona.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ------------------------------------------------------------ settings
// Everything lives in localStorage; the API key, provider settings and each character's memory are also
// mirrored to files in ./data (through serve.mjs), so they survive a different browser or cleared site data.
// If the server has no /api (python / PowerShell fallback) it silently stays localStorage-only.
const FILE_KEY = /^(settings|groups|chars\.[\w.-]+\.(memory|chats|state))$/;
let fileStore = false;
const pending = new Map();
const flushFiles = () => { for (const [k, v] of pending) fetch('/api/store/' + encodeURIComponent(k), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: v, keepalive: v.length < 60000 }).catch(() => {}); pending.clear(); };
let flushTimer = 0;
addEventListener('pagehide', flushFiles);
const store = {
  get(k, d) { try { const v = localStorage.getItem('miku.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) {
    const json = JSON.stringify(v);
    try { localStorage.setItem('miku.' + k, json); } catch {}
    if (fileStore && FILE_KEY.test(k)) { pending.set(k, json); clearTimeout(flushTimer); flushTimer = setTimeout(flushFiles, 500); }
  },
};
try {
  const r = await fetch('/api/store', { cache: 'no-store' });
  if (r.ok) {
    const files = await r.json();
    fileStore = true;
    for (const [k, v] of Object.entries(files)) if (FILE_KEY.test(k)) { try { localStorage.setItem('miku.' + k, JSON.stringify(v)); } catch {} }
    // first run with files: copy what this browser already has into them
    for (let i = 0; i < localStorage.length; i++) {
      const lk = localStorage.key(i) || '', k = lk.startsWith('miku.') ? lk.slice(5) : '';
      if (k && FILE_KEY.test(k) && !(k in files)) pending.set(k, localStorage.getItem(lk));
    }
    flushFiles();
  }
} catch { /* no file storage: localStorage only */ }
const saved = store.get('settings', {});
const legacy = { character: saved.character, persona: saved.persona, outfit: saved.outfit };   // from before there were several characters
const settings = Object.assign({
  provider: 'ollama', ...pick(PROVIDERS.ollama, ['baseUrl', 'model']), apiKey: '', replyCheck: 'live', llmJudge: false,
  tts: false, voice: '', pitch: 1.35, frame: 'upper', zoom: 1, follow: true, watermark: true,
  transparent: false, touchTool: 'auto', bored: 60, talkSpeed: 15, autoProps: true, picTagsOnly: true, clock: true, userName: '', userDesc: '', maxTokens: 500,
  temperature: 0.8, topP: 1, frequencyPenalty: 0, presencePenalty: 0,
}, saved);
delete settings.persona;
settings.character = withDefaults();   // the active character's persona and outfit are filled in by loadCharacter()
settings.outfit = '';
function pick(o, keys) { return Object.fromEntries(keys.map((k) => [k, o[k]])); }
let index = { characters: [] };
let cur = null;                         // the loaded version: { cid, vid, key, dir, cfg, rig, ver, char }
/** global settings live in miku.settings; persona, outfit and chat history are per character version */
const save = () => {
  const { character, outfit, ...global } = settings;
  store.set('settings', global);
  if (cur) store.set(`chars.${cur.key}.state`, { character, outfit, outfitMeta });
};
let history = [];                      // the messages of the chat that is open (a solo chat of the loaded character, or a group chat)
let chats = null;                      // the loaded character's saved chats: { current, list }
let groups = store.get('groups', { list: [] });   // group chats (they belong to no single character)
if (!Array.isArray(groups.list)) groups = { list: [] };
let activeGroup = null;                // the open group chat, or null in a normal chat
let outfitMeta = { since: 0, byHer: false };   // when / whether she chose the outfit she is wearing (for changing back)
const saveMemory = () => cur && store.set(`chars.${cur.key}.memory`, memory);
const saveHistory = () => {
  if (!cur) return;
  const c = activeGroup || chats?.list.find((x) => x.id === chats.current);
  if (c) c.updated = Date.now();
  if (activeGroup) store.set('groups', groups); else if (chats) store.set(`chars.${cur.key}.chats`, chats);
};
const L = () => cur.cfg.lines;          // this character's canned lines

// ------------------------------------------------------------ stage
const stage = $('#stage');
const app = new PIXI.Application({ resizeTo: stage, backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: Math.min(2, window.devicePixelRatio || 1) });
stage.prepend(app.view);

let actor, performer;
let memory = emptyMemory();           // what the loaded character remembers about the user
const brain = new Brain(() => settings, () => ({
  outfit: settings.outfit, memory,
  user: { name: settings.userName.trim(), desc: settings.userDesc },
  group: activeGroup ? { members: activeGroup.members } : null,
  clock: settings.clock ? clockText() : '',
  onlyEmotions: settings.picTagsOnly && actor?.pack ? actor.pack.owned() : null,   // picture characters: only feelings she can show
}));

// ---- the PC's clock: part of the day for greetings and for the prompt
function partOfDay(d = new Date()) { const h = d.getHours(); return h < 5 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : h < 22 ? 'evening' : 'night'; }
function clockText(d = new Date()) {
  const hhmm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${partOfDay(d)} (${hhmm}, ${d.toLocaleDateString([], { weekday: 'long' })})`;
}
const TIME_FOLLOW = {
  morning: '[happy:0.5] Good morning, by the way.', afternoon: '[neutral] Nice afternoon, isn\'t it?',
  evening: '[content:0.6] Good evening.', night: '[worried:0.4] It\'s pretty late, you know.',
};
/** what she says when the app opens: her own line for this part of the day, else her "welcome back" plus a short remark */
function openingLine() {
  const l = L(), pick = (v) => (Array.isArray(v) ? oneOf(v) : v);
  const fill = (t) => applyMacros(t, { char: settings.character.name || cur.char.name, user: settings.userName.trim() || 'friend' });
  if (!history.length) return fill(pick(l.first));
  if (!settings.clock) return fill(pick(l.back));
  const part = partOfDay(), own = l[part];
  if (own) return fill(pick(own));
  return fill(`${pick(l.back)} ${TIME_FOLLOW[part]}`);
}

const setLoading = (text) => { const el = $('#loading'); el.style.display = text ? '' : 'none'; if (text) { el.innerHTML = `<div style="text-align:center"><span>${esc(text)}</span><div class="bar"><i></i></div></div>`; } };
const findChar = (cid) => index.characters.find((c) => c.id === cid);
const findVer = (cid, vid) => findChar(cid)?.versions.find((v) => v.id === vid);
const dirOf = (cid, vid) => `${findVer(cid, vid)?.base || 'characters'}/${cid}/${vid}/`;

async function loadCharacter(cid, vid, opts = {}) {
  const char = findChar(cid), ver = findVer(cid, vid);
  const dir = dirOf(cid, vid), key = `${cid}.${vid}`;
  closePicker();
  setLoading(`Waking ${ver.name} up…`);
  // put away whoever was on stage
  brain.cancel(); performer?.stop(); hideBubble();
  if (actor) { actor.destroy?.(); app.stage.removeChild(actor.model); actor.model.destroy({ children: true }); actor = null; }
  cur = null;

  const cfg = await (await fetch(dir + 'character.json')).json();
  const pictures = cfg.type === 'images';   // a picture pack (see imageactor.js) instead of a Live2D model
  const rig = pictures
    ? { id: cid, poses: { none: {} }, toggles: {}, props: {}, layout: { faceX: 0.5, faceY: 0.2, faceRX: 0.16, faceRY: 0.12, headEnd: 0.3, hitX: [0.2, 0.8], upperScale: 1.05, top: 0, ...(cfg.images?.layout || {}) } }
    : (await import(new URL(dir + cfg.rig, location.href).href)).default;
  applyRig(rig);                        // swap in this model's parameters, props, outfits and emotion tweaks
  const model = pictures
    ? createImageModel(await loadImagePack(dir, cfg.images), cfg.images)
    : await (async () => {
        if (!(await window.__cubism)) throw new Error('This Live2D character needs Cubism Core: see "Live2D runtime" in the README.');
        return PIXI.live2d.Live2DModel.from(dir + cfg.model, { autoInteract: false });
      })();

  // her persona, outfit and chat history (migrating the old single-character save once)
  let state = store.get(`chars.${key}.state`, null);
  if (!state && key === 'miku.retrynow' && (legacy.character || legacy.persona)) {
    const ch = withDefaults({ ...cfg.persona, ...(legacy.character || {}) });
    if (typeof legacy.persona === 'string' && legacy.persona.trim() && !legacy.character && !/^You are Miku, a cheerful/.test(legacy.persona)) ch.extra = legacy.persona.trim();
    state = { character: ch, outfit: legacy.outfit };
  }
  const oldHistory = store.get(`chars.${key}.history`, null) ?? (key === 'miku.retrynow' ? store.get('history', []) : []);   // before there were several chats
  chats = normalizeChats(store.get(`chars.${key}.chats`, null), oldHistory);
  if (!opts.group) activeGroup = null;
  history = activeGroup ? activeGroup.messages : chats.list.find((c) => c.id === chats.current).messages;
  // how readily she changes clothes comes from the character pack, not from the saved (editable) persona
  const policy = { outfitMode: cfg.persona?.outfitMode || '', outfitHome: cfg.persona?.outfitHome || '' };
  settings.character = withDefaults({ ...(state?.character || cfg.persona), ...policy });
  memory = withMemory(store.get(`chars.${key}.memory`, null));
  outfitMeta = state?.outfitMeta || { since: 0, byHer: false };
  settings.outfit = rig.outfits && rig.outfits[state?.outfit] ? state.outfit : Object.keys(rig.outfits || {})[0] || '';
  cur = { cid, vid, key, dir, cfg, rig, ver, char };
  store.set('last', { c: cid, v: vid });

  app.stage.addChild(model);
  actor = pictures ? new ImageActor(model, settingsForActor(), app.ticker) : new MikuActor(model, settingsForActor());
  window.miku = actor;                  // handy for experimenting in the dev console
  layout();
  performer = new Performer(actor, {
    beatStarted: onBeat,
    caption: showCaption,
    idle: () => setTimeout(() => { if (!performer.busy) hideBubble(); }, 1600),
    filter: makeBeatFilter(() => settings.character),
    outfit: (id) => changeOutfit(id, true),
    tts: () => (settings.tts ? { voice: voices().find((v) => v.name === settings.voice), pitch: settings.pitch } : null),
  });
  window.performer = performer;
  actor.on('outfit', (id) => {
    settings.outfit = id; $('#sOutfit').value = id;
    save(); renderMap();
  });
  actor.on('emotion', ({ name }) => { const e = EMOTIONS[name]; setChip($('#moodChip'), e); });
  actor.on('prop', (p) => {
    const chip = $('#propChip');
    if (!actor.rig.restProp) {   // (characters with a resting prop get their chip from the 'held' event)
      chip.style.display = p ? '' : 'none';
      if (p) chip.textContent = `${PROPS[p.name].label} · ${PROP_MODES[p.mode].label.replace(/ \(.*\)/, '')}`;
    }
    document.querySelectorAll('#propGrid button').forEach((b) => b.classList.toggle('on', !!p && b.dataset.prop === p.name));
  });
  $('#propChip').style.display = 'none';
  actor.on('held', (h) => {
    const chip = $('#propChip');
    chip.style.display = h ? '' : 'none';
    if (h) chip.textContent = `${PROPS[h.name].label} · ${h.label}`;
  });
  applyCharacterUI();
  renderMemory();
  renderLog();
  refreshChatBar();
  setLoading(null);
  if (!opts.quiet) setTimeout(() => { if (cur?.key === key) performer.perform(openingLine()); }, 600);
}

/** everything in the panel that depends on who is loaded */
function applyCharacterUI() {
  const { cfg, ver, char, dir, rig } = cur;
  $('#whoThumb').src = dir + cfg.thumb;
  $('#whoName').textContent = settings.character.name || char.name;
  $('#whoVer').textContent = char.versions.length > 1 ? ver.name : char.name;
  $('#chatInput').placeholder = `Talk to ${settings.character.name || char.name}…  (Enter to send)`;
  document.title = `${settings.character.name || char.name} · Companion`;
  $('#credit').textContent = cfg.credit || '';
  renderMap();
  bindCharacterEditor();
  // outfit + watermark only exist for rigs that have them
  const outfits = Object.entries(rig.outfits || {});
  $('#outfitField').style.display = outfits.length > 1 ? '' : 'none';
  $('#sOutfit').innerHTML = outfits.map(([k, o]) => `<option value="${k}">${esc(o.label)}</option>`).join('');
  $('#sOutfit').value = settings.outfit;
  $('#watermarkRow').style.display = rig.watermarkParam ? '' : 'none';
  $('#picTagsRow').style.display = actor?.pack ? '' : 'none';
  applySettings();
}

// ---- character picker: shown when you leave a chat
function closePicker() { $('#picker').classList.remove('show'); }
function openPicker() {
  performer?.stop(); brain.cancel();
  $('#picker').classList.add('show');
  $('#pickerClose').style.display = cur ? '' : 'none';
  showPickerCharacters();
}
const cardHtml = (img, name, blurb, tag) => `<img src="${img}" alt=""><div class="meta"><b>${esc(name)}</b><span>${esc(blurb || '')}</span>${tag ? `<div class="tag">${esc(tag)}</div>` : ''}</div>`;
let thumbStamp = Date.now();
function showPickerCharacters() {
  $('#pickerTitle').textContent = 'Who do you want to talk to?';
  $('#pickerSub').textContent = '';
  $('#pickerBack').style.display = 'none';
  const box = $('#pickerCards');
  box.innerHTML = '';
  for (const c of index.characters) {
    const first = c.versions[0];
    const b = document.createElement('button');
    b.className = 'card';
    b.innerHTML = cardHtml(dirOf(c.id, first.id) + 'thumb.png?' + thumbStamp, c.name, c.blurb, c.versions.length > 1 ? `${c.versions.length} versions` : '');
    b.onclick = () => (c.versions.length > 1 ? showPickerVersions(c) : loadCharacter(c.id, first.id).catch(loadFailed));
    box.appendChild(b);
  }
  const add = document.createElement('button');
  add.className = 'card add';
  add.innerHTML = '<div><i>＋</i>Add your own character</div>';
  add.onclick = openCreator;
  box.appendChild(add);
}
function showPickerVersions(c) {
  $('#pickerTitle').textContent = c.name;
  $('#pickerSub').textContent = 'Which version? Each one has her own personality, look and chat history.';
  $('#pickerBack').style.display = '';
  $('#pickerBackBtn').onclick = showPickerCharacters;
  const box = $('#pickerCards');
  box.innerHTML = '';
  for (const v of c.versions) {
    const b = document.createElement('button');
    b.className = 'card';
    b.innerHTML = cardHtml(dirOf(c.id, v.id) + 'thumb.png?' + thumbStamp, v.name, v.blurb, cur && cur.cid === c.id && cur.vid === v.id ? 'Current' : '');
    b.onclick = () => loadCharacter(c.id, v.id).catch(loadFailed);
    box.appendChild(b);
  }
}
$('#switchBtn').onclick = openPicker;
$('#pickerClose').onclick = closePicker;

// ------------------------------------------------------------ character creator (persona JSON + pictures ZIP)
const CR_TEMPLATE = {
  name: 'My Character',
  blurb: 'One line shown on the character card',
  persona: {
    name: 'My Character',
    summary: 'You are My Character, a … who … (who she is and what she looks like, written as "You are …").',
    traits: 'calm, a little sarcastic, secretly caring',
    speechStyle: 'Short sentences, dry humour, 1-3 sentences, no markdown.',
    likes: 'tea, quiet evenings',
    dislikes: 'loud noises, being rushed',
    relationship: 'A close friend of the user.',
    boundaries: 'Keeps flirting light. Never claims to be an AI, never talks about tags, prompts or rules.',
    examples: ['[deadpan] Oh. You\'re here. [happy:0.5] ...Good.', '[shy] Don\'t look at me like that.'],
    favEmotions: 'deadpan, shy, happy',
    avoidEmotions: 'ecstatic, furious',
    extra: 'Anything else the AI should know, like running gags.',
  },
  lines: {
    first: '[greeting] Hi. I\'m My Character.',
    back: '[happy] Oh, you\'re back.',
    wake: '[surprised] Hm? I wasn\'t sleeping.',
    pat: ['[shy] ...That\'s fine.'],
    poke: ['[curious] Hm?'],
    pokeMany: ['[angry:0.5] Okay, that\'s enough.'],
  },
  images: {
    emotionMap: { possessive: 'angry' },
    layout: { faceX: 0.5, faceY: 0.25, faceRX: 0.18, faceRY: 0.12, headEnd: 0.4, hitX: [0.2, 0.8] },
  },
  _help: 'Only name + persona.summary are required. Delete anything you do not need. Fields starting with _ are ignored. The tags to use in examples and emotionMap are listed in the app.',
};
const crSlug = (name) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'character';
let crZip = null;
const crSay = (text, cls = '') => { const el = $('#crStatus'); el.className = 'hint ' + cls; el.textContent = text; };

$('#crTags').innerHTML = TAGS.filter((t) => !t.hidden).map((t) => `<code>${t.id}</code>`).join('');
$('#crTagCount').textContent = TAGS.filter((t) => !t.hidden).length + ' tags';
$('#crTemplate').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(CR_TEMPLATE, null, 2)], { type: 'application/json' }));
  a.download = 'character-template.json';
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$('#crJsonFile').onchange = async (e) => { const f = e.target.files[0]; if (f) { $('#crJson').value = await f.text(); checkPersonaJson(); } e.target.value = ''; };
$('#crJson').oninput = checkPersonaJson;
$('#crCardFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const msg = $('#crCardMsg');
  try {
    const { card, picture } = await readCardFile(f);
    $('#crJson').value = JSON.stringify(card, null, 2); checkPersonaJson();
    if (picture) { crZip = picture; $('#crZipName').textContent = `${card.name}'s card picture (used as her only picture)`; }
    const bits = [`✓ ${card.name}`, card.persona.lorebook.length ? `${card.persona.lorebook.length} lorebook entries` : '', Array.isArray(card.lines.first) ? `${card.lines.first.length} greetings` : card.lines.first ? '1 greeting' : '', card.persona.examples.length ? `${card.persona.examples.length} example lines` : ''].filter(Boolean);
    msg.className = 'hint good'; msg.textContent = bits.join(' · ') + (picture ? '. Press Add character at the bottom.' : '. This card has no picture: choose a pictures .zip (or one image) in step 2.');
  } catch (err) { msg.className = 'hint err'; msg.textContent = err.message || String(err); }
};
$('#crZipFile').onchange = (e) => { crZip = e.target.files[0] || null; $('#crZipName').textContent = crZip ? `${crZip.name} (${(crZip.size / 1e6).toFixed(1)} MB)` : 'no file chosen'; e.target.value = ''; };

/** the parsed persona file, or an Error with a readable message. Accepts the template shape or a bare persona object. */
function readPersonaJson() {
  const text = $('#crJson').value.trim();
  if (!text) return new Error('Paste or choose the persona JSON first.');
  let data;
  try { data = JSON.parse(text); } catch (e) { return new Error('That is not valid JSON: ' + e.message); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return new Error('The JSON should be an object { … }.');
  if (!data.persona && typeof data.summary === 'string') data = { name: data.name, blurb: data.blurb, persona: data, lines: data.lines, images: data.images, credit: data.credit };
  const per = data.persona;
  if (!per || typeof per !== 'object') return new Error('Missing "persona": { "name": …, "summary": … }.');
  const name = String(data.name || per.name || '').trim();
  if (!name) return new Error('The persona needs a "name".');
  if (!String(per.summary || '').trim()) return new Error('The persona needs a "summary" (who she is and what she looks like).');
  return data;
}
function checkPersonaJson() {
  const el = $('#crJsonMsg');
  if (!$('#crJson').value.trim()) { el.textContent = ''; return; }
  const d = readPersonaJson();
  el.className = 'hint ' + (d instanceof Error ? 'err' : 'good');
  el.textContent = d instanceof Error ? d.message : `✓ ${String(d.name || d.persona.name).trim()}`;
}

let crInfo = { custom: [], builtin: [], online: false };
async function crRefresh() {
  try {
    const r = await fetch('/api/characters', { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    crInfo = { ...(await r.json()), online: true };
  } catch { crInfo = { custom: [], builtin: [], online: false }; }
  $('#crCreate').disabled = !crInfo.online;
  if (!crInfo.online) crSay('Adding characters needs the app to be started with start.bat while Node.js is installed (the plain Python server cannot save files).', 'err');
  const box = $('#crList');
  box.innerHTML = crInfo.custom.length ? '' : '<span class="hint">none yet</span>';
  for (const c of crInfo.custom) {
    const row = document.createElement('div');
    row.className = 'mine';
    row.innerHTML = `<b>${esc(c.name)}</b><span class="hint">${esc(c.id)}</span><a class="btn ghost sm" href="/api/characters/${esc(c.id)}/export" download="${esc(c.id)}.mikupack" title="Save her as one file you can share or import elsewhere">Export</a><button class="btn ghost sm">Delete</button>`;
    row.querySelector('button').onclick = async () => {
      if (!confirm(`Delete ${c.name}? Her pictures and persona are removed (her chat history stays in this browser).`)) return;
      await fetch('/api/characters/' + c.id, { method: 'DELETE' });
      await loadIndex(); showPickerCharacters(); crRefresh();
    };
    box.appendChild(row);
  }
}
$('#crPackFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const el = $('#crImportStatus');
  const say = (t, cls = '') => { el.className = 'hint ' + cls; el.textContent = t; };
  if (!crInfo.online) return say('Importing needs the app to be started with start.bat while Node.js is installed.', 'err');
  say('Importing…');
  try {
    const j = await crPut('/api/characters/import', f, false);
    PIXI.utils.clearTextureCache();
    thumbStamp = Date.now();
    await loadIndex(); showPickerCharacters(); await crRefresh();
    say(`✓ ${j.name} was added (${j.files} pictures covering ${j.tags.length} feelings).`, 'good');
  } catch (err) { say(err.message || String(err), 'err'); }
};
function openCreator() { $('#creator').classList.add('show'); crRefresh(); }
$('#creatorClose').onclick = () => $('#creator').classList.remove('show');

/** a square crop from the top of the neutral picture (where the face is) for the picker card */
async function crMakeThumb(id, file) {
  const blob = await (await fetch(`custom/characters/${id}/default/images/${file.split("/").map(encodeURIComponent).join("/")}`, { cache: 'reload' })).blob();
  const bmp = await createImageBitmap(blob);
  const side = Math.min(bmp.width, bmp.height), c = document.createElement('canvas');
  c.width = c.height = 256;
  c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, 0, side, side, 0, 0, 256, 256);
  const png = await new Promise((res) => c.toBlob(res, 'image/png'));
  await fetch(`/api/characters/${id}/thumb`, { method: 'PUT', body: png });
}
async function crPut(url, body, json) {
  const r = await fetch(url, { method: 'PUT', body, headers: json ? { 'content-type': 'application/json' } : {} });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `The app returned an error (${r.status}).`);
  return j;
}
$('#crCreate').onclick = async () => {
  const data = readPersonaJson();
  if (data instanceof Error) { crSay(data.message, 'err'); return; }
  if (!crZip) { crSay('Choose the pictures .zip first.', 'err'); return; }
  const name = String(data.name || data.persona.name).trim();
  let id = crSlug(name);
  if (crInfo.builtin.includes(id)) id += '-custom';
  const exists = crInfo.custom.some((c) => c.id === id);
  if (exists && !confirm(`You already added "${id}". Replace it with this one?`)) return;
  $('#crCreate').disabled = true;
  try {
    crSay('Unpacking the pictures…');
    const rep = await crPut(`/api/characters/${id}/pack`, crZip, false);
    crSay('Saving her persona…');
    await crPut(`/api/characters/${id}/card`, JSON.stringify(data), true);
    try { await crMakeThumb(id, rep.neutral); } catch (e) { console.warn('thumbnail skipped', e); }
    // a replaced character starts from the new persona; loaded textures of the old pictures are dropped
    try { localStorage.removeItem(`miku.chars.${id}.default.state`); } catch {}
    PIXI.utils.clearTextureCache();
    thumbStamp = Date.now();
    await loadIndex(); showPickerCharacters(); await crRefresh();
    const extra = [`${rep.files} pictures covering ${rep.tags.length} feelings (${rep.tags.join(', ')}).`];
    if (rep.ignored.length) extra.push(`Ignored (not a tag name): ${rep.ignored.join(', ')}.`);
    if (rep.skipped.length) extra.push(`Skipped (not pictures): ${rep.skipped.join(', ')}.`);
    crSay(`✓ ${name} was added.\n${extra.join('\n')}`, 'good');
    const go = document.createElement('button');
    go.className = 'btn'; go.style.cssText = 'height:36px;margin-top:10px'; go.textContent = `Talk to ${name}`;
    go.onclick = () => { $('#creator').classList.remove('show'); loadCharacter(id, 'default').catch(loadFailed); };
    $('#crStatus').appendChild(document.createElement('br')); $('#crStatus').appendChild(go);
  } catch (e) { crSay(e.message || String(e), 'err'); }
  $('#crCreate').disabled = !crInfo.online;
};


function loadFailed(e) {
  console.error(e);
  setLoading(null);
  $('#loading').style.display = '';
  $('#loading').innerHTML = `<div style="max-width:420px;text-align:center">Couldn't load the model.<br><small class="hint">${esc(String(e.message || e))}<br><br>Open this through start.bat (it needs a local web server — double-clicking index.html won't work).</small><br><br><button class="btn ghost sm" id="retryPick">Pick someone else</button></div>`;
  $('#retryPick').onclick = openPicker;
}

/** your own characters live in ./custom/characters (same layout and index.json format), kept apart from the shared project */
async function addCustomCharacters() {
  try {
    const r = await fetch('custom/characters/index.json', { cache: 'no-store' });
    if (!r.ok) return;
    const extra = (await r.json()).characters || [];
    for (const c of extra) {
      const vers = (c.versions || []).map((v) => ({ ...v, base: 'custom/characters' }));
      const have = findChar(c.id);
      if (have) have.versions.push(...vers.filter((v) => !have.versions.some((o) => o.id === v.id)));
      else index.characters.push({ ...c, versions: vers });
    }
  } catch (e) { console.warn('custom characters skipped:', e); }
}

async function loadIndex() {
  index = await (await fetch('characters/index.json')).json();
  await addCustomCharacters();
}

async function boot() {
  await loadIndex();
  app.ticker.add(positionBubble);
  const last = store.get('last', null);
  if (last && findVer(last.c, last.v)) await loadCharacter(last.c, last.v);
  else { setLoading(null); openPicker(); }
}

function settingsForActor() {
  return { hideWatermark: settings.watermark, outfit: settings.outfit, followCursor: settings.follow, boredAfter: settings.bored,
    sleepyAfter: settings.bored * 3, asleepAfter: settings.bored * 5, talkSpeed: settings.talkSpeed, autoProps: settings.autoProps };
}
const ZOOM_MAX = 1.8;
function layout() {
  if (!actor) return;
  actor.layout(app.screen.width, app.screen.height, settings.frame, settings.zoom);
  // the zoom slider runs from "whole body / whole bust in view" (this model's widest shot) to close-up
  const zmin = Math.min(1, Math.ceil(actor.zoomMin * 100) / 100), z = $('#sZoom');
  z.min = zmin; z.max = ZOOM_MAX;
  if (settings.zoom < zmin) { settings.zoom = zmin; z.value = zmin; actor.layout(app.screen.width, app.screen.height, settings.frame, settings.zoom); }
}
// PIXI only resizes on window resize; the stage also changes size when the panel opens, closes or restacks
new ResizeObserver(() => { app.resize(); layout(); }).observe(stage);
window.addEventListener('orientationchange', () => setTimeout(() => { app.resize(); layout(); }, 250));

// ------------------------------------------------------------ bubble + captions
const bubble = $('#bubble');
let current = null;
function setChip(el, e) { el.textContent = e.label; el.style.setProperty('--c', e.color); }
function onBeat(beat) {
  current = beat;
  setChip($('#bubbleChip'), EMOTIONS[beat.emotion]);
  bubble.classList.add('show');
  document.querySelectorAll('.beat').forEach((el) => el.classList.toggle('now', el.dataset.text === beat.text));
}
function showCaption(beat, n) {
  const act = beat.action ? `<span class="act">*${esc(beat.action)}*</span> ` : '';
  $('#bubbleText').innerHTML = act + esc(beat.text.slice(0, n)) + `<span class="rest">${esc(beat.text.slice(n))}</span>`;
}
function hideBubble() { bubble.classList.remove('show'); document.querySelectorAll('.beat.now').forEach((e) => e.classList.remove('now')); }
function positionBubble() {
  if (!actor || !bubble.classList.contains('show')) return;
  const f = actor.facePoint();
  const w = bubble.offsetWidth, h = bubble.offsetHeight;
  let x = f.x + f.scale * 0.09, y = f.y - h - f.scale * 0.02;
  if (x + w > app.screen.width - 12) x = Math.max(12, f.x - w - f.scale * 0.09);
  y = Math.max(12, y);
  bubble.style.left = x + 'px'; bubble.style.top = y + 'px';
}

// ------------------------------------------------------------ touching her
let pokes = [];
stage.addEventListener('pointermove', (e) => {
  if (!actor) return;
  const r = stage.getBoundingClientRect();
  const f = actor.facePoint();
  actor.lookAt((e.clientX - r.left - f.x) / (f.scale * 0.35), -(e.clientY - r.top - f.y) / (f.scale * 0.3));
  actor.lastInteraction = actor.t;
});
// ---- touch tools: what the mouse "is" when it touches her
const TOOLS = {
  auto:   { icon: '👆', label: 'Auto',   tip: 'Click her head to pat, her body to poke' },
  pat:    { icon: '🤚', label: 'Pat',    tip: 'Pat her head (hold to keep your hand there)' },
  stroke: { icon: '💞', label: 'Stroke', tip: 'Hold and drag over her face, head or body to caress her' },
  pinch:  { icon: '🤏', label: 'Pinch',  tip: 'Grab her cheek and pull, let go and it springs back' },
  tickle: { icon: '🪶', label: 'Tickle', tip: 'Scribble over her to tickle her' },
  poke:   { icon: '☝️', label: 'Poke',   tip: 'Poke her (cheeks too)' },
};
const TOUCH_LINES = {
  stroke:     ['[love:0.6] Mmm… that feels nice.', "[shy:0.7] Ehehe… you're being so gentle.", "[happy:0.7] *leans into your hand* Don't stop~"],
  cheek:      ["[shy:0.8] M-my cheek… it's getting warm.", '[flustered:0.7] *blushes* Your hand is so close…'],
  strokeBody: ["[flustered:0.8] H-hey… that's a little forward!", '[shy:0.8] E-eh? Please be gentle…'],
  pinch:      ["[pouty:0.7] Ow, ow! My cheek isn't a toy!", '[awkward:0.6] Hey! That stings a little…', '[playful:0.7] Ehehe, stretchy cheeks, huh?'],
  tickle:     ["[laugh:0.9] Hahaha! S-stop, that tickles!", "[laugh:0.8] Ahaha! N-not there!"],
  cheekPoke:  ['[surprised:0.6] Eh? My cheek?', '[shy:0.6] Hm? Why my cheek?'],
};
const tline = (k) => { const l = L()[k] || TOUCH_LINES[k]; return Array.isArray(l) ? oneOf(l) : l; };
let lastReact = -99;
/** a spoken reaction, but never while she is already talking and not too often */
function react(key, gap = 3) {
  if (performer.busy || brain.thinking || actor.t - lastReact < gap) return;
  lastReact = actor.t;
  performer.perform(tline(key));
}
/** show how she feels while she is being touched (not while she is mid-sentence) */
const feel = (emo, i = 0.7, hold = 1.6) => { if (!performer.busy && !brain.thinking) actor.setEmotion(emo, i, { hold, noGesture: true }); };
const toolbar = $('#tools');
function setTool(k) {
  settings.touchTool = TOOLS[k] ? k : 'auto';
  stage.dataset.tool = settings.touchTool;
  toolbar.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.tool === settings.touchTool));
  save();
}
for (const [k, t] of Object.entries(TOOLS)) {
  const b = document.createElement('button');
  b.dataset.tool = k; b.title = t.tip; b.innerHTML = `<span>${t.icon}</span><small>${t.label}</small>`;
  b.onclick = () => setTool(k);
  toolbar.appendChild(b);
}
setTool(settings.touchTool);

let tch = null;   // the pointer session while a touch tool is held down
stage.addEventListener('pointerdown', (e) => {
  if (!actor || e.target !== app.view) return;
  const r = stage.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const z = actor.touchZone(x, y);
  if (!z) return;
  const tool = settings.touchTool || 'auto';
  const wasAsleep = actor.emotion === 'asleep';
  actor.poke();
  const onHead = z.zone !== 'body';
  if (tool === 'auto' || tool === 'poke' || tool === 'pat') {
    if (tool === 'poke' || (tool === 'auto' && !onHead)) {
      actor.playGesture('flinch', 0.6);
      if (tool === 'poke') actor.nudge(z.fx, z.fy);
    } else actor.playGesture('headPat');
    if (tool === 'pat' && onHead) beginTouch(e, 'pat', z);
    if (performer.busy || brain.thinking) return;   // react physically, but don't interrupt her talking
    if (wasAsleep) return performer.perform(L().wake);
    if (onHead && tool !== 'poke') return react('pat', 2.5);
    if (tool === 'poke' && z.zone.startsWith('cheek')) return react('cheekPoke', 2);
    pokes = pokes.filter((t) => actor.t - t < 4); pokes.push(actor.t);
    if (pokes.length >= 3) performer.perform(oneOf(L().pokeMany));
    else if (pokes.length === 2) performer.perform(L().pokeTwice);
    else performer.perform(oneOf(L().poke));
    return;
  }
  if (wasAsleep) return performer.perform(L().wake);
  if (tool === 'pinch' && !(z.zone === 'face' || z.zone.startsWith('cheek'))) { actor.playGesture('flinch', 0.6); return react('poke', 2); }
  beginTouch(e, tool, z);
});
function beginTouch(e, tool, z) {
  const r = stage.getBoundingClientRect();
  tch = { id: e.pointerId, tool, x: e.clientX - r.left, y: e.clientY - r.top, path: 0, pull: 0, zone: z.zone };
  actor.touch = { tool, zone: z.zone, fx: z.fx, fy: z.fy, gx: z.fx, gy: z.fy, grab: tool === 'pinch', down: true, speed: 0 };
  try { app.view.setPointerCapture(e.pointerId); } catch {}
  if (tool === 'pat') feel('shy', 0.7, 2.5);
  if (tool === 'stroke') feel(z.zone === 'body' ? 'flustered' : 'love', 0.7, 2);
}
stage.addEventListener('pointermove', (e) => {
  if (!tch || e.pointerId !== tch.id || !actor.touch) return;
  const r = stage.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const d = Math.hypot(x - tch.x, y - tch.y);
  tch.x = x; tch.y = y; tch.path += d;
  const T = actor.touch, rel = actor.faceRel(x, y), z = actor.touchZone(x, y);
  T.fx = rel.fx; T.fy = rel.fy;
  T.speed = Math.min(1500, T.speed * 0.6 + d * 60);
  if (z && tch.tool !== 'pinch') T.zone = tch.zone = z.zone;
  actor.lastInteraction = actor.t;
  if (tch.tool === 'pinch') { tch.pull = Math.max(tch.pull, Math.hypot(rel.fx - T.gx, rel.fy - T.gy)); if (tch.pull > 0.3) feel('pouty', 0.8, 1.8); }
  if (tch.tool === 'stroke') feel(tch.zone === 'body' ? 'flustered' : tch.zone.startsWith('cheek') ? 'shy' : 'love', 0.7, 2);
  if (tch.tool === 'stroke' && tch.path > 260) {
    tch.path = 0;
    react(tch.zone === 'body' ? 'strokeBody' : tch.zone.startsWith('cheek') ? 'cheek' : 'stroke', 4.5);
  }
  if (tch.tool === 'tickle' && tch.path > 420) {
    tch.path = 0;
    actor.playGesture('giggle', 0.7);
    actor.setEmotion('laugh', 0.8, { hold: 2, noGesture: true });
    react('tickle', 3.5);
  }
});
function endTouch(e) {
  if (!tch || e.pointerId !== tch.id) return;
  if (tch.tool === 'pinch' && tch.pull > 0.45) { actor.playGesture('flinch', 0.4); react('pinch', 2); }
  actor.touch = null; tch = null;
  try { app.view.releasePointerCapture(e.pointerId); } catch {}
}
stage.addEventListener('pointerup', endTouch);
stage.addEventListener('pointercancel', endTouch);
stage.addEventListener('wheel', (e) => {
  e.preventDefault(); // zoom only: don't scroll the page or browser-zoom (ctrl+wheel)
  settings.zoom = Math.min(ZOOM_MAX, Math.max(+$('#sZoom').min || 0.3, settings.zoom * (e.deltaY < 0 ? 1.05 : 0.95)));
  $('#sZoom').value = settings.zoom; save(); layout();
}, { passive: false });
const oneOf = (a) => a[(Math.random() * a.length) | 0];

// ------------------------------------------------------------ chat
const log = $('#log');
function renderLog() {
  log.innerHTML = history.length ? '' : `<p class="hint">${activeGroup ? 'A new group chat. Say something, or press Speak to let someone start.' : `Say hi to ${esc(settings.character.name || 'her')}! She replies through the AI chosen below and acts out every sentence.`}</p>`;
  history.forEach((m, i) => addMsg(m.role === 'user' ? 'user' : 'miku', m.content, '', i, activeGroup && m.role !== 'user' ? m.name : ''));
  refreshTools();
}
function addMsg(who, text, cls = '', index, label = '') {
  const el = document.createElement('div');
  el.className = `msg ${who} ${cls}`;
  if (index !== undefined) el.dataset.i = index;
  if (label) el.dataset.who = label;
  if (who === 'miku') fillMiku(el, text); else el.textContent = text;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}
/** the little buttons under each message: edit, branch, rewind, and (on her last reply) swipe through other versions / regenerate / continue */
function refreshTools() {
  const lastAi = history.length - 1;
  for (const el of log.querySelectorAll('.msg[data-i]')) {
    el.querySelector('.tools')?.remove();
    const i = +el.dataset.i, m = history[i];
    if (!m || el.classList.contains('err')) continue;
    const isLast = i === lastAi && m.role === 'assistant';
    el.classList.toggle('last', isLast);
    const t = document.createElement('div');
    t.className = 'tools';
    const btn = (act, label, title) => `<button data-act="${act}" title="${title}">${label}</button>`;
    let h = '';
    if (isLast) {
      const n = m.alts?.length || 1, k = (m.alt ?? 0) + 1;
      if (n > 1) h += btn('prev', '◀', 'Previous version') + `<span class="alt">${k}/${n}</span>` + btn('next', '▶', k < n ? 'Next version' : 'Make a new version');
      h += btn('regen', '↻ Regenerate', 'Another answer to the same message (the old one stays, swipe back to it)');
      h += btn('cont', 'Continue', 'Let her carry on from where this message stops');
    }
    h += btn('edit', 'Edit', 'Change this message') + btn('branch', 'Branch', 'Start a copy of the chat that ends at this message, to take the story another way') + btn('rewind', m.role === 'user' ? 'Rewind & retype' : 'Delete from here', 'Remove this message and everything after it');
    t.innerHTML = h;
    el.appendChild(t);
  }
}
log.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  const el = b?.closest('.msg');
  if (!b || !el || brain.thinking || groupBusy) return;
  const i = +el.dataset.i, act = b.dataset.act;
  if (act === 'regen') regenerate();
  else if (act === 'cont') continueReply();
  else if (act === 'prev') swipe(-1);
  else if (act === 'next') swipe(1);
  else if (act === 'edit') editMsg(i);
  else if (act === 'branch') branchFrom(i);
  else if (act === 'rewind') rewindTo(i);
  else if (act === 'save') saveEdit(i, el.querySelector('textarea.edit').value);
  else if (act === 'cancel') renderLog();
});
function editMsg(i) {
  const el = log.querySelector(`.msg[data-i="${i}"]`);
  el.innerHTML = '<textarea class="edit"></textarea><div class="tools" style="display:flex"><button data-act="save">Save</button><button data-act="cancel">Cancel</button></div>';
  const ta = el.querySelector('textarea');
  ta.value = history[i].content; ta.focus();
}
function saveEdit(i, text) {
  text = text.trim();
  if (text) {
    const m = history[i];
    m.content = text;
    if (m.alts) m.alts[m.alt ?? 0] = text;
    saveHistory();
  }
  renderLog();
}
function rewindTo(i) {
  const gone = history.length - i;
  if (gone > 2 && !confirm(`Remove this message and the ${gone - 1} after it?`)) return;
  const m = history[i];
  history.length = i;
  saveHistory(); renderLog(); refreshChatBar();
  if (m.role === 'user') { $('#chatInput').value = m.content; $('#chatInput').focus(); }
}
function swipe(dir) {
  const m = history[history.length - 1];
  if (!m || m.role !== 'assistant' || !m.alts) return;
  if (dir > 0 && m.alt >= m.alts.length - 1) return regenerate();
  m.alt = (m.alt + dir + m.alts.length) % m.alts.length;
  m.content = m.alts[m.alt];
  saveHistory(); renderLog();
  performer.stop(); actor.poke(); performer.perform(m.content);
}
/** group chats: whoever wrote that message has to be on stage to redo or continue it */
async function backToSpeaker(m) {
  if (!activeGroup || !m.speaker) return;
  const who = activeGroup.members.find((x) => `${x.c}.${x.v}` === m.speaker);
  if (who) await ensureSpeaker(who.c, who.v);
}
/** another answer to the same message; the previous one is kept as an alternative */
async function regenerate() {
  const prev = history[history.length - 1];
  if (!prev || prev.role !== 'assistant' || brain.thinking || groupBusy || !actor) return;
  await backToSpeaker(prev);
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  history.pop();
  [...log.querySelectorAll('.msg')].pop()?.remove();
  respond(prev, lastUser?.content || '');
}
/** carry on from where her last message stops (it was cut off, or you want more) */
async function continueReply() {
  const m = history[history.length - 1];
  if (!m || m.role !== 'assistant' || brain.thinking || groupBusy || !actor) return;
  await backToSpeaker(m);
  performer.stop(); actor.poke();
  brain.thinking = true; $('#chatSend').disabled = true;
  bubble.classList.add('show'); setChip($('#bubbleChip'), EMOTIONS.thinking); $('#bubbleText').textContent = '…';
  let add = '';
  try {
    performer.beginStream();
    for await (const d of brain.stream(apiHistory(history.slice(-24), apiOpts()), { nudge: 'Continue your last message from exactly where it stopped. Write only the continuation and do not repeat anything.' })) { add += d; performer.pushStream(d); }
    performer.endStream();
    add = add.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (!add) throw new Error('The model returned nothing more.');
    add = sanitize(add, settings.character) || add;
    m.content = `${m.content.trimEnd()} ${add}`.trim();
    if (m.alts) m.alts[m.alt ?? 0] = m.content;
    saveHistory();
  } catch (err) {
    performer.stop();
    addMsg('miku', explain(err), 'err');
  } finally {
    brain.thinking = false; $('#chatSend').disabled = false;
    const errEl = log.querySelector('.msg.err'); const errText = errEl?.textContent;
    renderLog();
    if (errText) addMsg('miku', errText, 'err');
  }
}
/** a copy of this chat that ends at message i, opened as its own chat: a second storyline from that point */
function branchFrom(i) {
  const src = activeGroup || curChat();
  const b = branchChat(src, i, activeGroup ? groups.list : chats.list);
  if (activeGroup) { groups.list.push(b); activeGroup = b; } else { chats.list.push(b); chats.current = b.id; }
  history = b.messages;
  saveHistory(); renderLog(); refreshChatBar();
}
function propChip(b) {
  if (!b.prop) return '';
  const name = b.prop.name === 'none' ? 'Put away' : b.prop.name === 'random' ? 'Random prop' : PROPS[b.prop.name]?.label;
  return name ? `<span class="chip" style="--c:#6c7a99">${name}${b.prop.auto ? ' (auto)' : ''}</span>` : '';
}
function fillMiku(el, raw) {
  const beats = toBeats(raw);
  const clean = beats.map((b) => (b.action ? `<i>*${esc(b.action)}*</i> ` : '') + esc(b.text)).join(' ');
  el.innerHTML = (el.dataset.who ? `<div class="who">${esc(el.dataset.who)}</div>` : '') + clean + '<div class="chips">' + beats.map((b) => { const e = EMOTIONS[b.emotion]; return `<span class="chip" style="--c:${e.color}">${e.label}</span>` + propChip(b); }).join('') + '</div>';
}

async function sendChat() {
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text || !actor || brain.thinking || groupBusy) return;
  input.value = '';
  actor.poke();
  history.push({ role: 'user', content: text });
  if (captureFacts(memory, text)) { saveMemory(); renderMemory(); }
  if (log.querySelector('.hint')) log.innerHTML = '';
  addMsg('user', text, '', history.length - 1);
  if (activeGroup) { saveHistory(); await groupRound(text); return; }
  await respond(null, text);
}
const apiOpts = () => ({ group: !!activeGroup, selfId: cur ? `${cur.cid}.${cur.vid}` : '', userLabel: settings.userName.trim() || 'User' });
/** ask the AI for her answer to the last user message and act it out. `prev` = the answer being replaced (regenerate), kept as an alternative.
 *  Resolves to true when she answered. */
async function respond(prev, text) {
  performer.stop();
  actor.setEmotion('thinking', 0.6);
  bubble.classList.add('show'); setChip($('#bubbleChip'), EMOTIONS.thinking); $('#bubbleText').textContent = '…';
  const speakerId = `${cur.cid}.${cur.vid}`, speakerName = settings.character.name || cur.char.name;
  const el = addMsg('miku', '', '', history.length, activeGroup ? speakerName : '');
  el.textContent = '…';
  $('#chatSend').disabled = true; brain.thinking = true;
  let reply = '', issues = [], done = false;
  try {
    const hist = apiHistory(history.slice(-24), apiOpts());
    if (settings.replyCheck === 'strict') {
      ({ reply, issues } = await generateChecked(hist, text, el));
      if (!reply) throw new Error('The model returned an empty reply.');
      fillMiku(el, reply);
      performer.perform(reply);
    } else {
      performer.beginStream();
      for await (const d of brain.stream(hist)) {
        reply += d;
        performer.pushStream(d);
        fillMiku(el, reply.replace(/<think>[\s\S]*?(<\/think>|$)/g, ''));
        log.scrollTop = log.scrollHeight;
      }
      performer.endStream();
      reply = reply.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      if (!reply) throw new Error('The model returned an empty reply.');
      issues = checkReply(reply, settings.character).issues;
      reply = sanitize(reply, settings.character) || reply; // keep history clean so bad habits don't snowball
    }
    if (issues.length) noteIssues(el, issues);
    const msg = { role: 'assistant', content: reply };
    if (activeGroup) { msg.speaker = speakerId; msg.name = speakerName; }
    if (prev) { const alts = [...(prev.alts || [prev.content]), reply]; msg.alts = alts; msg.alt = alts.length - 1; }
    history.push(msg);
    saveHistory();
    done = true;
    foldMemory();   // in the background: older messages become memory
  } catch (err) {
    if (prev) history.push(prev); else if (!activeGroup) history.pop();   // a failed answer leaves the chat as it was
    renderLog();
    if (!prev && !activeGroup) $('#chatInput').value = text;
    addMsg('miku', explain(err), 'err');
    performer.perform(L().error);
  } finally {
    $('#chatSend').disabled = false; brain.thinking = false;
    refreshTools(); refreshChatBar();
  }
  return done;
}

// ---- group chats: several characters in one conversation; the stage shows whoever is speaking ----
let groupBusy = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitIdle() { for (let i = 0; i < 900 && performer?.busy; i++) await sleep(100); }
async function ensureSpeaker(c, v) {
  if (cur && cur.cid === c && cur.vid === v) return;
  await loadCharacter(c, v, { group: true, quiet: true });
}
async function groupTurn(m, text) {
  await waitIdle();
  await ensureSpeaker(m.c, m.v);
  return respond(null, text);
}
async function groupRound(text) {
  groupBusy = true; $('#chatSend').disabled = true;
  try {
    for (const m of pickSpeakers(activeGroup, text)) { if (!(await groupTurn(m, text))) break; }
    await waitIdle();
  } finally { groupBusy = false; $('#chatSend').disabled = false; }
}
$('#grpSpeak').onclick = async () => {
  if (!activeGroup || brain.thinking || groupBusy) return;
  const m = activeGroup.members[+$('#grpWho').value];
  groupBusy = true; $('#chatSend').disabled = true;
  try { await groupTurn(m, [...history].reverse().find((x) => x.role === 'user')?.content || ''); await waitIdle(); }
  finally { groupBusy = false; $('#chatSend').disabled = false; }
};
$('#grpMode').onchange = () => { if (activeGroup) { activeGroup.mode = $('#grpMode').value; saveHistory(); } };

// the group maker
const GM = $('#groupMaker');
$('#groupNew').onclick = () => {
  $('#chatMenu').style.display = 'none';
  $('#gmList').innerHTML = index.characters.flatMap((c) => c.versions.map((v) => {
    const label = c.versions.length > 1 ? `${c.name} · ${v.name}` : c.name;
    return `<label class="check"><input type="checkbox" value="${esc(c.id)}|${esc(v.id)}" ${cur && cur.cid === c.id && cur.vid === v.id ? 'checked' : ''}> ${esc(label)}</label>`;
  })).join('');
  $('#gmName').value = ''; $('#gmMsg').textContent = '';
  GM.classList.add('show');
};
$('#gmClose').onclick = () => GM.classList.remove('show');
$('#gmStart').onclick = async () => {
  const picked = [...$('#gmList').querySelectorAll('input:checked')].map((i) => i.value.split('|'));
  if (picked.length < 2) { $('#gmMsg').textContent = 'Pick at least two characters.'; return; }
  $('#gmStart').disabled = true; $('#gmMsg').textContent = 'Gathering everyone…';
  try {
    const members = [];
    for (const [c, v] of picked) {
      const cfg = await (await fetch(dirOf(c, v) + 'character.json')).json();
      const saved = store.get(`chars.${c}.${v}.state`, null)?.character || {};
      const p = { ...cfg.persona, ...saved };
      members.push({ c, v, name: p.name || findChar(c).name, summary: String(p.summary || '').slice(0, 300) });
    }
    const g = { ...newChat(uniqueTitle(groups.list, $('#gmName').value.trim() || members.map((m) => m.name).join(' + ')).slice(0, 80)), members, mode: 'all' };
    groups.list.push(g); activeGroup = g; history = g.messages;
    store.set('groups', groups);
    GM.classList.remove('show');
    const first = members.find((m) => cur && m.c === cur.cid && m.v === cur.vid) || members[0];
    await loadCharacter(first.c, first.v, { group: true, quiet: true });
  } catch (e) { $('#gmMsg').textContent = 'Could not start: ' + (e.message || e); }
  $('#gmStart').disabled = false;
};

// ---- the chat bar: several chats per character (and groups), rename / delete / export / import
const curChat = () => chats.list.find((c) => c.id === chats.current) || chats.list[0];
const container = () => activeGroup || curChat();
function refreshChatBar() {
  if (!cur || !chats) return;
  const o = (val, c, on) => `<option value="${val}" ${on ? 'selected' : ''}>${esc(c.title)} (${c.messages.length})</option>`;
  let h = `<optgroup label="${esc(cur.char.name)}">${chats.list.map((c) => o('s:' + c.id, c, !activeGroup && c.id === chats.current)).join('')}</optgroup>`;
  if (groups.list.length) h += `<optgroup label="Group chats">${groups.list.map((g) => o('g:' + g.id, g, activeGroup === g)).join('')}</optgroup>`;
  $('#chatPick').innerHTML = h;
  const gb = $('#groupBar');
  gb.style.display = activeGroup ? 'flex' : 'none';
  if (activeGroup) {
    const last = activeGroup.messages.length ? activeGroup.members.findIndex((m) => `${m.c}.${m.v}` === [...activeGroup.messages].reverse().find((x) => x.speaker)?.speaker) : -1;
    $('#grpWho').innerHTML = activeGroup.members.map((m, i) => `<option value="${i}">${esc(m.name)}</option>`).join('');
    $('#grpWho').value = String((last + 1) % activeGroup.members.length);
    $('#grpMode').value = activeGroup.mode || 'all';
  }
}
async function openChat(val) {
  const kind = val.slice(0, 1), id = val.slice(2);
  if (kind === 's') {
    activeGroup = null; chats.current = id; history = curChat().messages;
    store.set(`chars.${cur.key}.chats`, chats); renderLog(); refreshChatBar();
  } else {
    const g = groups.list.find((x) => x.id === id);
    if (!g) return;
    activeGroup = g; history = g.messages;
    const lastId = [...g.messages].reverse().find((m) => m.speaker)?.speaker;
    const m = g.members.find((x) => `${x.c}.${x.v}` === lastId) || g.members.find((x) => cur && x.c === cur.cid && x.v === cur.vid) || g.members[0];
    if (cur.cid === m.c && cur.vid === m.v) { renderLog(); refreshChatBar(); } else await loadCharacter(m.c, m.v, { group: true, quiet: true });
  }
}
$('#chatPick').onchange = () => { if (!brain.thinking && !groupBusy) openChat($('#chatPick').value); else refreshChatBar(); };
$('#chatNew').onclick = () => {
  if (!cur || brain.thinking || groupBusy) return;
  const c = newChat(uniqueTitle(chats.list, `Chat ${chats.list.length + 1}`));
  chats.list.push(c); chats.current = c.id; activeGroup = null; history = c.messages;
  store.set(`chars.${cur.key}.chats`, chats); renderLog(); refreshChatBar();
  performer.stop(); setTimeout(() => performer.perform(openingLine()), 300);
};
$('#chatMore').onclick = () => { const m = $('#chatMenu'); m.style.display = m.style.display === 'flex' ? 'none' : 'flex'; };
const download = (name, text, type) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
const fileSlug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'chat';
$('#chatRename').onclick = () => {
  const c = container(), t = prompt('Name this chat', c.title);
  if (t && t.trim()) { c.title = t.trim().slice(0, 80); saveHistory(); refreshChatBar(); }
};
$('#chatDelete').onclick = async () => {
  if (brain.thinking || groupBusy) return;
  const c = container();
  if (!confirm(`Delete "${c.title}" (${c.messages.length} messages)?`)) return;
  if (activeGroup) {
    groups.list = groups.list.filter((g) => g !== c); store.set('groups', groups);
    activeGroup = null; history = curChat().messages; renderLog(); refreshChatBar();
  } else if (chats.list.length === 1) { c.messages.length = 0; saveHistory(); renderLog(); refreshChatBar(); }
  else { chats.list = chats.list.filter((x) => x !== c); chats.current = chats.list[0].id; history = curChat().messages; saveHistory(); renderLog(); refreshChatBar(); }
};
$('#chatExportTxt').onclick = () => { const c = container(); download(`${fileSlug(c.title)}.txt`, exportText(c, { user: settings.userName.trim() || 'User', char: settings.character.name || cur.char.name }), 'text/plain'); };
$('#chatExportJson').onclick = () => { const c = container(); download(`${fileSlug(c.title)}.chat.json`, exportJson(c), 'application/json'); };
$('#chatImportFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !cur) return;
  try {
    const c = parseImportedChat(await f.text(), chats.list);
    chats.list.push(c); chats.current = c.id; activeGroup = null; history = c.messages;
    store.set(`chars.${cur.key}.chats`, chats); renderLog(); refreshChatBar();
  } catch (err) { alert(err.message || String(err)); }
};

// ---- what the AI receives (Settings → AI brain → preview)
$('#pvBtn').onclick = () => {
  if (!cur) return;
  const msgs = brain.messages(apiHistory(history.slice(-24), apiOpts()));
  const chars = msgs.reduce((n, m) => n + m.content.length, 0);
  $('#pvText').textContent = msgs.map((m) => `══ ${m.role.toUpperCase()} ══\n${m.content}`).join('\n\n');
  $('#pvInfo').textContent = `${msgs.length} messages, about ${Math.round(chars / 4)} tokens in, up to ${settings.maxTokens} out. Sampler: ${JSON.stringify(brain.sampling())}`;
};
// ---- persona check -------------------------------------------------
async function collect(hist, note) { let out = ''; for await (const d of brain.stream(hist, { note })) out += d; return out; }
/** strict mode: generate silently, check, regenerate once on hard failures, optionally ask the model to judge */
async function generateChecked(hist, userMsg, el) {
  const ch = settings.character;
  let raw = await collect(hist, '');
  let rep = checkReply(raw, ch);
  let issues = rep.issues;
  if (rep.hard) {
    raw = await collect(hist, `Your last attempt was rejected: ${rep.issues.filter((i) => i.hard).map((i) => i.msg).join('; ')}. Answer again fully in character as ${ch.name}.`);
    rep = checkReply(raw, ch);
    issues = [{ code: 'retried', hard: false, msg: 'regenerated once' }, ...rep.issues];
  }
  let reply = sanitize(raw, ch);
  if (settings.llmJudge && reply) {
    try {
      const v = parseVerdict(await brain.complete(judgeMessages(ch, reply, userMsg)));
      if (!v.ok) { reply = sanitize(v.fix, ch) || reply; issues = [...issues, { code: 'judge', hard: false, msg: 'rewritten by in-character check' }]; }
    } catch { /* judge unavailable: keep the rule-checked reply */ }
  }
  return { reply, issues };
}
function noteIssues(el, issues) {
  const box = el.querySelector('.chips'); if (!box) return;
  const seen = new Set();
  for (const i of issues) {
    if (seen.has(i.code)) continue; seen.add(i.code);
    const c = document.createElement('span');
    c.className = 'chip'; c.style.setProperty('--c', i.hard ? '#e07070' : '#e0a35f'); c.title = i.msg;
    c.textContent = '⚠ ' + i.msg; box.appendChild(c);
  }
}
function explain(err) {
  const msg = String(err.message || err);
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) {
    return `Couldn't connect to ${settings.baseUrl}.\n` + (settings.provider === 'ollama'
      ? 'Is Ollama running? Install it from ollama.com, then run:  ollama pull ' + settings.model
      : 'Check the URL and that the server is running.');
  }
  if (/404/.test(msg) && settings.provider === 'ollama') return `Model "${settings.model}" isn't installed. Run:  ollama pull ${settings.model}`;
  return msg;
}
$('#chatSend').onclick = sendChat;
$('#chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } });

// ------------------------------------------------------------ act tab
function analyse() {
  const beats = toBeats($('#actInput').value);
  $('#beats').innerHTML = beats.map((b) => {
    const e = EMOTIONS[b.emotion];
    return `<div class="beat" data-text="${esc(b.text)}"><span class="chip" style="--c:${e.color}">${e.label}</span><span>${b.action ? `<i>*${esc(b.action)}*</i> ` : ''}${esc(b.text)}</span>
      <small>${Math.round(b.intensity * 100)}% · from ${b.source}${b.gesture ? ' · gesture: ' + b.gesture : ''}${b.prop ? ` · prop: ${b.prop.name}${b.prop.name !== 'none' ? ' (' + b.prop.mode + ')' : ''}${b.prop.auto ? ' auto' : ''}` : ''}</small></div>`;
  }).join('');
  return beats;
}
$('#actInput').addEventListener('input', analyse);
$('#actGo').onclick = () => { actor.poke(); analyse(); performer.perform($('#actInput').value); };
$('#actStop').onclick = () => { performer.stop(); hideBubble(); };
analyse();

// ------------------------------------------------------------ map tab
const SAMPLES = {
  neutral: 'Okay, got it.', happy: 'That sounds really nice!', excited: 'No way, that is so exciting!!', laugh: 'Hahaha, that is hilarious!',
  playful: 'Hehe~ gotcha.', love: 'I really care about you, you know.', shy: 'Um… you think so?', flustered: 'Kyaa, that is too cute!',
  surprised: 'Wait, what?!', amazed: 'Wow… it\'s so beautiful.', curious: 'Ooh, tell me more?', confused: 'Huh? What do you mean?',
  thinking: 'Hmm… let me think.', sad: 'That makes me a little sad…', crying: 'I can\'t stop crying…', angry: 'That is so unfair!',
  pouty: 'Hmph. Whatever.', nervous: 'I-I\'m a little scared…', awkward: 'Oops… my bad.', tired: 'I\'m so sleepy…', bored: 'Meh… nothing to do.',
  deadpan: 'Wow. Great.', proud: 'Leave it to me!', apologetic: 'I\'m really sorry.', grateful: 'Thank you so much.', greeting: 'Hello hello!',
  agree: 'Yes, exactly!', disagree: 'Nope, I don\'t think so.', asleep: '',
  possessive: 'You\'re mine forever, okay?', magical: 'Sparkle power, transform!', determined: 'I won\'t give up!',
  innocent: 'Who, me? I didn\'t do anything~', mischievous: 'Hehe… I have a surprise for you.', shocked: 'No no no, that\'s impossible!',
  disgusted: 'Ew, gross!', relieved: 'Phew… what a relief.', hopeful: 'I hope we can go together someday.',
  jealous: 'Who was that girl?', lonely: 'It gets lonely when you\'re gone…', panicked: 'Oh no oh no, what do I do?!',
};
function renderMap() {
  $('#emoGrid').innerHTML = Object.entries(EMOTIONS).map(([k, e]) => `<button data-emo="${k}" style="--c:${e.color}"><i></i>${e.label}</button>`).join('');
  $('#propMode').innerHTML = Object.entries(PROP_MODES).map(([k, m]) => `<option value="${k}">${m.label}</option>`).join('');
  $('#propGrid').innerHTML = Object.entries(PROPS).map(([k, p]) => `<button data-prop="${k}" style="--c:#8fa3c8"><i></i>${p.label}</button>`).join('');
  const names = Object.keys(PROPS);
  $('#propsBox').style.display = names.length ? '' : 'none';
  $('#propPaintRow').style.display = cur.rig.paintParam ? '' : 'none';
  $('#propHint').innerHTML = names.length
    ? `In chat she uses ${names.slice(0, 2).map((n) => `<b>[prop:${n}]</b>`).join(', ')}${cur.rig.paintParam ? '' : ''} or actions like <b>*${names.includes('hammer') ? 'pulls out her hammer' : names.includes('fanOpen') ? 'raises her fan' : 'takes out her ' + names[0]}*</b>.`
    : '';
}
$('#gestGrid').innerHTML = Object.keys(GESTURES).map((k) => `<button data-gest="${k}" style="--c:#5fe0d6"><i></i>${k}</button>`).join('');
$('#emoGrid').onclick = (e) => {
  const k = e.target.closest('button')?.dataset.emo; if (!k) return;
  actor.poke();
  if (k === 'asleep') { performer.stop(); hideBubble(); actor.setEmotion('asleep', 1, { hold: 8 }); return; }
  performer.perform(`[${k}:0.9] ${SAMPLES[k] || ''}`);
};
$('#propGrid').onclick = (e) => {
  const k = e.target.closest('button')?.dataset.prop; if (!k) return;
  actor.poke();
  if (cur.rig.outfits?.[settings.outfit]?.noProps) return performer.perform(L().noProps);
  actor.setProp(k, $('#propMode').value, { paint: $('#propPaint').checked, hold: 60 });
};
$('#propMode').onchange = () => { if (actor.prop) actor.setProp(actor.prop.name, $('#propMode').value, { paint: actor.prop.paint, hold: 60 }); };
$('#propPaint').onchange = () => { if (actor.prop) actor.prop.paint = $('#propPaint').checked; };
$('#propAway').onclick = () => { actor.poke(); actor.setProp('none'); };
$('#gestGrid').onclick = (e) => { const k = e.target.closest('button')?.dataset.gest; if (k) { actor.poke(); actor.playGesture(k); } };

// ------------------------------------------------------------ tabs + panel
document.querySelectorAll('nav button').forEach((b) => b.onclick = () => {
  document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.id === 'tab-' + b.dataset.tab));
});
$('#toggle').onclick = () => { document.body.classList.toggle('collapsed'); store.set('collapsed', document.body.classList.contains('collapsed')); };
if (store.get('collapsed', false)) document.body.classList.add('collapsed');

// ------------------------------------------------------------ settings tab
const voices = () => ('speechSynthesis' in window ? speechSynthesis.getVoices() : []);
function fillVoices() {
  const vs = voices();
  $('#sVoice').innerHTML = '<option value="">Default</option>' + vs.map((v) => `<option ${v.name === settings.voice ? 'selected' : ''}>${esc(v.name)}</option>`).join('');
}
if ('speechSynthesis' in window) { speechSynthesis.onvoiceschanged = fillVoices; fillVoices(); }

$('#sProvider').innerHTML = Object.entries(PROVIDERS).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join('');
applySettings.prov = settings.provider;
const bind = [
  ['#sProvider', 'provider'], ['#sBaseUrl', 'baseUrl'], ['#sModel', 'model'], ['#sKey', 'apiKey'], ['#sReplyCheck', 'replyCheck'], ['#sJudge', 'llmJudge', 'checked'],
  ['#sTts', 'tts', 'checked'], ['#sVoice', 'voice'], ['#sPitch', 'pitch', 'num'], ['#sFrame', 'frame'], ['#sZoom', 'zoom', 'num'],
  ['#sOutfit', 'outfit'], ['#sFollow', 'follow', 'checked'], ['#sAutoProps', 'autoProps', 'checked'], ['#sPicTags', 'picTagsOnly', 'checked'], ['#sClock', 'clock', 'checked'], ['#sWatermark', 'watermark', 'checked'], ['#sTransparent', 'transparent', 'checked'],
  ['#sBored', 'bored', 'num'], ['#sTalk', 'talkSpeed', 'num'], ['#sTemp', 'temperature', 'num'], ['#sTopP', 'topP', 'num'], ['#sFreq', 'frequencyPenalty', 'num'], ['#sPres', 'presencePenalty', 'num'], ['#sUserName', 'userName'], ['#sUserDesc', 'userDesc'], ['#sMaxTokens', 'maxTokens', 'num'],
];
for (const [sel, key, kind] of bind) {
  const el = $(sel);
  if (kind === 'checked') el.checked = !!settings[key]; else el.value = settings[key];
  el.addEventListener(el.tagName === 'SELECT' || kind === 'checked' ? 'change' : 'input', () => {
    settings[key] = kind === 'checked' ? el.checked : kind === 'num' ? parseFloat(el.value) : el.value;
    if (key === 'provider') {
      // the custom proxy keeps its own URL, model and key while you try other providers
      if (applySettings.prov === 'custom') settings.custom = { baseUrl: settings.baseUrl, model: settings.model, apiKey: settings.apiKey };
      const p = PROVIDERS[settings.provider];
      if (settings.provider === 'custom') {
        const c = settings.custom || {};
        for (const [k, sel] of [['baseUrl', '#sBaseUrl'], ['model', '#sModel'], ['apiKey', '#sKey']]) { settings[k] = c[k] || ''; $(sel).value = settings[k]; }
      } else if (applySettings.prov === 'custom') settings.apiKey = '', $('#sKey').value = '';
      applySettings.prov = settings.provider;
      if (p.baseUrl) { settings.baseUrl = p.baseUrl; $('#sBaseUrl').value = p.baseUrl; }
      if (p.model) { settings.model = p.model; $('#sModel').value = p.model; }
    }
    if (key === 'outfit') outfitMeta = { since: Date.now(), byHer: false };
    save(); applySettings();
  });
}
// ---- character editor ----------------------------------------------
const CH_FIELDS = [['lorebook', 'lore'], ['name'], ['summary'], ['traits'], ['speechStyle'], ['likes'], ['dislikes'], ['relationship'], ['boundaries'], ['extra'],
  ['examples', 'lines'], ['favEmotions'], ['avoidEmotions'], ['favProps'], ['avoidProps']];
function chWarn() {
  const c = settings.character, bits = [];
  const ue = [...unknownEmotions(c.favEmotions), ...unknownEmotions(c.avoidEmotions)], up = [...unknownProps(c.favProps), ...unknownProps(c.avoidProps)];
  if (ue.length) bits.push('Unknown emotions: ' + ue.join(', '));
  if (up.length) bits.push('Unknown props: ' + up.join(', '));
  $('#chWarn').textContent = bits.join(' \u00b7 ');
}
const chShow = (key, kind) => ($('#ch_' + key).value = kind === 'lore' ? lorebookToText(settings.character.lorebook) : kind === 'lines' ? (settings.character[key] || []).join('\n') : settings.character[key] || '');
/** (re)fill the editor for the character that was just loaded; oninput replaces the old handlers */
function bindCharacterEditor() {
  for (const [key, kind] of CH_FIELDS) {
    chShow(key, kind);
    $('#ch_' + key).oninput = (e) => {
      const v = e.target.value;
      settings.character[key] = kind === 'lore' ? parseLorebook(v) : kind === 'lines' ? v.split('\n').map((x) => x.trim()).filter(Boolean) : v;
      if (key === 'name') { $('#whoName').textContent = v || cur.char.name; $('#chatInput').placeholder = `Talk to ${v || cur.char.name}…  (Enter to send)`; }
      save(); chWarn();
    };
  }
  chWarn();
}
$('#chReset').onclick = () => {
  if (!confirm('Reset this persona to the default one that came with the character?')) return;
  settings.character = withDefaults(cur.cfg.persona); save();
  bindCharacterEditor();
  $('#whoName').textContent = settings.character.name;
};
// ---- quick AI picker (chat tab): same settings as Settings → AI brain, one click away
$('#quickProvider').innerHTML = Object.entries(PROVIDERS).map(([k, p]) => `<option value="${k}">${p.label.replace(/ \(.*\)/, '')}</option>`).join('');
$('#quickProvider').onchange = () => { $('#sProvider').value = $('#quickProvider').value; $('#sProvider').dispatchEvent(new Event('change')); };
$('#quickModel').oninput = () => { $('#sModel').value = $('#quickModel').value; $('#sModel').dispatchEvent(new Event('input')); };
const BRAIN_HELP = { claude: 'Start start-claude-bridge.bat and keep its window open.', ollama: 'Start Ollama (ollama.com).', lmstudio: 'Start the LM Studio local server.' };
let brainTimer = 0;
/** green dot when the chosen AI answers, red when it doesn't (checked shortly after any change) */
function checkBrain() {
  clearTimeout(brainTimer);
  const dot = $('#brainDot'), msg = $('#brainMsg');
  dot.className = ''; msg.textContent = '';
  if (!settings.baseUrl) { msg.textContent = 'No API URL set (Settings → AI brain).'; return; }
  brainTimer = setTimeout(async () => {
    const mine = settings.baseUrl;
    try {
      const headers = settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {};
      const r = await fetch(normalizeBase(mine) + '/models', { headers, signal: AbortSignal.timeout(2500) });
      if (mine !== settings.baseUrl) return;
      dot.className = r.ok || r.status === 401 || r.status === 404 ? 'ok' : 'bad';
      msg.textContent = dot.className === 'ok' ? '' : `Server answered ${r.status}.`;
    } catch {
      if (mine !== settings.baseUrl) return;
      dot.className = 'bad';
      msg.textContent = `Can't reach ${mine}. ${BRAIN_HELP[settings.provider] || 'Check the URL and that the server is running.'}`;
    }
  }, 350);
}
function applySettings() {
  if ($('#quickProvider').value !== settings.provider) $('#quickProvider').value = settings.provider;
  if (document.activeElement !== $('#quickModel')) $('#quickModel').value = settings.model || '';
  if (applySettings.lastUrl !== settings.baseUrl) { applySettings.lastUrl = settings.baseUrl; checkBrain(); }
  document.body.classList.toggle('transparent', settings.transparent);
  $('#sPitchV').textContent = (+settings.pitch).toFixed(2);
  $('#brainState').textContent = `${settings.model || ''}`;
  if (actor) { Object.assign(actor.settings, settingsForActor()); layout(); }
}
applySettings();
// ---- saved connections: named presets of provider + URL + model + key (kept in settings, so also in data/settings.json)
const CONN = ['provider', 'baseUrl', 'model', 'apiKey'];
function renderPresets(sel = '') {
  const list = settings.presets || [];
  $('#presetSel').innerHTML = `<option value="">${list.length ? '— choose a preset —' : '— no presets yet —'}</option>` + list.map((p, i) => `<option value="${i}">${esc(p.name)}</option>`).join('');
  $('#presetSel').value = sel;
}
renderPresets();
$('#presetSel').onchange = () => {
  const p = (settings.presets || [])[+$('#presetSel').value];
  if (!p) return;
  if (applySettings.prov === 'custom') settings.custom = { baseUrl: settings.baseUrl, model: settings.model, apiKey: settings.apiKey };
  for (const k of CONN) settings[k] = p[k] || '';
  if (p.provider === 'custom') settings.custom = { baseUrl: p.baseUrl, model: p.model, apiKey: p.apiKey };
  applySettings.prov = settings.provider;
  $('#sProvider').value = settings.provider; $('#sBaseUrl').value = settings.baseUrl; $('#sModel').value = settings.model; $('#sKey').value = settings.apiKey;
  $('#presetName').value = p.name;
  save(); applySettings();
};
$('#presetSave').onclick = () => {
  const name = $('#presetName').value.trim();
  if (!name) { $('#presetName').focus(); return; }
  const list = settings.presets = settings.presets || [];
  const preset = { name, ...Object.fromEntries(CONN.map((k) => [k, settings[k] || ''])) };
  const at = list.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
  if (at >= 0) list[at] = preset; else list.push(preset);
  save(); renderPresets(String(at >= 0 ? at : list.length - 1));
  flashSaved($('#presetSave'));
};
$('#presetDel').onclick = () => {
  const i = +$('#presetSel').value;
  if ($('#presetSel').value === '' || !(settings.presets || [])[i]) return;
  settings.presets.splice(i, 1); $('#presetName').value = '';
  save(); renderPresets();
};
function flashSaved(btn) { const t = btn.textContent; btn.textContent = 'Saved ✓'; setTimeout(() => { btn.textContent = t; }, 1400); }
$('#sSave').onclick = () => { save(); flushFiles(); flashSaved($('#sSave')); $('#brainMsg').textContent = fileStore ? 'Saved to data/settings.json.' : 'Saved in this browser (start with start.bat + Node to also keep it in a file).'; };
$('#sClear').onclick = () => { history.length = 0; saveHistory(); renderLog(); refreshChatBar(); };
$('#sTest').onclick = async () => {
  const btn = $('#sTest'); btn.textContent = 'Testing…';
  try {
    let out = '';
    for await (const d of brain.stream([{ role: 'user', content: 'Say hi in five words.' }])) out += d;
    btn.textContent = 'Connected ✓'; performer.perform(out || '[happy] I can hear you!');
  } catch (e) { btn.textContent = 'Failed ✗'; alertInChat(explain(e)); }
  setTimeout(() => (btn.textContent = 'Test connection'), 3000);
};
function alertInChat(t) { addMsg('miku', '', 'err').textContent = t; }

// ---- outfits: she can change clothes (AI tag [outfit:x]); a "rare" character soon goes back to her home outfit
function changeOutfit(id, byHer) {
  if (!actor || !cur.rig.outfits?.[id] || id === settings.outfit) return;
  outfitMeta = { since: Date.now(), byHer: !!byHer };
  actor.changeOutfit(id);
}
setInterval(() => {
  const c = settings.character;
  if (!actor || c.outfitMode !== 'rare' || !outfitMeta.byHer || performer.busy || brain.thinking) return;
  const home = c.outfitHome || Object.keys(cur.rig.outfits || {})[0];
  const mins = cur.cfg.persona?.outfitRevertMin ?? 8;
  if (settings.outfit === home || Date.now() - outfitMeta.since < mins * 60000) return;
  performer.perform(L().outfitBack || `[outfit:${home}] [happy] Okay, back to my usual look!`);
}, 15000);

// ---- memory: facts about you + a summary of older talks, per character
function renderMemory() {
  $('#memSummary').value = memory.summary || '';
  $('#memFacts').value = memory.facts.join('\n');
  const n = history.filter((m) => m.folded).length;
  $('#memState').textContent = memory.summary || memory.facts.length
    ? `${memory.facts.length} facts · ${n} old messages folded in${memory.updated ? ' · updated ' + new Date(memory.updated).toLocaleString() : ''}`
    : 'Nothing remembered yet. She picks up facts as you talk, and older chats are summarised automatically.';
}
$('#memSummary').addEventListener('input', () => { memory.summary = $('#memSummary').value; saveMemory(); });
$('#memFacts').addEventListener('input', () => { memory.facts = $('#memFacts').value.split('\n').map((x) => x.trim()).filter(Boolean); saveMemory(); });
$('#memForget').onclick = () => {
  if (!confirm(`Make ${settings.character.name || 'her'} forget everything she remembers about you? (The chat log stays.)`)) return;
  memory = emptyMemory(); history.forEach((m) => { delete m.folded; }); saveMemory(); saveHistory(); renderMemory();
};
$('#memNow').onclick = async () => {
  const btn = $('#memNow'); btn.textContent = 'Updating…';
  const ok = await foldMemory(true);
  btn.textContent = ok ? 'Updated ✓' : 'Nothing to fold / failed';
  setTimeout(() => (btn.textContent = 'Update memory now'), 2500);
};
let folding = false;
/** fold old messages into the memory with one LLM call. force: fold everything but the newest few, even if it is not due yet */
async function foldMemory(force = false) {
  if (folding || !cur || activeGroup) return false;
  const u = history.filter((m) => !m.folded);
  const due = force ? u.slice(0, Math.max(0, u.length - 6)) : foldDue(history);
  if (due.length < (force ? 2 : 1)) return false;
  folding = true;
  const key = cur.key;
  try {
    const out = parseMemory(await brain.complete(foldMessages(memory, due, settings.character), { temperature: 0.2, max_tokens: 700 }));
    if (!out || cur?.key !== key) return false;
    memory.summary = out.summary;
    memory.facts = []; addFacts(memory, out.facts);
    memory.updated = Date.now();
    due.forEach((m) => { m.folded = true; });
    saveMemory(); saveHistory(); renderMemory();
    return true;
  } catch { return false; } finally { folding = false; }
}

boot().catch(loadFailed);
