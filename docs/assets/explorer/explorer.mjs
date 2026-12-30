import { catalogUrl, patternPlan, recommend } from "./matcher.mjs";

const root = document.getElementById("pattern-explorer");
const get = id => document.getElementById(id);
const patterns = JSON.parse(get("pattern-data").textContent);
const byId = new Map(patterns.map(pattern => [pattern.id, pattern]));
const base = new URL("./", document.baseURI);
const intent = get("pattern-intent");
const filters = get("catalog-filters");
const cards = [...document.querySelectorAll(".pattern-card")];
const more = get("more-patterns");
const planDialog = get("plan-dialog");
const previewDialog = get("preview-dialog");
const mapDialog = get("map-dialog");
const mapLink = get("preview-map");
let currentPreview;
let planPreview;
let expanded = false;
let timer;

function showPreview(pattern, context, resource) {
  currentPreview = pattern;
  const preview = pattern?.preview;
  const image = get("preview-image");
  image.hidden = !preview;
  get("expand-preview").hidden = !preview;
  get("preview-empty").hidden = Boolean(preview || resource);
  get("roadmap-preview").hidden = !resource;
  get("frame-title").textContent = resource ? "Accelerator guide" : "Dashboard preview";
  if (resource) {
    get("roadmap-title").textContent = resource.title;
    get("roadmap-description").textContent = resource.description;
    get("roadmap-guide").href = new URL(resource.guide, base).href;
    get("roadmap-guide").firstChild.textContent = resource.overview ? "Explore the guide " : "Explore the roadmap ";
  }
  if (preview) {
    const src = catalogUrl(preview.thumbnail, base, "assets/explorer/previews/").href;
    if (image.src !== src) image.src = src;
    image.alt = preview.title + " example dashboard";
  } else {
    get("preview-empty").textContent = pattern ? "This pattern provisions the cluster foundation." : "Choose a supported setup to preview its dashboard.";
  }
  const title = resource ? (resource.overview || "Planned accelerator") : preview?.title || pattern?.title || "No matching dashboard";
  if (get("preview-name").textContent !== title) get("preview-name").textContent = title;
  if (get("preview-context").textContent !== context) get("preview-context").textContent = context;
  get("preview-guide").hidden = !pattern;
  mapLink.hidden = !pattern;
  get("preview-command").hidden = !pattern;
  get("preview-synth").textContent = pattern ? patternPlan(pattern, base).commands.synth : "";
  const handoff = get("preview-assistant");
  if (pattern) {
    const guide = catalogUrl(pattern.guide, base, "patterns/");
    get("preview-guide").href = guide.href;
    guide.hash = "architecture";
    mapLink.href = guide.href;
    guide.hash = "assistant-workflow";
    handoff.href = guide.href;
  } else if (resource && !resource.guide.startsWith("#")) {
    handoff.href = new URL(resource.guide.split("#")[0] + "#assistant-workflow", base).href;
  } else {
    handoff.href = new URL("pattern-advisor/#try-a-pattern-lookup", base).href;
  }
  handoff.firstElementChild.textContent = pattern ? "Ask about this pattern" : "Ask an AI assistant";
}

function update() {
  const request = intent.value.trim();
  const constraints = Object.fromEntries(new FormData(filters));
  const active = Boolean(request || Object.values(constraints).some(Boolean));
  const result = recommend(patterns, request, constraints);
  const ids = new Set(result.matches.slice(0, expanded ? undefined : 6).map(pattern => pattern.id));
  for (const card of cards) card.hidden = !ids.has(card.dataset.id);
  more.hidden = expanded || result.matches.length <= 6;
  more.textContent = "Show all " + result.matches.length + " patterns ↓";

  const count = result.matches.length;
  get("result-count").textContent = active
    ? (count ? count + " matching pattern" + (count === 1 ? "" : "s") : result.message)
    : patterns.length + " deployable EKS patterns";
  const roadmapResult = get("roadmap-result");
  roadmapResult.hidden = !result.resource;
  if (result.resource) {
    const link = roadmapResult.querySelector("a");
    link.href = new URL(result.resource.guide, base).href;
    link.textContent = result.resource.overview ? "Explore the guide →" : "Explore the roadmap →";
  }
  const clarify = active && result.status === "clarify";
  get("clarification").hidden = !clarify;
  if (clarify) {
    get("clarify-question").textContent = result.message;
    const buttons = result.options.map(value => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = value;
      button.addEventListener("click", () => {
        filters.elements.namedItem(result.dimension).value = value;
        filters.elements.namedItem(result.dimension).focus();
        update();
      });
      return button;
    });
    get("clarify-options").replaceChildren(...buttons);
  }
  const context = !active ? "Example from the catalog" : count > 1 ? "One matching example" : "Your pattern preview";
  const preview = active ? result.matches[0] : byId.get(get("dashboard-frame").dataset.example);
  showPreview(preview, result.resource ? "Delivery status" : context, result.resource);
  showFeature(active ? result.features?.[0] : undefined);
  return result.resource;
}

