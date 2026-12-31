import { afterEach, expect, test, vi } from "vitest";
import NumberFlood from "../src/index";

const linear = { duration: 1000, easing: "linear" };
const tick = () => Promise.resolve();

function create(props: Partial<NumberFlood> = {}) {
  const el = document.createElement("number-flood");
  Object.assign(el, { locales: "en-US", transformTiming: linear }, props);
  document.body.append(el);
  return el;
}

const cells = (el: NumberFlood) => [...el.shadowRoot!.querySelectorAll<HTMLElement>(".n > span:not(.gone)")];
const animations = (el: NumberFlood) => el.shadowRoot!.getAnimations();
const strips = (el: NumberFlood) =>
  [...el.shadowRoot!.querySelectorAll(".strip")].map((s) => s.textContent!.split("\n").join(""));
const text = (el: NumberFlood) =>
  cells(el)
    .map((cell) => (cell.querySelector(".strip") ?? cell).textContent)
    .join("");

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

test("value can be set, and shows together with what is set after it", async () => {
  const el = create();
  const split = vi.spyOn(Intl.NumberFormat.prototype, "formatToParts");
  el.value = 5;
  expect(el.value).toBe(5);
  el.format = { style: "percent" };
  el.numberSuffix = "!";
  await tick();
  expect(text(el)).toBe("500%!");
  expect(split).toHaveBeenCalledTimes(1);
  el.format = undefined;
  await tick();
  expect(text(el)).not.toContain("%");
  expect(el.value).toBe(5);
});

test("update() shows right away and leaves nothing for later", async () => {
  const el = create();
  const split = vi.spyOn(Intl.NumberFormat.prototype, "formatToParts");
  el.value = 1;
  el.update(2);
  expect(text(el)).toBe("2");
  await tick();
  expect(split).toHaveBeenCalledTimes(1);
});

test("setting value rolls from the number that was showing", async () => {
  const el = create();
  el.value = 3;
  await tick();
  el.value = 9;
  el.value = 5;
  await tick();
  expect(strips(el)).toEqual(["345"]);
});

test("works from HTML attributes", async () => {
  document.body.innerHTML = `<number-flood value="1234.5" locales="de-DE" number-prefix="~" number-suffix=" km"></number-flood>`;
  const el = document.querySelector("number-flood")!;
  await tick();
  expect(text(el)).toBe("~1.234,5 km");
  expect(el.value).toBe(1234.5);
  el.setAttribute("value", "0");
  await tick();
  expect(el.value).toBe(0);
  el.setAttribute("value", "");
  await tick();
  expect(el.value).toBe(0);
});

test("keeps properties that were set before the element was defined", async () => {
  const el = document.createElement("late-flood") as NumberFlood;
  const trend = () => -1;
  Object.assign(el, { value: 7, numberSuffix: "x", trend, animated: false, noSlide: true });
  document.body.append(el);
  customElements.define("late-flood", class extends NumberFlood {});
  await tick();
  expect(text(el)).toBe("7x");
  expect(el.trend).toBe(trend);
  expect(el.animated).toBe(false);
  expect(el.hasAttribute("no-slide")).toBe(true);
});

test("every property has a setter, which Svelte needs", () => {
  for (const prop of ["value", "locales", "format", "numberPrefix", "numberSuffix", "trend", "digits", "transformTiming", "spinTiming", "opacityTiming", "animated", "respectMotionPreference", "noSlide", "slideSiblings"])
    expect(Object.getOwnPropertyDescriptor(NumberFlood.prototype, prop)?.set, prop).toBeTypeOf("function");
});

// Strips that roll down start at the bottom, so they read the same way around.
test.each([
  ["follows the value by default", undefined, ["1", "3456789", "890123"]],
  ["rolls up", 1, ["1", "90123", "345678"]],
  ["rolls down", -1, ["1", "3456789", "890123"]],
  ["lets each digit choose at 0", 0, ["1", "3456789", "345678"]],
])("trend %s", (_, trend, expected) => {
  const el = create({ trend });
  el.update(193);
  el.update(138);
  expect(strips(el)).toEqual(expected);
});

