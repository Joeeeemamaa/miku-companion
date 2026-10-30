# CLAUDE.md — Miku Companion

Handoff notes for Claude Code. Read this first, then `README.md` for the user-facing guide.

## What this is

A browser-based digital companion built around a Live2D model (RetrynowMiku, Cubism 5 / moc v5, made for VTube Studio). She idles in a lifelike way and **acts out text**:
1. Text (typed, or an AI reply streaming in) is split into sentences ("beats").
2. Each beat gets an emotion, an intensity, and optionally a gesture and a prop.
3. The engine blends face sliders, overlays, arm poses and procedural body motion, and lip-syncs the line.

It is for the user's personal use and is not distributed. The user's PC: Windows laptop, RTX 4050 (6 GB VRAM), i5-12500H, so local LLMs should be about 7–8B at 4-bit.

## Current state (Oct 2026)

**Working, and tested in headless Chromium:**
- Model loading via PixiJS 6 + pixi-live2d-display 0.4 (cubism4 build) + Cubism Core 5.0 (vendored in `lib/`; the official CDN is not used).
- Idle life:
  - breathing, randomized blinks (with double blinks), saccadic eye movement and head drift
  - random fidgets
  - boredom → tired → asleep when left alone; any interaction wakes her
  - cursor follow; head pats and body pokes with reactions
- **40 emotions + `asleep`**, **29 gestures**, **14 props** (staff, flipped staff, 12 tools) in 4 holding modes, a pink-paint toggle, and two outfits (magical / school uniform).
- **Text → emotion detection** (`detect.js`), fully offline. Signals, in priority order:
  1. AI tags: `[happy]`, `[sad:0.6]`, `[prop:axe:behind]`
  2. roleplay `*actions*`
  3. lexicon, emoji, kaomoji, negation, intensifiers, punctuation
