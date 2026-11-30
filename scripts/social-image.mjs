#!/usr/bin/env node
/**
 * Makes the link-preview image and the home-screen icon (needs a Chromium-based browser):
 *
 *   app/public/social.jpg            1200x630, a real screenshot of the app with a route
 *   app/public/apple-touch-icon.png  180x180, the logo on a full square (iOS rounds the corners)
 *
 *   npm run build && node scripts/social-image.mjs
 *
 * Run it again when the page's look changes. It serves dist/ itself, like the smoke test.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const ORIGIN = "http://localhost:4174";
const ROUTE = "?from=4.83200,45.75780&to=4.83360,45.76750&fromName=Place%20Bellecour&toName=Place%20des%20Terreaux&mode=stairs";
const PORT = 9335;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  if (process.env.BROWSER) return process.env.BROWSER;
  const apps = ["Google Chrome.app/Contents/MacOS/Google Chrome", "Chromium.app/Contents/MacOS/Chromium", "Brave Browser.app/Contents/MacOS/Brave Browser"];
  for (const app of apps) if (existsSync(`/Applications/${app}`)) return `/Applications/${app}`;
  for (const name of ["google-chrome", "chromium", "chromium-browser"]) {
    try { return execFileSync("which", [name], { encoding: "utf8" }).trim(); } catch { /* not installed */ }
  }
  throw new Error("no Chromium-based browser found: set BROWSER");
}

const server = spawn(process.execPath, [join(ROOT, "scripts/serve-gz.mjs"), join(ROOT, "dist")], { stdio: "ignore" });
const browser = spawn(findBrowser(), [
  "--headless=new", "--no-first-run", `--user-data-dir=${mkdtempSync(join(tmpdir(), "bd-profile-"))}`, `--remote-debugging-port=${PORT}`,
  "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--hide-scrollbars", "about:blank",
], { stdio: "ignore" });

try {
  let target;
  for (let i = 0; i < 150 && !target; i++) {
    try { target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json(); } catch { await sleep(200); }
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result.result.value;

  // The preview: the planner beside the map, in light mode, with a route drawn.
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `${ORIGIN}/better-directions/${ROUTE}` });
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) { await sleep(250); ready = /^Route ready/.test((await evaluate("document.getElementById('announcer')?.textContent ?? ''")) ?? ""); }
  if (!ready) throw new Error("the route never appeared");
  await sleep(2500); // let the map draw
  const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 82 });
  writeFileSync(join(ROOT, "app/public/social.jpg"), Buffer.from(shot.result.data, "base64"));

  // The icon: the logo's square and stairs, full bleed, from the favicon's own drawing.
  const svg = readFileSync(join(ROOT, "app/public/favicon.svg"), "utf8").replace(/\srx="[^"]*"/, "");
  await send("Emulation.setDeviceMetricsOverride", { width: 180, height: 180, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `data:text/html,${encodeURIComponent(`<style>html,body{margin:0}svg{display:block;width:180px;height:180px}</style>${svg}`)}` });
  await sleep(500);
  const icon = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(ROOT, "app/public/apple-touch-icon.png"), Buffer.from(icon.result.data, "base64"));
  console.log("Wrote app/public/social.jpg and app/public/apple-touch-icon.png");
} finally {
  browser.kill();
  server.kill();
}
