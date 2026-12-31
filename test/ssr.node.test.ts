import { expect, test } from "vitest";

test("can be imported without a DOM", async () => {
  expect(typeof HTMLElement).toBe("undefined");
  const { default: NumberFlood } = await import("../src/index");
  expect(NumberFlood.defaultProps.transformTiming.duration).toBe(900);
});

test("formats plain text for servers", async () => {
  const { formatToText } = await import("../src/index");
  const options = { locales: "en-US", format: { style: "percent" }, numberPrefix: "~", numberSuffix: "!" } as const;
  expect(formatToText(12, options)).toBe("~1,200%!");
});
