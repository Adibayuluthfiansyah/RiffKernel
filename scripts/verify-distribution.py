"""Check the static distribution and optionally rebuild from public inputs only."""
import argparse
import base64
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = Path("apps/riff-web")
PUBLIC = APP / "public"
WORKER = "riffkernel-sw.js"


def digest(data):
    return hashlib.sha256(data).digest()


def inspect(dist):
    files = {p.relative_to(dist).as_posix(): p.read_bytes() for p in dist.rglob("*") if p.is_file()}
    line = files[WORKER].decode().splitlines()[1]
    if not line.startswith("const assets = ") or not line.endswith(";"):
        sys.exit("The service-worker manifest is missing or malformed.")
    entries = json.loads(line.removeprefix("const assets = ").removesuffix(";"))
    expected = {
        name: "sha256-" + base64.b64encode(digest(data)).decode()
        for name, data in files.items() if name != WORKER
    }
    if len(entries) != len(expected) or dict(entries) != expected:
        sys.exit("The worker integrity manifest does not match the production files.")
    for name in ("index.html", "studio.html", "lab.html", "riff-dsp.wasm", "apple-touch-icon.png"):
        if not files.get(name):
            sys.exit(f"Required distribution file missing: {name}")
    if not files["riff-dsp.wasm"].startswith(b"\0asm"):
        sys.exit("The distribution is missing a real WASM binary.")
    same_bytes = {
        "LICENSE-MIT.txt": Path("LICENSE-MIT"),
        "LICENSE-APACHE.txt": Path("LICENSE-APACHE"),
        "third-party-notices.txt": PUBLIC / "third-party-notices.txt",
        "riffkernel-favicon-v3.svg": Path("assets/logo.svg"),
    }
    for name, source in same_bytes.items():
        if files.get(name) != (ROOT / source).read_bytes():
            sys.exit(f"Distribution file does not match {source}: {name}")
    for folder, pattern in [("audio/guitar", "*.wav"), ("tones/previews", "*.mp3")]:
        for clip in sorted((ROOT / APP / "src" / folder).glob(pattern)):
            copies = [data for name, data in files.items() if name.startswith(f"assets/{clip.stem}-") and name.endswith(clip.suffix)]
            if copies != [clip.read_bytes()]:
                sys.exit(f"Approved audio file missing or changed: {clip.name}")
    if any(p.endswith(".map") or any(part.startswith(".") for part in p.split("/")) for p in files):
        sys.exit("Unexpected source map or hidden file in the distribution.")
    print(f"Verified {len(files)} production files and {len(entries)} cache digests.")
    return {name: digest(data) for name, data in files.items()}


def rebuild(expected):
    # These are the public build inputs. Keep generated WASM, the dependency
    # directory, private tooling, and the previous distribution outside the copy.
    paths = [
        Path("Cargo.toml"), Path("Cargo.lock"), Path("crates"), Path("examples"),
        Path("assets/logo.svg"), Path("LICENSE-MIT"), Path("LICENSE-APACHE"),
        *(APP / name for name in (
            "index.html", "studio.html", "lab.html", "package.json", "package-lock.json",
            "tsconfig.json", "vite.config.mjs", "scripts", "src", "public",
        )),
    ]
    with tempfile.TemporaryDirectory(prefix="riffkernel-rebuild-") as temp:
        source = Path(temp)
        for path in paths:
            target = source / path
            target.parent.mkdir(parents=True, exist_ok=True)
            if (ROOT / path).is_dir():
                shutil.copytree(ROOT / path, target, ignore=shutil.ignore_patterns(
                    "riff-dsp.wasm", "node_modules", "target", "dist", ".env", ".env.*",
                ))
            else:
                shutil.copy2(ROOT / path, target)
        subprocess.run(["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=source / APP, check=True)
        subprocess.run(["npm", "run", "build"], cwd=source / APP, check=True)
        actual = inspect(source / APP / "dist")
        changes = sorted(name for name in expected.keys() | actual.keys() if expected.get(name) != actual.get(name))
        if changes:
            sys.exit("Clean rebuild differs: " + ", ".join(changes))
        print("Clean public build reproduced all production files byte for byte.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path)
    parser.add_argument("--rebuild", action="store_true")
    arguments = parser.parse_args()
    hashes = inspect(arguments.dist)
    if arguments.rebuild:
        rebuild(hashes)
