// The span tree animates only while visible and never against a reduced-motion preference.
const section = document.querySelector("#agents");
const control = document.querySelector("#agentic-motion");
const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
let playing = !preference.matches;
let visible = false;
