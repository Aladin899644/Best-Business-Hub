"use strict";
/**
 * AI photo studio prompt composition — outfit presets and the
 * "অন্যান্য নির্দেশনা" instruction chips from the studio UI.
 * Only whitelisted chip ids are accepted from clients.
 */

const OUTFIT_MAP = {
  "original": "Keep the person's original outfit neatly pressed and clean.",
  "current": "Keep the person's current outfit exactly as it is, neatly pressed and clean.",
  "solid-shirt": "Dress the person in a plain solid-color formal collared shirt, neatly pressed.",
  "check-shirt": "Dress the person in a neat checked formal collared shirt.",
  "formal-blazer": "Dress the person in a neat formal blazer over a clean shirt.",
  "tie-suit": "Dress the person neatly in a dark charcoal formal business suit with crisp white shirt and subtle tie.",
  "formal-suit": "Dress the person neatly in a dark charcoal formal business suit with crisp white shirt and subtle tie.",
  "shirt": "Dress the person in a crisp formal light-colored collared dress shirt.",
  "blazer": "Dress the person in a neat navy blue formal blazer over a clean shirt.",
  "panjabi": "Dress the person in a clean, dignified traditional formal panjabi.",
  "kurta": "Dress the person in a clean, dignified traditional formal kurta/panjabi.",
  "hijab": "Ensure respectful, modest professional attire with neatly arranged hijab matching the formal studio look.",
  "saree": "Dress the person in an elegant, modest traditional saree arranged neatly for a formal studio portrait."
};

const INSTRUCTION_MAP = {
  "beauty": "Apply a gentle beauty retouch: even skin, soft glow, keep the person fully recognizable.",
  "smooth-skin": "Smooth the skin naturally without plastic look or removing facial identity.",
  "studio-light": "Use professional studio lighting with soft shadows and catchlights in the eyes.",
  "straight-head": "Straighten the head posture so the face looks directly at the camera, level and centered.",
  "full-neat": "Make the whole appearance fully neat and tidy: hair, collar, shoulders and clothing aligned.",
  "remove-glasses": "Remove eyeglasses/sunglasses naturally, reconstructing the eyes realistically.",
  "remove-oily": "Remove oily shine and harsh reflections from the face, leaving a matte natural finish.",
  "remove-cap": "Remove any cap/hat/headwear and reconstruct natural hair realistically.",
  "button-shirt": "Button up the shirt properly with all visible buttons closed and collar straight."
};

function sanitizeInstructions(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const id = String(item || "").trim();
    if (Object.prototype.hasOwnProperty.call(INSTRUCTION_MAP, id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
    if (out.length >= Object.keys(INSTRUCTION_MAP).length) break;
  }
  return out;
}

function composeAiInstructions(input) {
  const mode = input && input.mode === "generate" ? "generate" : "enhance";
  const bgColor = String((input && input.bgColor) || "#ffffff").slice(0, 20);
  const outfit = String((input && input.outfitPreset) || "original").slice(0, 40);
  const instructions = sanitizeInstructions(input && input.instructions);
  const customPrompt = String((input && input.customPrompt) || "").trim().slice(0, 200);

  const parts = [
    mode === "generate"
      ? "Transform this portrait into a crisp, studio-grade passport/official photograph."
      : "Subtly enhance this portrait photo with professional studio clarity while strictly keeping the exact same person's facial identity.",
    `Replace the background seamlessly with a clean, uniform solid studio color: ${bgColor}.`,
    mode === "generate" ? (OUTFIT_MAP[outfit] || OUTFIT_MAP.original) : "Keep the person's original clothing intact.",
    input && input.faceEnhance ? "Gently improve facial sharpness and focus without distorting facial features." : "",
    input && input.preserveSkinTone ? "Preserve natural, authentic skin tone without over-smoothing." : "",
    input && input.lightingCorrection ? "Balance studio lighting evenly across face and shoulders." : "",
    ...instructions.map((id) => INSTRUCTION_MAP[id]),
    customPrompt ? `Additional user preference: ${customPrompt}` : "",
    "Return ONLY the clean edited portrait photograph with no text, no watermarks, no borders."
  ];
  return parts.filter(Boolean).join(" ");
}

function sanitizeBgColor(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(s) ? s : "#ffffff";
}

/**
 * Premium background removal (server Gemini image model): unlike the
 * free browser cutout, the model re-renders the scene, so enclosed
 * background pockets between arm and torso and ragged sleeve edges
 * come out clean. The prompt must forbid any change to the person.
 */
function composeBgRemoveInstructions(input) {
  const bgColor = sanitizeBgColor(input && input.bgColor);
  return [
    "Remove the background from this photo completely and replace it with a perfectly uniform, flat, solid background color:",
    `${bgColor}${bgColor === "#ffffff" ? " (pure white)" : ""}.`,
    "Remove every trace of the original background, including enclosed background pockets visible between the arms and the torso, gaps beside the neck, ears and hair, and any objects, people, text or scenery behind the subject.",
    "Keep the person exactly as in the original photo: same face, same identity, same expression, same hair, same skin tone, same clothing with the same colors, patterns and folds, same pose and same body proportions.",
    "Do not beautify, retouch, slim, reshape, recolor or change the person or clothing in any way; do not add or remove any clothing, jewelry or accessories.",
    "Cut clean, smooth, natural edges around hair, ears, shoulders, sleeves and arms with no halo, no fringe, no leftover background pixels and no ragged notches.",
    "Keep the same framing, camera angle and image dimensions as the original photo. Do not crop, zoom, shift or reposition the person; do not cut off any hair strand, ear, sleeve, arm or clothing edge.",
    "Return ONLY the edited photograph with the solid background, no text, no watermarks, no borders."
  ].join(" ");
}

/**
 * Cleanup (object removal): second input image is a mask where the
 * painted (red/white) area marks what to remove. Fill naturally,
 * preserve everything else exactly.
 */
function composeCleanupInstructions() {
  return [
    "The first image is a photo. The second image is a mask of the same photo where the painted area marks unwanted objects, people or text to remove.",
    "Remove everything inside the painted mask area completely and fill that area naturally by continuing the surrounding background, textures, lighting and perspective, as if the removed content was never there.",
    "Preserve everything outside the mask exactly: same people, faces, clothing, objects, colors and framing. Do not beautify, do not add new objects, do not change the rest of the photo.",
    "Blend the filled area seamlessly with no visible seams, smudges or repeated patterns.",
    "Return ONLY the cleaned photograph with no text, no watermarks, no borders, same dimensions and framing."
  ].join(" ");
}

module.exports = {
  OUTFIT_MAP,
  INSTRUCTION_MAP,
  sanitizeInstructions,
  composeAiInstructions,
  sanitizeBgColor,
  composeBgRemoveInstructions,
  composeCleanupInstructions
};
