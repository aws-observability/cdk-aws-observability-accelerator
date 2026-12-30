"""Exercise the actual Pages build from a project subpath using Chromium."""
import argparse
import json
import re
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from check_architecture_diagrams import check_diagrams
from check_site_links import validate_pages


@contextmanager
def serve_site(site):
    class QuietHandler(SimpleHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

    with TemporaryDirectory() as tmp:
        name = "cdk-aws-observability-accelerator"
        (Path(tmp) / name).symlink_to(site.resolve(), target_is_directory=True)
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=tmp)) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                yield f"http://127.0.0.1:{server.server_port}/{name}/"
            finally:
                server.shutdown()
                thread.join()


def check_headers_and_prompts(browser, site, url):
    # Reviewers may open a completely offline archive with JavaScript disabled.
    context = browser.new_context(java_script_enabled=False, viewport={"width": 320, "height": 844})
    context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page = context.new_page()
    catalog = json.loads((site / "patterns.json").read_text())["patterns"]
    stacks = {pattern["id"] for pattern in catalog}
    canonical = {pattern["guide"]: pattern["id"] for pattern in catalog}
    project = Path(__file__).resolve().parents[1]
    readme = (project / "README.md").read_text()
    for file in sorted(site.rglob("*.html")):
        route = file.relative_to(site).as_posix().removesuffix("index.html")
        # Size checks need the stylesheets even when JavaScript is disabled.
        page.goto(url + route)
        page.evaluate("document.fonts.ready")
        expect(page).to_have_title(re.compile("AWS Observability Accelerators"))
        brand = page.locator(".md-header__topic:first-child .md-ellipsis")
        expect(brand).to_have_text("AWS Observability Accelerators")
        assert brand.evaluate("el => el.scrollWidth <= el.clientWidth && el.clientHeight <= 48"), route
        tabs = page.get_by_role("navigation", name="Site sections")
        expect(tabs.get_by_role("link")).to_have_count(6)
        selected = tabs.locator("a[aria-current]")
        if route == "404.html":
            expect(selected).to_have_count(0)
        else:
            expect(selected).to_have_count(1)
            is_landing = selected.evaluate("a => a.href === location.href")
            expect(selected).to_have_attribute("aria-current", "page" if is_landing else "location")
        header = page.locator(".md-header__source .md-source")
        expect(header).to_be_visible()
        expect(header).to_have_attribute("href", "https://github.com/aws-observability/cdk-aws-observability-accelerator")
        expect(header.locator(".md-source__fact--version")).to_contain_text(re.compile(r"[0-9]"))
        for field in ("stars", "forks"):
            fact = header.locator(".md-source__fact--" + field)
            expect(fact).to_be_visible()
            expect(fact).to_contain_text(re.compile(r"\d|unavailable"))
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), route

        if route in ("", "404.html", "contributors/", "pattern-advisor/"):
            continue
        handoff = page.locator(".guide-handoff")
        handoff.locator("summary").click()
        prompt = handoff.locator("code")
        expect(prompt).to_be_visible()
        text = prompt.inner_text()
        source = "docs/" + (route + "index.md" if route == "patterns/" else route.rstrip("/") + ".md")
        assert "Read " + source + " in this checkout" in text and (project / source).is_file(), route
        if route.startswith("patterns/") and route != "patterns/":
            guide_source = (project / source).read_text()
            title = re.search(r"^# (.+)$", guide_source, re.MULTILINE)[1]
            expect(page.locator(".guide-cover h1")).to_contain_text(title)
            assert f"[{title}]({source})" in readme, source
            for old_anchor in re.findall(r'<a id="([^"]+)"></a>', guide_source):
                expect(page.locator("#" + old_anchor)).to_have_count(1)
            slug = route.rstrip("/").split("/")[-1]
            diagram = page.locator(f'.guide-body figure[data-topology="{slug}"]')
            expect(diagram).to_have_count(1)
            asset = diagram.locator(".map-zoom")
            expect(asset).to_have_attribute("href", re.compile(r"images/architecture/[^/]+\.svg$"))
            asset.locator("img").evaluate("img => img.decode()")
            inventory = page.locator("#deployment-inventory")
            inventory.locator(":scope > summary").click()
            types = inventory.get_by_text(re.compile(r"^CloudFormation resource types")).first
            types.click()
            expect(inventory.locator(".inventory-types").first).to_be_visible()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), route
            if slug == "single-new-eks-fargate-opensource-observability":
                expect(inventory).to_contain_text("Default namespace profile")
            if slug == "single-new-eks-cost-monitoring-ingress-observability":
                expect(inventory).to_contain_text("awscloudwatchlogs")
                related = page.locator(".extra-view")
                related.locator(":scope > summary").click()
                related.locator('figure[data-topology="kubecost-telemetry"] img').evaluate("img => img.decode()")
            match = re.search(r"get_pattern with the ID ([a-z0-9-]+)\.", text)
            assert match and match[1] in stacks, (route, text)
            if route in canonical:
                assert match[1] == canonical[route], route
            else:
                assert re.search(r"make pattern\s+" + re.escape(match[1]) + r"\s+(?:deploy|destroy|synth)\b", (project / source).read_text()), route
    page.goto(url + "patterns/")
    page.locator('.cluster-paths a[href="#workload-guides"]').click()
    workloads = page.locator("#workload-guides + p + ul a")
    extension_count = sum(
        "advisor_base:" in guide.read_text() for guide in (project / "docs/patterns").glob("*/*.md")
    )
    expect(workloads).to_have_count(extension_count)
    link = workloads.filter(has_text="JVM metrics with JMX")
    expect(link.locator("small")).to_have_text("Uses Prometheus and Grafana on EKS")
    link.click()
    expect(page.locator("h1")).to_contain_text("JVM metrics with JMX")
    expect(page.locator("#single-cluster-open-source-observability-java-monitoring")).to_have_count(1)
    context.close()