- **AI chat** via any OpenAI-compatible streaming API (also Claude through the bridge, tested end to end with haiku) (default Ollama at `localhost:11434/v1`, model `llama3.1:8b`). The system prompt teaches the tag format, and `<think>` blocks are stripped. Tested only against a mock server, **never against a real Ollama instance**.
- UI tabs: Chat / Act (type text, see the per-sentence analysis) / Map (preview every emotion, gesture and prop) / Settings. Settings and chat history are saved in `localStorage` (`miku.settings`, `miku.history`).
- **Touch tools** (toolbar at the left of the stage): Auto / Pat / Stroke / Pinch / Tickle / Poke. `app.js` turns pointer events into `actor.touch` (`{tool, zone, fx, fy, ...}`); `engine.js` eases them into head lean, eye squeeze, blush, a spring-back cheek pull (`tc`), and `touchZone()` maps a point to cheekL/cheekR/face/head/body using `rig.layout.faceX/faceY/faceRX/faceRY`. Spoken reactions come from `character.json lines` (`stroke`, `cheek`, `strokeBody`, `pinch`, `tickle`, `cheekPoke`) with defaults in `app.js`.
- **Framing limits:** `engine._applyCamera` never zooms out past the whole model fitted to the view (full body for a full-body model, the whole bust for a bust model; `engine.zoomMin`), and is centred there. The Settings → Zoom slider and the mouse wheel run from that minimum to 1.8 (`app.js → layout`). Closer than that is free; `Framing: Full body` is exactly the widest shot.
- **Outfit changes:** the AI can write `[outfit:ID]` (aliases per outfit in `rig.js`). `character.json persona.outfitMode` is `rare` (Magical Miku: prefers `outfitHome`, goes back after `outfitRevertMin` minutes, uses `lines.outfitBack`) or `free` (Ink-Wash Miku). The prompt's clothes rule is `persona.js → outfitRules`; `engine.changeOutfit` fades, swaps at the midpoint and flashes stars.
- **Memory (per character, `miku.chars.<key>.memory`):** `js/memory.js`. Facts are caught offline with regexes as you type; once 32 messages are unfolded, all but the newest 16 are folded into a summary + facts with one `brain.complete()` call (folded messages get `folded: true`). It goes into the system prompt and is editable in Settings → Memory. Test: `node tests/memory.test.mjs`. The fold prompt has only been tried against a mock, not a real model.
- **Personal data in files:** `serve.mjs` has a tiny `/api/store` (GET all / PUT one key) that keeps the keys `settings` (provider, URL, API key, custom proxy) and `chars.<c>.<v>.memory` as `data/<key>.json` (git-ignored, never served statically, same-origin only). `app.js → store` mirrors those to files and hydrates localStorage from them at start (top-level await); the first run copies what the browser already has. Without the node server (python / PowerShell fallback) it is localStorage-only. Chat history and persona edits are still localStorage only.
- **Custom characters:** `custom/characters/index.json` (same format as `characters/index.json`, see `custom/README.md`) is merged into the picker by `app.js → addCustomCharacters`; versions carry `base: 'custom/characters'`, and `dirOf` uses it. `custom/*` is git-ignored so the shared skeleton stays clean.
- **Fixed emotion tags (`js/tags.js`):** `TAGS` is the one shared vocabulary (about 60: calm, happy, affection, surprise, sad, anger, jealous/possessive, fear, low energy). Never rename or remove a tag, only add. Each has a `like` fallback chain; `resolveLook(tag, has)` follows it. `yandere` was renamed `possessive` (alias kept). Live2D: `applyRig` fills every tag the rig has no look for by cloning the nearest one, unless the rig dropped it with `null`, and a rig can say `possessive: { like: 'angry' }` (Ellen does this: when she wants something for herself she just looks annoyed). The look of a tag is a per-character choice, not a rule.
- **Picture packs (`js/imageactor.js`):** `character.json` with `"type": "images"` and `images: { dir, emotionMap, layout, align }` runs `ImageActor extends MikuActor` (same idle life, moods, gestures, touch and speech; `engine._frame` skips `_writeParams` when there is no Live2D core and calls `_afterFrame` to swap/move the picture). Pictures are named `<tag>[_n][.talk].png` or live in `<tag>/` folders; files are listed through `serve.mjs /api/list` or `images/index.json`. Example and docs: `characters/sample/default/`, `custom/README.md`. Test: `node tests/tags.test.mjs`.
- **In-app character creator:** picker → "＋ Add your own character" (`#creator` overlay, code in `app.js` under "character creator"). The user supplies a persona JSON (template download; accepts the wrapped shape `{name, blurb, persona, lines, images}` or a bare persona) and a pictures ZIP. `creator-api.mjs` (used by `serve.mjs`, no dependencies) has a small zip reader (stored/deflate, no zip64 or encryption), strips one wrapping folder (or `images/`), ignores junk, needs only ONE picture of any name (no `neutral` needed: unnamed pictures, else the first feeling drawn, become the default look; `imageactor.js loadImagePack` does the same, and with one look nothing crossfades), and writes `custom/characters/<id>/default/{images,character.json,thumb.png}` plus the entry in `custom/characters/index.json`. Endpoints: `GET /api/characters`, `PUT /api/characters/<id>/pack|card|thumb`, `DELETE /api/characters/<id>`. Ids are slugs of the name, built-in ids are refused, same-origin only, Node server only. Test: `node tests/creator.test.mjs`. `package.json` (`"type": "module"`) exists so Node treats `js/*.js` as ES modules.
- **Character files (`.mikupack`):** `creator-api.mjs` `exportPack`/`readMikupack`/`writeZip`: one zip with `mikupack.json` (marker `format: "miku-companion-pack"`, `version: 1`), `card.json` (wrapped card shape), `thumb.png`, `images/…`. `GET /api/characters/<id>/export`, `PUT /api/characters/import` (never overwrites: picks `id-2`…; card goes through `buildCard`). Picture characters only. Creator overlay has Export per character and an import button. A pack needs only ONE picture of any name (unnamed pictures or the first drawn feeling become the neutral default).
- **Picture characters only offer drawn feelings:** `ImageActor`'s pack has `owned()` (tags with their own picture or an emotionMap pin, plus neutral); setting `picTagsOnly` (default on) passes it as `ctx.onlyEmotions` to `buildSystemPrompt`/`pickExamples`, so the prompt lists only those tags.
- **Clock:** setting `clock` (default on). `app.js → partOfDay/clockText/openingLine`: the prompt says the time of day, and on open a returning user hears `lines.morning|afternoon|evening|night` (string or list) if the character has them, else `lines.back` + a short generic remark (`TIME_FOLLOW`). First ever visit still uses `lines.first`. Hours: night <5, morning <12, afternoon <18, evening <22, else night.
- **Live2D template kit:** `templates/live2d/` (README guide, `rig.template.js`, `character.template.json`), `tools/probe-model.mjs <model3.json> [--rig]` (groups parameters by guessed role, ignores repeated spam names, prints a draft rig), `node tests/rig.test.mjs` (checks every rig and the template). `tools/export-skeleton.mjs` builds the shareable copy at `../miku-companion-skeleton` (no Live2D characters/data/custom), which is the private GitHub repo.
- **Roleplay features (Tavern parity):**
  - **Tavern/SillyTavern cards:** `js/cards.js` (pure, tested in Node by `tests/cards.test.mjs`): `readPngCard` (tEXt chunk `chara` v1/v2 or `ccv3`, base64 UTF-8 JSON), `tavernToCard` (description → summary "You are NAME. …", personality → traits, scenario + system_prompt + post_history → extra, `mes_example` → example lines, `first_mes` + `alternate_greetings` → `lines.first` list, `character_book` → `persona.lorebook`), `readCardFile`. The creator has an "Import a card" button that fills the persona JSON box and, for a PNG card, uses the PNG as her one picture (`PUT /pack` accepts a raw PNG/JPG/WebP as well as a zip: `creator-api.mjs saveRawPicture`).
  - **Macros:** `persona.js applyMacros` turns `{{char}}`, `{{user}}`, `<BOT>`, `<USER>` into names in the whole system prompt and in the opening greeting (`first`/`back` may be a list: one is picked).
  - **User persona:** settings `userName`, `userDesc` (Settings → "You"), sent as `ctx.user` and put in the prompt ("The user is called …"); `maxTokens` (default 500) is the reply length cap.
  - **Lorebook:** `persona.lorebook = [{keys, content, constant, enabled}]`; `activeLore(entries, scanText, 1800)` adds the matching entries (whole-word, case-insensitive; `/regex/` keys allowed; always-on entries) to the prompt under WORLD INFO, scanning the last 6 messages (`chat.js` passes `ctx.recent`). Editor: Settings → Persona → Lorebook, plain text `[key, key]` + text (`parseLorebook`/`lorebookToText`; `[*]` = always on).
  - **Chat tools:** `app.js` `refreshTools/regenerate/swipe/editMsg/rewindTo`: every message has Edit and Rewind (a user message returns to the input box); her last reply has ◀ n/N ▶ and ↻ Regenerate. Alternatives live on the history entry (`alts`, `alt`; `content` mirrors the shown one). `respond(prev, text)` is the shared generator; a failed answer leaves the chat as it was.