test("trend can be a function of the old and new value", () => {
  const trend = vi.fn(() => 1);
  const el = create({ trend });
  el.update(5);
  el.update(4);
  expect(trend).toHaveBeenLastCalledWith(5, 4);
  expect(strips(el)).toEqual(["5678901234"]);
});

test("trend 0 turns around from what is visible", () => {
  const el = create({ trend: 0 });
  el.update(1);
  el.update(6);
  for (const a of animations(el)) {
    a.pause();
    a.currentTime = 450; // 3.25
  }
  el.update(3);
  expect(strips(el)).toEqual(["34"]);  // Back down from between 3 and 4
});

test("sends one start and one finish event for overlapping updates", async () => {
  const el = create({ transformTiming: { duration: 100 } });
  const log: string[] = [];
  for (const type of ["animationsstart", "animationsfinish"]) el.addEventListener(type, () => log.push(type));
  el.update(1);
  expect(log).toEqual([]);
  el.update(2);
  el.update(15);
  expect(log).toEqual(["animationsstart"]);
  await vi.waitFor(() => expect(log).toEqual(["animationsstart", "animationsfinish"]));
  el.update(15); // Nothing moves
  expect(log).toHaveLength(2);
  el.update(16);
  el.animated = false;
  expect(log.slice(2)).toEqual(["animationsstart", "animationsfinish"]);
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(log).toHaveLength(4);
});

test("an event listener can start the next update", async () => {
  const el = create({ transformTiming: { duration: 50 } });
  el.update(1);
  el.addEventListener("animationsfinish", () => el.update(3), { once: true });
  el.update(2);
  await vi.waitFor(() => expect(text(el)).toBe("3"));
});

test("parts can be styled, and smaller ones stay on the baseline", () => {
  const style = document.createElement("style");
  style.textContent = `number-flood { font: 40px Arial }
    number-flood::part(digit) { color: rgb(1, 0, 0) } number-flood::part(fraction-digit) { color: rgb(2, 0, 0) }
    number-flood::part(suffix) { font-size: 20px }`;
  document.body.append(style);
  const el = create({ numberSuffix: "km", format: { style: "currency", currency: "USD" } });
  el.update(-1234.5);
  expect(cells(el).map((c) => c.getAttribute("part"))).toEqual([
    "symbol sign", "symbol currency", "digit integer-digit", "symbol group",
    ...Array(3).fill("digit integer-digit"), "symbol decimal", ...Array(2).fill("digit fraction-digit"), "symbol suffix",
  ]);
  const color = (part: string) => getComputedStyle(cells(el).find((c) => c.part.contains(part))!.querySelector(".strip")!).color;
  expect(color("integer-digit")).toBe("rgb(1, 0, 0)");
  expect(color("fraction-digit")).toBe("rgb(2, 0, 0)");
  // The middle of a smaller suffix is lower than the middle of a digit when they share a baseline
  const middle = (c: HTMLElement) => c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2;
  expect(middle(cells(el).at(-1)!)).toBeGreaterThan(middle(cells(el)[2]!) + 3);
});

test("doesn't take clicks from what is beside it", () => {
  const button = document.createElement("button");
  button.textContent = "+";
  document.body.append(button);
  const el = create();
  el.style.fontSize = "40px";
  el.update(1);
  el.update(2);
  const { right, top, height } = button.getBoundingClientRect();
  expect(document.elementFromPoint(right - 3, top + height / 2)).toBe(button);
});

test("still shows numbers where nothing can be animated, such as jsdom", () => {
  const el = create();
  vi.stubGlobal("matchMedia", undefined);
  el.update(1);
  el.update(2);
  vi.unstubAllGlobals();
  expect(text(el).endsWith("2")).toBe(true);
});

test("doesn't make the page scroll sideways at its edge", () => {
  const row = document.createElement("div");
  row.style.cssText = "width: 200px; overflow-x: auto; text-align: right; font: 40px monospace";
  document.body.append(row);
  const el = create();
  row.append(el);
  el.update(1);
  expect(row.scrollWidth).toBe(200);
  el.update(9);
  expect(animations(el)).toHaveLength(1);
  expect(row.scrollWidth).toBe(200);
});

