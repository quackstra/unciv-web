// SPDX-License-Identifier: MIT
// End-to-end checks for the desk site against a built site directory.
//
//   node desk/test/soak.cjs <site-dir> [--turns 50] [--browser chromium|firefox|webkit] [--out dir]
//        [--url https://…/]   test a deployed site instead of serving <site-dir>
//
// 1. Loads the shell, waits for the shell loader to hand over to the game.
// 2. Quickstart (Q), then AutoPlay (Ctrl+A) for --turns turns. The turn counter is read from
//    the per-turn autosave in IndexedDB, so progress is measured, not guessed from pixels.
// 3. Reloads the page, presses Resume (R), continues with AutoPlay and checks the autosave
//    advances past the saved turn: save → reload → continue the same game.
// Screenshots land in --out for a human look.
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const zlib = require("node:zlib");

const pw = require(process.env.PLAYWRIGHT_MODULE || "playwright");

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : fallback;
}
const siteDir = path.resolve(process.argv[2] || "build/site");
const turns = Number(arg("turns", "50"));
const browserName = arg("browser", "chromium");
const outDir = path.resolve(arg("out", "build/soak"));
const deadlineMin = Number(arg("minutes", "90"));
fs.mkdirSync(outDir, { recursive: true });

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".png": "image/png", ".txt": "text/plain", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".wasm": "application/wasm" };

