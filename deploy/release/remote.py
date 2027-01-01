#!/usr/bin/env python3
"""Offline-testable checks for GitHub release API inventories."""
import json
from pathlib import Path
import sys
from artifacts import VERSION, digest, require, version_tuple


def entries(pages):
    require(isinstance(pages, list) and bool(pages) and all(isinstance(page, list) for page in pages),
            "Unexpected paginated GitHub response")
    return [entry for page in pages for entry in page]


def history(pages, tag, draft=""):
    require(tag.startswith("v") and VERSION.fullmatch(tag[1:]), "Invalid release tag")
    found = False
    for item in entries(pages):
        previous = item["tag_name"]
        if previous == tag:
            require(item["draft"] and str(item["id"]) == draft and not found,
                    "Version already has a release or an unexpected draft")
            found = True
        if item["draft"] or item["prerelease"]:
            continue
        if not any(a["name"] == "orbit-latest.json" for a in item["assets"]):
            continue
        require(previous.startswith("v") and VERSION.fullmatch(previous[1:]), "Invalid Orbit baseline tag")
        require(version_tuple(tag[1:]) > version_tuple(previous[1:]), "Release must be newer than every published Orbit release")
    require(found == bool(draft), "Expected draft is missing")


def assets(pages, folder, exact):
    listed = {}
    for asset in entries(pages):
        name = asset["name"]
        require(name not in listed, "Duplicate release asset")
        listed[name] = asset
    paths = {p.name: p for p in folder.iterdir() if p.is_file()}
    require(paths.keys() <= listed.keys() and (not exact or paths.keys() == listed.keys()),
            "Uploaded asset set differs from the validated build")
    for name, path in paths.items():
        asset = listed[name]
        require(asset["state"] == "uploaded" and asset["size"] == path.stat().st_size
                and asset["digest"] == "sha256:" + digest(path), f"Uploaded asset failed verification: {name}")


if __name__ == "__main__":
    try:
        mode, *args = sys.argv[1:]
        if mode == "history":
            history(json.load(sys.stdin), *args)
        elif mode == "assets":
            file, folder, policy = args
            assets(json.loads(Path(file).read_text()), Path(folder), policy == "exact")
        else:
            raise ValueError("Unsupported inventory operation")
    except (ValueError, KeyError, OSError, TypeError) as exc:
        sys.exit(f"Orbit release gate failed: {exc}")
