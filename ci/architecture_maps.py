"""Connect the published SVG topologies to the guides, explorer and offline viewer."""

import re
from pathlib import Path
from xml.etree import ElementTree as ET

from jinja2 import Environment, FileSystemLoader, select_autoescape
from mkdocs.exceptions import PluginError
from mkdocs.utils import get_relative_url

FIGURE = re.compile(r'<p>\s*<img\b[^>]*\bsrc="[^"]*images/architecture/([a-z0-9-]+)\.svg"[^>]*>\s*</p>')
SVG = "{http://www.w3.org/2000/svg}"


def on_config(config):
    diagrams = {}
    for path in (Path(config.docs_dir) / "images/architecture").glob("*.svg"):
        svg = ET.parse(path).getroot()
        groups = {
            item.get("data-zone"): item.get("data-title") for item in svg.iter() if item.get("data-zone")
        }
        components = [
            (item.get("data-title"), groups[item.get("data-parent")])
            for item in svg.iter()
            if item.get("data-node")
        ]
        diagrams[path.stem] = dict(
            title=svg.findtext(SVG + "title"),
            summary=svg.get("data-summary"),
            width=svg.get("width"),
            height=svg.get("height"),
            components=components,
            supplied=any(
                g.find(SVG + "rect").get("stroke-dasharray") for g in svg.iter() if g.get("data-zone")
            ),
            connections=[item.get("data-label") for item in svg.iter() if item.get("data-from")],
        )
    config.extra["architecture_diagrams"] = diagrams


def renderer(config, page):
    template = Environment(
        loader=FileSystemLoader(config.theme.dirs), autoescape=select_autoescape()
    ).get_template("partials/architecture-map.html")

    def render(key):
        diagram = config.extra["architecture_diagrams"].get(key)
        if diagram is None:
            raise PluginError(f"No architecture for {key} on {page.file.src_uri}")
        url = get_relative_url(f"images/architecture/{key}.svg", page.url)
        return template.render(**diagram, url=url, key=key)

    return render


def on_page_content(content, page, config, files):
    if "images/architecture/" in content:
        render = renderer(config, page)
        content = FIGURE.sub(lambda match: render(match[1]), content)
    return content


def on_page_context(context, page, config, nav):
    if page.file.src_uri == "index.md":
        render = renderer(config, page)
        # Guide slugs also identify the diagrams for stacks with a different bin name.
        context["pattern_maps"] = {
            p["id"]: render(p["guide"].rstrip("/").split("/")[-1]) for p in context["patterns"]
        }
        context["overview_maps"] = dict(
            native=render("single-new-eks-awsnative-observability"),
            open=render("single-new-eks-opensource-observability"),
        )
