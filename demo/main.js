import "../dist/index.js";

const $ = (id) => document.getElementById(id);
const random = (max) => Math.floor(Math.random() * max);

$("parts").format = { style: "currency", currency: "USD" };

for (const button of document.querySelectorAll("[data-for]")) {
  const number = $(button.dataset.for);
  button.addEventListener("click", () => {
    const { add } = button.dataset;
    number.value = add === "random" ? random(10 ** (2 + random(5))) : number.value + Number(add);
  });
}

let timer;
$("run").addEventListener("click", () => {
  const running = !timer;
  if (running) timer = setInterval(() => ($("fast").value += 1 + random(140)), 120);
  else timer = clearInterval(timer);
  $("run").textContent = running ? "Stop" : `Start (stopped at ${$("fast").value.toLocaleString("en-US")})`;
  $("run").setAttribute("aria-pressed", String(running));
});

$("widths").addEventListener("click", () => {
  $("viewers").value = [1111, 987, 11111, 48208][random(4)] + random(9);
  $("likes").value = [7, 111, 4000][random(3)] + random(90);
});

$("motion").hidden = !matchMedia("(prefers-reduced-motion: reduce)").matches;
$("about").textContent = `${navigator.userAgent}, ${innerWidth}×${innerHeight} at ${devicePixelRatio}x`;
