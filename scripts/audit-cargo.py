"""Query OSV for every registry package pinned by the public workspace."""
import json
import sys
import tomllib
from pathlib import Path
from urllib.request import Request, urlopen

packages = [
    p for p in tomllib.loads(Path("Cargo.lock").read_text())["package"]
    if "source" in p
]
if not packages or any(p["source"] != "registry+https://github.com/rust-lang/crates.io-index" for p in packages):
    sys.exit("Expected only crates.io packages in Cargo.lock. Review other sources explicitly.")

failed = False
for start in range(0, len(packages), 100):
    batch = packages[start:start + 100]
    queries = [{"package": {"name": p["name"], "ecosystem": "crates.io"}, "version": p["version"]} for p in batch]
    request = Request(
        "https://api.osv.dev/v1/querybatch", json.dumps({"queries": queries}).encode(),
        headers={"Content-Type": "application/json"}, method="POST",
    )
    with urlopen(request, timeout=35) as response:
        results = json.load(response)["results"]
    if not isinstance(results, list) or len(batch) != len(results):
        sys.exit("Incomplete OSV response. Advisory verification did not finish.")
    for package, result in zip(batch, results, strict=True):
        if not isinstance(result, dict) or result.get("next_page_token"):
            sys.exit("Incomplete OSV result; review this package directly before merging.")
        for vuln in result.get("vulns", []):
            print(f'{package["name"]}@{package["version"]}: {vuln["id"]}')
            failed = True

if failed:
    sys.exit("Cargo.lock contains packages with matched advisories. Review production and build-time exposure.")
print(f"OSV reported no matching advisories across {len(packages)} locked crates.io packages.")
