import { afterEach, expect, test, vi } from "vitest";
import NumberFlood from "../src/index";

const linear = { duration: 1000, easing: "linear" };

function create(props: Partial<NumberFlood> = {}, parent: HTMLElement = document.body) {
  const el = document.createElement("number-flood");
  Object.assign(el, { locales: "en-US", transformTiming: linear }, props);
  el.style.fontSize = "40px";
  parent.append(el);
  return el;
}

const cells = (el: NumberFlood) => [...el.shadowRoot!.querySelectorAll<HTMLElement>(".n > span:not(.gone)")];
const animations = (el: NumberFlood) => el.shadowRoot!.getAnimations();
const rolls = (el: NumberFlood) =>
  animations(el).filter((a) => ((a.effect as KeyframeEffect).target as Element).className === "strip");
const strip = (cell: HTMLElement) => cell.querySelector<HTMLElement>(".strip")!;
const text = (el: NumberFlood) =>
  cells(el)
    .map((cell) => (cell.querySelector(".strip") ?? cell).textContent)
    .join("");

// Freezes every animation at a point in time, so that nothing depends on the machine's speed.
function seek(el: NumberFlood, time: number) {
  for (const animation of animations(el)) {
    animation.pause();
    animation.currentTime = time;
  }
}

// What is visible in a column: 3.25 is a quarter of the way from 3 to 4.
function visible(cell: HTMLElement) {
  const rows = strip(cell).textContent!.split("\n").map(Number);
  const height = cell.getBoundingClientRect().height;
  const at = (cell.getBoundingClientRect().top - strip(cell).getBoundingClientRect().top) / height;
  const row = Math.min(rows.length - 1, Math.max(0, Math.floor(at + 1e-3)));
  const next = rows[row + 1] ?? rows[row]!;
  return rows[row]! + (next - rows[row]!) * (at - row);
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

test("registers its own tag only, and loads twice without throwing", async () => {
  expect(customElements.get("number-flood")).toBe(NumberFlood);
  expect(customElements.get("number-flow")).toBeUndefined();
  expect("NumberFlow" in window).toBe(false);
  const again = "../src/index.ts?again";
  const copy = await import(/* @vite-ignore */ again);
  expect(copy.default).not.toBe(NumberFlood);
  expect(customElements.get("number-flood")).toBe(NumberFlood);
});

test("shows the formatted number and rolls to the next one", async () => {
  const el = create({ numberPrefix: "~", numberSuffix: "!", format: { minimumFractionDigits: 2 } });
  el.update(999.5);
  expect(text(el)).toBe("~999.50!");
  expect(animations(el)).toHaveLength(0);
  el.update(1000.5);
  expect(rolls(el)).toHaveLength(4);
  animations(el).forEach((a) => a.finish());
  await vi.waitFor(() => expect(text(el)).toBe("~1,000.50!"));
  expect(animations(el)).toHaveLength(0);
});

test("update() without a value applies a new format", () => {
  const el = create();
  el.update();
  expect(el.shadowRoot).toBeNull();
  el.update(5);
  el.format = { style: "percent" };
  el.update();
  expect(el.value).toBe(5);
  expect(text(el)).toMatch(/%$/);
});

test.each([
  ["fa-IR", "۱٬۲۳۴"],
  ["ar-EG", "١٬٢٣٤"],
  ["bn-BD-u-nu-beng", "১,২৩৪"], // Apple's default for bn-BD is 1,234
  ["en-US-u-nu-mathsans", "𝟣,𝟤𝟥𝟦"], // Two UTF-16 units per digit
])("writes the digits of %s", (locales, expected) => {
  const el = create({ locales });
  el.update(1234);
  expect(text(el)).toBe(expected);
  el.update(1235);
  expect(rolls(el)).toHaveLength(1);
  expect(strip(cells(el).at(-1)!).textContent).toBe(
    [4, 5].map((n) => new Intl.NumberFormat(locales).format(n)).join("\n")
  );
});

test("changes to the digits of another locale", () => {
  const el = create({ animated: false });
  el.update(123);
  el.locales = "fa-IR";
  el.update();
  expect(text(el)).toBe("۱۲۳");
});

test("keeps the digits in order on right-to-left pages", () => {
  const parent = document.createElement("div");
  parent.dir = "rtl";
  document.body.append(parent);
  const el = create({}, parent);
  el.update(123);
  const lefts = cells(el).map((cell) => cell.getBoundingClientRect().left);
  expect(lefts).toEqual([...lefts].sort((a, b) => a - b));
});

test("leaves siblings alone unless slide-siblings is set", () => {
  const row = document.createElement("div");
  document.body.append(row);
  const el = create({}, row);
  const sibling = document.createElement("span");
  sibling.textContent = "likes";
  sibling.style.display = "inline-block"; // Transforms don't apply to inline elements
  row.append(sibling);
  el.update(9);
  el.update(10);
  expect(sibling.getAnimations()).toHaveLength(0);
  el.animated = false;
  el.update(9);
  el.animated = true;
  el.slideSiblings = true;
  const left = sibling.getBoundingClientRect().left;
  el.update(10);
  for (const animation of sibling.getAnimations()) animation.pause();
  expect(sibling.getAnimations()).toHaveLength(1);
  expect(sibling.getBoundingClientRect().left).toBeCloseTo(left, 0);
});

test("gives screen readers the number and hides the strips", () => {
  const internals = vi.spyOn(HTMLElement.prototype, "attachInternals");
  const el = create({ numberSuffix: " likes" });
  el.update(1234);
  const { role, ariaLabel } = internals.mock.results[0]!.value as ElementInternals;
  expect(role).toBe("img");
  expect(ariaLabel).toBe("1,234 likes");
  expect(el.shadowRoot!.querySelector(".n")!.ariaHidden).toBe("true");
});

test("respects reduced motion unless told not to", () => {
  const el = create();
  el.update(1);
  vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
  el.update(2);
  expect(animations(el)).toHaveLength(0);
  expect(text(el)).toBe("2");
  el.respectMotionPreference = false;
  el.update(3);
  expect(rolls(el)).toHaveLength(1);
});

test("turning animated off ends what is running", () => {
  const el = create();
  el.update(1);
  el.update(5);
  el.animated = false;
  expect(animations(el)).toHaveLength(0);
  expect(text(el)).toBe("5");
});

test.each([
  ["further the same way", 8, [3, 4, 5, 6, 7, 8]],
  ["back the other way", 1, [1, 2, 3, 4]],
])("an interrupted roll goes on from where it is: %s", (_, target, rows) => {
  const el = create();
  el.update(1);
  el.update(6);
  seek(el, 450); // 1 + 5 * 0.45
  expect(visible(cells(el)[0]!)).toBeCloseTo(3.25, 1);
  el.update(target);
  seek(el, 0);
  expect(visible(cells(el)[0]!)).toBeCloseTo(3.25, 1);
  expect(strip(cells(el)[0]!).textContent!.split("\n").map(Number)).toEqual(rows);
  seek(el, 999.99);
  expect(visible(cells(el)[0]!)).toBeCloseTo(target, 1);
});

test("a roll goes on when the number gets another digit", () => {
  const el = create({ trend: 1 });
  el.update(91);
  el.update(96);
  seek(el, 450);
  el.update(106); // The 6 doesn't change
  expect(visible(cells(el).at(-1)!)).toBeCloseTo(3.25, 1);
});

// The clock stands still while measuring. Otherwise a slow machine looks like a jump.
test.each([undefined, 1, -1, 0])("updates in the middle of a roll never jump, with trend %s", (trend) => {
  const el = create({ trend, transformTiming: { ...NumberFlood.defaultProps.transformTiming, duration: 200 } });
  const digits = () => cells(el).filter((cell) => cell.querySelector(".strip"));
  el.update(5000);
  [5137, 5274, 4999, 5000, 12, 987, 13370, 13371, 9, 10, 8888, 9111].forEach((value, i) => {
    const before = digits().map((cell) => ({ cell, digit: visible(cell) }));
    const running = new Set(animations(el));
    el.update(value);
    for (const animation of animations(el))
      if (!running.has(animation)) {
        animation.pause();
        animation.currentTime = 0;
      }
    for (const { cell, digit } of before) {
      if (!cell.isConnected) continue;
      const distance = Math.abs(visible(cell) - digit);
      expect(Math.min(distance, 10 - distance)).toBeLessThan(0.05);
    }
    for (const animation of animations(el)) animation.currentTime = 10 + ((i * 37) % 120);
  });
});

test("very fast updates end on the right number", async () => {
  const el = create({ transformTiming: { duration: 200, easing: "ease-out" } });
  for (let value = 0; value < 3000; value += 137) {
    el.update(value);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await vi.waitFor(() => expect(text(el)).toBe("2,877"));
});
