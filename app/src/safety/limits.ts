/**
 * Hard limits. Like the rules in rules.ts, these are not settings: no mode or URL parameter can
 * go beyond them. A better route takes at most four times the normal walk, and at most two hours
 * unless the normal walk is longer, though it may always add up to half an hour to the normal
 * walk (so a walk that's already long still gets a detour). The walker can lift the two hours by
 * choosing "No time limit"; the four times still holds. The app sends people the long way into
 * streets they may not know; the multiple keeps that a detour, not a trek. Walks over an hour say
 * when you'd finish, and warn if that's late.
 */
export const DETOUR = Object.freeze({
  /** A "better" route may take at most this multiple of the normal route's walking time... */
  maxMultiple: 4,
  /** ...and never more than this in total (unless the normal route itself is longer, or the walker lifts it)... */
  maxSeconds: 120 * 60,
  /** ...though it may always add this much to the normal route (within maxMultiple). */
  extraSeconds: 30 * 60,
});

/** The longest a "better" route may take, given the normal route's walking time. */
export function detourCapSeconds(normalSeconds: number, noLimit = false): number {
  const most = normalSeconds * DETOUR.maxMultiple;
  if (noLimit) return Math.max(normalSeconds, most);
  const cap = Math.max(normalSeconds, Math.min(most, DETOUR.maxSeconds));
  return Math.max(cap, Math.min(normalSeconds + DETOUR.extraSeconds, most));
}

export const NOVELTY_NOTICE =
  "For fun. Use common sense, follow signs and local rules, and don't follow it anywhere that looks unsafe or closed.";

/** Loops (workouts, crawls, spelled words) have no "normal route" to compare with: two hours at most. */
export const LOOP_MAX_SECONDS = 120 * 60;
/** Crawls and workouts are capped at the length chosen (up to two hours). */
export const loopCapSeconds = (minutes: number): number => Math.min(minutes * 60, LOOP_MAX_SECONDS);
/** Shapes: an hour, or an hour and a half for the long option. */
export const SHAPE_MAX_SECONDS = 60 * 60;
export const LONG_SHAPE_MAX_SECONDS = 90 * 60;
