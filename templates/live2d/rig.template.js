// =====================================================================
//  RIG TEMPLATE for a new Live2D model. Copy this file to characters/<id>/<version>/rig.js and replace the ParamX ids with
//  the model's real ones (node tools/probe-model.mjs <model3.json> --rig prints a draft from the model itself).
//  Everything in here is DATA about one model; the engine (js/engine.js) never needs editing for a new character.
//  Delete what the model can't do: anything missing is simply left out (the character then shows a plainer face).
//  Every value is a Cubism parameter id from the model's .cdi3.json / the editor. A value written 'Id=0.5' means "set it to 0.5"
//  instead of the default 1.
// =====================================================================
export default {
  id: 'my-model',

  // ---- ARMS / HANDS -------------------------------------------------------------------------------------------------
  // Many models have no arm bones: the arms are whole swappable poses. Each pose is { paramId: value } and is faded in
  // while the others fade out. Names the emotions use: none, cheeks, chest, clasp, behindBack, openArms. Leave `none: {}`
  // for "the model's normal arms". `poseParams` must list EVERY parameter any pose touches (so they get reset between poses).
  poses: {
    none: {},
    // cheeks: { ParamPoseCheeks: 1 },
    // chest:  { ParamPoseChest: 1 },
  },
  poseParams: [],

  // ---- FACE OVERLAYS ------------------------------------------------------------------------------------------------
  // Named on/off effects the emotions switch on (js/emotions.js uses these names). Each is a list of 'ParamId' or 'ParamId=value'.
  // Unknown names are fine: they simply do nothing. Common ones the shared emotion map asks for:
  toggles: {
    // blush:     ['ParamBlush'],
    // sideBlush: ['ParamBlush=0.5'],            // a lighter blush
    // tears:     ['ParamTears'],
    // crying:    ['ParamTears', 'ParamBlush=0.6'],
    squeeze:   ['ParamEyeLSmile', 'ParamEyeRSmile'],   // closed "^ ^" eyes (laughing); standard Cubism ids
    // star:      ['ParamStarEyes'],
    // heart:     ['ParamHeartEyes'],
    // sweat:     ['ParamSweat'],
    // gloom:     ['ParamGloom'],                 // dark face lines
    // deadEyes:  ['ParamBlankEyes'],
    // fang:      ['ParamFang'],
    // wideMouth: ['ParamWideMouth'],
  },
  mouthOverlays: [],      // overlays that REPLACE the mouth (fangs, wide mouth, tongue): the engine fades them out while she talks

  // ---- PROPS (things she can hold) ------------------------------------------------------------------------------------
  // Each prop sets parameters; `words` is a regex for detecting it in text ("pulls out her hammer").
  props: {
    // hammer: { label: 'Hammer', params: { ParamHammer: 1 }, words: '(?:her|my|the) hammer' },
  },
  propParams: [],                    // every parameter any prop touches
  propDefaults: {},                  // values when no prop is out ({ ParamFan: 1 } = "folded fan hidden unless asked for")
  // how a prop is held: `pose` is one of the poses above. Needed only if there are props.
  propModes: {
    // hold:   { pose: 'none', label: 'Hold in hand' },
    // behind: { pose: 'behindBack', label: 'Behind her back' },
  },
  // restProp: she ALWAYS holds something (a knife she cannot put down): { name: 'knife', labels: { none: 'Raised' } }
  // propPeek: { every: [4, 8], for: 1.4 },   // hides behind a prop and peeks out now and then
  // propCamera: 1,                           // 1 = never pull the camera back for a prop (small props)
  // paintParam: 'PinkPaint',                 // a model gag: paint on the prop (rarely needed)

  // ---- FACE SLIDERS beyond the standard ones ------------------------------------------------------------------------
  // Standard (already driven): eyes open/smile, brows Y/Form, mouth form/open, cheek. Add what the model has on top
  // (VBridger-style models). Keys: cheek (puffed cheeks), mouthX, funnel, pressLip, shrug, ear (-1 flat .. 1 perked).
  faceParams: {
    // cheek: ['ParamCheekPuff'],
    // mouthX: ['ParamMouthX'],
    // ear: ['Ear_smile'],
  },
  // mouthExtra: { ParamJawOpen: 1 },        // extra parameters that open with the mouth: { id: multiplier }

  // ---- OUTFITS (optional) -----------------------------------------------------------------------------------------------
  // outfits: {
  //   default: { label: 'Normal', aliases: ['normal'], params: {} },
  //   uniform: { label: 'School uniform', aliases: ['school'], params: { ParamUniform: 1 }, noProps: true },
  // },

  // ---- WATERMARK (optional) ---------------------------------------------------------------------------------------------
  // watermarkParam: 'ParamWatermark', watermarkValue: 1,    // the value that HIDES it

  // ---- THE MODEL'S OWN LOOPING EFFECTS (optional) -------------------------------------------------------------------------
  // Sparkles, falling petals or tears that the model animates itself but whose motion file model3.json doesn't reference.
  // Linear ramp:      { id: 'ParamPetals', from: 0, span: 6, rate: 0.6 }
  // Sampled curve:    { id: 'Anime_Cry', dur: 3, fps: 30, samples: [0, 0.1, ...] }
  loops: [],

  // ---- FRAMING AND TOUCH (fractions of the canvas; estimate, reload, adjust by eye) -------------------------------------
  //  faceX, faceY   centre of the face            faceRX, faceRY  half width / height of the face
  //  headEnd        y where the head ends (above it a touch counts as "head", below as "body")
  //  hitX           [left, right] x range that is the character (touches outside are ignored)
  //  upperScale     zoom of the default "upper body" shot (bigger = closer); the widest shot is always the whole model
  //  top            y of the top of the head (so the shot can keep it near the top of the screen)
  //  centerX        x where she actually stands (a canvas with her off to one side needs this)
  layout: { faceX: 0.5, faceY: 0.2, faceRX: 0.08, faceRY: 0.08, headEnd: 0.3, hitX: [0.25, 0.75], upperScale: 2, top: 0.04, centerX: 0.5 },

  // ---- PER-CHARACTER FEELING TWEAKS ------------------------------------------------------------------------------------
  // Merged over js/emotions.js. Every tag in js/tags.js already has a look (it borrows the nearest one), so only write what
  // this model shows DIFFERENTLY or in addition:
  //   love:       { toggles: ['blush', 'heart'], pose: 'cheeks' }     change what it switches on
  //   possessive: { like: 'angry' }                                   "when she feels this she just looks annoyed"
  //   magical:    null                                                she never uses this feeling at all
  //   angry:      { toggles: ['fang'], face: { browY: -0.8 } }        tweak the face sliders on top of the base look
  emotions: {},
};
