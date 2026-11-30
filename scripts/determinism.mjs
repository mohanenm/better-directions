#!/usr/bin/env node
/**
 * Same request, same walk, in every JavaScript engine (see app/bench/determinism.ts).
 *
 * Bundles the planner and the request corpus once, answers every request in Node (V8), then
 * serves the same bundle to each browser, which answers in a worker as the page does and posts
 * its answers back. Every answer must match Node's character for character.
 *
 *   node scripts/determinism.mjs                  # Safari (opens a tab) and any Chromium browser found
 *   node scripts/determinism.mjs safari           # just Safari
 *   BROWSER=/path/to/chrome node scripts/determinism.mjs chromium
 *
 * Safari is opened with `open -a Safari`, so it needs no automation settings; the tab says when
 * it's done and can be closed. Everything is served from 127.0.0.1 and nothing leaves the machine.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { build } from "vite";

const ROOT = resolve(import.meta.dirname, "..");
const PORT = 4180;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const TIMEOUT_MS = 20 * 60_000;
const wanted = process.argv.slice(2);
const want = (b) => !wanted.length || wanted.includes(b);

// 1. One bundle of the harness, for every engine.
const out = mkdtempSync(join(tmpdir(), "bd-determinism-"));
await build({
  configFile: false,
  root: ROOT,
  logLevel: "warn",
  build: {
    outDir: out,
    emptyOutDir: true,
    minify: false,
    target: "es2022",
    lib: { entry: join(ROOT, "app/bench/determinism.ts"), formats: ["es"], fileName: () => "determinism.js" },
  },
});
const H = await import(pathToFileURL(join(out, "determinism.js")).href);

// 2. The corpus, made here and sent to the browsers as data.
const places = Object.fromEntries(H.AREA_IDS.map((a) => [a, JSON.parse(readFileSync(join(ROOT, "app/public/data", a, "places.json"), "utf8"))]));
const cases = H.corpus(places);
const graphFile = (area) => join(ROOT, "data", area, "graph.bin");
console.log(`${cases.length} requests across ${H.AREA_IDS.length} areas`);

// 3. Node's answers.
const t0 = performance.now();
const node = [];
const nodeSeconds = {};
for (const area of H.AREA_IDS) {
  const t = performance.now();
  const buf = readFileSync(graphFile(area));
  const l = H.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  for (const c of cases) if (c.area === area) node.push(H.answer(l, c.msg));
  nodeSeconds[area] = (performance.now() - t) / 1000;
}
const mb = (node.reduce((n, a) => n + a.length, 0) / 1e6).toFixed(1);
console.log(`node ${process.version}: ${mb} MB of answers in ${Math.round((performance.now() - t0) / 1000)} s`);

// 4. The browsers' answers.
const PAGE = `<!doctype html><meta charset="utf-8"><title>Determinism check</title>
<body style="font: 16px system-ui; margin: 2rem"><h1>Determinism check</h1><p id="s">Starting…</p>
<script type="module">
  const engine = new URLSearchParams(location.search).get("engine");
  const s = document.getElementById("s");
  const w = new Worker("/worker.js", { type: "module" });
  const report = (data) => fetch("/results/" + engine, { method: "POST", body: JSON.stringify({ ...data, userAgent: navigator.userAgent }) });
  w.onerror = (e) => { s.textContent = "Failed: " + (e.message || "the worker didn't load"); report({ error: e.message || "the worker didn't load" }); };
  w.onmessage = async (e) => {
    if (e.data.progress) { s.textContent = e.data.progress; return; }
    if (e.data.error) { s.textContent = "Failed: " + e.data.error; }
    await report(e.data);
    if (!e.data.error) s.textContent = "Done: " + e.data.answers.length + " answers sent in " + e.data.seconds + " s. You can close this tab.";
  };
</script>`;
const WORKER = `import * as H from "/determinism.js";
try {
  const cases = await (await fetch("/corpus.json")).json();
  const areas = [...new Set(cases.map((c) => c.area))];
  const answers = [];
  const t0 = performance.now();
  const perArea = {};
  for (const area of areas) {
    const t = performance.now();
    postMessage({ progress: "Answering " + area + " (" + answers.length + " of " + cases.length + " done)…" });
    const l = H.load(await (await fetch("/graph/" + area + ".bin")).arrayBuffer());
    for (const c of cases) if (c.area === area) answers.push(H.answer(l, c.msg));
    perArea[area] = (performance.now() - t) / 1000;
  }
  postMessage({ answers, perArea, seconds: Math.round((performance.now() - t0) / 1000) });
} catch (err) {
  postMessage({ error: String(err && err.stack || err) });
}`;

const results = new Map();
const waiting = new Map();
const server = createServer((req, res) => {
  const url = new URL(req.url, ORIGIN);
  const send = (type, body) => res.writeHead(200, { "content-type": type, "cache-control": "no-store" }).end(body);
  if (req.method === "POST" && url.pathname.startsWith("/results/")) {
    const engine = url.pathname.slice("/results/".length);
    const chunks = [];
    req.on("data", (d) => chunks.push(d));
    req.on("end", () => {
      res.writeHead(204).end();
      results.set(engine, JSON.parse(Buffer.concat(chunks).toString("utf8")));
      waiting.get(engine)?.();
    });
    return;
  }
  if (url.pathname === "/") return send("text/html", PAGE);
  if (url.pathname === "/worker.js") return send("text/javascript", WORKER);
  if (url.pathname === "/determinism.js") return send("text/javascript", readFileSync(join(out, "determinism.js")));
  if (url.pathname === "/corpus.json") return send("application/json", JSON.stringify(cases));
  const graph = /^\/graph\/([a-z-]+)\.bin$/.exec(url.pathname);
  if (graph && H.AREA_IDS.includes(graph[1])) return send("application/octet-stream", readFileSync(graphFile(graph[1])));
  res.writeHead(404).end();
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const runs = [];
const children = [];
if (want("safari") && existsSync("/Applications/Safari.app")) {
  runs.push("safari");
  execFileSync("open", ["-a", "Safari", `${ORIGIN}/?engine=safari`]);
}
const chromium = process.env.BROWSER ?? findChromium();
if (want("chromium") && chromium) {
  runs.push("chromium");
  const profile = mkdtempSync(join(tmpdir(), "bd-profile-"));
  children.push(spawn(chromium, ["--headless=new", "--no-first-run", `--user-data-dir=${profile}`, `${ORIGIN}/?engine=chromium`], { stdio: "ignore" }));
}
if (!runs.length) throw new Error("no browser to run in");

let failures = 0;
try {
  await Promise.all(runs.map((engine) => new Promise((done, fail) => {
    waiting.set(engine, done);
    setTimeout(() => fail(new Error(`${engine} didn't answer within ${TIMEOUT_MS / 60_000} min`)), TIMEOUT_MS).unref();
  })));
  for (const engine of runs) failures += compare(engine, results.get(engine));
} finally {
  for (const c of children) c.kill();
  server.close();
}
console.log(failures ? `FAILED: ${failures} answers differ from Node's` : "OK: every answer matches Node's");
process.exit(failures ? 1 : 0);

function compare(engine, got) {
  console.log(`\n${engine}: ${got.userAgent}`);
  if (got.error) { console.log(`  failed: ${got.error}`); return cases.length; }
  const times = Object.entries(got.perArea).map(([a, t]) => `${a} ${t.toFixed(1)} s (${(t / nodeSeconds[a]).toFixed(1)}x)`);
  console.log(`  answered in ${got.seconds} s; per area, and against Node: ${times.join(", ")}`);
  let differ = 0;
  for (let i = 0; i < cases.length; i++) {
    if (got.answers[i] === node[i]) continue;
    differ++;
    if (differ <= 15) console.log(`  differs: ${cases[i].label}\n    ${firstDifference(JSON.parse(node[i]), JSON.parse(got.answers[i] ?? "null"))}`);
  }
  const errors = node.filter((a) => a.startsWith('{"error"') || a.startsWith('{"type":"error"')).length;
  console.log(`  ${cases.length - differ} of ${cases.length} identical (${errors} of the answers are errors, compared too)`);
  return differ;
}

/** Where two answers first part: the key path and both values. */
function firstDifference(a, b, path = "") {
  if (a === b) return null;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return `${path || "(answer)"}: node ${JSON.stringify(a)?.slice(0, 120)} vs ${JSON.stringify(b)?.slice(0, 120)}`;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const d = firstDifference(a[k], b[k], `${path}${Array.isArray(a) ? `[${k}]` : `.${k}`}`);
    if (d) return d;
  }
  return null;
}

function findChromium() {
  const apps = ["Google Chrome.app/Contents/MacOS/Google Chrome", "Chromium.app/Contents/MacOS/Chromium", "Brave Browser.app/Contents/MacOS/Brave Browser"];
  for (const app of apps) if (existsSync(`/Applications/${app}`)) return `/Applications/${app}`;
  for (const name of ["google-chrome", "chromium", "chromium-browser"]) {
    try { return execFileSync("which", [name], { encoding: "utf8" }).trim(); } catch { /* not installed */ }
  }
  return null;
}
