/**
 * How often routes follow a busy carriageway whose sidewalk is mapped beside it, at several
 * strengths of the sidewalk preference. Random trips in the US areas, where this tagging is common.
 * Run: npx vitest run --config vitest.bench.config.ts app/bench/sidewalks.bench.ts --silent=false --disableConsoleIntercept
 */
import { readFileSync } from "node:fs";
import { it } from "vitest";
import { Graph } from "../src/graph/graph";
import { planCrawl } from "../src/modes/crawl";
import { FeatureIndex } from "../src/modes/features";
import { MODE_IDS } from "../src/modes/modes";
import { planMode } from "../src/modes/plan-mode";
import { NORMAL, Router, type Route } from "../src/router/astar";
import { haversineM } from "../src/router/geometry";
import { mulberry32 } from "../src/router/rng";
import { sidewalkFactors } from "../src/router/sidewalks";

const AREAS = (process.env.AREAS ?? "dc,silver-spring").split(",");
const FACTORS = (process.env.FACTORS ?? "1,1.25,1.5,2,3").split(",").map(Number);
const TRIPS = Number(process.env.TRIPS ?? 150);
const CRAWLS = Number(process.env.CRAWLS ?? 20);

function load(id: string): Graph {
  const buf = readFileSync(`data/${id}/graph.bin`);
  return Graph.fromBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

function pairs(g: Graph, seed: number, n: number): [number, number][] {
  const rnd = mulberry32(seed);
  const out: [number, number][] = [];
  while (out.length < n) {
    const a = Math.floor(rnd() * g.nodeCount);
    const b = Math.floor(rnd() * g.nodeCount);
    const d = haversineM(g.nodeLonLat(a), g.nodeLonLat(b));
    if (d >= 800 && d <= 3000) out.push([a, b]);
  }
  return out;
}

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

it("sidewalk preference", () => {
  for (const id of AREAS) {
    const g = load(id);
    const beside = sidewalkFactors(g, 2);
    const fi = new FeatureIndex(g);
    const trips = pairs(g, 20261228, TRIPS);
    const onBeside = (r: Route): number => {
      let m = 0;
      for (const d of r.dirEdges) if (beside[d >>> 1] !== 1) m += g.s.edge_length_m[d >>> 1]!;
      return m;
    };
    const tally = (routes: Route[]): string => {
      const using = routes.filter((r) => onBeside(r) > 0).length;
      const len = routes.reduce((s, r) => s + r.lengthM, 0);
      const side = routes.reduce((s, r) => s + onBeside(r), 0);
      return routes.length ? `${using}/${routes.length} routes, ${pct(side / len)} of length` : "none planned";
    };
    let baseTimes: number[] = [];
    console.log(`\n## ${id}`);
    for (const f of FACTORS) {
      const router = new Router(g, { sidewalkFactor: f });
      const t0 = performance.now();
      const normals = trips.map(([a, b]) => router.route(a, b, NORMAL)!);
      const ms = (performance.now() - t0) / trips.length;
      if (f === 1) baseTimes = normals.map((r) => r.timeS);
      const extra = normals.map((r, i) => r.timeS / baseTimes[i]! - 1);
      const modes = trips.map(([a, b], i) => planMode(router, fi, a, b, MODE_IDS[i % MODE_IDS.length]!, i + 1)!.better);
      const crawls: Route[] = [];
      for (const [a] of trips.slice(0, CRAWLS)) {
        const c = planCrawl(router, fi, { theme: "pub", stops: 4, minutes: 60, start: a, end: null });
        if (c) crawls.push(c.route);
      }
      console.log(
        `factor ${f}: normal ${tally(normals)}; extra time median ${pct(median(extra))}, worst ${pct(Math.max(...extra))}; ` +
          `${ms.toFixed(1)} ms/route | modes ${tally(modes)} | pub crawls ${tally(crawls)}`,
      );
    }
  }
});
