# Unciv browser port — changes from upstream

This fork (`quackstra/unciv-web`, branch `web`) builds Unciv for the browser and serves it as
"Unciv (browser port)". It is unofficial and not affiliated with the Unciv project.

- **Upstream:** [yairm210/Unciv](https://github.com/yairm210/Unciv), base tag `5.0.5` (`27239b8`).
- **Browser target:** upstream's own opt-in `web/` module (TeaVM 0.17 + gdx-teavm, pinned forks in
  `web/dependencies.lock.properties`). See `web/PORTING.md` and `web/BUGS.md` for upstream's notes.
- **License:** Unciv is MPL-2.0. Every modified upstream file below keeps its MPL-2.0 terms, and its
  source is in this public repository. New files carry `SPDX-License-Identifier: MIT`
  (see `desk/LICENSE-desk.txt`).

## Modified upstream files (MPL-2.0)

| File | Change | Why |
| --- | --- | --- |
| `core/src/com/unciv/utils/PlatformSpecific.kt` | Adds `supportsModDownloads` (default `true`). | Lets a platform hide the mod manager the same way `supportsOnlineMultiplayer` hides multiplayer. |
| `core/src/com/unciv/ui/screens/mainmenuscreen/MainMenuScreen.kt` | The Mods button shows a toast when `supportsModDownloads` is false. | Mod downloads are out of scope for the browser port. |
| `web/src/main/kotlin/com/unciv/app/web/WebLauncher.kt` | Installs `WebSaverLoader`; sets `supportsModDownloads = false`. | Without a saver-loader, "Save to/Load from custom location" did nothing and the button stayed on "Saving…". |

## New files (MIT)

| File | Purpose |
| --- | --- |
| `web/src/main/java/com/unciv/app/web/BrowserFiles.java` | JS glue: trigger a download, open the file picker. |
| `web/src/main/kotlin/com/unciv/app/web/WebSaverLoader.kt` | "Save to custom location" downloads a `.unciv` file; "Load from custom location" opens the picker. This is how a save moves to another browser or to desktop Unciv. |
| `desk/*` | Site shell: footer with attribution, source and license links, loading screen, credits page built from `docs/Credits.md`, Cloudflare `_headers`. |
| `.github/workflows/desk.yml` | Builds the game with upstream `web.yml`, assembles the site, and deploys it to GitHub Pages and/or Cloudflare Pages (opt-in variables). |
| `CHANGES-WEB.md` | This file. |

## Merging upstream

Rebase or merge the `web` branch onto a newer upstream tag. Conflicts can occur only in the three
modified files above. Re-check `web/dependencies.lock.properties` if upstream advanced the TeaVM forks.
