import { describe, expect, it } from "vitest";
import { NORMAL, Router } from "../src/router/astar";
import { plan } from "../src/router/planner";
import { sidewalkBeside } from "../src/router/sidewalks";
import { detourCapSeconds } from "../src/safety/limits";
import { loadFixture, nodeAt, wayNames } from "./helpers";

describe("sidewalkBeside", () => {
  it("marks a busy road with a separate sidewalk on one side and none on the road", () => {
    expect(sidewalkBeside({ highway: "primary", "sidewalk:left": "no", "sidewalk:right": "separate" })).toBe(true);
    expect(sidewalkBeside({ highway: "tertiary_link", sidewalk: "separate" })).toBe(true);
  });

  it("leaves roads with a sidewalk drawn on the road itself", () => {
    expect(sidewalkBeside({ highway: "primary", "sidewalk:left": "yes", "sidewalk:right": "separate" })).toBe(false);
    expect(sidewalkBeside({ highway: "secondary", sidewalk: "right", "sidewalk:left": "separate" })).toBe(false);
  });

  it("leaves quiet streets and busy roads with no separate sidewalk", () => {
    expect(sidewalkBeside({ highway: "residential", sidewalk: "separate" })).toBe(false);
    expect(sidewalkBeside({ highway: "primary" })).toBe(false);
    expect(sidewalkBeside({ highway: "primary", "sidewalk:left": "no", "sidewalk:right": "no" })).toBe(false);
  });
});

describe("sidewalk preference", () => {
  const g = loadFixture("sidewalk.bin");
  const from = nodeAt(g, 0, 0);
  const to = nodeAt(g, 200, 0);

  it("walks the mapped sidewalk, not the carriageway beside it", () => {
    const route = new Router(g).route(from, to, NORMAL)!;
    expect(wayNames(g, route.dirEdges)).toEqual(["West link", "Avenue sidewalk", "East link"]);
  });

  it("follows the carriageway when the preference is off", () => {
    const route = new Router(g, { sidewalkFactor: 1 }).route(from, to, NORMAL)!;
    expect(wayNames(g, route.dirEdges)).toEqual(["Avenue"]);
  });

  it("measures the detour cap from the normal route shown", () => {
    const p = plan(new Router(g), from, to, NORMAL)!;
    expect(wayNames(g, p.normal.dirEdges)).toEqual(["West link", "Avenue sidewalk", "East link"]);
    expect(p.capSeconds).toBe(detourCapSeconds(p.normal.timeS));
  });
});
