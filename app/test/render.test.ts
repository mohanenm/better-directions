/** Wording shown with results: finish times for long walks, and why a route is just the normal one. */
import { describe, expect, it } from "vitest";
import type { PlanResult } from "../src/ui/protocol";
import { detourCapSeconds } from "../src/safety/limits";
import { finishNote, longerWalkOffer, sameRouteNote } from "../src/ui/render";

const stats = (timeS: number) => ({ timeS }) as PlanResult["normalStats"];
/** A result that's just the normal route because no detour fitted within the default limit. */
const result = (normalS: number, noLimit: boolean): PlanResult =>
  ({ sameAsNormal: "no-detour", normalStats: stats(normalS), betterStats: stats(normalS), capMinutes: Math.round(detourCapSeconds(normalS, noLimit) / 60), strategy: "normal", noLimit, missingFeature: null }) as unknown as PlanResult;

describe("finish time", () => {
  it("only appears for walks over an hour", () => {
    expect(finishNote(3600)).toBeNull();
    const note = finishNote(65 * 60, new Date(2026, 10, 25, 17, 0))!;
    expect(note).toMatch(/^About 1 h 05 of walking/);
    expect(note).toMatch(/daylight/);
    expect(finishNote(65 * 60, new Date(2026, 10, 25, 22, 30))).toMatch(/That's late/);
  });
});

describe("no detour within the limit", () => {
  it("offers no time limit, saying how long the walk could then be", () => {
    expect(longerWalkOffer(result(70 * 60, false))).toBe("4 h 40");
    expect(sameRouteNote(result(70 * 60, false))).toMatch(/fits within 120 minutes.*With no time limit it could take up to 4 h 40/);
  });
  it("doesn't offer it when lifting the limit wouldn't help: short walks are held by the 4x rule", () => {
    expect(longerWalkOffer(result(20 * 60, false))).toBeNull();
    expect(longerWalkOffer(result(30 * 60, false))).toBeNull();
  });
  it("doesn't offer it once chosen", () => {
    expect(longerWalkOffer(result(95 * 60, true))).toBeNull();
    expect(sameRouteNote(result(95 * 60, true))).not.toMatch(/no time limit/);
  });
});
