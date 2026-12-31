import { act, createElement as h, createRef, StrictMode, useLayoutEffect, useState } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import NumberFlood, { type NumberFloodElement, type NumberFloodProps } from "../dist/react.js";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root | undefined;
beforeEach(() => document.body.append((container = document.createElement("div"))));
afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const element = () => container.querySelector<NumberFloodElement>("number-flood")!;
const text = () =>
  [...element().shadowRoot!.querySelectorAll(".n > span:not(.gone)")]
    .map((cell) => (cell.querySelector(".strip") ?? cell).textContent)
    .join("");
const strict = (props: NumberFloodProps) => h(StrictMode, null, h(NumberFlood, props));
const render = (props: NumberFloodProps) => act(async () => (root ??= createRoot(container)).render(strict(props)));
afterEach(() => (root = undefined));

test("renders, updates and sends events", async () => {
  const onAnimationsStart = vi.fn();
  const onAnimationsFinish = vi.fn();
  const ref = createRef<NumberFloodElement>();
  const props = {
    ref, locales: "en-US", numberSuffix: "!", className: "big", id: "n", trend: 1, noSlide: true,
    transformTiming: { duration: 50 }, onAnimationsStart, onAnimationsFinish,
  };
  await render({ ...props, value: 12, format: { style: "percent" } });
  expect(text()).toBe("1,200%!");
  expect(ref.current).toBe(element());
  expect(element().className).toBe("big");
  expect(element().id).toBe("n");
  expect(element().noSlide).toBe(true);
  expect(element().trend).toBe(1);
  expect(onAnimationsStart).not.toHaveBeenCalled();
  await render({ ...props, value: 13, format: { style: "percent" } });
  expect(onAnimationsStart).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(onAnimationsFinish).toHaveBeenCalledTimes(1));
  expect(text()).toBe("1,300%!");
});

test("removed props go back to their defaults", async () => {
  await render({ value: 1, locales: "en-US", numberPrefix: "$", animated: false, respectMotionPreference: false, noSlide: true, trend: -1 });
  await render({ value: 1, locales: "en-US" });
  expect(text()).toBe("1");
  expect(element().animated).toBe(true);
  expect(element().respectMotionPreference).toBe(true);
  expect(element().noSlide).toBe(false);
  expect(element().trend).toBeUndefined();
});

test("doesn't do the number again when only the parent renders", async () => {
  const props = () => ({ value: 5, locales: "en-US", format: { style: "percent" } }) as const;
  await render(props());
  const update = vi.spyOn(element(), "update");
  await render(props());
  expect(update).not.toHaveBeenCalled();
});

test("hydrates server HTML without errors, with every prop and event", async () => {
  const errors = vi.spyOn(console, "error");
  const onAnimationsFinish = vi.fn();
  let add!: () => void;
  const App = () => {
    const [value, set] = useState(12);
    add = () => set(value + 1);
    return h(NumberFlood, { value, locales: "en-US", format: { style: "percent" }, trend: 0, transformTiming: { duration: 50 }, onAnimationsFinish });
  };
  container.innerHTML = renderToString(h(App));
  expect(container.innerHTML).toMatch(/^<number-flood><span style="[^"]+">1,200%<\/span><\/number-flood>$/);
  const before = element().firstElementChild!.getBoundingClientRect();
  const row = container.getBoundingClientRect().height;
  root = await act(async () => hydrateRoot(container, h(App)));
  expect(text()).toBe("1,200%");
  const after = element().getBoundingClientRect();
  expect(container.getBoundingClientRect().height).toBeCloseTo(row, 0); // The page around it doesn't shift
  expect(after.height).toBeCloseTo(before.height, 0);
  expect(after.top).toBeCloseTo(before.top, 0);
  expect(Math.abs(after.width - before.width)).toBeLessThan(2);
  await act(async () => add());
  await vi.waitFor(() => expect(onAnimationsFinish).toHaveBeenCalledTimes(1));
  expect(text()).toBe("1,300%");
  expect(errors).not.toHaveBeenCalled();
});

test("passes on every property of the element", async () => {
  const digits = { 0: { max: 5 } };
  const spinTiming = { duration: 400 };
  const opacityTiming = { duration: 200, easing: "ease-out" };
  await render({ value: 1, digits, spinTiming, opacityTiming, slideSiblings: true, animated: false, respectMotionPreference: false });
  expect(element()).toMatchObject({ digits, spinTiming, opacityTiming, slideSiblings: true, animated: false, respectMotionPreference: false });
});

test("shows the first number right away, and measures all changes of a render together", async () => {
  const sizes: number[] = [];
  let set!: (value: number) => void;
  const App = () => {
    const [value, change] = useState(1);
    set = change;
    useLayoutEffect(() => void sizes.push(container.querySelectorAll(".n, number-flood")[0]!.getBoundingClientRect().width), []);
    return h("div", null, [1, 2, 3].map((key) => h("div", { key }, h(NumberFlood, { value, locales: "en-US" }))));
  };
  await act(async () => (root = createRoot(container)).render(h(App)));
  expect(sizes[0]).toBeGreaterThan(0);
  const log: string[] = [];
  const measure = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    log.push("read");
    return measure.call(this);
  });
  const dataDesc = Object.getOwnPropertyDescriptor(CharacterData.prototype, "data")!;
  vi.spyOn(CharacterData.prototype, "data", "set").mockImplementation(function (this: CharacterData, v: string) {
    log.push("write");
    dataDesc.set!.call(this, v);
  });
  await act(async () => set(2));
  expect(log.filter((entry, i) => entry !== log[i - 1])).toEqual(["read", "write", "read"]);
  expect(element().shadowRoot!.querySelector(".size")!.textContent).toBe("2");
});

test("re-renders when inherited format options change", async () => {
  await render({ value: 1234, locales: "en-US", animated: false, format: Object.create({ useGrouping: false }) });
  expect(text()).toBe("1234");
  await render({ value: 1234, locales: "en-US", animated: false, format: Object.create({ useGrouping: true }) });
  expect(text()).toBe("1,234");
});
