"""Small SVG drawing primitives for the accelerator's hand-laid-out architecture diagrams."""

import base64
import textwrap
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ICONS = ROOT / "docs/assets/architecture"
OUTPUT = ROOT / "docs/images/architecture"
# Each pair is the light and dark version of the same part of the diagram.
PALETTE = {
    "paper": ("#fcfbf8", "#191b22"),
    "ink": ("#20212b", "#f2f0f4"),
    "muted": ("#4a5360", "#c0c7d1"),
    "node": ("#ffffff", "#282c37"),
    "line": ("#a6afb6", "#657081"),
    "cloud": ("#f8f7f2", "#20232b"),
    "account": ("#6b685c", "#b1aa98"),
    "cluster": ("#fff4e9", "#302823"),
    "orange": ("#bb5619", "#ffac72"),
    "compute": ("#f0f5fc", "#222e3e"),
    "blue": ("#457097", "#89b4de"),
    "telemetry": ("#f0edf9", "#2c293b"),
    "purple": ("#765798", "#c3a2e6"),
    "external": ("#f0f6f2", "#22322e"),
    "green": ("#33705b", "#8bd1aa"),
    "wire": ("#42576c", "#adc5d7"),
}
CSS = """:root{LIGHT}
@media(prefers-color-scheme:dark){:root{DARK}}
text{font-family:'Amazon Ember',Arial,sans-serif;fill:var(--ink)}
.scope-name{font-size:18px;font-weight:700}.scope-note{font-size:13px;fill:var(--muted)}
.node-title{font-size:16px;font-weight:700}.node-detail{font-size:13px;fill:var(--muted)}
.wire-label{font-size:13px;font-weight:600;fill:var(--wire)}
""".replace("LIGHT", ";".join("--" + k + ":" + v[0] for k, v in PALETTE.items())).replace(
    "DARK", ";".join("--" + k + ":" + v[1] for k, v in PALETTE.items())
)

ZONE = {
    "account": ("cloud", "account"),
    "cluster": ("cluster", "orange"),
    "compute": ("compute", "blue"),
    "collector": ("telemetry", "purple"),
    "external": ("external", "green"),
}
GLYPHS = {
    "pod": "M12 2 21 7v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10",
    "agent": "M3 17h4l3-10 4 13 3-8h4",
    "operator": "M6 4v14m0-8h9a3 3 0 0 0 3-3V5 M4 3h4v3H4z M4 18h4v3H4z M16 2h4v3h-4z",
    "stack": "M3 7l9-5 9 5-9 5z M3 12l9 5 9-5 M3 17l9 5 9-5",
    "user": "M8 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0 M4 21c0-8 16-8 16 0",
    "key": "M7.5 15.5a4 4 0 1 1 3.6-5.7H21v3.2h-2.4v2.6h-3v-2.6h-4.5a4 4 0 0 1-3.6 2.5z",
    "model": "M12 3v5 M12 16v5 M3 12h5 M16 12h5 M6 6l3 3 M15 15l3 3 M18 6l-3 3 M9 15l-3 3",
}


def tag(parent, element, **attributes):
    return ET.SubElement(parent, element, {k.replace("_", "-"): str(v) for k, v in attributes.items()})


def words(parent, x, y, text, style, **attributes):
    tag(parent, "text", x=x, y=y, **{"class": style}, **attributes).text = text


def rect(parent, x, y, w, h, r, fill, stroke=None, **extra):
    attrs = dict(x=x, y=y, width=w, height=h, rx=r, fill=f"var(--{fill})")
    if stroke:
        attrs.update(stroke=f"var(--{stroke})", stroke_width=1.5)
    return tag(parent, "rect", **attrs, **extra)


