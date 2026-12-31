// Measures what many counters cost the main thread when they all update at once.
// npm run bench                          The current build
// npm run bench -- old.global.js         Compares another build against the current one
// The numbers count up in small steps, like views or likes. With --jump they go anywhere between 100 and 1,000,000,
// so that nearly every update changes how many digits there are. That is the worst case.
// Options: --quick (a small matrix), --jump, --sync (update() and not value), --no-slide, --profile
import { chromium } from "playwright";
import { parseArgs } from "node:util";

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(["quick", "sync", "no-slide", "jump", "profile"].map((name) => [name, { type: "boolean" }])),
});
const builds = [...positionals, "dist/number-flood.global.js"];
const counts = [20, 50, 100];
const durations = opts.quick ? [900] : [200, 900, 2000];
const intervals = opts.quick ? [100] : [50, 100, 500];

const browser = await chromium.launch({ channel: "chrome" });

async function measure(build, count, duration, interval) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent(`<!doctype html><style>
    body { font: 24px Arial; display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px }
  </style>`);
  await page.addScriptTag({ path: build });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const metrics = async () =>
    Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]));
  const updates = interval > 200 ? 3 : 6;

  await page.evaluate(({ count, duration, noSlide, jumps }) => {
    // The same numbers on every run
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const jump = () => Math.floor(10 ** (2 + random() * 4));
    window.next = (el) => (jumps || !el ? jump() : Number(el.value) + 1 + Math.floor(random() * 140));
    window.els = Array.from({ length: count }, () => {
      const row = document.createElement("div");
      const el = document.createElement("number-flood");
      const easing = customElements.get("number-flood").defaultProps.transformTiming.easing;
      Object.assign(el, { locales: "en-US", numberSuffix: " pts", noSlide, transformTiming: { duration, easing } });
      row.append(el);
      document.body.append(row);
      el.update(window.next());
      return el;
    });
  }, { count, duration, noSlide: !!opts["no-slide"], jumps: !!opts.jump });

  const run = (updates) => page.evaluate(async ({ interval, updates, sync }) => {
    const times = [];
    const start = performance.now();
    for (let i = 0; i < updates; i++) {
      await new Promise((resolve) => setTimeout(resolve, start + i * interval - performance.now()));
      await new Promise(requestAnimationFrame);
      const values = window.els.map((el) => window.next(el));
      const before = performance.now();
      window.els.forEach((el, i) => (sync ? el.update(values[i]) : (el.value = values[i])));
      await null; // The numbers change in microtasks that were queued before this one
      times.push(performance.now() - before);
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
    return times;
  }, { interval, updates, sync: !!opts.sync });

  await run(2); // Warm up
  if (opts.profile) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.start");
  }
  const before = await metrics();
  const times = await run(updates);
  const after = await metrics();
  if (opts.profile) printProfile((await cdp.send("Profiler.stop")).profile);
  await page.close();
  const per = (name, scale = 1000) => ((after[name] - before[name]) * scale) / updates;
  return {
    update: times.sort((a, b) => a - b)[times.length >> 1], total: per("TaskDuration"), layouts: per("LayoutCount", 1),
  };
}

function printProfile({ nodes, samples, timeDeltas }) {
  const byId = new Map(nodes.map((node) => [node.id, node.callFrame]));
  const self = {};
  samples.forEach((id, i) => {
    const { functionName, lineNumber, columnNumber } = byId.get(id);
    const name = `${functionName || "(anonymous)"} ${lineNumber}:${columnNumber}`;
    self[name] = (self[name] ?? 0) + timeDeltas[i] / 1000;
  });
  console.table(Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([name, ms]) => ({ name, ms: +ms.toFixed(1) })));
}

console.log(`Milliseconds per update of all counters
update: how long the change itself blocks the page (median)
total: everything on the main thread until the next update, also drawing (mean)\n`);
const rows = [];
for (const count of counts)
  for (const duration of durations)
    for (const interval of intervals) {
      const row = { counters: count, duration, interval };
      const results = [];
      for (const [i, build] of builds.entries()) {
        const result = await measure(build, count, duration, interval);
        results.push(result);
        for (const [name, value] of Object.entries(result))
          row[i < builds.length - 1 ? `old ${name}` : name] = +value.toFixed(1);
      }
      if (results.length > 1)
        for (const name of ["update", "total"]) row[`${name} faster`] = `${(results[0][name] / results.at(-1)[name]).toFixed(1)}x`;
      rows.push(row);
    }
console.table(rows);
await browser.close();
