"""Build the explorer from the same catalog distributed to local assistants."""
import json
import logging
import os
import re
import subprocess
from http.client import HTTPException
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from mkdocs.exceptions import PluginError
from mkdocs.utils import get_build_date
from mkdocs.utils.meta import get_data
from PIL import Image


SIGNAL_PREVIEWS = {
    "metrics.md": ("patterns/images/automode-nodes.png", "Auto Mode nodes in Grafana"),
    "logs.md": ("patterns/images/mixed-log-results.png", "Workload events in Logs Insights (28 June 2023)"),
    "tracing.md": ("patterns/images/multi-acc-new-eks-mixed-observability-pattern-amg-xray.png", "X-Ray in Grafana"),
}


def workload_guides(config):
    docs = Path(config.docs_dir)
    patterns = load_patterns(config)
    base_by_id = {p["id"]: p for p in patterns}
    primary = {p["guide"].rstrip("/") + ".md": p for p in patterns}
    extensions = []
    for path in sorted((docs / "patterns").glob("*/*.md")):
        body, meta = get_data(path.read_text())
        heading = re.search(r"^# (.+)$", body, re.MULTILINE)
        source = path.relative_to(docs).as_posix()
        if source in primary:
            name = primary[source]["title"]
        else:
            base = base_by_id.get(meta.get("advisor_base"))
            if base is None:
                raise PluginError(f"No deployable pattern for {path.name}")
            name = meta["title"]
            extensions.append({
                "title": name,
                "base": base["title"],
                "link": path.relative_to(docs / "patterns").as_posix(),
            })
        if not heading or heading[1] != name:
            raise PluginError(f"The walkthrough heading for {path.name} must be {name}")
    return sorted(extensions, key=lambda guide: guide["title"].casefold())


def build_stamp(config):
    """Name the source commit and build date. SOURCE_DATE_EPOCH fixes the date for a repeatable build."""
    revision = os.environ.get("DOCS_PREVIEW_REVISION", "")
    if not revision:
        describe = ["git", "describe", "--always", "--dirty", "--abbrev=40", "--exclude=*"]
        try:
            revision = subprocess.run(describe, cwd=Path(config.docs_dir).parent, check=True,
                                      capture_output=True, text=True).stdout.strip()
        except (OSError, subprocess.CalledProcessError) as error:
            logging.getLogger("mkdocs").info("Source commit unavailable: %s", error)
    source = re.fullmatch(r"([0-9a-f]{40})(-dirty)?", revision)
    if not source:
        return f"Built on {get_build_date()}"
    link = f'<a href="{config.repo_url.rstrip("/")}/commit/{source[1]}">{source[1][:7]}</a>'
    changes = " with local changes" if source[2] else ""
    return f"Built from commit {link}{changes} on {get_build_date()}"


def on_config(config):
    config.copyright = f"{config.copyright} {build_stamp(config)}."
    config.extra["workload_guides"] = workload_guides(config)
    # Keep the review archive and JavaScript-free pages useful without a live API.
    package = json.loads((Path(config.docs_dir).parent / "package.json").read_text())
    facts = {"version": f"v{package['version']}", "stars": None, "forks": None}
    config.extra["github_facts"] = facts
    repo = urlsplit(config.repo_url)
    if repo.hostname != "github.com":
        return
    api = f"https://api.github.com/repos{repo.path.rstrip('/')}"
    for path, fields in (
        ("", {"stars": "stargazers_count", "forks": "forks_count"}),
        ("/releases/latest", {"version": "tag_name"}),
    ):
        request = Request(api + path, headers={"Accept": "application/vnd.github+json"})
        try:
            with urlopen(request, timeout=3) as response:
                data = json.load(response)
        except (OSError, HTTPException, ValueError) as error:
            logging.getLogger("mkdocs").info("GitHub metadata unavailable at %s: %s", request.full_url, error)
            continue
        facts.update({label: data[key] for label, key in fields.items() if data.get(key) is not None})


def load_patterns(config):
    return json.loads((Path(config.docs_dir) / "patterns.json").read_text())["patterns"]


def on_page_markdown(markdown, page, config, files):
    if page.file.src_uri == "pattern-advisor.md":
        revision = os.environ.get("DOCS_PREVIEW_REVISION", "")
        if revision:
            if not re.fullmatch(r"[0-9a-f]{40}", revision):
                raise PluginError("DOCS_PREVIEW_REVISION must be a full Git commit ID")
            checkout = (
                "For this preview, select the exact source revision used to build this site "
                "before running npm.\n\n```bash\n"
                f"git fetch origin {revision}\ngit switch --detach FETCH_HEAD\n```"
            )
            return markdown.replace("<!-- advisor-preview-checkout -->", checkout)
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
    sections.extend([
        "## Workload guides", "",
        "Choose a guide to configure collection and verify a signal on its base stack.", "",
    ])
    for guide in config.extra["workload_guides"]:
        sections.append(
            f"- [<span>{guide['title']}</span> <small>Uses {guide['base']}</small>]({guide['link']})"
        )
    return "\n".join(sections)


def on_template_context(context, template_name, config):
    # The review ZIP serves 404.html directly from the extracted site root.
    if template_name == "404.html" and os.environ.get("DOCS_PREVIEW_REVISION"):
        context["base_url"] = "."
    return context


def on_page_context(context, page, config, nav):
    patterns = load_patterns(config)
    if page.file.src_uri == "patterns/index.md":
        context["cluster_counts"] = {kind: sum(p["cluster"] == kind for p in patterns) for kind in ("Existing", "New")}
    if page.file.src_uri == "index.md":
        for pattern in patterns:
            if preview := pattern.get("preview"):
                preview["thumbnail"] = thumbnail_path(preview["image"]).as_posix()
        context["patterns"] = patterns
        return context

    # Keep the original heading, ID and permalink in the cover. MkDocs still
    # indexes the complete, unmodified content for full-text search.
    heading = re.search(r"<h1\b[^>]*>.*?</h1>", page.content, re.DOTALL)
    if heading:
        context["article_heading"] = heading.group()
        context["article_body"] = page.content[:heading.start()] + page.content[heading.end():]
    if preview := SIGNAL_PREVIEWS.get(page.file.src_uri):
        image, caption = preview
        context["signal_preview"] = dict(image=image, caption=caption, thumbnail=thumbnail_path(image).as_posix())
    pattern = next((item for item in patterns if item["guide"] == page.url), None)
    context["guide_pattern"] = pattern
    base_id = page.meta.get("advisor_base")
    if base_id:
        base = next((entry for entry in patterns if entry["id"] == base_id), None)
        if base is None:
            raise PluginError(f"Unknown advisor_base {base_id} in {page.file.src_uri}")
        context["advisor_base"] = base
    if pattern or base_id:
        context["guide_sections"] = guide_sections(page.toc, pattern)
    return context


def guide_sections(toc, pattern):
    def walk(items):
        for item in items:
            yield item.id
            yield from walk(item.children)

    ids = list(walk(toc))
    steps = []
    for title, prefix in (("Architecture", "architecture"), ("Prerequisites", "prerequisite"), ("Deploy", "deploy"),
                          ("Verify", pattern["validation"] if pattern else "visualization"),
                          ("Teardown", pattern["teardown"] if pattern else "teardown")):
        anchor = next((anchor for anchor in ids if anchor.startswith(prefix)), None)
        if anchor:
            steps.append((title, anchor))
    return steps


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

    sources = {site / thumbnail_path(image): docs / image for image, _ in SIGNAL_PREVIEWS.values()}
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
