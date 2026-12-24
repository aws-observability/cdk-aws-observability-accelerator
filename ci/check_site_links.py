"""Check rendered navigation, anchors and assets in the standalone website."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit


class PageReferences(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.ids = set()
        self.links = set()
        self.assets = set()
        self.canonical = None
        self.feed(path.read_text(encoding="utf-8"))

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if anchor := attributes.get("id"):
            self.ids.add(anchor)
        href = attributes.get("href")
        relations = attributes.get("rel", "").split()
        if tag == "a" and href:
            self.links.add(href)
        elif tag == "link" and href:
            if "canonical" in relations:
                self.canonical = href
            elif {"icon", "stylesheet", "preload", "modulepreload"}.intersection(relations):
                self.assets.add(href)
        if tag in ("img", "script", "source", "video") and (src := attributes.get("src")):
            self.assets.add(src)


def validate_pages(site: Path, base_url: str):
    pages = {file: PageReferences(file) for file in site.rglob("*.html")}
    published = pages[site / "index.html"].canonical
    local_host = urlsplit(base_url).netloc
    problems = []
    for file, page in pages.items():
        name = file.relative_to(site).as_posix()
        location = urljoin(base_url, name)
        for ref in page.links | page.assets:
            if urlsplit(ref).scheme == "data":
                continue
            target = urljoin(location, ref)
            if not target.startswith(base_url):
                if ref in page.assets or urlsplit(target).netloc == local_host or (published and target.startswith(published)):
                    problems.append(f"{name}: {ref} leaves the preview")
                continue
            resource = urlsplit(target[len(base_url):])
            destination = site / unquote(resource.path)
            if destination.is_dir():
                destination /= "index.html"
            if not destination.is_file():
                problems.append(f"{name}: missing {ref}")
            elif resource.fragment and destination in pages and unquote(resource.fragment) not in pages[destination].ids:
                problems.append(f"{name}: missing anchor in {ref}")

    if problems:
        raise ValueError("\n".join(problems))
    print(f"Checked links, anchors and local assets in {len(pages)} HTML pages.")
