const dialog = document.querySelector("#guide-viewer");
const fullImage = document.querySelector("#figure-image");
const title = document.querySelector("#figure-title");
const original = document.querySelector("#figure-source");
let opener;

for (const image of document.querySelectorAll(".guide-body p > img:only-child, .guide-body p > a:only-child > img:only-child, .signal-figure img")) {
  const source = new URL(image.src);
  if (source.origin !== location.origin || (!source.pathname.includes("/images/") && !image.closest(".signal-figure"))) continue;

  let link = image.closest("a");
  if (link && !/\.(?:png|webp|gif|jpe?g)$/i.test(new URL(link.href).pathname)) continue;
  if (!link) {
    link = document.createElement("a");
    link.href = image.src;
    image.replaceWith(link);
    link.append(image);
  }

  const caption = image.alt || "Guide figure";
  const animated = new URL(link.href).pathname.toLowerCase().endsWith(".gif");
  link.classList.add("guide-figure-link");
  link.dataset.action = animated ? "Play animation" : "Expand";
  link.setAttribute("aria-haspopup", "dialog");
  link.setAttribute("aria-label", (animated ? "Play animation: " : "Enlarge: ") + caption);
  link.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    opener = link;
    title.textContent = caption;
    fullImage.src = link.href;
    fullImage.alt = caption;
    original.href = link.href;
    dialog.showModal();
  });
}

dialog.addEventListener("click", event => {
  if (event.target !== dialog) return;
  const { top, bottom, left, right } = dialog.getBoundingClientRect();
  if (event.clientY < top || event.clientY > bottom || event.clientX < left || event.clientX > right) dialog.close();
});
dialog.addEventListener("close", () => {
  fullImage.removeAttribute("src");
  opener?.focus({ preventScroll: true });
});
