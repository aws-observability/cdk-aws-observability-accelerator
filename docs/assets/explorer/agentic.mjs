// The flows animate only while visible and never against a reduced-motion preference.
const section = document.querySelector("#agents");
const control = document.querySelector("#agentic-motion");
const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
let playing = !preference.matches;
let visible = false;

function renderMotion() {
  section.classList.toggle("motion-enabled", playing && visible && !document.hidden);
  control.textContent = playing ? "Pause trace animation" : "Play trace animation";
}

// Without JavaScript both paths stay visible; with it, a tab list switches between them.
const tablist = section?.querySelector("[role=tablist]");
const tabs = tablist ? [...tablist.querySelectorAll("[role=tab]")] : [];

function select(tab, focus) {
  for (const item of tabs) {
    const selected = item === tab;
    item.setAttribute("aria-selected", String(selected));
    item.tabIndex = selected ? 0 : -1;
    document.getElementById(item.getAttribute("aria-controls")).hidden = !selected;
  }
  if (focus) tab.focus();
}

if (section && control) {
  control.hidden = false;
  control.addEventListener("click", () => {
    playing = !playing;
    renderMotion();
  });
  preference.addEventListener("change", () => {
    playing = !preference.matches;
    renderMotion();
  });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    renderMotion();
  }).observe(section);
  document.addEventListener("visibilitychange", renderMotion);
  renderMotion();
}

if (tabs.length) {
  tablist.hidden = false;
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => select(tab, false));
    tab.addEventListener("keydown", event => {
      const next = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(tabs[(next + tabs.length) % tabs.length], true);
    });
  });
  select(location.hash === "#agents-omni" ? tabs[1] : tabs[0], false);
}