class Diagram:
    width = 1080

    def __init__(self, title, description, height):
        self.title, self.description, self.height = title, description, height
        self.svg = ET.Element(
            "svg",
            {
                "xmlns": "http://www.w3.org/2000/svg",
                "viewBox": f"0 0 {self.width} {height}",
                "width": str(self.width),
                "height": str(height),
                "role": "img",
                "aria-labelledby": "title desc",
                "data-summary": description,
            },
        )
        tag(self.svg, "title", id="title").text = title
        self.desc = tag(self.svg, "desc", id="desc")
        tag(self.svg, "style").text = CSS
        self.defs = tag(self.svg, "defs")
        self.icons = set()
        for name, color in (("data", "wire"), ("control", "green")):
            marker = tag(
                self.defs,
                "marker",
                id=name,
                viewBox="0 0 10 10",
                refX=9,
                refY=5,
                markerWidth=6,
                markerHeight=6,
                orient="auto-start-reverse",
            )
            tag(
                marker,
                "path",
                d="M1 1L9 5L1 9",
                fill="none",
                stroke=f"var(--{color})",
                stroke_width=1.8,
                stroke_linecap="round",
                stroke_linejoin="round",
            )
        rect(self.svg, 0, 0, self.width, height, 14, "paper")
        self.scopes = tag(self.svg, "g")
        self.wires = tag(self.svg, "g", fill="none")
        self.nodes = tag(self.svg, "g")
        self.labels = tag(self.svg, "g")
        self.boxes = {}
        self.locations = []
        self.connections = []

    def icon(self, parent, icon, x, y, size):
        if icon not in GLYPHS and icon not in self.icons:
            asset = base64.b64encode((ICONS / (icon + ".png")).read_bytes()).decode()
            sym = tag(self.defs, "symbol", id="icon-" + icon, viewBox="0 0 64 64")
            tag(sym, "image", width=64, height=64, href="data:image/png;base64," + asset)
            self.icons.add(icon)
        if icon in GLYPHS:
            rect(parent, x, y, size, size, 6, "telemetry")
            group = tag(parent, "svg", x=x + 3, y=y + 3, width=size - 6, height=size - 6, viewBox="0 0 24 24")
            tag(
                group,
                "path",
                d=GLYPHS[icon],
                stroke="var(--purple)",
                stroke_width=1.65,
                stroke_linejoin="round",
                stroke_linecap="round",
                fill="none",
            )
        else:
            tag(parent, "use", href="#icon-" + icon, x=x, y=y, width=size, height=size)

    def zone(self, key, bounds, title, kind="account", parent=None, note="", icon=None, supplied=False):
        x, y, w, h = bounds
        fill, stroke = ZONE[kind]
        group = tag(self.scopes, "g", data_zone=key, data_parent=parent or "", data_title=title)
        rect(group, x, y, w, h, 12, fill, stroke, **({"stroke_dasharray": "8 5"} if supplied else {}))
        if icon:
            self.icon(group, icon, x + 13, y + 11, 25)
            tx = x + 47
        else:
            tag(group, "rect", x=x + 15, y=y + 14, width=5, height=15, rx=2, fill=f"var(--{stroke})")
            tx = x + 28
        words(group, tx, y + 29, title, "scope-name")
        if note:
            words(group, x + w - 15, y + 28, note, "scope-note", text_anchor="end")
        self.boxes[key] = (bounds, title)
        self.locations.append((key, parent, title))

    def node(self, key, parent, bounds, title, detail="", icon="pod"):
        x, y, w, h = bounds
        group = tag(self.nodes, "g", data_node=key, data_parent=parent, data_title=title)
        tag(group, "title").text = title + (" · " + detail if detail else "")
        rect(group, x, y, w, h, 8, "node", "line")
        size = 29 if w < 196 else 32
        self.icon(group, icon, x + 11, y + (h - size) / 2, size)
        tx = x + size + 20
        space = w - size - 29
        titles = textwrap.wrap(title, width=max(8, int(space / 10)), break_long_words=False)
        notes = (
            textwrap.wrap(detail.replace("/", "/ "), width=max(9, int(space / 7.5)), break_long_words=False)
            if detail
            else []
        )
        block = 18 * len(titles) + 15 * len(notes)
        baseline = y + (h - block) / 2 + 14
        for i, line in enumerate(titles):
            words(group, tx, baseline + 18 * i, line, "node-title")
        for i, line in enumerate(notes):
            words(group, tx, baseline + 18 * len(titles) + 15 * i, line, "node-detail")
        self.boxes[key] = (bounds, title)
        self.locations.append((key, parent, title))

    def port(self, key, side, fraction):
        (x, y, w, h), _ = self.boxes[key]
        return {
            "n": (x + w * fraction, y),
            "s": (x + w * fraction, y + h),
            "w": (x, y + h * fraction),
            "e": (x + w, y + h * fraction),
        }[side]

    def wire(
        self, source, target, label, *, start="s", end="n", sf=0.5, tf=0.5, via=(), at=None, control=False
    ):
        points = [self.port(source, start, sf), *via, self.port(target, end, tf)]
        # Explicit elbows make the position of cross-boundary connections reviewable.
        for (x, y), (nx, ny) in zip(points, points[1:]):
            if x != nx and y != ny:
                raise ValueError(f"Diagonal connection {source} -> {target}: {(x,y)} -> {(nx,ny)}")
        kind = "control" if control else "data"
        tag(
            self.wires,
            "polyline",
            points=" ".join(f"{x:g},{y:g}" for x, y in points),
            stroke="var(--green)" if control else "var(--wire)",
            stroke_width=2,
            stroke_linejoin="round",
            marker_end=f"url(#{kind})",
            data_from=source,
            data_to=target,
            data_label=self.boxes[source][1] + " → " + label + " → " + self.boxes[target][1],
            **({"stroke_dasharray": "5 4"} if control else {}),
        )
        if at:
            x, y = at
            # A thin halo keeps the label legible over a boundary or diagram wire.
            words(
                self.labels,
                x,
                y,
                label,
                "wire-label",
                text_anchor="middle",
                stroke="var(--paper)",
                stroke_width=5,
                paint_order="stroke",
                stroke_linejoin="round",
            )
        self.connections.append((self.boxes[source][1], label, self.boxes[target][1]))

    def gap(self, source, target, label):
        x, y = self.port(source, "n", 0.5)
        tx, ty = self.port(target, "s", 0.5)
        assert x == tx
        cy = (y + ty) / 2
        group = tag(self.wires, "g", data_gap=label)
        tag(group, "style").text = (
            ":root{--gap:#95431a}@media(prefers-color-scheme:dark){:root{--gap:#ffad83}}"
        )
        tag(
            group,
            "path",
            d=f"M{x} {y}V{cy+7} M{x} {cy-7}V{ty} M{x-4} {cy-4}l8 8 M{x-4} {cy+4}l8 -8",
            stroke="var(--gap)",
            stroke_width=2.5,
            stroke_dasharray="3 2",
        )
        words(
            self.labels,
            x - 12,
            cy + 4,
            label,
            "wire-label",
            text_anchor="end",
            stroke="var(--paper)",
            stroke_width=4,
            paint_order="stroke",
        )

    def svg_text(self):
        locations = [
            f"{self.boxes[parent][1]} contains {title}." for key, parent, title in self.locations if parent
        ]
        links = [f"{a} → {label} → {b}." for a, label, b in self.connections]
        self.desc.text = " ".join([self.description, *locations, *links])
        ET.indent(self.svg, space="  ")
        return ET.tostring(self.svg, encoding="unicode") + "\n"
