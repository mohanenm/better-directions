#!/usr/bin/env node
/**
 * Browser smoke test (needs a Chromium-based browser, no npm dependencies; CI runs it too).
 * Drives the browser over the DevTools protocol: loads the built site under the sub-path,
 * waits for a route, saves screenshots, and fails on any CSP violation, script error, request
 * to another host (from the page or any of its workers), worker not started from a blob: URL,
 * worker that could reach another host, stored data, or wait that times out.
 *
 *   npm run build && SERVE=dist node scripts/smoke.mjs [outdir]   # serves dist/ like Pages itself
 *   npm run pages:gz & node scripts/smoke.mjs [outdir]            # or against a server already running
 *
 * BROWSER picks the browser; otherwise the first of Chrome, Chromium and Brave that's installed.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BROWSER = process.env.BROWSER ?? findBrowser();
const ORIGIN = process.env.ORIGIN ?? "http://localhost:4174";
/** Inside a worker, a fetch to this must be blocked by the page's CSP before it's sent. */
const PROBE = "http://127.0.0.1:9/csp-probe";
const BASE = "/better-directions/";
const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), "bd-smoke-"));
const PORT = 9333;
mkdirSync(OUT, { recursive: true });

const CASES = [
  { name: "phone-stairs", width: 390, height: 844, mobile: true, scroll: true,
    query: "?from=4.83200,45.75780&to=4.83360,45.76750&fromName=Place%20Bellecour&toName=Place%20des%20Terreaux&mode=stairs" },
  { name: "desktop-buildings", width: 1280, height: 800, mobile: false, scroll: true,
    query: "?from=4.82740,45.76060&to=4.82250,45.76230&fromName=Cath%C3%A9drale%20Saint-Jean&toName=Basilique%20de%20Fourvi%C3%A8re&mode=buildings" },
  { name: "phone-empty", width: 420, height: 900, mobile: true, query: "", expectRoute: false },
  { name: "keyboard-only", width: 390, height: 844, mobile: true, query: "", keyboard: true },
  { name: "famous-and-share", width: 390, height: 844, mobile: true, query: "", famous: true },
  { name: "gps-art-heart", width: 1280, height: 900, mobile: false,
    query: "?from=4.84500,45.75100&fromName=Guilloti%C3%A8re&art=heart&len=55" },
  { name: "pub-crawl", width: 1280, height: 800, mobile: false, crawl: true,
    query: "?from=4.83360,45.76750&fromName=Place%20des%20Terreaux&crawl=pub&count=4&len=45" },
  { name: "workout-stairs", width: 390, height: 844, mobile: true,
    query: "?from=4.82740,45.76060&fromName=Cath%C3%A9drale%20Saint-Jean&workout=stairs&len=30" },
  { name: "spell-from-link", width: 1280, height: 800, mobile: false,
    query: "?from=4.84500,45.75100&fromName=Guilloti%C3%A8re&spell=HI" },
  { name: "spell-private", width: 390, height: 844, mobile: true, spellPrivate: "ADA",
    query: "?from=4.84500,45.75100&fromName=Guilloti%C3%A8re&open=spell" },
  { name: "dc-left-turns", width: 1280, height: 800, mobile: false,
    query: "?area=dc&from=-77.04340,38.90960&to=-77.02970,38.90960&fromName=Dupont%20Circle&toName=Logan%20Circle&mode=no-right" },
  { name: "phone-dark", width: 390, height: 844, mobile: true, dark: true, keyboard: true,
    query: "" },
  { name: "dark-switch", width: 1280, height: 800, mobile: false, theme: true,
    query: "?area=chicago&from=-87.64030,41.87890&to=-87.62330,41.88270&fromName=Union%20Station&toName=Cloud%20Gate&mode=stairs" },
  { name: "no-elevation", width: 390, height: 844, mobile: true, noTerrain: true,
    query: "?area=copenhagen&from=12.56830,55.67610&to=12.58780,55.69260&fromName=R%C3%A5dhuspladsen&toName=%C3%98sterport&mode=parks" },
  { name: "rapid-modes", width: 1280, height: 800, mobile: false, rapidModes: true,
    query: "?from=4.83200,45.75780&to=4.83360,45.76750&fromName=Place%20Bellecour&toName=Place%20des%20Terreaux&mode=stairs" },
  { name: "error-visible", width: 390, height: 844, mobile: true, expectRoute: false, expectError: true,
    query: "?from=4.83200,45.75780&to=4.83200,45.75780&mode=stairs&open=plan,crawl,art,spell,workout,famous,about" },
  // A walk already near two hours still gets a detour (up to half an hour more) and says when you'd finish.
  { name: "long-walk", width: 1280, height: 800, mobile: false, longWalk: true,
    query: "?area=arlington&from=-77.04670,38.82970&to=-77.09540,38.88680&fromName=Potomac%20Yard&toName=Clarendon&mode=stairs" },
  // No time limit, from a link: the box is ticked and the link keeps it.
  { name: "no-limit", width: 390, height: 844, mobile: true, noLimit: true,
    query: "?area=arlington&from=-77.04670,38.82970&to=-77.09540,38.88680&fromName=Potomac%20Yard&toName=Clarendon&mode=parks&nolimit=1" },
  // Themes an area can't support are hidden: a wine-crawl link in Chicago becomes a pub crawl,
  // and Newberg has no Crawl at all.
  { name: "chicago-wine", width: 390, height: 844, mobile: true, crawl: true, themes: { hidden: ["wine"], checked: "pub", crawlKind: true },
    query: "?area=chicago&from=-87.62780,41.88190&fromName=The%20Loop&crawl=wine&count=4&len=45" },
  { name: "newberg-no-crawl", width: 390, height: 844, mobile: true, expectRoute: false, themes: { crawlKind: false },
    query: "?area=newberg&kind=crawl" },
  // A crafted link naming a prototype property once stopped the page from starting.
  { name: "prototype-link", width: 390, height: 844, mobile: true, query: "?open=constructor&kind=__proto__", expectRoute: false },
  // A GPS fix stays out of the address bar until a planned walk snaps it, and "My location" never goes in.
  { name: "my-location", width: 390, height: 844, mobile: true, query: "", expectRoute: false, gps: [4.8357098765, 45.7640512345] },
  { name: "park-as-stop", width: 1280, height: 800, mobile: false, parkStop: true,
    query: "?from=4.85190,45.77030&to=4.83200,45.75780&fromName=T%C3%AAte%20d%27Or&toName=Place%20Bellecour&mode=trail" },
];

