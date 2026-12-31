import { flushSync, mount, unmount } from "svelte";
import { afterEach, expect, test, vi } from "vitest";
// @ts-ignore Only Svelte's own tools can type .svelte files
import Counter from "./Counter.svelte";

let app: any;
afterEach(() => unmount(app));

const element = () => document.querySelector("number-flood")! as any;
const text = () =>
  [...element().shadowRoot.querySelectorAll(".n > span:not(.gone)")]
    .map((cell: Element) => (cell.querySelector(".strip") ?? cell).textContent)
    .join("");

test("renders, updates, binds the element and sends events", async () => {
  const onfinish = vi.fn();
  app = mount(Counter, { target: document.body, props: { onfinish } });
  flushSync();
  expect(text()).toBe("1,200%!");
  expect(app.change.element()).toBe(element());
  expect(element().className).toBe("big");
  expect(element()).toMatchObject({ trend: 1, animated: true, noSlide: true, slideSiblings: true, respectMotionPreference: false, spinTiming: { duration: 40 }, opacityTiming: { duration: 30 } });
  app.change.value();
  flushSync();
  await vi.waitFor(() => expect(onfinish).toHaveBeenCalledTimes(1));
  expect(text()).toBe("1,300%!");
  // Mutating format in-place alone (without changing other props) must still trigger a reactive update
  app.change.format();
  flushSync();
  await vi.waitFor(() => expect(text()).toBe("13!"));
  app.change.other();
  flushSync();
  await null;
  expect(element()).toMatchObject({ trend: 0, animated: false, noSlide: false, slideSiblings: false, respectMotionPreference: true, digits: { 0: { max: 5 } } });
});
