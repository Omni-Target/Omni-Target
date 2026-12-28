/**
 * The first gated brief (2026-12-28), as its ad was written and saved. The final read, which had the text alone, let its first
 * sentence pass: the merchant never says that the tee meets a waistband, and the product's photo shows bare skin between the two.
 *
 * The ad is word for word. Of the merchant's text only the statements the ad rests on are here, and the photo is not: this
 * repository is public, and they are a real store's.
 */
export const TSHIRT_TITLE = "Cotton Jersey T Shirt";
export const TSHIRT_FACTS = "Made with our stretchy, lightweight cotton, with a body-hugging fit and an incredibly soft feel. Features stitching details along the short sleeves and hem and hits below the natural waist.";
/** The merchant says this too. Without it nothing supports the ad's last line: sizes on sale do not say how a tee fits. */
export const TSHIRT_FIT = "Fits true to size.";

export const WAISTBAND_SENTENCE = "Your tee meets your waistband with a hem that hits below the natural waist.";
export const FIT_LINE = "Stitching details trace the short sleeves and hem, and the tee fits true to size.";
export const TSHIRT_COPY = {
  headline: "A hem that hits below your natural waist",
  primaryText: `${WAISTBAND_SENTENCE} The Cotton Jersey T Shirt hugs the body in stretchy, lightweight cotton with an incredibly soft feel. Picture it with your favorite trousers, then find your size in S, M or L.`,
  description: FIT_LINE,
  cta: "Learn More",
  copywriterNote: "The hem length gives shoppers a clear picture of the cut, while the soft stretch cotton shows what sets the feel of this tee.",
  angleUsed: "Cut and proportion: a body-hugging tee with a hem that hits below the natural waist.",
};
export const TSHIRT_HOOKS = [
  { angle: "Problem / Friction", visual_cue: "Morning window light in a kitchen. A woman wearing the tee rises on her toes, stretching for a mug on a high shelf, grabs it and pours her coffee. One side shot, waist up, handheld.",
    on_screen_text: "Who put my mug up there?", primary_text_hook: "Okay, full stretch, I'm going in. At least my tee is stretchy, lightweight cotton, because coffee isn't waiting." },
  { angle: "Material / Craftsmanship", visual_cue: "A woman in the tee leans on the kitchen counter waiting for toast, absently running her thumb along the stitching on her short sleeve. Close, soft side light. The toast pops and she turns to grab it.",
    on_screen_text: "Come on, toast. Any day now.", primary_text_hook: "So I'm just standing here tracing the little stitching on my sleeve. Oh, it's along the hem too." },
  { angle: "Identity / Status", visual_cue: "Early evening lamp light in a bedroom. A woman already pulling the tee down into place, gives the soft cotton a quick smooth, then flops onto the bed with a book. One steady shot from the doorway.",
    on_screen_text: "Home. Soft tee. Don't call me.", primary_text_hook: "I'm that person who gets in and goes straight for the soft cotton. Dinner can wait one chapter." },
] as const;
