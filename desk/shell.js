// SPDX-License-Identifier: MIT — site shell for the Unciv browser port.
// Phase 1 of loading (this file): download game/app.js with a byte-accurate progress bar; the
// HTTP cache then serves it to the game frame. Phase 2: gdx-teavm's own in-canvas preloader
// shows asset progress, so the shell steps aside once the frame has loaded.
(function () {
  "use strict";
  var params = new URLSearchParams(location.search);
  var couch = params.has("couch") || /^couch\./.test(location.hostname);
  if (couch) document.body.classList.add("couch");

  var frame = document.getElementById("game");
  var loader = document.getElementById("loader");
  var fill = document.getElementById("bar-fill");
  var text = document.getElementById("loader-text");
  var mb = function (n) { return (n / 1048576).toFixed(1); };

  function setProgress(fraction, label) {
    fill.style.width = Math.max(0, Math.min(1, fraction)) * 100 + "%";
    if (label) text.textContent = label;
  }

  function fail(message) {
    loader.classList.add("error");
    setProgress(1, message);
  }

  function startGame() {
    setProgress(1, "Starting…");
    frame.addEventListener("load", function () {
      loader.classList.add("done");
      focusGame();
    }, { once: true });
    frame.src = "game/" + location.search;
  }

  function focusGame() {
    try { frame.contentWindow.focus(); } catch (e) { /* cross-origin never happens here */ }
  }
  // Keyboard shortcuts only reach the game while its frame has focus.
  frame.addEventListener("mouseenter", focusGame);
  window.addEventListener("focus", focusGame);

  async function prefetch(url, expected) {
    var res = await fetch(url, { cache: "default" });
    if (!res.ok) throw new Error(url + " " + res.status);
    if (!res.body || !res.body.getReader) { await res.arrayBuffer(); return; }
    var reader = res.body.getReader();
    var got = 0;
    for (;;) {
      var chunk = await reader.read();
      if (chunk.done) break;
      got += chunk.value.length;
      // Bytes arrive decompressed, so compare against the uncompressed size from the manifest.
      if (expected) setProgress(got / expected, "Downloading game… " + mb(got) + " / " + mb(expected) + " MB");
    }
  }

  async function boot() {
    var manifest = {};
    try {
      manifest = await (await fetch("manifest.json", { cache: "no-cache" })).json();
    } catch (e) { /* local preview without a manifest: show an indeterminate bar */ }
    if (manifest.wireBytes) document.getElementById("size-hint").textContent = Math.round(manifest.wireBytes / 1048576);
    setProgress(0.02, "Downloading game…");
    try {
      await prefetch("game/app.js", manifest.appJsBytes);
    } catch (e) {
      fail("Could not download the game. Check your connection and reload.");
      return;
    }
    startGame();
  }

  if (!window.WebGL2RenderingContext && !window.WebGLRenderingContext) {
    fail("This browser has no WebGL, which Unciv needs.");
    return;
  }
  boot();
})();