- **Chats, groups, samplers (second roleplay round):**
  - `js/chats.js` (pure, `tests/chats.test.mjs`): `{current, list:[{id,title,messages,...}]}` per character at `chars.<key>.chats` (old `chars.<key>.history` is migrated into "Chat 1"); `branchChat` (copy up to a message, new chat), `exportText/exportJson/parseImportedChat`, group helpers `pickSpeakers` (modes `all` / `mention` / `manual`) and `apiHistory` (in a group the speaker's own lines are `assistant`, everyone else's are `user` lines "Name: …").
  - `FILE_KEY` now also mirrors `groups` and `chars.<key>.(chats|state)` to `data/*.json`, so chats and persona edits survive a different browser. `history` in `app.js` always points at the open chat's `messages` array (mutate in place); `activeGroup` is set in a group chat.
  - **Group chats:** a group = `{members:[{c,v,name,summary}], mode, messages}` in `groups`. The stage shows whoever speaks: `ensureSpeaker` calls `loadCharacter(c, v, {group:true, quiet:true})` (Live2D members take a few seconds to swap), `waitIdle` lets the previous speaker finish first, `respond` tags the message `speaker`/`name`. `ctx.group` adds the GROUP CHAT rules to the prompt (`persona.js groupPrompt`). No memory folding in groups. Regenerate/continue first bring the author of that message back on stage.
  - **Continue:** `continueReply` streams with `Brain.stream(…, {nudge})` (an extra last user turn, not saved) and appends to the last message. **Branch** button on every message. Chat bar: pick / + New / ⋯ (rename, delete, export .txt/.json, import .json, group chat).
  - **Lorebook options** (`persona.js`): `@and`, `@depth`, `@chance`, `@position top|after|end` under an entry's `[keys]` line; Tavern books map `secondary_keys` (selective), `scan_depth`, probability and `before_char`.
  - **Samplers:** settings `temperature`, `topP`, `frequencyPenalty`, `presencePenalty` (`Brain.sampling()` sends only non-defaults). `Brain.messages(history)` is exactly what is sent; Settings → AI brain → "Preview what the AI receives" shows it with a token estimate.
  - Headless-pane gotcha: animation frames are throttled, so `performer.busy` never clears and group turns stall; in tests drive `miku._frame()` with a `setInterval`.