function findBrowser() {
  const apps = ["Google Chrome.app/Contents/MacOS/Google Chrome", "Chromium.app/Contents/MacOS/Chromium", "Brave Browser.app/Contents/MacOS/Brave Browser"];
  for (const app of apps) if (existsSync(`/Applications/${app}`)) return `/Applications/${app}`;
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser"]) {
    try { return execFileSync("which", [name], { encoding: "utf8" }).trim(); } catch { /* not installed */ }
  }
  throw new Error("no Chromium-based browser found: set BROWSER");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The error on show: next to a field, or in the status line when it isn't about one. */
const SHOWN_ERROR = "(document.querySelector('.field-error:not([hidden])') ?? document.querySelector('#status.error'))";
const server = process.env.SERVE ? spawn(process.execPath, [join(import.meta.dirname, "serve-gz.mjs"), process.env.SERVE], { stdio: "inherit" }) : null;
// If the server can't start (say the port's taken by an old one serving an old build), stop.
server?.on("exit", (code) => { if (code) { console.log(`FAILED: the server for ${process.env.SERVE} exited (${code})`); process.exit(1); } });
const profile = mkdtempSync(join(tmpdir(), "bd-profile-"));
const browser = spawn(BROWSER, [
  "--headless=new", "--no-first-run", `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
  "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--hide-scrollbars",
  // GitHub's Ubuntu runners don't allow the user namespaces Chrome's sandbox needs.
  ...(process.env.CI ? ["--no-sandbox"] : []),
  "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
let browserErrors = "";
browser.stderr.on("data", (d) => { browserErrors = (browserErrors + d).slice(-4000); });

let failures = 0;
try {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${ORIGIN}${BASE}`)).ok) break; } catch { /* not up yet */ }
    await sleep(200);
  }
  let version;
  // A cold start on a CI runner can take a while.
  for (let i = 0; i < 150 && !version; i++) {
    try { version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); } catch { await sleep(200); }
  }
  if (!version) throw new Error(`the browser (${BROWSER}) didn't start in 30 s:\n${browserErrors}`);
  for (const c of CASES) {
    try { failures += await runCase(c); } catch (e) { console.log(`${c.name}: CRASHED | ${e.stack}`); failures++; }
  }
} finally {
  browser.kill();
  server?.kill();
}
console.log(failures ? `FAILED (${failures} problems)` : `OK. Screenshots in ${OUT}`);
process.exit(failures ? 1 : 0);

