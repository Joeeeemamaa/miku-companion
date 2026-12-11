# Miku Companion

Your RetrynowMiku Live2D model as a living desktop companion. She breathes, blinks, glances around, follows your cursor, gets bored and falls asleep if you leave her alone, and **acts out any text**: each sentence gets a feeling, a facial expression, an arm pose and a body gesture. Plug in an AI and she acts out her own replies.

## Start her up

1. Double-click **`start.bat`**. A browser tab opens at `http://localhost:8000`.
   (Keep the black window open — it's the little local server. Opening `index.html` directly won't work, because browsers block model loading from files.)
2. Click the **Act** tab, type anything, and press **Act it out**. No AI needed.

**Things to try**
- Move your mouse around: she looks at it.
- Click her head for head pats. Poke her body a few times and she gets annoyed.
- Leave her alone for a minute: she gets bored, then sleepy, then falls asleep. Click to wake her.
- Scroll on her to zoom. The ☰ button hides the panel.

## Give her a brain (chat)

The **Chat** tab works with any OpenAI-compatible API. The default is **Ollama**, which is free and runs on your own PC:

1. Install Ollama from https://ollama.com
2. Open a terminal and run `ollama pull llama3.1:8b`. That's about 5 GB, and a 7–8B model fits your RTX 4050's 6 GB of VRAM.
3. Chat. Leave Ollama running in the background.

Other options are under **Settings → Provider**:
- LM Studio (also local)
- OpenAI, OpenRouter, or any custom URL. Online providers need an API key; it's stored only in your browser.

Any model works. Change the name in Settings → Model.

The AI is told to put a tag before each sentence, like `[happy]`, `[shy:0.6]` or `*giggles*`, so she knows how to act it. If a model forgets the tags, the word detector picks the emotion instead. You can change her personality in Settings → Personality. Replies from "thinking" models (`<think>…</think>`) are hidden automatically.

## Live2D runtime

Live2D models need **Cubism Core**, Live2D's own runtime. Its license doesn't allow it in this repo, so get it yourself (free):

1. Download the **Cubism SDK for Web** from https://www.live2d.com/en/sdk/download/web/ (accept Live2D's license there).
2. From the zip, copy `Core/live2dcubismcore.min.js` into this repo's `lib/` folder.

The models here are Cubism 5, so use SDK 5 or later. Without Cubism Core the app still runs with picture-pack characters.

## Pictures instead of Live2D

No Live2D model? A character can be a folder of pictures named after emotion tags (`happy.png`, `shy.png`, `possessive.png`…).
A finished picture character is one file: **Export** it in the creator and import the `.mikupack` on another PC (Live2D models: see `templates/live2d/README.md` for the rig template and `node tools/probe-model.mjs`). Chats: several saved chats per character, branch from any message, continue, regenerate/swipe, export/import, and group chats with several characters; sampler settings and a prompt preview in Settings. Roleplay tools: import Tavern/SillyTavern cards (.png or .json, with lorebook and greetings), set who you are (Settings → You), a lorebook per character, and regenerate / swipe / edit / rewind on every message. You can add one from inside the app (picker → **＋ Add your own character**: a persona .json and a pictures .zip). The tag list is fixed and shared by every character; a tag you don't draw borrows the nearest one you did. See `custom/README.md`
and the working example in `characters/sample/default/`.

## How it works

```
your text / AI reply
      │
      ▼
 detect.js ── splits into sentences ("beats"), picks emotion + intensity + gesture
      │       (1) [tags]  (2) *actions*  (3) words, emoji, punctuation, negation
      ▼
 performer.js ── plays the beats one by one; streams AI replies sentence by sentence
      │
      ▼
 engine.js ── idle life + emotion blending + gestures + lip sync → Live2D parameters
      │
      ▼
 emotions.js ── THE MAP: what each feeling looks like  ← edit this one
```

| File | What it does |
|---|---|
| `js/emotions.js` | **The emotion map.** 40 emotions, each with face sliders, head tilt, overlays (blush, tears, >< eyes, star eyes, gloom, dead eyes…), arm pose, optional prop and a gesture. Also the 14 props and 29 gestures. |
| `js/detect.js` | Text → emotion. Lexicon, emoji, kaomoji, roleplay actions, AI tags, negation ("not happy" → sad), intensifiers, `!!!`/CAPS. |
| `js/engine.js` | The "alive" layer: breathing, natural blinks (including double blinks), eye darts, head drift, fidgets, boredom → sleep, cursor tracking, lip sync, and fades between poses. |
| `js/performer.js` | Beat queue and streaming. |
| `js/chat.js` | The AI connection and the system prompt that teaches the model the tags. |
| `js/app.js` | The page: chat, Act, Map and Settings tabs, the speech bubble, and clicks/pats. |

### Tweaking the map

