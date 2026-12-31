import { afterEach, expect, test, vi } from "vitest";
import "../src/index";
import type NumberFlood from "../src/index";

const row = (style = "") => {
  const div = document.createElement("div");
  div.style.cssText = `font: 40px Arial; ${style}`;
  document.body.append(div);
  return div;
};
const create = (parent: HTMLElement, value: number, props: Partial<NumberFlood> = {}) => {
  const el = document.createElement("number-flood");
  Object.assign(el, { locales: "en-US", transformTiming: { duration: 1000, easing: "linear" } }, props);
  parent.append(el);
  el.update(value);
  return el;
};
const animations = (el: NumberFlood) => [...el.getAnimations(), ...el.shadowRoot!.getAnimations()];
const cells = (el: NumberFlood) => [...el.shadowRoot!.querySelectorAll<HTMLElement>(".n > span:not(.gone)")];
const lefts = (el: NumberFlood) => cells(el).map((cell) => cell.getBoundingClientRect().left);
const freeze = (els: NumberFlood[], time = 0) => {
  for (const animation of els.flatMap(animations)) {
    animation.pause();
    animation.currentTime = time;
  }
};

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

test("numbers that change together animate like numbers that change alone", async () => {
  const pairs = [[999, 1000], [1000, 999], [1111, 9999], [12345, 7], [5, 5]] as const;
  for (const align of ["left", "center", "right"]) {
    const make = () => pairs.map(([from]) => create(row(`text-align: ${align}`), from, { numberSuffix: " km" }));
    const alone = make();
    const together = make();
    alone.forEach((el, i) => el.update(pairs[i]![1]));
    together.forEach((el, i) => (el.value = pairs[i]![1]));
    await null;
    for (const time of [0, 300]) {
      freeze([...alone, ...together], time);
      together.forEach((el, i) => {
        expect(animations(el).length).toBe(animations(alone[i]!).length);
        lefts(el).forEach((left, j) => expect(left).toBeCloseTo(lefts(alone[i]!)[j]!, 1));
      });
    }
  }
});

test("all numbers are measured before any of them changes", async () => {
  const els = Array.from({ length: 5 }, () => create(row(), 1));
  const log: string[] = [];
  const measure = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    log.push("read");
    return measure.call(this);
  });
  const replace = Element.prototype.replaceWith;
  vi.spyOn(Element.prototype, "replaceWith").mockImplementation(function (this: Element, ...nodes) {
    log.push("write");
    replace.apply(this, nodes);
  });
  for (const el of els) el.value = 2;
  await null;
  expect(log.filter((entry, i) => entry !== log[i - 1])).toEqual(["read", "write", "read"]);
});

test("a number that slides with slide-siblings doesn't also slide its own parts", async () => {
  for (const reverse of [false, true]) {
    const parent = row();
    const first = create(parent, 9, { slideSiblings: true });
    const second = create(parent, 5);
    const before = lefts(second)[0]!;
    const changes = [() => (first.value = 1000), () => (second.value = 6)];
    if (reverse) changes.reverse();
    for (const change of changes) change();
    await null;
    freeze([first, second]);
    expect(lefts(second)[0]).toBeCloseTo(before, 0);
  }
});

test("a number that another one pushes to the next line goes there right away", async () => {
  const parent = row("width: 200px");
  const first = create(parent, 9);
  const second = create(parent, 11111);
  const { top } = second.getBoundingClientRect();
  first.value = 1000;
  second.value = 22222;
  await null;
  freeze([first, second]);
  expect(second.getBoundingClientRect().top).toBeGreaterThan(top);
  expect(lefts(second)[0]).toBeCloseTo(second.getBoundingClientRect().left, 0);
});

test("a number with a wrong format doesn't stop the others", async () => {
  const report = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
  const [wrong, right] = [create(row(), 1), create(row(), 1)];
  wrong!.format = { style: "currency" }; // Has no currency
  right!.value = 2;
  await null;
  expect(report).toHaveBeenCalledTimes(1);
  expect(cells(right!)[0]!.querySelector(".size")!.textContent).toBe("2");
  right!.format = { style: "currency" };
  expect(() => right!.update()).toThrow(TypeError);
});

test("an event listener can update another number of the same change", async () => {
  const [first, second] = [create(row(), 1), create(row(), 1)];
  const start = vi.fn();
  second!.addEventListener("animationsstart", start);
  first!.addEventListener("animationsstart", () => second!.update(1000), { once: true });
  first!.value = 2;
  second!.value = 2;
  await null;
  expect(cells(second!)).toHaveLength(5);
  expect(start).toHaveBeenCalledTimes(1);
});
