import type { CrawlTheme } from "./modes/options";

/**
 * The areas the site covers, and which one this page is showing. Each area has its own graph,
 * places list and tiles under app/public/data/<id>/ and app/public/tiles/<id>/, loaded only when
 * chosen. The page picks the area from ?area=; the planning worker is named after it.
 */
export interface Area {
  id: string;
  name: string;
  bbox: { west: number; south: number; east: number; north: number };
  center: [number, number];
  /** Language for map labels (OSM name:<lang>), passed to the basemap style. */
  labelLang: string;
  /** Deepest tile zoom shipped; the map overzooms beyond it. */
  maxTileZoom: number;
  /** The walking graph is cut into tiles, loaded as requests need them (big areas; see graph/tiles.ts). */
  tiled?: true;
  /** Crawl themes with enough stops mapped to make a crawl somewhere here (checked in areas.test.ts). */
  crawlThemes: readonly CrawlTheme[];
}

const ALL_THEMES: readonly CrawlTheme[] = ["art", "pub", "wine"];
const NO_WINE: readonly CrawlTheme[] = ["art", "pub"];

export const AREAS: readonly Area[] = Object.freeze([
  { id: "lyon", name: "Lyon", bbox: { west: 4.77, south: 45.7, east: 4.93, north: 45.81 }, center: [4.835, 45.762], labelLang: "fr", maxTileZoom: 15, crawlThemes: ALL_THEMES },
  { id: "dc", name: "Washington, DC", bbox: { west: -77.12, south: 38.791, east: -76.909, north: 38.996 }, center: [-77.0365, 38.8977], labelLang: "en", maxTileZoom: 15, tiled: true, crawlThemes: NO_WINE },
  { id: "arlington", name: "Arlington and Alexandria", bbox: { west: -77.172, south: 38.785, east: -77.035, north: 38.935 }, center: [-77.09, 38.87], labelLang: "en", maxTileZoom: 15, crawlThemes: NO_WINE },
  { id: "silver-spring", name: "Silver Spring and Bethesda", bbox: { west: -77.135, south: 38.965, east: -76.985, north: 39.025 }, center: [-77.06, 38.99], labelLang: "en", maxTileZoom: 15, crawlThemes: NO_WINE },
  { id: "richmond", name: "Richmond", bbox: { west: -77.52, south: 37.5, east: -77.4, north: 37.58 }, center: [-77.44, 37.54], labelLang: "en", maxTileZoom: 15, crawlThemes: NO_WINE },
  { id: "baltimore", name: "Baltimore", bbox: { west: -76.68, south: 39.25, east: -76.56, north: 39.33 }, center: [-76.61, 39.29], labelLang: "en", maxTileZoom: 15, crawlThemes: NO_WINE },
  { id: "chicago", name: "Chicago", bbox: { west: -87.725, south: 41.84, east: -87.595, north: 42.023 }, center: [-87.6278, 41.8819], labelLang: "en", maxTileZoom: 15, tiled: true, crawlThemes: NO_WINE },
  { id: "newberg", name: "Newberg", bbox: { west: -122.995, south: 45.28, east: -122.92, north: 45.335 }, center: [-122.9718, 45.3006], labelLang: "en", maxTileZoom: 15, crawlThemes: [] },
  { id: "dundee", name: "Dundee", bbox: { west: -123.045, south: 45.262, east: -122.99, north: 45.297 }, center: [-123.0103, 45.2779], labelLang: "en", maxTileZoom: 15, crawlThemes: ["wine"] },
  { id: "copenhagen", name: "Copenhagen", bbox: { west: 12.5, south: 55.62, east: 12.66, north: 55.725 }, center: [12.5683, 55.6761], labelLang: "da", maxTileZoom: 15, crawlThemes: ALL_THEMES },
  { id: "malmo", name: "Malmö", bbox: { west: 12.9, south: 55.565, east: 13.04, north: 55.62 }, center: [13.0007, 55.605], labelLang: "sv", maxTileZoom: 15, crawlThemes: NO_WINE },
]);

export const DEFAULT_AREA = "lyon";

function currentAreaId(): string {
  // In the worker there's no page URL: the page names the worker after the area.
  const raw = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("area") : typeof self !== "undefined" ? self.name : null;
  return AREAS.some((a) => a.id === raw) ? raw! : DEFAULT_AREA;
}

export const CITY: Area = AREAS.find((a) => a.id === currentAreaId())!;

export const cityData = (file: string): string => `${import.meta.env.BASE_URL}data/${CITY.id}/${file}`;

/** The area whose centre is nearest, for "nearest to me" (computed on the device). */
export function nearestArea(lon: number, lat: number): Area {
  const d = (a: Area) => (a.center[0] - lon) ** 2 * Math.cos((lat * Math.PI) / 180) ** 2 + (a.center[1] - lat) ** 2;
  return [...AREAS].sort((a, b) => d(a) - d(b))[0]!;
}
