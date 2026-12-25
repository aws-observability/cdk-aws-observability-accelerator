// The span tree animates only while visible and never against a reduced-motion preference.
const section = document.querySelector("#agents");
const control = document.querySelector("#agentic-motion");
const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
let playing = !preference.matches;
let visible = false;

function renderMotion() {
  section.classList.toggle("motion-enabled", playing && visible && !document.hidden);
  control.textContent = playing ? "Pause trace animation" : "Play trace animation";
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