Open `js/emotions.js`. Each emotion looks like this:

```js
shy: {
  face: { mouthForm: 0.5, browForm: 1, eyeOpen: 0.75 },   // soft smile, worried brows
  head: { y: -10, x: -8, z: 6 }, gaze: { x: -0.5, y: -0.6 }, // looks down and away
  toggles: ['blush'], pose: 'clasp', gesture: 'lookAway',
  idle: { sway: 0.7, tempo: 0.9, blink: 1.3, fidget: 1.6 },  // blinks more, eyes restless
  talk: { speed: 0.85, mouth: 0.7 },                        // talks slower and smaller
},
```

Save the file and refresh the page. The **Map** tab previews every emotion and gesture.

To add a new emotion:
1. Add an entry in `emotions.js`.
2. Add some trigger words to the `LEXICON` in `detect.js`.

The AI learns about the new emotion automatically, because the list of emotion names is put into its prompt.

### Emotions

neutral, happy, excited, laugh, playful, love, shy, flustered, surprised, amazed, curious, confused, thinking, sad, crying, angry, pouty, nervous, awkward, tired, bored, deadpan, proud, apologetic, grateful, greeting, agree, disagree, yandere, magical, determined, innocent, mischievous, shocked, disgusted, relieved, hopeful, jealous, lonely, panicked (+ asleep, used when idle).

Some emotions bring a prop when "Let her pull out props on her own" is on:
- **magical** raises the magic staff overhead.
- **determined** grips the staff with both hands.
- **mischievous** and **yandere** hide a random tool behind her back. For yandere it's splattered with pink paint.

### Props

Magic staff, upside-down staff, axe, baseball bat, crowbar, hammer, hoe, pliers, saw, scissors, shovel, stun baton, utility knife, wrench.

How she gets one out:
- **AI tags:** `[prop:hammer]` holds it out, `[prop:axe:behind]` hides it behind her back, `[prop:staff:raise]` raises the staff, `[prop:staff:grip]` grips it, and `[prop:none]` puts it away.
- **Actions:** `*pulls out her wrench*`, `*hides the shovel behind her back*`, `*raises her staff*`, `*casts a spell*`, `*puts it away*`.
- **Talking about a tool:** "let me grab my wrench" makes her pull it out. Ambiguous words like "saw" and "bat" need "my / the / a" in front, so "I saw a movie" stays prop-free.
- **Map tab:** click any prop and pick a mode. There's also a pink paint toggle.

While she holds a prop, the camera eases back so it's fully in view. If she's feeling angry, determined, excited or proud while holding one out, she gives it a swing. She puts it away after 20 seconds of not using it.

### Model notes

- **Arm poses:** `clasp` (hands together in front), `chest` (hand on heart), `cheeks` (hands on cheeks — the model's "Yandere" pose), `behindBack` (empty hands behind back), plus four prop poses. The model has no free arm bones, so her arms switch between these poses with a quick fade.
- **Props and poses:** tools only draw in the hold-out and behind-back poses. The overhead raise and two-hand grip always show the star staff, so other props fall back to hold-out there. Props are off in the school uniform, because its prop arms are Miku's gloves.
- **School uniform:** it only has its own "open arms" pose, so in that outfit she uses open arms for greetings and excitement, and arms down otherwise.
- **Hops, bows and bounces** move the whole sprite, because the model's body-rotation parameters barely show.
- **Every model toggle is now used:** all the expression overlays, all the poses, every prop, the staff flip, Pink Paint, the uniform and its magic eyes, and the watermark switch.

### For the developer console

Press F12 on the page to open it. `miku` and `performer` are exposed for experimenting:

```js
miku.setEmotion('excited', 1)
miku.playGesture('bow')
miku.setProp('hammer', 'hold')      // hold | behind | raise | grip, or 'none'
performer.perform('[sad] Oh no... [happy:0.8] just kidding!')
```

## Ideas for next steps
- **A real voice:** swap the browser voice in `engine.js → _speakTTS` for a local TTS server (e.g. a Miku-style voice model), and drive the mouth from the audio volume.
- **Long-term memory:** summarise old chats into a "memory" note that gets added to the system prompt.
- **Desktop pet:** wrap it in Electron or Tauri with a transparent, always-on-top, click-through window. "Transparent background" in Settings already removes the backdrop.

## Testing with Claude (no API key)
1. Double-click `start-claude-bridge.bat` (needs Node and a logged-in Claude Code).
2. In the app: Settings → AI brain → Provider → **Claude (bridge)**. The model box takes `sonnet`, `opus` or `haiku`.
3. Chat as usual. Each exchange is also written to `bridge/bridge-log.jsonl`, so a reply that looked off can be reviewed afterwards.

`node tests/examples.test.mjs` checks the tag examples the prompt teaches the model with.
