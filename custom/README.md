# Your own characters

**The easy way (no files to edit):** open the character picker (Switch button) and press **＋ Add your own character**. Download the persona template, fill it in,
choose it together with a .zip of your pictures, and press *Add character*. The app unpacks everything into this folder for you. The zip is just pictures named
after emotion tags (see below); the same page explains it and lists the tags. Needs the app started with `start.bat` and Node.js.

The rest of this page is the manual way, for Live2D models and for anyone who prefers editing files.

Anything in `custom/characters/` shows up in the character picker next to the built-in ones, and is meant to stay on your PC
(`custom/*` is git-ignored except this file), so the main project can be shared without it.

1. Copy any folder from `characters/<char>/<version>/` (Jane's is a good full example, Kyoki's the minimal one) to
   `custom/characters/<your-id>/<version>/`, and put your Live2D model in its `model/` folder.
2. Edit its `character.json` (model path, persona, lines, credit), `rig.js` (the model's parameters) and add a `thumb.png`.
3. Create `custom/characters/index.json`:

```json
{ "characters": [
  { "id": "my-char", "name": "My Character", "blurb": "one line for the picker",
    "versions": [ { "id": "default", "name": "My Character", "blurb": "…" } ] }
] }
```

Restart nothing: reload the page. A custom `id` that matches a built-in character adds a version to it.

Personal data (API key, provider settings, each character's memory) is saved in `data/` and is git-ignored too.


## Picture packs (no Live2D needed)

A character can be plain pictures. In its `character.json` set `"type": "images"` (no `model` or `rig.js` needed), and put the pictures in
`images/` named after the **emotion tags**. The tag list is fixed (`js/tags.js`, about 60 of them: `happy`, `shy`, `smug`, `possessive`,
`menacing`, `tired`…), so any picture pack works with any persona.

```
images/neutral.png          the resting picture (optional: with none, any picture works as the default)
images/happy.png            one picture per tag you want to draw
images/happy_2.png          several for the same tag: one is picked at random each time
images/happy.talk.png       optional "mouth open" picture, shown while she speaks
images/angry/glare.png      a folder named after a tag also works (every file inside is a variant)
```

You do **not** have to draw every tag. A tag with no picture borrows the nearest one (for example `worried` → `nervous` → `sad`,
`possessive` → `jealous` → `menacing` → `angry`) and finally `neutral`. A pack with just one picture, named anything, already works: she keeps that picture for every feeling. Several pictures for one feeling (`happy.png`, `happy_2.png`, or a `happy/` folder) are picked at random.
To choose the look yourself, map a tag to another tag or to a file; it is about *this* character's personality, not a rule:

```json
"images": {
  "dir": "images",
  "emotionMap": { "possessive": "angry", "smitten": "glare.png" },
  "align": "bottom",
  "layout": { "faceX": 0.5, "faceY": 0.3, "faceRX": 0.2, "faceRY": 0.15, "headEnd": 0.4, "hitX": [0.2, 0.8] }
}
```

`layout` tells the touch tools where the face is (fractions of the picture: 0,0 = top left). `characters/sample/default/` is a complete
working example (generated placeholder drawings) to copy. Start the app with `start.bat` (Node) so the folder can be listed; on another
server add `images/index.json`: `["neutral.png", "happy.png", …]`.
