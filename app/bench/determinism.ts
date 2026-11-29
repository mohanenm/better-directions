/**
 * The same request must give the same walk in every browser: a shared link (with its seed) has to
 * show the friend the route the sender saw. Routing is plain arithmetic over the graph, but
 * Math.sin, cos, atan2, exp and the like may differ in the last bit between JavaScript engines,
 * and one bit can flip a tie between two routes. scripts/determinism.mjs bundles this file once
 * and runs it in Node (V8), Safari (JavaScriptCore) and any Chromium browser, then compares
 * every answer character for character.
 *
 * Each area loads whole (the tiled areas give the same routes either way; tiled.test.ts checks
 * that), and every planner is covered: every mode, seeds, stops, no time limit, shapes,
 * workouts, crawls and spelled words.
 */
import { AREAS } from "../src/city";
import type { ShapeId } from "../src/art/shapes";
import { Graph } from "../src/graph/graph";
import type { Loaded } from "../src/graph/tiled-source";
import { FeatureIndex } from "../src/modes/features";
import { MODE_IDS } from "../src/modes/modes";
import { WORKOUT_FOCUSES } from "../src/modes/options";
import { handle } from "../src/requests";
import { FAMOUS } from "../src/ui/famous";
import { Router } from "../src/router/astar";
import { haversineM } from "../src/router/geometry";
import { NodeIndex } from "../src/router/snap";
import type { ToWorker } from "../src/ui/protocol";

export interface Place {
  name: string;
  kind: string;
  lon: number;
  lat: number;
}

export interface Case {
  area: string;
  label: string;
  msg: ToWorker;
}

export const AREA_IDS = AREAS.map((a) => a.id);

const PAIR_KINDS = new Set(["square", "landmark", "sight", "station"]);
const ART_SHAPES: ShapeId[] = ["heart", "circle", "star"];

/**
 * Requests for every area, from its own list of public places: two A-to-B trips in every mode
 * (one also with other seeds, a stop and no time limit); every famous route, as the page asks for
 * it; and from the first famous route's start, three shapes, each workout, a crawl per theme the
 * area offers (one ending elsewhere) and a word. Made once, in Node, and sent to the
 * browsers as data, so every engine answers exactly the same questions.
 */
export function corpus(placesByArea: Record<string, Place[]>): Case[] {
  const cases: Case[] = [];
  let id = 0;
  for (const area of AREAS) {
    // Squares, landmarks, sights and stations near the centre; any kind of place in a small town.
    let pairs = pairsFrom(placesByArea[area.id] ?? [], area.center, (p) => PAIR_KINDS.has(p.kind));
    if (pairs.length < 2) pairs = pairsFrom(placesByArea[area.id] ?? [], area.center, () => true);
    if (pairs.length < 2) throw new Error(`${area.id}: too few public places near the centre for the corpus`);
    const at = (p: Place): [number, number] => [p.lon, p.lat];
    const add = (label: string, msg: Record<string, unknown>) =>
      cases.push({ area: area.id, label: `${area.id} ${label}`, msg: { id: id++, ...msg } as unknown as ToWorker });
    const trip = (a: Place, b: Place, mode: string, extra: Record<string, unknown> = {}) => ({
      type: "plan", from: at(a), to: at(b), fromName: a.name, toName: b.name, mode, seed: 1, stops: [], noLimit: false, ...extra,
    });

    for (const [a, b] of pairs) for (const mode of MODE_IDS) add(`${mode}: ${a.name} → ${b.name}`, trip(a, b, mode));
    const [a, b] = pairs[0]!;
    const [c] = pairs[1]!;
    const famous = FAMOUS[area.id] ?? [];
    for (const f of famous) {
      if (f.kind === "plan") add(`famous: ${f.title}`, { type: "plan", from: f.from, to: f.to, fromName: f.fromName, toName: f.toName, mode: f.mode, seed: f.seed, stops: [], noLimit: false });
      else if (f.kind === "crawl") add(`famous: ${f.title}`, { type: "crawl", start: f.from, end: null, fromName: f.fromName, toName: "", theme: f.theme, stops: f.count, minutes: f.minutes, skip: [] });
      else add(`famous: ${f.title}`, { type: "workout", start: f.from, fromName: f.fromName, minutes: f.minutes, focus: f.focus });
    }
    const centre: Place = famous[0] ? { name: famous[0].fromName, kind: "", lon: famous[0].from[0], lat: famous[0].from[1] } : a;
    for (const seed of [2, 3, 41]) add(`chaos seed ${seed}`, trip(a, b, "chaos", { seed }));
    add("parks with no time limit", trip(a, b, "parks", { noLimit: true }));
    add(`stairs via ${c.name}`, trip(a, b, "stairs", { stops: [at(c)] }));
    for (const shape of ART_SHAPES) add(`art ${shape}`, { type: "art", start: at(centre), fromName: centre.name, shape, minutes: 45 });
    for (const focus of WORKOUT_FOCUSES) add(`workout ${focus}`, { type: "workout", start: at(centre), fromName: centre.name, minutes: 30, focus });
    for (const theme of area.crawlThemes) {
      add(`${theme} crawl`, { type: "crawl", start: at(centre), end: null, fromName: centre.name, toName: "", theme, stops: 4, minutes: 60, skip: [] });
    }
    if (area.crawlThemes.length) {
      const theme = area.crawlThemes[0]!;
      add(`${theme} crawl to ${b.name}`, { type: "crawl", start: at(centre), end: at(b), fromName: centre.name, toName: b.name, theme, stops: 3, minutes: 90, skip: [] });
    }
    add("spell HI", { type: "spell", start: at(centre), fromName: centre.name, word: "HI" });
  }
  return cases;
}

/** Two trips of 0.8 to 2.5 km between places within 2.5 km of the centre, chosen by name. */
function pairsFrom(places: Place[], center: [number, number], keep: (p: Place) => boolean): [Place, Place][] {
  const near = places
    .filter((p) => keep(p) && haversineM([p.lon, p.lat], center) <= 2500)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.lon - b.lon));
  const pairs: [Place, Place][] = [];
  for (let i = 0; i < near.length && pairs.length < 2; i++) {
    for (let j = i + 1; j < near.length; j++) {
      const d = haversineM([near[i]!.lon, near[i]!.lat], [near[j]!.lon, near[j]!.lat]);
      if (d >= 800 && d <= 2500 && near[i]!.name !== near[j]!.name) {
        pairs.push([near[i]!, near[j]!]);
        break;
      }
    }
  }
  return pairs;
}

/** An area's whole graph, ready for any request (as the worker loads a whole area). */
export function load(buf: ArrayBuffer): Loaded {
  const g = Graph.fromBuffer(buf);
  return { g, fi: new FeatureIndex(g), index: new NodeIndex(g), router: new Router(g) };
}

/** The page's answer to a request, as JSON, without the planning times (which always differ). */
export function answer(l: Loaded, msg: ToWorker): string {
  let out: unknown;
  try {
    out = handle(l, msg);
  } catch (err) {
    out = { error: err instanceof Error ? err.message : String(err) };
  }
  return JSON.stringify(out, (key, value: unknown) => (key === "ms" || key === "timings" ? undefined : value));
}
