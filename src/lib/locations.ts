// City names are normalised by the local rules only. The AI city consolidation that lived here was removed in
// Phase 6 (task 3), so that no model is called outside src/platform/ai and no model ID appears outside its
// configuration; it had no reachable caller (the canonical path injects its own normaliser).
export { ABUJA_AREAS, LAGOS_AREAS, PH_AREAS, consolidateLocation, formatCityName } from "./location-rules";
