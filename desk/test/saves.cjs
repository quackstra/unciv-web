// SPDX-License-Identifier: MIT
// Save export in one browser, import in another.
//
//   node desk/test/saves.cjs <site-dir> [--export chromium] [--import firefox] [--out dir]
//        [--calibrate]   only screenshot the Save and Load screens (to locate buttons)
//
// Export: Quickstart, end two turns, Ctrl+S, click "Save to custom location" → a .unciv download.
// Import: fresh profile in another engine, main menu → L → "Load from custom location" → pick the
// file, end one turn, and check the new autosave has the same gameId at the next turn.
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
const exportEngine = arg("export", "chromium");
const importEngine = arg("import", "firefox");
const outDir = path.resolve(arg("out", "build/saves"));
const calibrate = process.argv.includes("--calibrate");
// Button centres in shell-page pixels at 1280x800 (game frame is 1280x~774), from --calibrate shots.
const SAVE_CUSTOM = JSON.parse(arg("save-xy", "[0,0]"));
const LOAD_CUSTOM = JSON.parse(arg("load-xy", "[0,0]"));
fs.mkdirSync(outDir, { recursive: true });

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".png": "image/png", ".txt": "text/plain", ".ogg": "audio/ogg", ".mp3": "audio/mpeg" };
function serve(dir) {
  const server = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url, "http://x").pathname));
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

function decodeSave(text) {
  const t = text.trim();
  const json = t.startsWith("{") ? t : zlib.gunzipSync(Buffer.from(t, "base64")).toString("utf8");
  const game = JSON.parse(json);
  return { turns: game.turns ?? 0, gameId: game.gameId };
}

async function autosave(page) {
  const text = await page.evaluate(async () => {
    const db = await new Promise((ok, no) => {
      const r = indexedDB.open("unciv", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("FILE_DATA");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    try {
      const v = await new Promise((ok, no) => {
        const r = db.transaction("FILE_DATA", "readonly").objectStore("FILE_DATA").get("/SaveFiles/Autosave/");
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      return v && v.contents ? new TextDecoder().decode(v.contents) : null;
    } finally { db.close(); }
  });
  return text ? decodeSave(text) : null;
}

async function open(engine, base) {
  const args = engine === "chromium"
    ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"] : [];
  const browser = await pw[engine].launch({ headless: true, args, ...launchExtras(engine) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  // Seed settings so the first-run language picker and tutorials stay out of the way.
  await page.goto(base + "manifest.json");
  await page.evaluate(async () => {
    const db = await new Promise((ok, no) => {
      const r = indexedDB.open("unciv", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("FILE_DATA");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    const tx = db.transaction("FILE_DATA", "readwrite");
    const settings = { version: 1, language: "English", showTutorials: false };
    tx.objectStore("FILE_DATA").put(
      { type: 2, date: new Date(), contents: new Int8Array(new TextEncoder().encode(JSON.stringify(settings))) },
      "/GameSettings.json/");
    await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
    db.close();
  });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#loader.done", { state: "attached", timeout: 10 * 60_000 });
  const frame = page.frame({ url: /\/game\// });
  await page.waitForTimeout(25_000);
  const press = async key => {
    await frame.evaluate(() => window.focus());
    await page.keyboard.press(key);
  };
  const shot = name => page.screenshot({ path: path.join(outDir, `${engine}-${name}.png`), timeout: 120_000 })
    .catch(e => log("screenshot", name, "skipped:", e.message.split("\n")[0]));
  return { browser, page, frame, press, shot, errors };
}

async function endTurn(s, from) {
  let t = from;
  for (let i = 0; i < 40 && (t ?? -1) <= (from ?? -1); i++) {
    await s.press("Space");
    await s.page.waitForTimeout(3000);
    t = (await autosave(s.page))?.turns ?? null;
  }
  return t;
}

async function main() {
  const server = await serve(siteDir);
  const base = `http://127.0.0.1:${server.address().port}/`;
  const result = {};
  let a, b;
  try {
    a = await open(exportEngine, base);
    await a.press("q");
    await a.page.waitForTimeout(25_000);
    await a.press("Escape");
    await a.page.waitForTimeout(2000);
    const turn = await endTurn(a, -1);
    await endTurn(a, turn);
    const before = await autosave(a.page);
    result.exported = before;
    log(exportEngine, "game at turn", before.turns, before.gameId);
    await a.press("Control+s");
    await a.page.waitForTimeout(4000);
    await a.shot("10-save-screen");
    if (!calibrate) {
      const dl = a.page.waitForEvent("download", { timeout: 60_000 });
      await a.page.mouse.click(SAVE_CUSTOM[0], SAVE_CUSTOM[1]);
      const download = await dl;
      const file = path.join(outDir, download.suggestedFilename());
      await download.saveAs(file);
      result.file = path.basename(file);
      result.fileDecoded = decodeSave(fs.readFileSync(file, "utf8"));
      log("downloaded", result.file, result.fileDecoded);
      await a.page.waitForTimeout(3000);
      await a.shot("11-after-save");
    }
    await a.browser.close();
    a = null;

    b = await open(importEngine, base);
    await b.press("l");
    await b.page.waitForTimeout(4000);
    await b.shot("20-load-screen");
    if (!calibrate) {
      const chooser = b.page.waitForEvent("filechooser", { timeout: 60_000 });
      await b.page.mouse.click(LOAD_CUSTOM[0], LOAD_CUSTOM[1]);
      await (await chooser).setFiles(path.join(outDir, result.file));
      await b.page.waitForTimeout(15_000);
      await b.shot("21-imported");
      const next = await endTurn(b, null);
      const after = await autosave(b.page);
      result.imported = after;
      await b.shot("22-imported-next-turn");
      result.ok = after && after.gameId === result.exported.gameId && after.turns === result.exported.turns + 1
        && next === after.turns;
    }
  } catch (e) {
    result.error = String(e && e.stack || e);
  } finally {
    result.errors = [...(a?.errors || []), ...(b?.errors || [])].slice(0, 20);
    console.log(JSON.stringify(result, null, 2));
    if (a) await a.browser.close();
    if (b) await b.browser.close();
    server.close();
  }
  process.exitCode = result.ok || calibrate ? 0 : 1;
}

main();
