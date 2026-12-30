"""Connect the published SVG topologies to the guides, explorer and offline viewer."""

import html
import json
import re
from pathlib import Path
from xml.etree import ElementTree as ET

from jinja2 import Environment, FileSystemLoader, select_autoescape
from mkdocs.exceptions import PluginError
from mkdocs.utils import get_relative_url

ROUTE_MAP = re.compile(r'<pre class="mermaid"><code>(flowchart LR\n%% accelerator-map\n.*?)</code></pre>', re.DOTALL)
ROUTE_NODE = re.compile(r'([A-Za-z0-9_]+)\["([^"]+)"\]')
ROUTE_ICONS = {"eks": "eks", "cw": "cw", "amp": "amp", "amg": "amg", "xray": "xray", "fargate": "fargate"}
FIGURE = re.compile(r'<p>\s*<img\b[^>]*\bsrc="[^"]*images/architecture/([a-z0-9-]+)\.svg"[^>]*>\s*</p>')
SVG = "{http://www.w3.org/2000/svg}"


def inventory_keys(docs):
    """Map each guide to its inventory record: the catalog ID, or the workload guide's own name."""
    catalog = json.loads((docs / "patterns.json").read_text())["patterns"]
    keys = {p.stem: p.stem for p in (docs / "patterns").glob("*/*.md")}
    return keys | {Path(p["guide"]).name: p["id"] for p in catalog}


def on_config(config):
    docs = Path(config.docs_dir)
    snapshot = json.loads((docs / "assets/architecture/stack-inventory.json").read_text())
    keys = inventory_keys(docs)
    if set(snapshot["patterns"]) != set(keys.values()):
        raise PluginError("The deployment inventory must cover every pattern walkthrough")
    config.extra["stack_inventory"] = snapshot
    config.extra["inventory_keys"] = keys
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
            gaps=[g.get("data-gap") for g in svg.iter() if g.get("data-gap")],
            connections=[item.get("data-label") for item in svg.iter() if item.get("data-from")],
        )
    config.extra["architecture_diagrams"] = diagrams


def renderer(config, page):
    env = Environment(loader=FileSystemLoader(config.theme.dirs), autoescape=select_autoescape())
    template = env.get_template("partials/architecture-map.html")
    inventory = env.get_template("partials/deployment-inventory.html")

    def render(key):
        diagram = config.extra["architecture_diagrams"].get(key)
        if diagram is None:
            raise PluginError(f"No architecture for {key} on {page.file.src_uri}")
        url = get_relative_url(f"images/architecture/{key}.svg", page.url)
        html = template.render(**diagram, url=url, key=key)
        if page.file.src_uri.startswith("patterns/") and key == Path(page.file.src_uri).stem:
            data = config.extra["stack_inventory"]
            groups = data["patterns"][config.extra["inventory_keys"][key]]
            related_key = None
            if key == "single-new-eks-cost-monitoring-ingress-observability":
                related_key = "kubecost-telemetry"
            elif any(chart.startswith("flux2 · ") for group in groups for chart in group["charts"]):
                related_key = "grafana-dashboard-delivery"
            html += inventory.render(
                groups=groups,
                version=data["blueprints"],
                related=render(related_key) if related_key else None,
                related_title=(
                    config.extra["architecture_diagrams"][related_key]["title"] if related_key else None
                ),
            )
        return html

    return render


def route_map(source, page):
    """Render a Mermaid accelerator map as a static figure, so guides need no script or network."""
    lines = html.unescape(source).splitlines()
    meta = {key: line.split(":", 1)[1].strip() for line in lines for key in ("accTitle", "accDescr")
            if line.strip().startswith(key + ":")}
    routes, label = [], None
    for line in (line.strip() for line in lines):
        if line.startswith("subgraph "):
            label = re.search(r'\["([^"]+)"\]', line)[1]
        elif "-->" in line and label:
            nodes = ROUTE_NODE.findall(line)
            verbs = re.findall(r"-->\|([^|]+)\|", line)
            if len(verbs) != len(nodes) - 1:
                raise PluginError(f"Unreadable accelerator-map route on {page.file.src_uri}: {line}")
            routes.append((label, nodes, verbs))
    if "accTitle" not in meta or not routes:
        raise PluginError(f"An accelerator-map needs accTitle and routes on {page.file.src_uri}")

    def node(key, text):
        icon = ROUTE_ICONS.get(key.split("_", 1)[0])
        art = (f'<img src="{get_relative_url(f"assets/architecture/{icon}.png", page.url)}" alt="" '
               'width="22" height="22">' if icon else '<span class="route-dot" aria-hidden="true"></span>')
        return f'<li class="route-node">{art}<span>{html.escape(text)}</span></li>'

    items = []
    for name, nodes, verbs in routes:
        steps = [node(*nodes[0])]
        for verb, target in zip(verbs, nodes[1:]):
            steps.append(f'<li class="route-edge"><span>{html.escape(verb)}</span></li>')
            steps.append(node(*target))
        items.append(f'<li class="route"><strong class="route-label">{html.escape(name)}</strong>'
                     f'<ol class="route-steps">{"".join(steps)}</ol></li>')
    return (f'<figure class="route-map"><figcaption><strong>{html.escape(meta["accTitle"])}</strong>'
            f'<span>{html.escape(meta.get("accDescr", ""))}</span></figcaption>'
            f'<ol class="route-list">{"".join(items)}</ol></figure>')


def on_page_content(content, page, config, files):
    if "%% accelerator-map" in content:
        content = ROUTE_MAP.sub(lambda match: route_map(match[1], page), content)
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
