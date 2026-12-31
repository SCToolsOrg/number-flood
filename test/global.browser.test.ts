import { expect, test, vi } from "vitest";
import url from "../dist/number-flood.global.js?url";

test("the script-tag build registers the element and only adds NumberFlood to the page", async () => {
  document.body.innerHTML = `<number-flood value="1234" locales="en-US"></number-flood>`;
  const before = new Set(Object.getOwnPropertyNames(window));
  const script = document.createElement("script"); // Not a module
  script.src = url;
  await new Promise((resolve, reject) => {
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
  expect(Object.getOwnPropertyNames(window).filter((name) => !before.has(name))).toEqual(["NumberFlood"]);
  const el = document.querySelector("number-flood")!;
  expect(el).toBeInstanceOf((window as any).NumberFlood);
  await vi.waitFor(() => expect(el.shadowRoot!.querySelectorAll(".strip")).toHaveLength(4));
  el.update(1235);
  expect(el.shadowRoot!.getAnimations()).toHaveLength(1);
});
