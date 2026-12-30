const viewer = document.getElementById("topology-viewer");
const canvas = viewer.querySelector(".topology-canvas");
const picture = document.getElementById("topology-image");
const sizes = [1, 1.5, 2, 3, 4];
let step = 0;
let opener;

function resize() {
  const height = innerHeight * 0.72 - 4;
  const fit = Math.min(canvas.clientWidth, height * Number(picture.getAttribute("width")) / Number(picture.getAttribute("height")));
  picture.style.width = Math.max(1, Math.floor(fit * sizes[step])) + "px";
  document.getElementById("topology-scale").textContent = Math.round(sizes[step] * 100) + "%";
  viewer.querySelector('[data-zoom="out"]').disabled = step === 0;
  viewer.querySelector('[data-zoom="in"]').disabled = step === sizes.length - 1;
}

document.addEventListener("click", event => {
  const link = event.target.closest("a.map-zoom");
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  opener = link;
  const image = link.querySelector("img");
  picture.width = Number(image.getAttribute("width"));
  picture.height = Number(image.getAttribute("height"));
  picture.src = link.href;
  picture.alt = image.alt;
  document.getElementById("topology-title").textContent = link.closest("figure").getAttribute("aria-label");
  document.getElementById("topology-original").href = link.href;
  step = 0;
  viewer.showModal();
  resize();
  canvas.scrollTo(0, 0);
});

viewer.addEventListener("click", event => {
  const action = event.target.closest("button")?.dataset.zoom;
  if (action === "close" || event.target === viewer) {
    viewer.close();
  } else if (action) {
    step = action === "fit" ? 0 : Math.max(0, Math.min(sizes.length - 1, step + (action === "in" ? 1 : -1)));
    resize();
    if (step === 0) canvas.scrollTo(0, 0);
  }
});
viewer.addEventListener("close", () => {
  picture.removeAttribute("src");
  opener?.focus({ preventScroll: true });
});
window.addEventListener("resize", () => { if (viewer.open) resize(); });
