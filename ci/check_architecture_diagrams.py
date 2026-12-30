"""Check that the accessible SVG topology agrees with its visible geometry."""

import json
from pathlib import Path
from xml.etree import ElementTree as ET

from architecture_maps import inventory_keys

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


def check_inventory(path, svg, groups, edges, patterns, keys):
    key = path.stem
    cost = "single-new-eks-cost-monitoring-ingress-observability"
    if key == "assistant-workflow":
        return
    if key == "grafana-dashboard-delivery":
        assert {
            ("flux", "git"),
            ("flux", "resources"),
            ("eso", "ssm"),
            ("eso", "secret"),
            ("operator", "secret"),
            ("operator", "resources"),
            ("operator", "amg"),
        } <= edges, key
        return
    records = patterns[keys[cost if key == "kubecost-telemetry" else key]]
    pipelines = [p for g in records for p in g["pipelines"]]
    charts = {c for g in records for c in g["charts"]}
    objects = {o for g in records for o in g["objects"]}
    jobs = {j for p in pipelines for j in p["scrapeJobs"]}
    routes = {(r, e) for p in pipelines for r in p["receivers"] for e in p["exporters"]}
    paths = {p.split("/")[-1] for g in records for p in g["kustomizations"]}
    if {"amp", "traces", "flux"} <= groups.keys():
        assert {("prometheus", "prometheusremotewrite"), ("otlp", "awsxray")} <= routes, key
        assert {
            ("metrics", "amp"),
            ("traces", "xray"),
            ("amg", "amp"),
            ("amg", "cw"),
            ("amg", "xray"),
            ("operator", "amg"),
        } <= edges, key
        assert "flux2 · flux-system" in charts and "infrastructure" in paths, key
        assert {
            "GitRepository · grafana-operator/grafana-dashboards",
            "ExternalSecret · grafana-operator/external-grafana-admin-credentials",
        } <= objects, key
    if "extracted" in groups:
        assert ("prometheus", "awsemf") in routes, key
        assert {("metrics", "cwmetrics"), ("cwmetrics", "extracted")} <= edges, key
    if key == "single-new-eks-fargate-opensource-observability":
        profiles = {ns: p["policies"] for g in records for p in g["profiles"] for ns in p["namespaces"]}
        assert "ConfigMap · aws-observability/aws-logging" in objects
        assert "CloudWatchAgentServerPolicy" in profiles["grafana-operator"]
        if "CloudWatchAgentServerPolicy" not in profiles["default"]:
            assert "#226" in svg.get("data-summary"), key
    if key == cost:
        assert {"cost-analyzer · kubecost", "aws-load-balancer-controller · kube-system"} <= charts
        gaps = [g.get("data-gap", "") for g in svg.iter(NS + "g")]
        assert any("#225" in gap for gap in gaps) and ("alb", "svc") not in edges, key
    if key == "kubecost-telemetry":
        assert "kubecost" in jobs and "aws-for-fluent-bit · aws-for-fluent-bit" in charts
        assert any(p["scrapeTargets"].get("kubecost") == ["cost.example.com:9003"] for p in pipelines)
        assert ("svc", "collector") not in edges
        assert any("No listener on 9003" == g.get("data-gap") for g in svg.iter(NS + "g"))
        assert {("filelog", "awscloudwatchlogs"), ("prometheus", "prometheusremotewrite")} <= routes
        assert {
            ("prom", "amp"),
            ("collector", "amp"),
            ("files", "collector"),
            ("files", "fluent"),
            ("collector", "adotlogs"),
            ("fluent", "fblogs"),
        } <= edges
    if "receiver" in groups:
        assert {("source", "receiver"), ("receiver", "export"), ("export", "backend")} <= edges, key
        if "container-logs" in key:
            assert any(
                p["mode"] == "deployment"
                and "filelog" in p["receivers"]
                and "awscloudwatchlogs" in p["exporters"]
                for p in pipelines
            )
            return
        expected = {
            "adotmetrics": ("otel-collector-metrics", "adot"),
            "apiserver": ("apiserver", "apiserver"),
            "nginx": ("kubernetes-nginx", "nginx"),
            "java": ("kubernetes-java-jmx", "java"),
            "istio": ("kubernetes-istio", "istio"),
        }
        job, folder = next(pair for name, pair in expected.items() if name in key)
        assert job in jobs and folder in paths, (key, job, folder)
        assert ("receiver", "source") in edges and ("prometheus", "prometheusremotewrite") in routes, key
        wire = svg.find(f".//{NS}polyline[@data-from='receiver'][@data-to='source']")
        assert wire.get("marker-end") == "url(#control)" and wire.get("stroke-dasharray"), key


def check_diagrams(browser, site, url):
    root = Path(__file__).resolve().parents[1]
    expected = {p.stem for p in (root / "docs/patterns").glob("*/*.md")} | {
        "assistant-workflow",
        "grafana-dashboard-delivery",
        "kubecost-telemetry",
    }
    inventory = json.loads((site / "assets/architecture/stack-inventory.json").read_text())["patterns"]
    keys = inventory_keys(root / "docs")
    assert set(inventory) == set(keys.values())
    files = sorted((site / "images/architecture").glob("*.svg"))
    assert {p.stem for p in files} == expected
    page = browser.new_page()
    for path in files:
        svg = ET.parse(path).getroot()
        groups, edges = check_connections(svg, path)
        check_inventory(path, svg, groups, edges, inventory, keys)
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
    print(
        f"Checked deployment data, directional connections and label fit in {len(files)} architecture diagrams."
    )
