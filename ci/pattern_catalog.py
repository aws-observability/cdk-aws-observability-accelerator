"""Build the explorer from the same catalog distributed to local assistants."""
import json
from pathlib import Path

from mkdocs.exceptions import PluginError
from PIL import Image


def load_patterns(config):
    return json.loads((Path(config.docs_dir) / "patterns.json").read_text())["patterns"]


def on_page_markdown(markdown, page, config, files):
    if page.file.src_uri != "patterns/index.md":
        return markdown
    patterns = load_patterns(config)
    sections = [markdown]
    for cluster, heading in (("Existing", "Existing clusters"), ("New", "New clusters")):
        sections.extend([f"## {heading}", "", "| Pattern guide | Compute | Telemetry |",
                         "| --- | --- | --- |"])
        for pattern in patterns:
            if pattern["cluster"] == cluster:
                guide = pattern["guide"].removeprefix("patterns/").rstrip("/") + ".md"
                sections.append(f"| [{pattern['title']}]({guide}) | {pattern['compute']} | {pattern['destination']} |")
        sections.append("")
    return "\n".join(sections)


def on_page_context(context, page, config, nav):
    if page.file.src_uri == "index.md":
        patterns = load_patterns(config)
        for pattern in patterns:
            if preview := pattern.get("preview"):
                preview["thumbnail"] = thumbnail_path(preview["image"]).as_posix()
        context["patterns"] = patterns
    return context


def thumbnail_path(image):
    return Path("assets/explorer/previews") / Path(image).with_suffix(".webp").name


def on_post_build(config):
    docs = Path(config.docs_dir)
    site = Path(config.site_dir)
    patterns = load_patterns(config)
    ids = [pattern["id"] for pattern in patterns]
    entrypoints = {entry.stem for entry in (docs.parent / "bin").glob("*.ts")}
    if len(ids) != len(set(ids)) or set(ids) != entrypoints:
        raise PluginError("patterns.json must describe every bin/*.ts entry point exactly once")

    sources = {}
    for pattern in patterns:
        guide = site / pattern["guide"] / "index.html"
        if not guide.is_file():
            raise PluginError(f"Missing guide for {pattern['id']}: {guide}")
        html = guide.read_text()
        for anchor in (pattern["validation"], pattern["teardown"]):
            if f'id="{anchor}"' not in html:
                raise PluginError(f"Missing guide section {guide}#{anchor}")

        if preview := pattern.get("preview"):
            source = docs / preview["image"]
            target = site / thumbnail_path(preview["image"])
            if target in sources and sources[target] != source:
                raise PluginError(f"Dashboard thumbnail name is ambiguous: {target.name}")
            sources[target] = source

    for target, source in sources.items():
        target.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(source) as dashboard:
            dashboard.thumbnail((1080, 680), Image.Resampling.LANCZOS)
            dashboard.save(target, "WEBP", quality=84, method=4)
