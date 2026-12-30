const section = document.querySelector("#signals");
const control = document.querySelector("#signal-motion");
const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
let playing = !preference.matches;
let visible = false;

function renderMotion() {
  section.classList.toggle("motion-enabled", playing && visible && !document.hidden);
  control.textContent = playing ? "Pause animation" : "Play animation";
}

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