test("the rolling digits line up with their column", () => {
  const el = create();
  el.style.font = "40px serif";
  el.update(1);
  el.update(9);
  const middle = (r: DOMRect) => r.left + r.width / 2;
  const [cell] = cells(el);
  expect(middle(cell!.querySelector(".strip")!.getBoundingClientRect())).toBeCloseTo(middle(cell!.getBoundingClientRect()), 1);
});

// The parts that fade or slide right now, by their text
const moving = (el: NumberFlood, property: "opacity" | "transform") =>
  animations(el)
    .map((a) => a.effect as KeyframeEffect)
    .filter((e) => (e.target as Element).className !== "strip" && property in e.getKeyframes()[0]!)
    .map((e) => (e.target as Element).querySelector(".size")?.textContent ?? e.target!.textContent);

test("slides by default: new parts fade in and the rest makes room", () => {
  const el = create({ format: { style: "currency", currency: "USD", maximumFractionDigits: 0 }, numberSuffix: " total" });
  el.style.font = "40px Arial";
  el.update(999);
  const suffix = cells(el).at(-1)!;
  const { left } = suffix.getBoundingClientRect();
  el.update(1000);
  for (const a of animations(el)) a.pause();
  expect(moving(el, "opacity")).toEqual(["1", ","]); // Not the $, which was there already
  expect(moving(el, "transform")).toContain(" total");
  expect(cells(el).at(-1)).toBe(suffix);
  expect(suffix.getBoundingClientRect().left).toBeCloseTo(left, 0);
});

test("an update in the middle of a fade doesn't end it", () => {
  const el = create();
  el.update(999);
  el.update(1000);
  const comma = cells(el)[1]!;
  for (const a of animations(el)) {
    a.pause();
    a.currentTime = 500;
  }
  el.update(1001); // Keeps its shape
  expect(Number(getComputedStyle(comma).opacity)).toBeCloseTo(0.5, 1);
  el.update(10001); // Gets another digit
  expect(cells(el)[2]).toBe(comma);
  expect(Number(getComputedStyle(comma).opacity)).toBeCloseTo(0.5, 1);
  el.animated = false;
  expect(getComputedStyle(comma).opacity).toBe("1");
});

test("no-slide only rolls the digits", () => {
  const el = create({ noSlide: true });
  el.update(999);
  el.update(1000);
  expect(moving(el, "opacity")).toEqual([]);
  expect(moving(el, "transform")).toEqual([]);
  expect(animations(el)).toHaveLength(4);
});

const gone = (el: NumberFlood) => [...el.shadowRoot!.querySelectorAll<HTMLElement>(".gone")];
const seek = (el: NumberFlood, time: number) =>
  animations(el).forEach((a) => {
    a.pause();
    a.currentTime = time;
  });

test("parts that disappear fade out where they were, then leave", async () => {
  const row = document.createElement("div");
  document.body.append(row);
  for (const align of ["left", "right"]) {
    row.style.cssText = `font: 40px Arial; text-align: ${align}`;
    const el = create({ numberSuffix: "km" });
    row.replaceChildren(el);
    el.update(1000);
    const old = cells(el).slice(0, 2);
    const places = old.map((c) => c.getBoundingClientRect());
    el.update(999);
    seek(el, 0);
    expect(text(el).endsWith("km")).toBe(true);
    expect(gone(el)).toEqual(old);
    old.forEach((c, i) => {
      const { left, top, height } = c.getBoundingClientRect();
      expect(left).toBeCloseTo(places[i]!.left, 0);
      expect(top).toBeCloseTo(places[i]!.top, 0);
      expect(height).toBeCloseTo(places[i]!.height, 0);
    });
    expect(old[0]!.querySelector(".strip")!.textContent).toBe("0\n1"); // Rolls down to 0
    seek(el, 500);
    expect(Number(getComputedStyle(old[1]!).opacity)).toBeCloseTo(0.5, 1);
    animations(el).forEach((a) => a.finish());
    await vi.waitFor(() => expect(gone(el)).toEqual([]));
    expect(animations(el)).toEqual([]);
    expect(text(el)).toBe("999km");
  }
});

