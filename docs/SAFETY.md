# Safety rules

These rules are hard-coded, and no mode or setting can change them. The test oracle (`app/test/oracle.ts`) is written from this page, so a change to a rule changes this page and the oracle in the same commit.

## Where it walks

- Walking only. Access tags are an allow-list: a way or gate is walkable only if its `access` is absent or open to the public (`yes`, `permissive`, `designated`, `public`, `destination` or `customers`), so `private`, `no`, `permit`, `military`, `emergency`, `delivery` and anything unrecognised are left out.
- On a way, all but `private` and `no` give way to explicit foot access (`foot=yes`, `designated` or `permissive`). On a gate or bollard, explicit foot access always wins, since `access=no` with `foot=yes` is how a bollard says "no vehicles".
- `foot` has its own allow-list: absent, `yes`, `designated`, `permissive`, `official`, `destination` or `customers`.
- Never on construction, any `railway=*` way, driveways onto private property, or roads with motorway rules (`motorroad=yes`).
- Never on motorways or trunk roads unless they have `foot=yes` or a mapped sidewalk.
- Railways are crossed only at mapped crossings with foot access.
- A footpath never crosses a mapped fence, wall or hedge drawn across it unless there's a gate or entrance on that barrier within 10 m, or the barrier ends within 3 m (a drawing slip). Roads and service roads drawn across a fence are kept, because they nearly always have a gate the map doesn't show. So are paths across retaining walls, guard rails and ditches, which usually run beside a path rather than across it, and paths that pass under a bridge within 10 m of the crossing or are tagged `covered=yes`, where the "fence" is usually the railing or embankment wall of the structure above.

## Ground the public can't enter

Never on military land at all. Prisons, construction sites, power plants and substations (but not solar panels on a roof, or over a mapped car park or open-sided roof, which leave the ground open), areas with restricted access, and closed sites listed by hand where OpenStreetMap doesn't say so (such as the NIH campus) are crossed only on paths that are explicitly public. School grounds and golf courses are left open.

## Busy roads

On a busy road with no sidewalk on either side, nothing. Where the sidewalk is mapped as a separate way on both sides, the router uses those. Where it's mapped separately on one side only, the road stays walkable, since you walk on that sidewalk. Routes avoid the road's line when the mapped sidewalk, or another street, is nearly as quick, so the line on the map, the time and the crossings are usually the sidewalk's. That's a routing preference, not one of these rules.

## Through buildings

- "Through a building" means a mapped passage (`tunnel=building_passage`, `covered=yes`, `highway=corridor` or `indoor=corridor`) and only where it's plausibly public: through a shop, mall or station, or with public access tags, a street name, or a confirmation against the city's list.
- Passages, covered walkways and corridors through flats, offices, campuses and hospitals are left out. A street name is taken as a sign of a public way, which it usually but not always is.
- Streets that run under a building without a mapped tunnel are kept, but the directions say so.

## Places that may close

Passages, corridors and parks that may close are flagged, with their hours where mapped. Late at night there's an extra warning.

## Time limits

- A better route takes at most four times the normal walking time, and never more than two hours unless the normal walk is longer, though it may always add up to half an hour to the normal walk, so a walk that's already long still gets a detour.
- Tick "No time limit" (or tap "Remove the time limit" when no detour fits) and only the four times applies.
- Routes through stops you pick are measured against the normal route through the same stops.
- Crawls and workouts are limited to the length you pick, up to two hours; spelled words to two hours; shapes to an hour, or an hour and a half for the 1 h 15 option.
- Pub and wine crawls never walk more than 800 m between two stops.
- Walks over an hour say roughly when you'd finish, and warn if that's late.

## Stricter than the rules

The build is also stricter than the rules above in places. It excludes escalators with unknown direction, mountain paths, gaps in fences that aren't gates, and footways drawn through buildings.

## How they're enforced

The rules run when the graph is built, again when the page loads, during the search, and on every finished route. The Python build and the TypeScript router pass the same cases in [safety/cases.json](../safety/cases.json). Tests check the router against these promises with an oracle written from this page, which shares no code with the rules. It checks every edge of every area's graph, and every route, loop, crawl and drawing a property test plans, including on copies of the graph with forbidden tags added at random. Before this release the property test ran in all eleven areas: about 68,000 walks, over a third of them on tampered graphs, with no failures. Details are in [SECURITY.md](SECURITY.md).