function serve(dir) {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(dir, p);
    if (!file.startsWith(dir)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// Headless Firefox only gets WebGL here through Mesa's software rasterizer.
const launchExtras = engine => engine !== "firefox" ? {} : {
  env: { ...process.env, LIBGL_ALWAYS_SOFTWARE: "1", MOZ_WEBGL_FORCE_EGL: "1" },
  firefoxUserPrefs: { "webgl.force-enabled": true, "webgl.out-of-process": false },
};
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function readAutosaveTurn(page) {
  const b64 = await page.evaluate(async () => {
    const db = await new Promise((ok, no) => {
      const r = indexedDB.open("unciv", 1);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    try {
      const v = await new Promise((ok, no) => {
        const r = db.transaction("FILE_DATA", "readonly").objectStore("FILE_DATA").get("/SaveFiles/Autosave/");
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      if (!v || !v.contents) return null;
      let s = "";
      const bytes = new Uint8Array(v.contents.buffer, v.contents.byteOffset, v.contents.byteLength);
      for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
      return s;
    } finally { db.close(); }
  });
  if (!b64) return null;
  const text = b64.trim().startsWith("{") ? b64 : zlib.gunzipSync(Buffer.from(b64.trim(), "base64")).toString("utf8");
  return JSON.parse(text).turns ?? 0;  // top-level GameInfo.turns, not a nested timer
}

async function seedSettings(page, base) {
  await page.goto(base + "manifest.json");
  await page.evaluate(async ({ settings }) => {
    const db = await new Promise((ok, no) => {
      const r = indexedDB.open("unciv", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("FILE_DATA");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    const tx = db.transaction("FILE_DATA", "readwrite");
    tx.objectStore("FILE_DATA").put(
      { type: 2, date: new Date(), contents: new Int8Array(new TextEncoder().encode(JSON.stringify(settings))) },
      "/GameSettings.json/");
    await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
    db.close();
  }, {
    settings: {
      version: 1,
      language: "English",
      showTutorials: false,
      autoPlay: { showAutoPlayButton: true, autoPlayMaxTurns: turns, fullAutoPlayAI: true },
    },
  });
}

async function gameFrame(page) {
  await page.waitForSelector("#loader.done", { state: "attached", timeout: 10 * 60_000 });
  const frame = page.frame({ url: /\/game\// });
  await frame.waitForSelector("canvas", { timeout: 120_000 });
  return frame;
}

async function press(page, frame, key) {
  await frame.evaluate(() => { window.focus(); const c = document.querySelector("canvas"); if (c) c.focus(); });
  await page.keyboard.press(key);
}

async function main() {
  // --url tests a deployed site instead of serving <site-dir> locally.
  const liveUrl = arg("url", null);
  const server = liveUrl ? null : await serve(siteDir);
  const base = liveUrl || `http://127.0.0.1:${server.address().port}/`;
  const args = browserName === "chromium"
    ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"] : [];
  const browser = await pw[browserName].launch({ headless: true, args, ...launchExtras(browserName) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push("console: " + m.text().slice(0, 300)); });
  // The tab can be busy for a while during AI turns; a missed screenshot is not a failure.
  const shot = name => page.screenshot({ path: path.join(outDir, `${browserName}-${name}.png`), timeout: 120_000 })
    .catch(e => log("screenshot", name, "skipped:", e.message.split("\n")[0]));
  const result = { browser: browserName, turnsRequested: turns };
  const t0 = Date.now();
  try {
    await seedSettings(page, base);
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    await shot("01-loader");
    let frame = await gameFrame(page);
    result.loadSeconds = Math.round((Date.now() - t0) / 1000);
    log("shell handed over after", result.loadSeconds, "s");
    await page.waitForTimeout(20_000);  // gdx-teavm asset preload + main menu
    await shot("02-main-menu");

    await press(page, frame, "q");
    await page.waitForTimeout(25_000);  // map generation
    await press(page, frame, "Escape");  // dismiss the nation intro ("Let's begin!" closes on Back/Escape)
    await page.waitForTimeout(2000);
    await shot("03-world");
    // Unciv autosaves at the end of each turn, so a fresh game has none yet: count from 0.
    const startTurn = (await readAutosaveTurn(page)) ?? 0;
    log("world screen, start turn", startTurn);

    await press(page, frame, "Control+a");
    const target = startTurn + turns;
    let turn = startTurn, lastChange = Date.now();
    const deadline = t0 + deadlineMin * 60_000;
    while (turn < target && Date.now() < deadline) {
      await page.waitForTimeout(5000);
      const t = await readAutosaveTurn(page);
      if (t !== turn) { turn = t; lastChange = Date.now(); log("turn", turn); }
      if (Date.now() - lastChange > 5 * 60_000) { log("stalled 5 min at turn", turn); break; }
    }
    result.reachedTurn = turn;
    result.turnsPlayed = turn - startTurn;
    await shot("04-after-autoplay");

    const r0 = Date.now();
    await page.reload({ waitUntil: "domcontentloaded", timeout: 180_000 });
    result.reloadSeconds = Math.round((Date.now() - r0) / 1000);
    frame = await gameFrame(page);
    await page.waitForTimeout(20_000);
    await shot("05-reloaded-menu");
    await press(page, frame, "r");
    await page.waitForTimeout(15_000);
    await shot("06-resumed");
    // Continue with AutoPlay (Space alone stops at pending choices). A restored save can open
    // with popups (e.g. "tech researched") that swallow Ctrl+A, so retry with Escape first: it
    // closes the top popup, or opens the exit dialog, which the next Escape closes again.
    await press(page, frame, "Control+a");
    let after = turn;
    for (let i = 0; i < 100 && after <= turn; i++) {
      await page.waitForTimeout(3000);
      after = await readAutosaveTurn(page);
      if (after <= turn && i % 7 === 6) {
        await press(page, frame, "Escape");
        await page.waitForTimeout(800);
        await press(page, frame, "Control+a");
      }
    }
    result.turnAfterReload = after;
    result.continuedAfterReload = after > turn;
    await shot("07-next-turn-after-reload");
  } catch (e) {
    result.error = String(e && e.stack || e);
    await shot("99-error").catch(() => {});
  } finally {
    result.minutes = Math.round((Date.now() - t0) / 6000) / 10;
    result.pageErrors = errors.slice(0, 20);
    console.log(JSON.stringify(result, null, 2));
    fs.writeFileSync(path.join(outDir, `${browserName}-result.json`), JSON.stringify(result, null, 2));
    await browser.close();
    if (server) server.close();
  }
  const ok = !result.error && result.turnsPlayed >= turns && result.continuedAfterReload;
  process.exitCode = ok ? 0 : 1;
}

main();
