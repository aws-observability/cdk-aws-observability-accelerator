"""Check that the accessible SVG topology agrees with its visible geometry."""

from pathlib import Path
from xml.etree import ElementTree as ET

NS = "{http://www.w3.org/2000/svg}"


def bounds(group):
    shape = group.find(NS + "rect")
    x, y, width, height = (float(shape.attrib[k]) for k in ("x", "y", "width", "height"))
    return x, y, x + width, y + height


def crosses_node(a, b, box):
    left, top, right, bottom = box
    x1, y1 = a
    x2, y2 = b
    if x1 == x2:
        return left < x1 < right and max(min(y1, y2), top) < min(max(y1, y2), bottom)
    assert y1 == y2, (a, b)
    return top < y1 < bottom and max(min(x1, x2), left) < min(max(x1, x2), right)


def check_connections(root, path):
    groups = {}
    nodes = {}
    for group in root.iter(NS + "g"):
        key = group.get("data-node") or group.get("data-zone")
        if key:
            assert key not in groups, (path, key)
            groups[key] = group
            if group.get("data-node"):
                nodes[key] = bounds(group)

    for key, group in groups.items():
        parent = group.get("data-parent")
        if parent:
            assert groups[parent].get("data-zone"), (path, key, parent)
            x, y, right, bottom = bounds(group)
            px, py, pr, pb = bounds(groups[parent])
            assert px <= x < right <= pr and py <= y < bottom <= pb, (path, key, parent)

    edges = set()
    for wire in root.iter(NS + "polyline"):
        source, target = wire.attrib["data-from"], wire.attrib["data-to"]
        assert source in groups and target in groups and source != target, (path, source, target)
        edges.add((source, target))
        points = [tuple(map(float, coord.split(","))) for coord in wire.attrib["points"].split()]
        for a, b in zip(points, points[1:]):
            for key, box in nodes.items():
                if key not in (source, target):
                    assert not crosses_node(a, b, box), (path, source, target, key)
    assert nodes and edges, path
    return groups, edges


def check_diagrams(browser, site, url):
    root = Path(__file__).resolve().parents[1]
    expected = {p.stem for p in (root / "docs/patterns").glob("*/*.md")} | {"assistant-workflow"}
    files = sorted((site / "images/architecture").glob("*.svg"))
    assert {p.stem for p in files} == expected
    page = browser.new_page()
    for path in files:
        svg = ET.parse(path).getroot()
        groups, edges = check_connections(svg, path)
        if "apiserver" in path.stem:
            assert groups["source"].get("data-parent") == "control"
        if path.stem == "single-new-eks-automode-opensource-observability":
            assert {("metrics", "amp"), ("traces", "xray"), ("amg", "amp"), ("operator", "amg")} <= edges
            assert (
                groups["amp"].get("data-parent") == "region"
                and groups["amg"].get("data-parent") == "supplied"
            )
        if path.stem == "single-new-eks-automode-awsnative-observability":
            assert "trace" not in groups and ("api", "cwlogs") in edges
        if path.stem == "single-new-eks-awsnative-fargate-observability":
            assert "fluent" not in groups and {("api", "metrics"), ("trace", "xray")} <= edges
        if path.stem == "single-new-eks-gpu-opensource-observability":
            assert groups["logs"].get("data-parent") == "control"
            assert groups["podlogs"].get("data-parent") == "compute"
            assert {("logs", "cw"), ("podlogs", "cw")} <= edges
        if path.stem.startswith("multi-acc-"):
            assert {("amg", "amp-role"), ("amg", "cw-role"), ("amp-role", "amp"), ("cw-role", "cw")} <= edges
            assert {groups[k].get("data-parent") for k in ("p1", "p2", "central-eks")} == {
                "prod1",
                "prod2",
                "monitoring",
            }
        page.goto(url + path.relative_to(site).as_posix())
        overflow = page.evaluate("""() => {
          const issues = [];
          for (const group of document.querySelectorAll('g[data-node], g[data-zone]')) {
            const b = group.querySelector(':scope > rect').getBBox();
            const labels = [...group.querySelectorAll(':scope > text')].map(t => t.getBBox());
            if (labels.some(t => t.x < b.x || t.x+t.width > b.x+b.width || t.y < b.y || t.y+t.height > b.y+b.height))
              issues.push(group.dataset.title);
            if (group.dataset.zone && labels.length === 2 && labels[0].x+labels[0].width+2 > labels[1].x)
              issues.push(group.dataset.title);
          }
          return issues;
        }""")
        assert not overflow, (path, overflow)
    page.close()
    print(f"Checked containment, directed connectors and label fit in {len(files)} architecture diagrams.")