def check_landing(page, url, screenshots):
    sections = page.locator("#pattern-explorer > :is(section, nav)")
    prompt = page.get_by_label("What do you want to observe?")
    tabs = page.get_by_role("navigation", name="Site sections")
    if screenshots:
        screenshots.mkdir(parents=True, exist_ok=True)
    for width, height, palette in ((1440, 960, "light"), (1440, 960, "dark"), (390, 844, "light")):
        page.set_viewport_size({"width": width, "height": height})
        page.emulate_media(color_scheme=palette, reduced_motion="reduce")
        page.goto(url)
        page.evaluate("document.fonts.ready")
        expect(page.get_by_role("heading", level=1, name="AWS Observability Accelerators")).to_be_in_viewport()
        assert sections.evaluate_all("xs => xs.slice(0, 4).map(x => x.id)") == [
            "eks-observability-pattern-explorer", "pattern-finder", "agents", "start"
        ]
        primary = page.get_by_role("link", name="Find a pattern", exact=True)
        expect(primary).to_be_in_viewport()
        expect(prompt).not_to_be_in_viewport()
        page.locator(".study-plane").evaluate_all("imgs => Promise.all(imgs.map(img => img.decode()))")
        if screenshots:
            page.screenshot(path=screenshots / f"homepage-{width}-{palette}.png")
        primary.press("Enter")
        finder = page.locator("#pattern-finder")
        expect(finder).to_be_focused()
        assert finder.bounding_box()["y"] >= page.locator(".md-header").bounding_box()["height"] - 1
        page.keyboard.press("Tab")
        expect(prompt).to_be_focused()
        expect(prompt).to_be_in_viewport()
        page.get_by_role("link", name="Workload paths", exact=True).press("Enter")
        expect(page.locator("#start")).to_be_focused()
        expect(page.get_by_role("heading", name="Explore by workload")).to_be_in_viewport()

    # A clipped or overlaid tab can still pass a conventional visibility check.
    page.goto(url)
    for width in (320, 390, 768, 960, 1024, 1220, 1344, 1440, 1800):
        page.set_viewport_size({"width": width, "height": 960})
        masthead = page.locator(".md-header__inner").bounding_box()
        navigation = tabs.bounding_box()
        assert navigation["y"] >= masthead["y"] + masthead["height"] - 1, f"Tabs share the masthead row at {width}px"
        assert tabs.get_by_role("link").evaluate_all("""links => links.every(link => {
            const box = link.getBoundingClientRect();
            const center = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return link.contains(center) && box.left >= 0 && box.right <= innerWidth
                && link.scrollWidth <= link.clientWidth + 1 && box.height >= (innerWidth < 768 ? 44 : 24);
        })"""), f"Section tab clipped at {width}px"
        facts = page.locator(".md-header__source .md-source__fact:visible")
        assert facts.evaluate_all("""facts => facts.length === 3 && facts.every(fact => {
            const list = fact.parentElement.getBoundingClientRect();
            const link = fact.closest("a").getBoundingClientRect();
            return fact.scrollWidth <= fact.clientWidth + 1
                && fact.getBoundingClientRect().right <= Math.min(list.right, link.right) + 1;
        })"""), f"GitHub details clipped at {width}px"
    page.set_viewport_size({"width": 1440, "height": 960})
    for title, path in (("Explore", ""), ("Amazon EKS", "patterns/"), ("Managed AI", "managed-ai/"),
                        ("AIOps", "aiops/"), ("Signals", "metrics/"), ("Resources", "getting-started/")):
        tab = tabs.get_by_role("link", name=title, exact=True)
        tab.press("Enter")
        expect(page).to_have_url(url + path)
        expect(tab).to_have_attribute("aria-current", "page")

    page.goto(url)
    illustration = page.locator(".signal-study")
    for signal, guide, y in (("metrics", "metrics/", .33), ("logs", "logs/", .56), ("traces", "tracing/", .78)):
        link = illustration.get_by_role("link", name=signal.title(), exact=True)
        # The drawing and its printed label both link to the same signal guide.
        box = link.locator(".study-hit").bounding_box()
        page.mouse.move(box["x"] + box["width"] * .47, box["y"] + box["height"] * y)
        expect(illustration.locator(".caption-" + signal)).to_be_visible()
        expect(link).to_have_attribute("href", guide)
        page.mouse.move(0, 0)
        link.focus()
        page.keyboard.press("Shift+Tab")
        page.keyboard.press("Tab")
        expect(link).to_be_focused()
        expect(illustration.locator(".caption-" + signal)).to_be_visible()
        link.press("Enter")
        expect(page).to_have_url(url + guide)
        page.goto(url)
    expect(illustration.locator(".plane-metrics")).to_have_css("animation-name", "none")


