# SPDX-License-Identifier: MIT
"""Assemble the static desk site: shell + credits page + the TeaVM game build under game/.

Usage: python3 desk/build_site.py --game <preparePages output> --out <site dir>
"""
import argparse
import gzip
import hashlib
import json
import shutil
import subprocess
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parent.parent
DESK = ROOT / "desk"
SHELL_FILES = ["index.html", "shell.css", "shell.js", "_headers", "LICENSE-desk.txt"]


def render_credits(out: Path) -> None:
    body = markdown.markdown(
        (ROOT / "docs" / "Credits.md").read_text(encoding="utf-8"),
        extensions=["fenced_code", "tables"],
    )
    page = (DESK / "credits.template.html").read_text(encoding="utf-8")
    (out / "credits.html").write_text(page.replace("%CREDITS%", body), encoding="utf-8")


COMPRESSED_ON_THE_WIRE = {".js", ".html", ".json", ".atlas", ".txt", ".properties", ".fnt", ".css"}


def wire_size(path: Path) -> int:
    """Approximate transfer size: hosts gzip/brotli text, images and audio go as-is."""
    if path.suffix.lower() in COMPRESSED_ON_THE_WIRE:
        return len(gzip.compress(path.read_bytes(), compresslevel=6))
    return path.stat().st_size


def game_manifest(game: Path) -> dict:
    """Sizes let the loader show real progress before the game reports any."""
    files = [p for p in game.rglob("*") if p.is_file()]
    return {
        "files": len(files),
        "bytes": sum(p.stat().st_size for p in files),
        "wireBytes": sum(wire_size(p) for p in files),
        "appJsBytes": (game / "app.js").stat().st_size,
        "source": subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True
        ).stdout.strip(),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--game", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args()

    if not (args.game / "index.html").is_file():
        raise SystemExit(f"no index.html in {args.game}")
    out: Path = args.out
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(args.game, out / "game")
    for name in SHELL_FILES:
        shutil.copy2(DESK / name, out / name)
    shutil.copy2(ROOT / "LICENSE", out / "LICENSE.txt")
    render_credits(out)

    manifest = game_manifest(out / "game")
    # Cache-bust the shell's own files; game assets are revalidated via _headers.
    stamp = hashlib.sha256(manifest["source"].encode()).hexdigest()[:10]
    index = (out / "index.html").read_text(encoding="utf-8")
    index = index.replace('href="shell.css"', f'href="shell.css?v={stamp}"')
    index = index.replace('src="shell.js"', f'src="shell.js?v={stamp}"')
    (out / "index.html").write_text(index, encoding="utf-8")
    (out / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    print(json.dumps(manifest))


if __name__ == "__main__":
    main()