async function runCase(c) {
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let id = 0;
  const pending = new Map();
  const problems = [];
  /** The page's workers, attached as they start (paused until their sessions are set up). */
  const workers = [];
  let workerRequests = 0;
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    if (msg.method === "Target.attachedToTarget") void watchWorker(msg.params);
    if (msg.method === "Network.requestWillBeSent" && msg.sessionId) workerRequests++;
    if (msg.method === "Runtime.exceptionThrown") problems.push(`exception: ${msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text}`);
    if (msg.method === "Log.entryAdded" && msg.params.entry.text.includes(PROBE)) return; // the CSP check below
    if (msg.method === "Log.entryAdded" && ["error"].includes(msg.params.entry.level)) problems.push(`log: ${msg.params.entry.text} ${msg.params.entry.url ?? ""}`);
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") problems.push(`console: ${msg.params.args.map((a) => a.value ?? a.description).join(" ")}`);
    if (msg.method === "Network.requestWillBeSent") {
      const url = new URL(msg.params.request.url);
      if (url.href === PROBE) return; // blocked before it's sent: the CSP check below says so
      if (!["data:", "blob:"].includes(url.protocol) && url.origin !== ORIGIN) problems.push(`third-party request: ${url.href}`);
    }
  });
  const send = (method, params = {}, sessionId = undefined) => new Promise((resolve) => {
    const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true })).result?.result?.value;
  const evaluateAsync = async (expr, sessionId) =>
    (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sessionId)).result?.result?.value;
  /** Waits for a condition, and reports a problem if it never comes, rather than carrying on regardless. */
  const waitFor = async (what, expr, tries = 60) => {
    for (let i = 0; i < tries; i++) { await sleep(250); if (await evaluate(expr)) return true; }
    problems.push(`timed out after ${tries / 4} s waiting for ${what}`);
    return false;
  };
  const PICK_A_START = "document.getElementById('status').textContent.startsWith('Pick a start')";
  async function watchWorker({ sessionId, targetInfo }) {
    const worker = { type: targetInfo.type, url: targetInfo.url, name: targetInfo.title, sessionId, csp: null };
    workers.push(worker);
    await send("Runtime.enable", {}, sessionId);
    await send("Network.enable", {}, sessionId);
    await send("Runtime.runIfWaitingForDebugger", {}, sessionId);
  }

  await send("Runtime.enable"); await send("Log.enable"); await send("Network.enable");
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  await send("Emulation.setDeviceMetricsOverride", { width: c.width, height: c.height, deviceScaleFactor: 1, mobile: c.mobile });
  // A known system theme, so results and the theme switch do not depend on the machine running this.
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: c.dark ? "dark" : "light" }] });
  if (c.gps) {
    await send("Browser.grantPermissions", { permissions: ["geolocation"], origin: ORIGIN });
    await send("Emulation.setGeolocationOverride", { longitude: c.gps[0], latitude: c.gps[1], accuracy: 10 });
  }
  await send("Page.navigate", { url: `${ORIGIN}${BASE}${c.query}` });

  const key = async (k, code) => {
    for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: code });
  };
  if (c.keyboard) {
    // Choose both places and plan using only the keyboard.
    await waitFor("the page to load", PICK_A_START);
    for (const [field, text] of [["from-input", "bellecour"], ["to-input", "terreaux"]]) {
      await evaluate(`document.getElementById('${field}').focus()`);
      await send("Input.insertText", { text });
      await sleep(300);
      await key("ArrowDown", 40);
      await key("Enter", 13);
      await sleep(200);
    }
    if (!(await evaluate("document.getElementById('from-input').value")).includes("Bellecour")) problems.push("keyboard: start not chosen");
    if (!(await evaluate("document.getElementById('to-input').value")).includes("Terreaux")) problems.push("keyboard: end not chosen");
  }
  if (c.gps) {
    await waitFor("the page to load", PICK_A_START);
    await evaluate("document.querySelector('[data-action=locate]').click()");
    await waitFor("My location", "document.getElementById('from-input').value === 'My location'", 20);
    const seen = JSON.parse(await evaluate("JSON.stringify({ field: document.getElementById('from-input').value, link: location.search })"));
    if (seen.field !== "My location") problems.push(`my location: the start wasn't set (${JSON.stringify(seen)})`);
    if (/from=|My(\+|%20)location|4\.835|45\.764/.test(seen.link)) problems.push(`my location: the raw fix or its name is in the link (${seen.link})`);
  }
  if (c.famous) {
    await waitFor("the page to load", PICK_A_START);
    // Famous routes are listed in the planner from the start; pick the first.
    const listed = await evaluate("document.querySelectorAll('#famous-list button').length > 0 && document.getElementById('famous-list').getBoundingClientRect().height > 0");
    if (!listed) problems.push("famous routes aren't listed in the planner");
    await evaluate("document.querySelector('#famous-list button').click()");
  }
  const wantRoute = c.expectRoute !== false;
  const READY = /^(Route|Drawing|Crawl|Loop|Word) ready/;
  let status = "";
  const waitForReady = async () => {
    for (let i = 0; i < 120; i++) {
      await sleep(250);
      status = (await evaluate("(document.getElementById('announcer')?.textContent || document.getElementById('status')?.textContent) ?? ''")) ?? "";
      if (c.expectError ? await evaluate(SHOWN_ERROR + " !== null") : wantRoute ? READY.test(status) : /^(Pick a start|Start set)/.test(status)) return;
    }
    problems.push(`timed out after 30 s waiting for ${c.expectError ? "an error" : wantRoute ? "a route" : "the page to load"} (status: ${status.slice(0, 80)})`);
  };
  if (c.spellPrivate) {
    // Type a word without ticking "include the word": it must not reach the URL.
    await waitFor("the planner", "!!document.documentElement.dataset.loadTimings");
    await evaluate(`document.getElementById('spell-word').value = '${c.spellPrivate}'; document.getElementById('spell-form').requestSubmit();`);
  }
  await waitForReady();
  await sleep(1500); // let the map draw the route
  if (c.spellPrivate) {
    const leaked = await evaluate(`location.href.toUpperCase().includes('${c.spellPrivate}')`);
    const shareOff = await evaluate("document.getElementById('share').disabled");
    if (leaked) problems.push("spell: the word is in the URL without consent");
    if (!shareOff) problems.push("spell: Share link should be off while the word is kept out of links");
  }
  if (c.parkStop) {
    // Open a park pin's popup, add it as a stop, and check the route replans through it.
    await evaluate("document.getElementById('announcer').textContent = ''");
    const added = await evaluate(`(() => {
      const pin = [...document.querySelectorAll('.pin.park')][0];
      if (!pin) return 'no park pins';
      pin.click();
      const button = [...document.querySelectorAll('.pin-popup button')].find((b) => b.textContent === 'Add as a stop');
      if (!button) return 'no Add as a stop button';
      button.click();
      return 'ok';
    })()`);
    if (added !== "ok") problems.push(`park stop: ${added}`);
    await waitForReady();
    await sleep(800);
    const via = await evaluate("new URLSearchParams(location.search).get('via')");
    const listed = await evaluate("document.querySelectorAll('#stop-list li').length");
    if (!via || listed !== 1) problems.push(`park stop: link via=${via}, ${listed} stops listed`);
  }
  if (c.theme) {
    // Switch to dark with a route on the map: the page, the basemap and the route all follow,
    // and the route is still drawn. The share image is a snapshot of the map, so sample it.
    const before = await evaluate("document.getElementById('theme-toggle').getAttribute('aria-pressed')");
    await evaluate("document.getElementById('theme-toggle').click()");
    await sleep(2500);
    const after = JSON.parse(await evaluate(`JSON.stringify({ pressed: document.getElementById('theme-toggle').getAttribute('aria-pressed'),
      theme: document.documentElement.dataset.theme, paper: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim() })`));
    if (before !== "false" || after.pressed !== "true" || after.theme !== "dark" || after.paper !== "#121826") problems.push(`theme: switch didn't turn dark (${before} -> ${JSON.stringify(after)})`);
    await evaluate("document.getElementById('make-image').click()");
    const ready = await waitFor("the share image", "!document.getElementById('share-image').hidden && document.getElementById('share-preview').naturalWidth > 0", 40);
    const seen = JSON.parse(await evaluate(`JSON.stringify((() => {
      const img = document.getElementById('share-preview');
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, c.width, 820).data; let dark = 0, route = 0, n = 0;
      for (let i = 0; i < px.length; i += 4 * 7) { n++; const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
        if (r + g + b < 160) dark++;
        if (Math.abs(r - 0x8f) < 30 && Math.abs(g - 0x97) < 30 && Math.abs(b - 0xff) < 30) route++; }
      return { darkShare: dark / n, routeShare: route / n };
    })())`));
    if (!ready || seen.darkShare < 0.5) problems.push(`theme: the map didn't turn dark (${JSON.stringify(seen)})`);
    if (seen.routeShare < 0.002) problems.push(`theme: no route drawn after the switch (${JSON.stringify(seen)})`);
    console.log(`  dark map ${Math.round(seen.darkShare * 100)}% dark pixels, route ${(seen.routeShare * 100).toFixed(1)}% of the map`);
  }
  if (c.rapidModes) {
    // Switch modes quickly: the line on the map must end up as the last result's line.
    await evaluate("document.getElementById('announcer').textContent = ''");
    // From the result's own mode chips, as someone comparing modes would.
    for (const m of ["parks", "trail", "snacks", "no-right"]) { await evaluate(`document.querySelector('#mode-chips [data-mode="${m}"]').click()`); await sleep(60); }
    await waitForReady();
    await sleep(2500);
    const keys = JSON.parse(await evaluate("JSON.stringify([document.getElementById('map').dataset.routeKey, document.getElementById('result').dataset.routeKey, new URLSearchParams(location.search).get('mode')])"));
    if (!keys[0] || keys[0] !== keys[1]) problems.push(`rapid modes: the map shows ${keys[0]} but the result is ${keys[1]}`);
    if (keys[2] !== "no-right") problems.push(`rapid modes: link mode is ${keys[2]}, not the last one clicked`);
  }
  if (c.expectError) {
    // The error must be on screen, not below the sections or under the sheet, and (for the start
    // and end being the same spot) next to the start and end fields.
    const seen = JSON.parse(await evaluate(`JSON.stringify((() => {
      const s = ${SHOWN_ERROR}; if (!s) return { error: false };
      const b = s.getBoundingClientRect();
      const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return { error: true, text: s.textContent, onScreen: b.top >= 0 && b.bottom <= innerHeight && b.height > 0, uncovered: !!at && s.contains(at),
        nextToFields: s.previousElementSibling?.id === 'route-inputs' };
    })())`));
    if (!seen.error || !seen.onScreen || !seen.uncovered || !seen.nextToFields) problems.push(`error not visible next to its fields: ${JSON.stringify(seen)}`);
  }
  if (c.longWalk) {
    const seen = JSON.parse(await evaluate("JSON.stringify({ title: document.getElementById('route-name').textContent, same: !document.getElementById('same-box').hidden, chips: !document.getElementById('mode-chips').hidden, finish: document.body.textContent.includes('of walking: set off now') })"));
    if (seen.title === "Just the normal route" || seen.same || !seen.chips || !seen.finish) problems.push(`long walk: no detour or no finish time (${JSON.stringify(seen)})`);
  }
  if (c.noLimit) {
    const seen = JSON.parse(await evaluate("JSON.stringify({ ticked: document.getElementById('no-limit').checked, link: location.search.includes('nolimit=1') })"));
    if (!seen.ticked || !seen.link) problems.push(`no limit: not kept (${JSON.stringify(seen)})`);
  }
  if (c.noTerrain) {
    // An area without elevation data says so: under the area picker, in the result and the footer.
    const seen = JSON.parse(await evaluate(`JSON.stringify({
      areaNote: !document.getElementById('area-note').hidden && document.getElementById('area-note').textContent.includes('no elevation data'),
      resultNote: document.getElementById('info').textContent.includes('no elevation data'),
      footer: document.querySelector('.attribution').textContent.includes('No elevation data'),
      hillsOff: document.querySelector('input[name="workout-focus"][value="hills"]').disabled })`));
    for (const [k, ok] of Object.entries(seen)) if (!ok) problems.push(`no elevation: ${k} doesn't say so`);
  }
  if (c.themes) {
    const seen = JSON.parse(await evaluate(`JSON.stringify({
      hidden: [...document.querySelectorAll('input[name="crawl-theme"]')].filter((r) => r.closest('label').hidden).map((r) => r.value),
      checked: document.querySelector('input[name="crawl-theme"]:checked')?.value ?? null,
      crawlKind: !document.getElementById('kind-crawl').hidden,
      note: document.getElementById('crawl-theme-note').textContent })`));
    if (seen.crawlKind !== c.themes.crawlKind) problems.push(`themes: Crawl ${seen.crawlKind ? "shown" : "hidden"} (${JSON.stringify(seen)})`);
    if (c.themes.hidden && JSON.stringify(seen.hidden) !== JSON.stringify(c.themes.hidden)) problems.push(`themes: hidden ${JSON.stringify(seen.hidden)}`);
    if (c.themes.checked && seen.checked !== c.themes.checked) problems.push(`themes: ${seen.checked} chosen`);
    if (c.themes.hidden && !seen.note.includes("Too few wine")) problems.push(`themes: no note (${seen.note})`);
  }
  if (c.crawl) {
    const pins = await evaluate("document.querySelectorAll('.pin.stop').length");
    const notes = await evaluate("document.getElementById('notes').textContent");
    if (pins < 3) problems.push(`crawl: ${pins} stop pins`);
    if (!/Drink responsibly/.test(notes)) problems.push("crawl: no drinking note");
  }
  if (c.famous) {
    await evaluate("document.getElementById('share-open').click()");
    if (!(await evaluate("document.getElementById('share-dialog').open"))) problems.push("share: the Share button didn't open the share dialog");
    await evaluate("document.getElementById('make-image').click()");
    const ready = await waitFor("the share image", "!document.getElementById('share-image').hidden && document.getElementById('share-preview').complete && document.getElementById('share-preview').naturalWidth > 0", 80);
    // A share image that never appears is a problem to report, not a reason to stop the run.
    const img = !ready ? null : await evaluate(`(() => {
      const img = document.getElementById('share-preview');
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 100, c.width, 700).data; const colours = new Set();
      for (let i = 0; i < px.length; i += 4 * 997) colours.add(px[i] + ',' + px[i + 1] + ',' + px[i + 2]);
      return { w: img.naturalWidth, h: img.naturalHeight, colours: colours.size, name: document.getElementById('route-name').textContent, png: c.toDataURL('image/png').split(',')[1] };
    })()`);
    if (!img) problems.push(`share image never appeared (dialog says: ${await evaluate("document.getElementById('share-status').textContent")})`);
    else {
      writeFileSync(join(OUT, "share-image.png"), Buffer.from(img.png, "base64"));
      delete img.png;
      if (img.w !== 1080 || img.h !== 1350) problems.push(`share image wrong size: ${JSON.stringify(img)}`);
      if (img.colours < 20) problems.push(`share image map area looks blank (${img.colours} colours)`);
      console.log(`  share image ${img.w}x${img.h}, ${img.colours} sampled colours, route "${img.name}"`);
    }
    await evaluate("document.getElementById('share-dialog').close()");
  }
  if (c.scroll) {
    // Scrolling the panel to the bottom must move only the panel: not the page, map or footer.
    const layout = () => evaluate(`JSON.stringify({
      pageScroll: window.scrollY, pageTaller: document.scrollingElement.scrollHeight - innerHeight,
      mapTop: Math.round(document.getElementById('map').getBoundingClientRect().top),
      footerBottom: Math.round(document.querySelector('.attribution').getBoundingClientRect().bottom),
      panelScroll: document.getElementById('panel').scrollTop })`).then(JSON.parse);
    const before = await layout();
    const box = JSON.parse(await evaluate("JSON.stringify(document.getElementById('panel').getBoundingClientRect())"));
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    for (let i = 0; i < 20; i++) {
      await send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: 400 });
      await sleep(50);
    }
    await sleep(500);
    const after = await layout();
    if (after.panelScroll <= before.panelScroll) problems.push("scroll: the panel didn't scroll");
    if (after.pageScroll !== 0 || after.pageTaller > 0) problems.push(`scroll: the page scrolls (${JSON.stringify(after)})`);
    if (after.mapTop !== before.mapTop) problems.push(`scroll: the map moved from ${before.mapTop} to ${after.mapTop}`);
    if (after.footerBottom !== c.height) problems.push(`scroll: the footer isn't at the bottom (${after.footerBottom})`);
    await evaluate("document.getElementById('panel').scrollTop = 0");
    await sleep(200);
  }
  const shot = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(OUT, `${c.name}.png`), Buffer.from(shot.result.data, "base64"));

  const checks = {
    novelty: await evaluate("getComputedStyle(document.getElementById('novelty')).display !== 'none' && document.getElementById('novelty').textContent.includes('For fun')"),
    attribution: await evaluate("document.querySelector('.attribution').textContent.includes('OpenStreetMap')"),
    cspMeta: await evaluate("!!document.querySelector('meta[http-equiv=\"Content-Security-Policy\"]')"),
    noCookies: await evaluate("document.cookie === ''"),
    noStorage: await evaluate("localStorage.length === 0 && sessionStorage.length === 0"),
    noIndexedDb: await evaluateAsync("indexedDB.databases().then((d) => d.length === 0)"),
    noCacheStorage: await evaluateAsync("caches.keys().then((k) => k.length === 0)"),
    aboutOutOfPanel: await evaluate("!document.getElementById('panel').contains(document.getElementById('about-dialog')) && !!document.getElementById('about-open')"),
  };
  if (wantRoute) {
    checks.route = READY.test(status);
    checks.steps = (await evaluate("document.querySelectorAll('#steps li').length")) > 2;
    const summary = (await evaluate("document.getElementById('summary').textContent")) ?? "";
    checks.summary = /Normal: \d+ min\. Better: \d+ min/.test(summary) || /likeness|-minute loop|min of walking|readable/.test(summary);
    checks.seedRowHiddenUnlessChaos = await evaluate("(getComputedStyle(document.getElementById('seed-row')).display === 'none') === !location.search.includes('mode=chaos')");
    // The result replaces the planner, and its directions start within the first screen or so of
    // it. Warnings come first and can be as long as they need: what's above them must fit.
    const view = JSON.parse(await evaluate(`JSON.stringify((() => {
      const panel = document.getElementById('panel');
      const top = document.getElementById('result').getBoundingClientRect().top + panel.scrollTop - panel.getBoundingClientRect().top;
      const warnings = document.getElementById('warnings');
      const next = warnings.hidden ? document.getElementById('directions-title') : warnings;
      const directions = next.getBoundingClientRect().top + panel.scrollTop - panel.getBoundingClientRect().top;
      return { planHidden: document.getElementById('plan-view').hidden, directionsAt: Math.round(directions - top), screen: panel.clientHeight };
    })())`));
    checks.resultReplacesPlanner = view.planHidden;
    if (view.directionsAt > view.screen * 1.5) problems.push(`directions (or the warnings before them) start ${view.directionsAt}px into the result, with ${view.screen}px of panel on screen`);
  }
  // Accessibility tree: every interactive control and image needs a name; landmarks must exist.
  await send("Accessibility.enable");
  const ax = (await send("Accessibility.getFullAXTree")).result?.nodes ?? [];
  const NAMED = new Set(["button", "textbox", "combobox", "radio", "link", "checkbox", "listbox", "img", "image", "slider"]);
  const unnamed = ax.filter((n) => !n.ignored && NAMED.has(n.role?.value) && !(n.name?.value ?? "").trim());
  for (const n of unnamed.slice(0, 5)) problems.push(`a11y: unnamed ${n.role.value}`);
  const roles = new Set(ax.filter((n) => !n.ignored).map((n) => n.role?.value));
  for (const landmark of ["banner", "main", "contentinfo"]) if (!roles.has(landmark)) problems.push(`a11y: no ${landmark} landmark`);
  // Page structure: ids, references, heading order, target sizes (WCAG 2.5.8), tab order.
  const structure = JSON.parse(await evaluate(`JSON.stringify((() => {
    const out = [];
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    for (const d of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) out.push('duplicate id ' + d);
    for (const e of document.querySelectorAll('[aria-controls],[aria-labelledby],[aria-describedby],label[for]')) {
      for (const a of ['aria-controls', 'aria-labelledby', 'aria-describedby', 'for']) {
        for (const id of (e.getAttribute(a) || '').split(/\\s+/).filter(Boolean)) if (!document.getElementById(id)) out.push(a + ' points at missing #' + id);
      }
    }
    let prev = 0;
    for (const h of document.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      if (h.closest('[hidden]')) continue;
      const level = +h.tagName[1];
      if (prev && level > prev + 1) out.push('heading skips a level: ' + h.textContent.trim().slice(0, 30));
      prev = level;
    }
    for (const e of document.querySelectorAll('button, a[href], input, select, summary')) {
      if (e.closest('.attribution p') || e.closest('[hidden]')) continue; // inline links in a sentence are exempt
      const b = e.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      // A radio inside a tall enough label is covered by the label.
      const label = e.type === 'radio' || e.type === 'checkbox' ? e.closest('label') ?? e.nextElementSibling : null;
      const t = label ? label.getBoundingClientRect() : b;
      if (t.height < 24 || t.width < 24) out.push('small target: ' + (e.textContent || e.value).trim().slice(0, 30) + ' ' + Math.round(t.width) + 'x' + Math.round(t.height));
    }
    if ([...document.querySelectorAll('[tabindex]')].some((e) => +e.getAttribute('tabindex') > 0)) out.push('positive tabindex');
    return out;
  })())`));
  for (const p of structure.slice(0, 8)) problems.push(`a11y: ${p}`);
  if (c.keyboard) {
    // Every tab stop must be on screen and show a focus indicator.
    await evaluate("document.activeElement?.blur()");
    let stops = 0;
    for (let i = 0; i < 200; i++) {
      await key("Tab", 9);
      const f = JSON.parse(await evaluate(`JSON.stringify((() => {
        const e = document.activeElement;
        if (!e || e === document.body) return null;
        if (e.dataset.smokeSeen) return { repeat: true };
        e.dataset.smokeSeen = '1';
        const ring = (el) => { const s = getComputedStyle(el); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'; };
        const b = e.getBoundingClientRect();
        return { name: e.tagName + ' ' + (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 25),
          ring: ring(e) || (e.type === 'radio' && e.nextElementSibling && ring(e.nextElementSibling)),
          visible: b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < innerHeight };
      })())`));
      if (!f) continue;
      if (f.repeat) break;
      stops++;
      if (!f.ring) problems.push(`a11y: no focus indicator on ${f.name}`);
      if (!f.visible) problems.push(`a11y: focused element off screen: ${f.name}`);
    }
    if (stops < 10) problems.push(`a11y: only ${stops} tab stops`);
  }
  // Workers: the planner and MapLibre's. Each must start from a blob: URL, which is what puts it
  // under the page's CSP, and the CSP must stop it reaching another host.
  const area = /[?&]area=([\w-]+)/.exec(c.query)?.[1] ?? "lyon";
  if (!workers.some((w) => w.name === area)) {
    problems.push(`workers: no planner worker (${JSON.stringify(workers.map((w) => w.name))})`);
  }
  if (workers.length < 2) problems.push(`workers: only ${workers.length} started`);
  for (const w of workers) {
    if (w.type !== "worker" || !w.url.startsWith(`blob:${ORIGIN}/`)) problems.push(`workers: ${w.name} started from ${w.url} (${w.type})`);
    w.csp = await evaluateAsync(`new Promise((resolve) => {
      self.addEventListener('securitypolicyviolation', (e) => resolve('blocked by ' + e.effectiveDirective), { once: true });
      fetch(${JSON.stringify(PROBE)}).catch(() => {});
      setTimeout(() => resolve('not blocked'), 3000);
    })`, w.sessionId);
    if (w.csp !== "blocked by connect-src") problems.push(`workers: ${w.name} reaching another host was ${w.csp}`);
  }
  for (const [k, ok] of Object.entries(checks)) if (!ok) problems.push(`check failed: ${k}`);
  console.log(`${c.name}: ${problems.length ? "PROBLEMS" : "ok"} | ${workers.length} workers, ${workerRequests} worker requests | ${status.slice(0, 120)}`);
  for (const p of problems) console.log(`  - ${p}`);
  ws.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${target.id}`);
  return problems.length;
}