// Requests such as "pod-to-pod network traffic" match an opt-in feature of a pattern.
function showFeature(feature) {
  const callout = get("preview-feature");
  callout.hidden = !feature;
  if (!feature) return;
  const link = get("preview-feature-link");
  link.href = catalogUrl(feature.guide, base, "patterns/").href;
  link.firstChild.textContent = feature.title + " ";
  get("preview-feature-summary").textContent = feature.summary;
}

function showResults() {
  clearTimeout(timer);
  if (update()) {
    get("roadmap-guide").focus({ preventScroll: true });
    get("dashboard-frame").scrollIntoView({ block: "center" });
    return;
  }
  get("catalog-title").focus({ preventScroll: true });
  get("catalog").scrollIntoView({ block: "start" });
}

function clearSelects() {
  for (const select of filters.querySelectorAll("select")) select.value = "";
}

function commandBlock(label, command) {
  const block = document.createElement("div");
  block.className = "command-block";
  const heading = document.createElement("strong");
  heading.textContent = label;
  const code = document.createElement("code");
  code.textContent = command;
  const copy = document.createElement("button");
  copy.type = "button";
  copy.textContent = "Copy";
  copy.setAttribute("aria-label", "Copy " + label.toLowerCase() + " command");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(command);
      copy.textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      copy.textContent = "Selected";
    }
  });
  block.append(heading, copy, code);
  return block;
}

function openPlan(pattern) {
  const plan = patternPlan(pattern, base);
  planPreview = pattern.preview;
  get("plan-preview").hidden = !planPreview;
  get("plan-title").textContent = plan.title;
  get("plan-description").textContent = plan.description;
  get("plan-traits").textContent = [plan.cluster + " cluster", plan.compute, plan.destination].join("  ·  ");
  const facts = [];
  for (const [title, value] of [["Bring", plan.prerequisites], ["Cost drivers", plan.cost], ["Ownership", plan.ownership]]) {
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = title;
    detail.textContent = value;
    facts.push(term, detail);
  }
  get("plan-facts").replaceChildren(...facts);
  get("plan-commands").replaceChildren(commandBlock("Synthesize", plan.commands.synth), commandBlock("Verify in the target cluster", plan.commands.verify), commandBlock("Tear down", plan.commands.destroy));
  get("plan-guide").href = plan.guide;
  get("plan-validation").href = plan.validation;
  get("plan-teardown").href = plan.teardown;
  get("plan-assistant").href = plan.guide + "#assistant-workflow";
  planDialog.showModal();
}

get("intent-form").hidden = false;
filters.hidden = false;
intent.addEventListener("input", () => {
  clearTimeout(timer);
  expanded = false;
  timer = setTimeout(update, 150);
});
intent.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    showResults();
  }
});
get("intent-form").addEventListener("submit", event => {
  event.preventDefault();
  showResults();
});
for (const example of root.querySelectorAll("[data-request]")) {
  example.addEventListener("click", () => {
    clearSelects();
    intent.value = example.dataset.request;
    expanded = false;
    update();
    intent.focus({ preventScroll: true });
  });
}
filters.addEventListener("change", () => { expanded = false; update(); });
filters.addEventListener("reset", event => {
  event.preventDefault();
  intent.value = "";
  clearSelects();
  expanded = false;
  update();
});
more.addEventListener("click", () => {
  expanded = true;
  const firstHidden = cards.find(card => card.hidden);
  update();
  const next = firstHidden && !firstHidden.hidden ? firstHidden : cards.filter(card => !card.hidden)[6];
  next?.querySelector("a")?.focus({ preventScroll: true });
});
for (const link of root.querySelectorAll("[data-plan]")) {
  link.firstChild.textContent = "View plan ";
  link.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openPlan(byId.get(link.dataset.plan));
  });
}
function openDashboard(preview) {
  if (!preview) return;
  get("lightbox-title").textContent = preview.title;
  get("full-image").src = catalogUrl(preview.image, base, "patterns/images/").href;
  get("full-image").alt = preview.title + " example dashboard";
  previewDialog.showModal();
}
get("expand-preview").addEventListener("click", () => openDashboard(currentPreview?.preview));
get("plan-preview").addEventListener("click", () => openDashboard(planPreview));
// The same source builds the guide and the inert, page-relative preview.
mapLink.setAttribute("aria-haspopup", "dialog");
mapLink.addEventListener("click", event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const diagram = get("architecture-" + currentPreview.id);
  if (!diagram) return;
  event.preventDefault();
  get("map-dialog-title").textContent = currentPreview.title;
  get("map-dialog-guide").href = mapLink.href;
  get("map-dialog-content").replaceChildren(diagram.content.cloneNode(true));
  mapDialog.showModal();
});
for (const dialog of [planDialog, previewDialog, mapDialog]) {
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
}
// Preserve links into the former README-based homepage.
const oldSections = ["usage","upgrading-from-v19","workstation-setup-options","devcontainer-setup","ubuntu-setup","mac-setup","repo-setup","developer-flow","modifications","new-patterns","security","license","single-eks-cluster-aws-native-observability-accelerator","single-eks-cluster-open-source-observability-accelerator"];
if (oldSections.includes(location.hash.slice(1))) location.replace(new URL("getting-started/" + location.hash, base));
if (location.hash === "#patterns") get("catalog").scrollIntoView();
update();
get("static-browse").hidden = true;
