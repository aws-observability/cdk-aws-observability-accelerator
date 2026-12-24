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


def check(browser, url, screenshots):
    desktop = browser.new_context(viewport={"width": 1440, "height": 960})
    desktop.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    origin = urlsplit(url)
    desktop.grant_permissions(["clipboard-read", "clipboard-write"], origin=f"{origin.scheme}://{origin.netloc}")
    page = desktop.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    prompt = page.get_by_label("Describe your setup")
    expect(prompt).to_be_visible()
    expect(page.locator(".pattern-card:visible")).to_have_count(6)
    expect(page.locator("#preview-image")).to_have_js_property("complete", True)
    if screenshots:
        screenshots.mkdir(parents=True, exist_ok=True)
        prompt.fill("A new Auto Mode cluster with AMP and Grafana")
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
    expect(page.get_by_role("dialog", name="CloudWatch on your cluster")).to_be_visible()
    expected_command = "make pattern existing-eks-awsnative-observability synth"
    expect(page.locator("#plan-commands")).to_contain_text(expected_command)
    page.get_by_role("button", name="Copy synthesize command").click()
    assert page.evaluate("navigator.clipboard.readText()") == expected_command
    page.get_by_role("button", name="See dashboard").click()
    expect(page.locator("#lightbox-title")).to_contain_text("CloudWatch")
    page.keyboard.press("Escape")
    expect(page.get_by_role("button", name="See dashboard")).to_be_focused()
    guide_url = page.locator("#plan-validation").get_attribute("href")
    if screenshots:
        page.screenshot(path=screenshots / "pattern-plan.png")
    page.keyboard.press("Escape")
    expect(card.get_by_text("View plan")).to_be_focused()

    page.get_by_role("button", name="GPU monitoring").click()
    expect(page.locator("#preview-name")).to_contain_text("NVIDIA")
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
    prompt.fill("Trainium with CloudWatch")
    expect(page.locator("#preview-empty")).to_be_visible()
    expect(page.locator(".pattern-card:visible")).to_have_count(0)
    page.get_by_role("button", name="Clear filters").click()
    page.get_by_role("button", name="Show all 16 patterns").click()
    expect(page.locator(".pattern-card:visible")).to_have_count(16)
    for pattern in json.loads(page.locator("#pattern-data").text_content()):
        prompt.fill(pattern["id"])
        expect(page.locator(".pattern-card:visible")).to_have_count(1)
        expect(page.locator(".pattern-card:visible")).to_have_attribute("data-id", pattern["id"])
        if preview := pattern.get("preview"):
            expect(page.locator("#preview-name")).to_have_text(preview["title"])
            page.locator("#preview-image").evaluate("img => img.decode()")
        else:
            expect(page.locator("#preview-empty")).to_be_visible()
    page.locator(".md-tabs").get_by_role("link", name="Pattern guides").click()
    expect(page).to_have_url(url + "patterns/")
    expect(page.locator("article table tbody a")).to_have_count(16)
    page.goto(guide_url)
    expect(page.locator("#verify-the-resources")).to_be_visible()
    page.goto(url + "#repo-setup")
    expect(page).to_have_url(url + "getting-started/#repo-setup")
    expect(page.locator("#repo-setup")).to_be_visible()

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
    expect(page.locator(".md-sidebar--primary").get_by_text("Use with an agent", exact=True).first).to_be_visible()
    page.locator(".md-sidebar--primary").get_by_text("Use with an agent", exact=True).first.click()
    expect(page).to_have_url(url + "pattern-advisor/")
    assert not errors, errors
    desktop.close()

    offline = browser.new_context(java_script_enabled=False)
    offline.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page = offline.new_page()
    page.goto(url)
    expect(page.locator(".pattern-card:visible")).to_have_count(16)
    expect(page.get_by_text("Browse the 16 patterns")).to_be_visible()
    expect(page.locator(".signal-lane")).to_have_count(3)
    expect(page.get_by_role("button", name="Pause animation")).to_have_count(0)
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
    image_link = page.get_by_role("link", name="Enlarge: Architecture", exact=True).first
    image_link.click()
    expect(page.get_by_role("dialog", name="Architecture", exact=True).get_by_role("link", name="Open original image")).to_have_attribute("href", re.compile(r"CDK_Architecture_diagram\.png$"))
    page.get_by_role("button", name="Close figure").click()
    expect(image_link).to_be_focused()
    if screenshots:
        page.screenshot(path=screenshots / "pattern-guide-light.png")

    gifs = []
    page.on("request", lambda request: gifs.append(request.url) if request.url.endswith(".gif") else None)
    page.goto(url + "patterns/multi-new-eks-observability-accelerators/multi-acc-new-eks-mixed-observability/")
    animation = page.get_by_role("link", name="Play animation: Multi-account EKS observability architecture")
    expect(animation).to_be_visible()
    assert not gifs, gifs
    with page.expect_request(re.compile(r"architecture-dark-v2\.gif$")):
        animation.click()
    expect(page.get_by_role("dialog", name="Multi-account EKS observability architecture")).to_be_visible()
    page.keyboard.press("Escape")

    page.set_viewport_size({"width": 390, "height": 844})
    for label, anchor in (("Claude Code", "claude-code"), ("Codex", "codex"), ("Kiro", "kiro"), ("Kiro Crew", "kiro-crew")):
        page.goto(url)
        page.get_by_role("navigation", name="Assistant setup").get_by_role("link", name=label, exact=True).click()
        expect(page).to_have_url(url + "pattern-advisor/#" + anchor)
        expect(page.locator("#" + anchor)).to_be_in_viewport()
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
    page.locator(".guide-body").get_by_role("link", name="Find your EKS observability pattern").click()
    expect(page).to_have_url(url)
    search = page.locator("input[data-md-component=search-query]")
    search.click()
    search.fill("Install the pattern advisor")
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
            check(browser, url, args.screenshots)
            check_guides(browser, url, args.screenshots)
            print("Pattern journeys, all three themes, signal guides, motion controls, figures and assistant handoffs passed.")
        finally:
            browser.close()
