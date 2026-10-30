# Adding a Live2D model

Everything a model needs is **data** in its own folder. The engine never changes. The steps below are the ones used for
Magical Miku, Ink-Wash Miku, Jane Doe and Ellen Joe.

```
characters/<id>/<version>/
  character.json     persona, canned lines, model path, credit      (copy character.template.json)
  rig.js             every model-specific parameter id             (copy rig.template.js)
  thumb.png          picker picture (square)
  model/             the VTube Studio export: *.model3.json, *.moc3, textures, physics, cdi3 ...
```

and a line in `characters/index.json` (or, to keep it out of the shared project, in `custom/characters/index.json`, with
`"base": "custom/characters"` on the version). Characters in `custom/` are git-ignored.

## 0 · Check the licence first
Read the model's readme. Most free models are **personal use, no redistribution, no modification**. Put that in `credit` and keep the
model out of anything you share (that is what `custom/` is for).

## 1 · The model must be Cubism 4 or 5
`.model3.json` + `.moc3`. The vendored `lib/live2dcubismcore.min.js` is Cubism Core 5 and reads both. Older `.model.json` (Cubism 2) is not supported.

## 2 · Draft the rig from the model
```bash
node tools/probe-model.mjs characters/<id>/<version>/model/MyModel.model3.json --rig
```
It reads the parameter names (from `*.cdi3.json`, else from the `*.exp3.json` files), sorts them by what they probably do (blush, tears, star
eyes, hand poses, props, outfits, watermark...) and prints a draft `rig.js`. Names in Chinese or Japanese are matched too. Paste the draft over
`rig.template.js` and fix it by eye.

## 3 · Finding what a parameter does
Models from VTube Studio often have meaningless names (`Param86`, `ParamSwitch10`). Open the app, load the character, and in the browser console:

```js
const set = (id, v) => { miku.values[miku.idx[id]] = v; };   // only for ids the rig does not already drive
set('ParamSwitch5', 1);                                        // look at her; set it back to 0
```
Go through the "not recognised" list one by one. Note what each does in a comment in `rig.js`. Typical findings:

- **Arm poses** are usually separate switch parameters. Often the default arms must be hidden by another parameter while a pose is on (`poseParams` lists all of them so they are reset between poses). The engine fades the old pose out *completely* before fading the new one in, otherwise you see a ghost second pair of arms.
- **Props** often only appear in certain poses. Test each prop in each pose.
- **Overlays** (blush, tears, star eyes, fangs...) go in `toggles`. Fangs, wide mouths and tongues replace the mouth, so list them in `mouthOverlays`: they fade out while she talks.
- **Watermarks**: a parameter that hides it goes in `watermarkParam` / `watermarkValue`.
- **Looping effects** (sparkles, petals) that the model animates by a motion file `model3.json` doesn't reference: sample them into `loops` (see the Jane rig).
- **Body rotation** (`ParamBodyAngle*`) barely shows on many models, so hops and bows move the whole sprite. Nothing to configure.

## 4 · Framing (`layout`)
Values are fractions of the canvas (0-1). Start from the template, reload (Ctrl+F5), and adjust by eye:
`faceX / faceY / faceRX / faceRY` are the face ellipse (the touch tools use it: cheeks, face, head); `headEnd` is where the head stops;
`hitX` is the character's left/right range; `upperScale` is how close the default shot is; `top` is the top of the head; `centerX` is where she stands
when the canvas has her off to one side. Check by poking her head, cheeks and body. The widest shot is always the whole model, and the zoom slider
can't go wider than that.

## 5 · Her feelings
Every tag in `js/tags.js` already has a look (it borrows the nearest one, see the `like` chains), so a model with only a face and blush works at once. In
`emotions` write only what this model does differently:

```js
love:       { toggles: ['blush', 'heart'] },      // switch on what this model has
possessive: { like: 'angry' },                    // "when she feels this, she just looks annoyed"
magical:    null,                                 // she never uses it
```

## 6 · The persona (`character.json`)
Research first: official lines, the character's wiki, the model's description. Fill in `summary` (looks and situation), `traits`, `speechStyle`,
`likes`, `dislikes`, `relationship`, `boundaries`, a few `examples` using real tags, and `favEmotions` / `avoidEmotions` for how she *acts*. The `lines`
are her canned sentences (greeting, pats, pokes, errors). `morning` / `afternoon` / `evening` / `night` are optional greetings by the PC's clock;
without them she says her `back` line plus a short remark. Lines are `[tag] text` strings (or lists of them to pick from).

## 7 · Check
```bash
node tests/rig.test.mjs
```
It loads every rig (this template included) and checks that nothing points at something missing: toggles, poses, prop modes, outfits, layout, tags.
Then open the app, use the **Map** tab to preview every emotion, gesture and prop, and compare against the model's own expressions.

## Rough edges to expect
- Parameter ids are case-sensitive.
- A model with a very tall canvas needs a large `upperScale` and a small face radius (Jane: 2.6 and 0.04).
- Models drawn with a lot of loose artwork next to the character (ink brushwork, backgrounds) need `centerX` and a manual `layout`.
- Software rendering manages about 3 fps; judge animation on a real GPU.
