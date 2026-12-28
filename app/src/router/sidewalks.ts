/**
 * Busy roads whose sidewalk on one side is mapped as its own way. The safety rules keep these
 * roads (you walk on the sidewalk beside the line), but the line, the time and the crossings are
 * the carriageway's, so every route prefers the mapped sidewalk where there is one nearby.
 *
 * This is a preference, not a rule: no edge becomes walkable or unwalkable because of it.
 */
import type { Tags } from "../graph/format";
import type { Graph } from "../graph/graph";
import { BUSY_CARRIAGEWAYS, hasMappedSidewalk } from "../safety/rules";

/** Cost multiplier on such a carriageway. Tuned on DC and Silver Spring trips. */
export const SIDEWALK_BESIDE_FACTOR = 1.5;

const SIDES = ["sidewalk", "sidewalk:both", "sidewalk:left", "sidewalk:right"];

/** A busy carriageway with a sidewalk mapped beside it and none drawn on the road itself. */
export function sidewalkBeside(tags: Tags): boolean {
  const hw = tags["highway"];
  if (hw === undefined || !BUSY_CARRIAGEWAYS.has(hw)) return false;
  if (hasMappedSidewalk(tags)) return false;
  return SIDES.some((k) => tags[k] === "separate");
}

/** Per-edge cost factor: `factor` on carriageways with a sidewalk beside them, 1 elsewhere. */
export function sidewalkFactors(g: Graph, factor = SIDEWALK_BESIDE_FACTOR): Float32Array {
  const out = new Float32Array(g.edgeCount).fill(1);
  if (factor === 1) return out;
  const byTagset = new Map<number, boolean>();
  for (let e = 0; e < g.edgeCount; e++) {
    const ts = g.s.way_tagset[g.s.edge_way[e]!]!;
    let beside = byTagset.get(ts);
    if (beside === undefined) byTagset.set(ts, (beside = sidewalkBeside(g.edgeTags(e))));
    if (beside) out[e] = factor;
  }
  return out;
}
