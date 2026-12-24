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
    # The public site's analytics client is outside this local test.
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("site", type=Path)
    parser.add_argument("--screenshots", type=Path)
    parser.add_argument("--browser-executable")
    args = parser.parse_args()
    with serve_site(args.site) as url, sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.browser_executable)
        try:
            check(browser, url, args.screenshots)
            print("Desktop, mobile navigation, live previews, pattern plans, and the JavaScript-free catalog passed.")
        finally:
            browser.close()