test("a part that returns while it fades out comes back from there", async () => {
  const el = create();
  el.style.font = "40px Arial";
  el.update(1000);
  const [one, comma] = cells(el);
  el.update(999);
  seek(el, 750);
  const { left } = comma!.getBoundingClientRect();
  el.update(1000);
  expect(cells(el).slice(0, 2)).toEqual([one, comma]);
  expect(gone(el)).toEqual([]);
  seek(el, 0);
  expect(Number(getComputedStyle(comma!).opacity)).toBeCloseTo(0.25, 1);
  expect(comma!.getBoundingClientRect().left).toBeCloseTo(left, 0);
  animations(el).forEach((a) => a.finish());
  await vi.waitFor(() => expect(text(el)).toBe("1,000"));
  expect(getComputedStyle(comma!).opacity).toBe("1");
  expect(comma!.getAttribute("style")).toBeFalsy();
});

test("nothing is left behind after fast growing and shrinking", async () => {
  const finish = vi.fn();
  const el = create({ transformTiming: { duration: 80 } });
  el.addEventListener("animationsfinish", finish);
  for (const value of [5, 1200, 7, 1000000, 999, 1000, 12.5, 3, 1234, 88]) {
    el.update(value);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  await vi.waitFor(() => expect(gone(el)).toEqual([]));
  await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
  expect(text(el)).toBe("88");
  el.update(1000);
  el.update(1);
  expect(gone(el).length).toBeGreaterThan(0);
  el.animated = false;
  expect(gone(el)).toEqual([]);
});

test("parts leave right away with no-slide", () => {
  const el = create({ noSlide: true });
  el.update(1000);
  el.update(999);
  expect(gone(el)).toEqual([]);
  expect(cells(el)).toHaveLength(3);
});

test("spinTiming and opacityTiming customize roll and fade timings independently of transformTiming", async () => {
  const el = create({
    transformTiming: { duration: 1000, easing: "linear" },
    spinTiming: { duration: 400, easing: "linear" },
    opacityTiming: { duration: 200, easing: "linear" },
    numberSuffix: " pts",
  });
  el.update(999);
  el.update(1000);

  const anims = animations(el);
  const stripAnims = anims.filter((a) => ((a.effect as KeyframeEffect).target as Element).className === "strip");
  const slideAnims = anims.filter(
    (a) => ((a.effect as KeyframeEffect).target as Element).className !== "strip" && "transform" in (a.effect as KeyframeEffect).getKeyframes()[0]!
  );
  const fadeAnims = anims.filter(
    (a) => ((a.effect as KeyframeEffect).target as Element).className !== "strip" && "opacity" in (a.effect as KeyframeEffect).getKeyframes()[0]!
  );

  expect(stripAnims.length).toBeGreaterThan(0);
  expect(slideAnims.length).toBeGreaterThan(0);
  expect(fadeAnims.length).toBeGreaterThan(0);

  for (const a of stripAnims) expect(a.effect!.getTiming().duration).toBe(400);
  for (const a of slideAnims) expect(a.effect!.getTiming().duration).toBe(1000);
  for (const a of fadeAnims) expect(a.effect!.getTiming().duration).toBe(200);

  // Seek fade-in halfway (100ms of 200ms)
  seek(el, 100);
  const comma = cells(el)[1]!;
  expect(Number(getComputedStyle(comma).opacity)).toBeCloseTo(0.5, 1);

  // Now shrink to test fadeOut with opacityTiming and wait for finish
  el.update(999);
  const fadeOutAnims = animations(el).filter(
    (a) => ((a.effect as KeyframeEffect).target as Element).classList.contains("gone") && "opacity" in (a.effect as KeyframeEffect).getKeyframes()[0]!
  );
  expect(fadeOutAnims.length).toBe(2);
  for (const a of fadeOutAnims) expect(a.effect!.getTiming().duration).toBe(200);
  animations(el).forEach((a) => a.finish());
  await vi.waitFor(() => expect(gone(el)).toEqual([]));

  // Unsetting spinTiming and opacityTiming falls back to transformTiming
  el.spinTiming = undefined;
  el.opacityTiming = undefined;
  el.update(1000);
  for (const a of animations(el)) expect(a.effect!.getTiming().duration).toBe(1000);
});