def check(browser, url, screenshots):
    desktop = browser.new_context(viewport={"width": 1440, "height": 960})
    desktop.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    origin = urlsplit(url)
    desktop.grant_permissions(["clipboard-read", "clipboard-write"], origin=f"{origin.scheme}://{origin.netloc}")
    page = desktop.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    check_landing(page, url, screenshots)
    page.goto(url)
    prompt = page.get_by_label("What do you want to observe?")
    expect(prompt).to_be_visible()
    expect(page.locator(".pattern-card:visible")).to_have_count(6)
    expect(page.locator("#preview-image")).to_have_js_property("complete", True)
    if screenshots:
        page.get_by_role("link", name="Find a pattern", exact=True).click()
        prompt.fill("Show NVIDIA GPU utilization in Grafana")
        expect(page.locator("#result-count")).to_have_text("1 matching pattern")
        prompt.blur()
        page.screenshot(path=screenshots / "desktop.png")

    prompt.fill("I already have an EKS cluster and want CloudWatch")
    expect(page.locator("#preview-name")).to_contain_text("CloudWatch")
    expect(page.locator("#result-count")).to_have_text("1 matching pattern")
    prompt.press("Enter")
    card = page.locator(".pattern-card:visible")
    expect(card).to_have_attribute("data-id", "existing-eks-awsnative-observability")
    card.get_by_text("View plan").click()
    expect(page.get_by_role("dialog", name="Add CloudWatch to EKS")).to_be_visible()
    expected_command = "make pattern existing-eks-awsnative-observability synth"
    expect(page.locator("#plan-commands")).to_contain_text(expected_command)
    page.get_by_role("button", name="Copy synthesize command").click()
    assert page.evaluate("navigator.clipboard.readText()") == expected_command
    page.get_by_role("button", name="See dashboard").click()
    expect(page.locator("#lightbox-title")).to_contain_text("CloudWatch")
    page.keyboard.press("Escape")
    expect(page.get_by_role("button", name="See dashboard")).to_be_focused()
    agent_url = page.locator("#plan-assistant").get_attribute("href")
    assert "existing-eks-awsnative-observability/#assistant-workflow" in agent_url, agent_url
    guide_url = page.locator("#plan-validation").get_attribute("href")
    if screenshots:
        page.screenshot(path=screenshots / "pattern-plan.png")
    page.keyboard.press("Escape")
    expect(card.get_by_text("View plan")).to_be_focused()

    for request, stack, feature in (
        ("trace my AI agents on EKS", "single-new-eks-agentic-observability", "AI agent traces in Langfuse"),
        ("pod-to-pod network traffic", "single-new-eks-awsnative-observability", "Pod-to-pod flows with Network Flow Monitor"),
    ):
        prompt.fill(request)
        expect(page.locator("#result-count")).to_have_text("1 matching pattern")
        expect(page.locator(".pattern-card:visible")).to_have_attribute("data-id", stack)
        expect(page.locator("#preview-feature")).to_be_visible()
        expect(page.locator("#preview-feature-link")).to_contain_text(feature)
    page.get_by_role("button", name="AI agents").click()
    expect(page.locator("#preview-name")).to_contain_text("Langfuse")
    page.get_by_role("button", name="GPU monitoring").click()
    expect(page.locator("#preview-feature")).to_be_hidden()
    expect(page.locator("#preview-name")).to_contain_text("NVIDIA")
    expect(page.locator("#preview-assistant")).to_have_attribute("href", re.compile("single-new-eks-gpu-opensource-observability/#assistant-workflow$"))
    page.get_by_role("button", name="Expand dashboard preview").click()
    expect(page.locator("#full-image")).to_be_visible()
    page.keyboard.press("Escape")
    prompt.fill("I need EKS monitoring")
    expect(page.locator("#clarification")).to_contain_text("new cluster or using an existing")
    page.locator("#clarify-options").get_by_role("button", name="Existing", exact=True).click()
    expect(page.locator(".pattern-card:visible")).to_have_count(3)
    page.get_by_label("Telemetry", exact=True).select_option("CloudWatch")
    expect(page.locator(".pattern-card:visible")).to_have_count(1)
    page.get_by_role("button", name="Clear filters").click()
    for request, route in (("Monitor a Bedrock model", "managed-ai/#amazon-bedrock-model-invocations"),
                           ("Trace my agent on AgentCore", "agentcore/"), ("Investigate with AWS Ops Agent", "aiops/"),
                           ("vLLM time to first token", "self-managed-ai/#training-serving-and-agents-on-the-roadmap")):
        prompt.fill(request)
        expect(page.locator("#roadmap-guide")).to_have_attribute("href", url + route)
        expect(page.locator("#preview-name")).to_have_text("Planned accelerator")
        expect(page.locator("#preview-command")).to_be_hidden()
        expect(page.locator(".pattern-card:visible")).to_have_count(0)
        prompt.press("Enter")
        expect(page.locator("#roadmap-result a")).to_have_attribute("href", url + route)
        expect(page.locator("#roadmap-guide")).to_be_focused()
        page.locator("#roadmap-guide").click()
        expect(page).to_have_url(url + route)
        page.goto(url)
    prompt.fill("Datadog with CloudWatch")
    expect(page.locator("#preview-empty")).to_be_visible()
    expect(page.locator("#preview-command")).to_be_hidden()
    expect(page.locator("#preview-map")).to_be_hidden()
    expect(page.locator(".pattern-card:visible")).to_have_count(0)
    page.get_by_role("button", name="Clear filters").click()
    page.get_by_role("button", name="Show all 17 patterns").click()
    expect(page.locator(".pattern-card:visible")).to_have_count(17)
    for pattern in json.loads(page.locator("#pattern-data").text_content()):
        prompt.fill(pattern["id"])
        expect(page.locator(".pattern-card:visible")).to_have_count(1)
        expect(page.locator(".pattern-card:visible")).to_have_attribute("data-id", pattern["id"])
        plan = "make pattern " + pattern["id"] + " synth" + (" " + pattern["stack"] if pattern.get("stack") else "")
        expect(page.locator("#preview-synth")).to_have_text(plan)
        architecture = page.get_by_role("link", name="Architecture", exact=True)
        expect(architecture).to_have_attribute("href", url + pattern["guide"] + "#architecture")
        architecture.click()
        modal = page.locator("#map-dialog")
        figure = modal.get_by_role("figure")
        expect(figure).to_be_visible()
        expect(modal.locator("#map-dialog-guide")).to_have_attribute("href", url + pattern["guide"] + "#architecture")
        artwork = figure.locator("img")
        artwork.evaluate("img => img.decode()")
        assert artwork.evaluate("img => img.naturalWidth > 0"), pattern["id"]
        if screenshots and pattern["id"] == "single-new-eks-automode-opensource-observability":
            page.screenshot(path=screenshots / "matched-architecture.png")
        page.keyboard.press("Escape")
        expect(architecture).to_be_focused()
        if preview := pattern.get("preview"):
            expect(page.locator("#preview-name")).to_have_text(preview["title"])
            page.locator("#preview-image").evaluate("img => img.decode()")
        else:
            expect(page.locator("#preview-empty")).to_be_visible()
    page.get_by_role("navigation", name="Site sections").get_by_role("link", name="Amazon EKS").click()
    expect(page).to_have_url(url + "patterns/")
    page.locator(".guide-body").get_by_role("link", name="self-managed AI on EKS").click()
    expect(page).to_have_url(url + "self-managed-ai/")
    page.locator(".guide-body").get_by_role("link", name="All Amazon EKS patterns").click()
    expect(page).to_have_url(url + "patterns/")
    expect(page.locator("article table tbody a")).to_have_count(17)
    for kind, count in (("existing", 3), ("new", 14)):
        shortcut = page.locator(f".cluster-paths a[href='#{kind}-clusters']")
        expect(shortcut).to_contain_text(f"{count} CDK patterns")
        shortcut.click()
        expect(page.locator(f"#{kind}-clusters")).to_be_in_viewport()
    page.locator('.cluster-paths a[href="#workload-guides"]').click()
    expect(page.locator("#workload-guides")).to_be_in_viewport()
    if screenshots:
        page.screenshot(path=screenshots / "workload-guide-directory.png")
    page.goto(guide_url)
    expect(page.locator("#verify-the-resources")).to_be_visible()
    page.goto(url + "#repo-setup")
    expect(page).to_have_url(url + "getting-started/#repo-setup")
    expect(page.locator("#repo-setup")).to_be_visible()

    page.goto(agent_url)
    panel = page.locator(".guide-handoff[open]")
    panel.get_by_role("button", name="Copy to clipboard").click()
    copied = page.evaluate("navigator.clipboard.readText()")
    assert copied == panel.locator("code").inner_text() and "existing-eks-awsnative-observability" in copied
    if screenshots:
        page.screenshot(path=screenshots / "assistant-handoff.png")

    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(url)
    prompt.fill("A new Auto Mode cluster with Grafana")
    expect(page.locator("#result-count")).to_have_text("1 matching pattern")
    expect(page.locator("#preview-image")).to_have_js_property("complete", True)
    if screenshots:
        page.screenshot(path=screenshots / "mobile.png", full_page=True)
    for width in (320, 390, 768, 1024, 1440):
        page.set_viewport_size({"width": width, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"overflow at {width}px"
    page.set_viewport_size({"width": 390, "height": 844})
    page.locator(".md-header label[for='__drawer']").click()
    drawer = page.locator(".md-sidebar--primary")
    drawer.locator("label.md-nav__link").filter(has_text="Resources").click()
    drawer.get_by_role("link", name="AI assistants", exact=True).click()
    expect(page).to_have_url(url + "pattern-advisor/")
    assert not errors, errors
    desktop.close()

    offline = browser.new_context(java_script_enabled=False)
    offline.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page = offline.new_page()
    page.goto(url)
    docs = Path(__file__).resolve().parents[1] / "docs"
    deployable = len(json.loads((docs / "patterns.json").read_text())["patterns"])
    workload = len(list((docs / "patterns").glob("*/*.md"))) - deployable
    expect(page.locator(".pattern-card:visible")).to_have_count(deployable)
    expect(page.get_by_text(f"Browse the {deployable} deployable EKS patterns")).to_be_visible()
    expect(page.locator(".catalog-counts")).to_have_text(
        f"{deployable} patterns each deploy a stack. "
        f"{workload} workload guides add a signal or feature to one of them."
    )
    expect(page.locator(".md-copyright")).to_contain_text(
        re.compile(r"Built from commit [0-9a-f]{7}( with local changes)? on \d{4}-\d{2}-\d{2}\.")
    )
    expect(page.locator(".signal-request")).to_contain_text("Illustrative values")
    for description in page.locator(".signal-description").all():
        expect(description).to_contain_text("Illustrative example.")
    direct_map = page.locator("#preview-map")
    expect(direct_map).to_have_attribute("href", re.compile(r"patterns/.+/#architecture$"))
    page.get_by_role("link", name="Find a pattern", exact=True).press("Enter")
    expect(page.locator("#pattern-finder")).to_be_focused()
    expect(page.locator("#static-browse")).to_be_in_viewport()
    launch = page.get_by_role("navigation", name="Explore by workload")
    for name, path in (("Self-managed AI", "self-managed-ai/"), ("Managed AI", "managed-ai/"),
                       ("AIOps investigations", "aiops/"), ("Browse application patterns on EKS", "patterns/"),
                       ("Explore metrics, logs and traces", "#signals"), ("Connect an AI assistant", "pattern-advisor/"),
                       ("Set up AWS CDK", "getting-started/")):
        link = launch.get_by_role("link", name=re.compile(name))
        expect(link).to_be_visible()
        assert link.evaluate("a => a.href") == url + path
    native = page.locator(".map-example-native")
    opened = page.locator(".map-example-open")
    expect(native).to_be_visible()
    expect(opened).to_be_hidden()
    page.locator("label[for='map-choice-open']").click()
    expect(native).to_be_hidden()
    expect(opened).to_be_visible()
    page.locator("#map-choice-open").press("ArrowRight")
    expect(native).to_be_visible()
    expect(opened).to_be_visible()
    if screenshots:
        page.set_viewport_size({"width": 1440, "height": 960})
        page.locator("#architecture").scroll_into_view_if_needed()
        for drawing in page.locator(".map-comparison img").all():
            drawing.evaluate("img => img.decode()")
        page.screenshot(path=screenshots / "architecture-comparison.png")
    expect(page.locator(".signal-lane")).to_have_count(3)
    expect(page.get_by_role("button", name="Pause animation")).to_have_count(0)
    expect(page.get_by_role("button", name="Pause trace animation")).to_have_count(0)
    expect(page.locator("#agents .span-row")).to_have_count(8)
    expect(page.locator("#agents .session-card")).to_have_count(2)
    expect(page.locator("#agents [role=tablist]")).to_be_hidden()
    page.locator(".log-lane").click()
    expect(page.locator(".signal-figure a")).to_have_attribute("href", re.compile(r"mixed-log-results\.png$"))
    offline.close()


def check_guides(browser, url, screenshots):
    context = browser.new_context(viewport={"width": 1440, "height": 960}, color_scheme="dark", reduced_motion="reduce")
    context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    external_requests = []
    local_host = urlsplit(url).netloc

    def record_external(request):
        target = urlsplit(request.url)
        if target.scheme in ("http", "https") and target.netloc != local_host:
            external_requests.append(request.url)

    context.on("request", record_external)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url + "#signals")
    body = page.locator("body")
    expect(body).to_have_attribute("data-md-color-scheme", "slate")
    expect(page.get_by_role("button", name="Play animation")).to_be_visible()
    marker = page.locator(".request-rail b")
    expect(marker).to_have_css("animation-play-state", "paused")
    page.emulate_media(reduced_motion="no-preference", color_scheme="light")
    expect(body).to_have_attribute("data-md-color-scheme", "default")
    expect(marker).to_have_css("animation-play-state", "running")
    page.get_by_role("button", name="Pause animation").click()
    expect(marker).to_have_css("animation-play-state", "paused")
    page.get_by_role("button", name="Play animation").press("Enter")
    expect(marker).to_have_css("animation-play-state", "running")
    agents = page.locator("#agents")
    agents.scroll_into_view_if_needed()
    trace_bar = agents.locator(".span-bar i").first
    expect(trace_bar).to_have_css("animation-play-state", "running")
    agents.get_by_role("button", name="Pause trace animation").click()
    expect(trace_bar).to_have_css("animation-play-state", "paused")
    agents.get_by_role("button", name="Play trace animation").press("Enter")
    expect(trace_bar).to_have_css("animation-play-state", "running")
    agents.locator(".agentic-shot img").evaluate("img => img.decode()")
    langfuse = agents.get_by_role("tab", name=re.compile("Without Omni"))
    omni = agents.get_by_role("tab", name=re.compile("With CloudWatch Omni"))
    expect(langfuse).to_have_attribute("aria-selected", "true")
    expect(agents.get_by_role("link", name=re.compile("Trace agents with Langfuse"))).to_have_attribute("href", re.compile(r"single-new-eks-agentic-observability/$"))
    expect(agents.locator("#agentic-panel-omni")).to_be_hidden()
    langfuse.focus()
    page.keyboard.press("ArrowRight")
    expect(omni).to_be_focused()
    expect(omni).to_have_attribute("aria-selected", "true")
    expect(agents.locator("#agentic-panel-langfuse")).to_be_hidden()
    expect(agents.locator(".session-card")).to_have_count(2)
    expect(agents.get_by_role("link", name=re.compile("Follow agent sessions"))).to_have_attribute("href", re.compile(r"single-new-eks-agentic-omni-sessions/$"))
    if screenshots:
        page.screenshot(path=screenshots / "agentic-showcase.png")
    page.keyboard.press("Home")
    expect(langfuse).to_have_attribute("aria-selected", "true")
    page.locator("#signals").scroll_into_view_if_needed()
    page.evaluate("document.fonts.ready")
    assert page.evaluate("Array.from(document.fonts).some(f => f.family.includes('DM Sans') && f.status === 'loaded')")
    assert page.evaluate("Array.from(document.fonts).some(f => f.family.includes('IBM Plex Mono') && f.status === 'loaded')")
    if screenshots:
        page.screenshot(path=screenshots / "signal-journey.png")

    hero = page.get_by_role("navigation", name="Assistant shortcuts")
    for name in ("Claude Code", "Codex", "Kiro", "Kiro Crew"):
        icon = hero.get_by_role("link", name=name, exact=True)
        expect(icon).to_have_attribute("title", name)
        icon.locator("img").evaluate("image => image.decode()")

    handoff_url = page.locator("#preview-assistant").get_attribute("href")
    page.locator("#preview-assistant").click()
    expect(page).to_have_url(handoff_url)
    expect(page.locator(".guide-handoff[open] code")).to_be_visible()
    page.goto(url + "#signals")

    # Check a real keyboard focus ring and the browser's text selection paint.
    focus = page.get_by_role("button", name="GPU monitoring")
    focus.focus()
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Tab")
    expect(focus).to_be_focused()
    ring = focus.evaluate("el => getComputedStyle(el).outlineColor")
    selection = page.locator("h1").evaluate("el => getComputedStyle(el, '::selection').backgroundColor")
    for color in (ring, selection):
        channels = re.fullmatch(r"rgb\((\d+), (\d+), (\d+)\)", color)
        assert channels, color
        red, green, blue = map(int, channels.groups())
        assert green > red and green > blue, color

    # Native Material stores an explicit choice and resubscribes to OS updates in System mode.
    page.locator("label[title='Following system theme. Switch to light']").click()
    page.emulate_media(color_scheme="dark")
    expect(body).to_have_attribute("data-md-color-scheme", "default")
    page.locator(".metric-lane").click()
    expect(page).to_have_url(url + "metrics/")
    expect(body).to_have_attribute("data-md-color-scheme", "default")
    expect(page.get_by_role("heading", name="Explore metrics", exact=False).first).to_be_visible()
    page.locator("label[title='Light theme. Switch to dark']").click()
    page.reload()
    expect(body).to_have_attribute("data-md-color-scheme", "slate")
    page.emulate_media(color_scheme="light")
    expect(body).to_have_attribute("data-md-color-scheme", "slate")

    switcher = page.get_by_role("navigation", name="Switch signal")
    for label, route in (("Logs", "logs/"), ("Traces", "tracing/"), ("Metrics", "metrics/")):
        switcher.get_by_role("link", name=label, exact=True).click()
        expect(page).to_have_url(url + route)
        expect(switcher.get_by_role("link", name=label)).to_have_attribute("aria-current", "page")
        figure = page.locator(".signal-figure a")
        figure.press("Enter")
        viewer = page.get_by_role("dialog", name=figure.locator("img").get_attribute("alt"))
        expect(viewer).to_be_visible()
        viewer.locator("img").evaluate("image => image.decode()")
        page.keyboard.press("Escape")
        expect(figure).to_be_focused()
    if screenshots:
        page.screenshot(path=screenshots / "metrics-dark.png")
    page.locator("label[title='Dark theme. Follow system']").click()
    expect(body).to_have_attribute("data-md-color-scheme", "default")

    pattern = "patterns/single-new-eks-observability-accelerators/single-new-eks-automode-opensource-observability/"
    page.goto(url + pattern)
    expect(page.locator(".guide-facts")).to_contain_text("Auto Mode")
    for shortcut in page.locator(".guide-steps a").all():
        expect(page.locator(shortcut.get_attribute("href"))).to_be_attached()
    diagram = page.get_by_role("figure", name="Observability on EKS Auto Mode")
    expect(diagram).to_be_visible()
    diagram.locator("summary").click()
    expect(diagram.locator(".map-text")).to_contain_text("ADOT for AMP → remote write → Managed Prometheus")
    expect(diagram.locator(".map-text")).to_contain_text("Amazon Managed Grafana → query workspace → Managed Prometheus")
    diagram.locator("summary").click()
    expanded = diagram.get_by_role("link", name="Expand Observability on EKS Auto Mode")
    expanded.click()
    viewer = page.locator("#topology-viewer")
    expect(viewer).to_be_visible()
    fit = viewer.locator("img").bounding_box()["width"]
    viewer.get_by_role("button", name="Zoom in").click()
    assert viewer.locator("img").bounding_box()["width"] > fit
    viewer.get_by_role("button", name="Fit", exact=True).click()
    expect(viewer.locator("output")).to_have_text("100%")
    page.keyboard.press("Escape")
    expect(expanded).to_be_focused()
    if screenshots:
        diagram.scroll_into_view_if_needed()
        page.screenshot(path=screenshots / "pattern-guide-light.png")

    inventory = page.locator("#deployment-inventory")
    inventory.locator(":scope > summary").click()
    expect(inventory.get_by_text("otel-collector-amp", exact=True)).to_be_visible()
    scrape = inventory.get_by_text(re.compile(r"^Prometheus scrape jobs")).first
    scrape.click()
    expect(inventory.get_by_text("kubernetes-apiservers", exact=True).first).to_be_visible()
    scrape.click()
    if screenshots:
        inventory.scroll_into_view_if_needed()
        page.screenshot(path=screenshots / "deployment-inventory.png")
    extra = page.locator(".extra-view")
    extra.locator(":scope > summary").click()
    extra.locator(".map-zoom").click()
    expect(page.get_by_role("dialog", name="How dashboards reach Grafana")).to_be_visible()
    page.keyboard.press("Escape")
    expect(extra.locator(".map-zoom")).to_be_focused()

    page.goto(url + "patterns/multi-new-eks-observability-accelerators/multi-acc-new-eks-mixed-observability/")
    topology = page.get_by_role("figure", name="Multi-account EKS observability")
    topology.locator("summary").click()
    expect(topology.locator(".map-text")).to_contain_text("Amazon Managed Grafana → assume role → AMP data source role")
    topology.locator("summary").click()
    animation = page.get_by_role("link", name="Play animation: Running the multi-account example in Runme")
    with page.expect_request(re.compile(r"runme-v2\.gif$")):
        animation.click()
    expect(page.get_by_role("dialog", name="Running the multi-account example in Runme")).to_be_visible()
    page.keyboard.press("Escape")
    expect(animation).to_be_focused()

    page.set_viewport_size({"width": 390, "height": 844})
    for label, anchor in (("Claude Code", "claude-code"), ("Codex", "codex"), ("Kiro", "kiro"), ("Kiro Crew", "kiro-crew")):
        page.goto(url)
        page.get_by_role("navigation", name="Assistant setup").get_by_role("link", name=label, exact=True).click()
        expect(page).to_have_url(url + "pattern-advisor/#" + anchor)
        expect(page.locator("#" + anchor)).to_be_in_viewport()
    outline = page.locator(".page-outline")
    outline.locator("summary").click()
    outline.get_by_role("link", name="Install the pattern advisor").click()
    expect(page.locator("#install-the-pattern-advisor")).to_be_in_viewport()
    if screenshots:
        outline.scroll_into_view_if_needed()
        page.screenshot(path=screenshots / "article-navigation-mobile.png")
    page.evaluate("document.fonts.ready")
    assert page.locator("h1").first.evaluate('h => getComputedStyle(h).fontFamily.includes("Bricolage Grotesque")')
    assert page.evaluate("""() => [...document.fonts].some(f => f.family.includes('Bricolage Grotesque') && f.status === 'loaded')""")
    advisor = page.locator(".guide-body")
    for command in ("git clone https://github.com/aws-observability/cdk-aws-observability-accelerator.git",
                    "cd cdk-aws-observability-accelerator", "npm ci --prefix tools/pattern-advisor", "npm test --prefix tools/pattern-advisor"):
        expect(advisor).to_contain_text(command)
    shortcuts = page.get_by_role("navigation", name="Assistant instructions")
    shortcuts.get_by_role("link", name="Kiro Crew").click()
    expect(page.locator("#kiro-crew")).to_be_in_viewport()
    page.locator("#kiro-crew + p").get_by_role("link", name="clone and npm commands").click()
    expect(page.locator("#install-the-pattern-advisor")).to_be_in_viewport()
    if screenshots:
        page.screenshot(path=screenshots / "advisor-install-mobile.png")

    page.set_viewport_size({"width": 1440, "height": 960})
    page.goto(url + "getting-started/")
    page.get_by_role("navigation", name="Breadcrumb").get_by_role("link", name="Home").click()
    expect(page).to_have_url(url)
    search = page.locator("input[data-md-component=search-query]")
    search.click()
    search.press_sequentially("CloudWatch")
    expect(page.locator(".md-search-result__link").first).to_be_visible()
    # A paste from the context menu emits input without a keyup, even after the search worker is ready.
    search.evaluate("""el => {
        el.value = "Install the pattern advisor";
        el.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertFromPaste"}));
    }""")
    result = page.locator(".md-search-result__link").filter(has_text="Install the pattern advisor").first
    expect(result).to_be_visible()
    result.click()
    expect(page).to_have_url(re.compile(r"/pattern-advisor/(?:\?[^#]*)?(?:#.*)?$"))
    assert not errors, errors
    assert not external_requests, external_requests
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("site", type=Path)
    parser.add_argument("--screenshots", type=Path)
    parser.add_argument("--browser-executable")
    args = parser.parse_args()
    with serve_site(args.site) as url, sync_playwright() as playwright:
        validate_pages(args.site, url)
        browser = playwright.chromium.launch(executable_path=args.browser_executable)
        try:
            check_diagrams(browser, args.site, url)
            check_headers_and_prompts(browser, args.site, url)
            check(browser, url, args.screenshots)
            check_guides(browser, url, args.screenshots)
            print("Pattern journeys, all three themes, signal guides, motion controls, figures and assistant handoffs passed.")
        finally:
            browser.close()