- **Custom proxy:** provider `custom` = any OpenAI-compatible URL (`chat.js → normalizeBase` strips a pasted `/chat/completions`), with its own saved URL/model/key.
- Optional browser TTS (`speechSynthesis`), with the mouth flapping during speech (not amplitude-driven).

**Known limitations and rough edges:**
- **Memory:** per-character facts + summary exist (see above) but are untested with a real model; the context window is still the last 24 messages.
- **Persona:** structured character editor + reply check (live or strict, optional LLM judge) done and tested against a mock server only. Not yet tried with a real 7-8B model: the 4th-wall regex and judge prompt may need tuning.
- **TTS:** the browser voice is low quality, and lip sync is approximate.
- **Window:** it runs in a normal browser tab, not as a transparent always-on-top desktop window.
- **Launch:** needs a local web server — `start.bat` uses Python, falling back to `serve.ps1` (PowerShell HttpListener). Opening `index.html` from disk fails.
- **Performance:** 17 textures at 4096px, so first load is ~40 MB. It's fine on the RTX 4050; software rendering manages only ~3 fps.

## File map

| File | Role |
|---|---|
| `index.html` | Layout + CSS. Loads `lib/*.js` as globals and `js/app.js` as an ES module. |
| `js/emotions.js` | **The shared emotion map**: `EMOTIONS`, `GESTURES`, `IDLE_FIDGETS`. `POSES`/`TOGGLES`/`PROPS`/`PROP_MODES`/... are live objects filled by `applyRig(rig)` when a character loads (also merges `rig.emotions` tweaks and drops what the model can't draw). |
| `js/detect.js` | `toBeats(text)` → `[{text, emotion, intensity, gesture, prop, action, source}]`. Holds the `LEXICON`, `EMOJI`, `ACTIONS`, `ALIASES` and prop-word matching. |
| `js/engine.js` | `MikuActor`: the per-frame layered animation. Hooks `internalModel.on('afterMotionUpdate')` so physics still runs after our writes. Disables the plugin's built-in breath and eyeBlink. API: `setEmotion`, `playGesture`, `setProp`, `speak`, `lookAt`, `poke`, `layout`. |
| `js/performer.js` | Beat queue. `perform(text)` for whole text; `beginStream/pushStream/endStream` for AI streaming (cuts at sentence ends, carries the last emotion tag across chunks). |
| `js/chat.js` | `Brain` (OpenAI-compatible SSE streaming + one-shot `complete()`), `PROVIDERS`. |
| `js/persona.js` | Structured character (`DEFAULT_CHARACTER`), `buildSystemPrompt(character)`, and the reply checks: `makeBeatFilter` (live), `checkReply`/`sanitize` (rules), `judgeMessages`/`parseVerdict` (optional LLM pass). |
| `js/examples.js` | Few-shot tag examples (`FORMAT_EXAMPLES`) + a "don't" checklist. `persona.js → pickExamples()` puts the ones this character can act (no missing props, no avoided emotions) into the system prompt. Also the fixtures for `node tests/examples.test.mjs`. |
| `bridge/claude-bridge.mjs` | Local OpenAI-compatible server that runs `claude -p` with the character's system prompt, so the app can use Claude through the user's Claude Code login (no API key). `start-claude-bridge.bat`; provider "Claude (bridge)"; logs exchanges to `bridge/bridge-log.jsonl`. ~8-10 s per reply (CLI start-up). |
| `js/app.js` | Wires everything: the stage, speech bubble, tabs, settings binding, pats/pokes, chat flow, and error explanations. |
| `characters/index.json` | The picker's list: characters, each with versions. |
| `characters/<char>/<version>/` | One companion: `character.json` (model path, persona, canned lines, credit), `rig.js` (everything model-specific), `thumb.png`, `model/` (the VTS export; the engine sets parameters directly and ignores the exp3 files). |
| `characters/miku/retrynow/` | Magical Miku (RetrynowMiku): arm poses, 14 props, uniform outfit. |
| `characters/jane/default/` | Jane Doe (Zenless Zone Zero), model `简` by an unknown author (no licence file: personal use). Full-body model on a 4000x8411 canvas framed from the waist up. Hands = `ParamSwitch10/11` poses (right hand up / knife at shoulder), overlays `ParamSwitch1..9`, ear expression `Ear_smile` (`face.ear`), the model's own loops are sampled curves (`rig.loops[].samples`, from `Scene1.motion3.json`). Persona researched from official lines + Chinese wiki: a trickster who claims to be a cat (she is a rat Thiren). No outfits, one prop (knife): her resting pose already holds it raised (blade out), `ParamSwitch11` pulls it to her chest, so `propModes` are `hold`=raised / `raise`=held close, and `rig.restProp` makes the prop chip report the knife from her actual pose (`engine` emits `held`). Her tail tip (red/black spear) swings in front of the body in the upper-body framing and can look like a pink glitch: it is the art, not a bug. |
| `characters/ellen/default/` | Ellen Joe (Zenless Zone Zero), model by 神宫凉子 (free, personal use, no redistribution or modification: see `credit`). Full-body 5000x8000 canvas framed from the chest up. All 207 parameter names are spam text, so ids were found by probing: `Paramlove12` blush, `Paramlove8` dark eye band (gloom), `Parammaoziexp55=30` lollipop in her mouth (her only prop), `Paramheadxy=30` hides the watermark (`rig.watermarkParam/watermarkValue`). Unidentified: `Paraexpmeiguihua2`, `Parammaoziexp50`, `ParamFold`, `Param12`, `Param86zoulu`, `Param2qunzi`, the idle motions (not used). Persona from official voice lines and trust events: sleepy, deadpan, lazy shark Thiren maid, calls the user "Proxy". Layout values are estimates and touch zones were not tested in detail. |
| `js/tags.js` | The fixed emotion tag list, fallbacks (`like`) and `resolveLook`. |
| `js/imageactor.js` | Picture-pack loader (`loadImagePack`, `parseImageName`) and `ImageActor`. |
| `characters/sample/default/` | Working picture-pack example (generated placeholder drawings). |
| `characters/miku/kyoki/` | Ink-Wash Miku (`mikumiku` by Kyoki Studio): no arm poses; props are a folded / open fan; heart eyes, tears, fangs, blush; falling petals loop. Licence: personal use only, no redistribution (see its `model/readme-license.txt`). |

## Model quirks (learned the hard way — don't re-discover)

- **Format:** the model is Cubism 5 (moc v5). The old 2019 Cubism Core from npm `live2dcubismcore` **fails**; `lib/live2dcubismcore.min.js` is 5.0 (from `@hazart-pkg/live2d-core`).
- **No arm bones.** Arms are whole swappable poses, controlled by `armshiddenR`/`armshidden2` (hide the default arms) plus one of:
  - `Pose1` — hands on cheeks (VTS calls it "Yandere")
  - `Pose2` — hand on chest
  - `Pose3` — staff gripped in both hands
  - `pose4` — hands clasped in front
  - `pose5` — staff overhead
  - `pose6` — holding a prop out
  - `pose7` — prop behind the back (+`pose4`)
  - `pose8` — open arms, **uniform only**

  The engine fades the old pose out completely before fading the new one in, to avoid a ghost second pair of arms.
- **Props are staff variants:**
  - `Magicstaffupright=1` hides the star staff head; a tool param (`axe`, `hammer`, …) then shows that tool instead.
  - Tools render **only in `pose6` / `pose7`**. `Pose3` / `pose5` always show the star staff.
  - `Magicstaff2` = staff flipped.
  - `pose7` with `Magicstaffupright=1` and no tool = empty hands behind the back (the `behindBack` pose).
- **`PinkPaint`** splatters pink paint on the held prop (the model's yandere gag). It does nothing to the face.
- **School uniform** (`SchoolUniform=1`): every pose except `pose8` draws Miku's white gloves, so the engine forces `none` / `openArms` in the uniform and disables props there. `UniformMagicEyes` replaces `Star` in the uniform.
- **Overlays** (0/1, blendable):
  - expressions: `Blush`, `sideBlush`, `Tears`, `Crying`+`HideDefault`, `Gloom1`, `han` (sweat), `dxyh`+`HideDefault` (>< eyes), `DeadEyes`+`DeadEyes2`, `FangedSmile`, `WideMouth`
  - `Star`: big star particles around her
  - `FangedSmile` / `WideMouth` replace the mouth, so the engine fades them out while she talks.
- **`Watermark=1` hides** the watermark.
- **Looping params:** `xx2` / `ll2` are the model's looping sparkle and tear animation. The engine drives them, because `Scene1.motion3.json` isn't referenced in `model3.json`.
- **Body rotation** (`ParamBodyAngle*`) barely shows, so hops, bows and leans move the whole sprite (`x`, `y`, `r`, `s` gesture channels).
- **Eyes and lips:**
  - Eye open is 0–1.5; above 1 widens the eyes.
  - There are no smile-eye params, so the laugh emotion uses the >< overlay.
  - The `LipSync` group in model3 is empty; the engine drives `ParamMouthOpenY` + `JawOpen` itself.

## How to test

- Run `start.bat`, or `python -m http.server 8000` in this folder, then open `http://localhost:8000`.
- The dev console exposes `miku` (the actor) and `performer`:
  - `performer.perform('[shy] Um… hi.')`
  - `miku.setProp('hammer','behind')`
- **Act tab:** type text and check the per-sentence analysis (emotion · intensity · source · gesture · prop).
- **Headless checks used so far:** Playwright Chromium with `--use-gl=swiftshader` renders correctly, at ~3 fps. For smooth recordings, use `page.clock.install()` + `pauseAt` + `runFor(33)` per frame, and override `performance.now` to `Date.now()` (otherwise the animation clock runs faster than the fake clock).

## Conventions

- **No build step.** Plain ES modules plus vendored global libs. Keep it runnable by double-clicking `start.bat`.
- **Model-specific values belong in data, not engine logic.** That means parameter IDs, poses and props (today `js/emotions.js`). Keep this true; the roadmap depends on it.
- **Wrap `localStorage` in try/catch** (already done in `app.js`).
- **Smooth everything.** Parameters approach their targets with `approach(cur, target, rate, dt)`; never snap a value, except prop param switches, which happen while the arms are faded out.

## Roadmap

### 1. Persona check (DONE, needs real-model tuning)
The AI should know *who* it is playing and *how* she acts, and stay consistent.
- **A structured persona instead of one text box:** name, core traits, speech style, likes and dislikes, boundaries, relationship to the user, example lines, and preferred emotions/props (e.g. one character rarely gets angry, another loves her hammer).
- **Build the system prompt from it,** including only the emotions and props this character has.
- **Check each reply before or while acting it out:**
  - Tags must be valid, and allowed for this character.
  - The reply should stay in character: e.g. a cheap rule check plus an optional second short LLM pass that answers "is this in character? fix if not".
  - Never break the fourth wall about tags.
  - If the check fails: regenerate, or rewrite the tags with the detector.

### 2. Multiple characters, each their own companion — DONE (first pass)
Built: `characters/` packs, per-version rig/persona/history (`miku.chars.<char>.<ver>.state|history`), picker overlay (Switch button), engine and detector read the active rig. Two versions of Hatsune Miku so far. To add a character: copy a version folder, write its `rig.js` (see the Kyoki one for the minimal case), `character.json`, a `thumb.png`, and list it in `characters/index.json`. Not done: per-character voice settings, per-character memory (item 3), export/import of packs. Persona texts were written from the model art and Miku canon only: web searches found nothing about either model.

(Original plan, kept for reference:)
The goal is several separate digital companions (different Mikus and other characters), not one big companion with costumes.
- **A character pack per character,** e.g. `characters/<id>/`:
  - `character.json` — name, model path, framing defaults, outfit list, voice settings, the persona (above), the allowed emotions/props, and default idle temperament
  - `emotions.js` — or an override/extension of a shared base map, because `POSES`/`TOGGLES`/`PROPS` are **model-specific** parameter IDs (another model will have different ones)
  - `memory/` — that character's own long-term memory
- **Code that is hard-wired to RetrynowMiku today and must become per-character:**
  - the model path in `app.js` (`model/RetrynowMiku.model3.json`)
  - all parameter IDs in `emotions.js`
  - `DEFAULT_PERSONA` in `chat.js`
  - the `localStorage` keys `miku.settings` / `miku.history` (should become per character, e.g. `companion.<id>.history`)
  - the hardcoded greeting and pat/poke lines in `app.js`
  - the uniform-specific branches in `engine.js` (should come from the character's outfit config)
- **A character picker** in the UI, then load that character's model, map, persona and memory.
- **Shared engine:** idle life, gesture system, detector, performer and brain stay common. Each character supplies the data and maybe its own extra gestures.

### 3. Memory per character
- Rolling summaries of old conversations, plus a small list of facts about the user (name, likes, recent events), injected into that character's prompt.
- Stored per character so each companion has her own relationship with the user.
- `localStorage` is enough to start; move to files (IndexedDB or a tiny local backend) when it grows.

### 4. Voice
Replace the browser voice in `engine.js → _speakTTS` with a local TTS server (the user wants a Miku-like voice), and drive the mouth from audio amplitude via WebAudio `AnalyserNode` instead of fake flapping. Voice settings are per character.

### 5. Desktop pet
Wrap the app in Electron or Tauri:
- transparent, frameless, always-on-top window
- click-through except over the character
- tray icon

The "Transparent background" setting already removes the backdrop. Uniform-related notes still apply.

### Smaller ideas
- auto-select the Ollama model from `/api/tags`
- an emotion-intensity slider per character
- export/import a character pack
- mouse-drag to reposition her
- a test page that runs `toBeats` over a fixture list
