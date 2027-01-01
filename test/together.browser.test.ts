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
const settle = (el: NumberFlood) => animations(el).forEach((animation) => animation.finish());
const text = (el: NumberFlood) => cells(el).map((cell) => (cell.querySelector(".strip") ?? cell).textContent).join("");
const css = (textContent: string) => {
  const style = Object.assign(document.createElement("style"), { textContent });
  document.body.append(style);
  return style;
};
const wrap = (parent: HTMLElement, className = "") => {
  const div = Object.assign(document.createElement("div"), { className });
  parent.append(div);
  return div;
};
// Digits are centered in their column, and text starts at its left edge.
const anchor = (cell: HTMLElement) => {
  const { left, width } = cell.getBoundingClientRect();
  return cell.querySelector(".strip") ? left + width / 2 : left;
};
/** Whatever changes, what stays in the number starts exactly where it was on screen. */
const expectNoJump = async (el: NumberFlood, change: () => unknown, tolerance = 0.6, cell = cells(el).at(-1)!) => {
  const before = anchor(cell);
  await change();
  freeze([el]);
  expect(Math.abs(anchor(cell) - before)).toBeLessThan(tolerance);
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

test("analytical layout matches real DOM measurements across repeated multi-step jumps and alignments", async () => {
  const seq = [500, 12345, 999, 876543, 12, 1000, 99999];
  for (const align of ["left", "center", "right"]) {
    for (const font of ["40px Arial", "40px Georgia"]) {
      const parent = row(`text-align: ${align}; font: ${font}`);
      const el = create(parent, seq[0]!, { numberSuffix: " pts" });
      for (let i = 1; i < seq.length; i++) {
        const before = new Map(cells(el).map((cell) => [cell, anchor(cell)]));
        el.update(seq[i]!);
        // Freeze at t=0: every kept cell should still be at its exact pre-update visual anchor
        freeze([el], 0);
        for (const cell of cells(el))
          if (before.has(cell)) expect(Math.abs(anchor(cell) - before.get(cell)!)).toBeLessThan(0.2);
        // Advance halfway to test interrupted slides & fades on the next iteration
        freeze([el], 250);
      }
    }
  }
});

test("subsequent updates skip getBoundingClientRect once glyph metrics are cached", async () => {
  const els = Array.from({ length: 5 }, () => create(row(), 100, { numberSuffix: " pts" }));
  // First animated update probes glyph & symbol metrics
  for (const el of els) el.value = 1234;
  await null;
  const spy = vi.spyOn(Element.prototype, "getBoundingClientRect");
  // Subsequent updates (both same-shape and shape-changing) should need zero DOM layout reads
  for (const value of [1250, 98765, 42]) {
    for (const el of els) el.value = value;
    await null;
  }
  expect(spy).not.toHaveBeenCalled();
});

test("all numbers are measured before any of them changes on initial measurement", async () => {
  const els = Array.from({ length: 5 }, () => create(row(), 1));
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

test("invalidates cached metrics when font size changes", async () => {
  const parent = row("font: 20px Arial");
  const el = create(parent, 100, { numberSuffix: " pts" });
  el.update(200); // Warm up metrics at 20px
  parent.style.fontSize = "60px";
  // Wait a frame for ResizeObserver to fire
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  await expectNoJump(el, () => el.update(1000), 0.5);
});

test.each(["animated", "noSlide"] as const)("turning %s off and on after shape changes does not throw or use stale layout", (prop) => {
  const el = create(row(), 1);
  el.update(12);
  el[prop] = !el[prop];
  el.update(1234);
  el[prop] = !el[prop];
  expect(() => el.update(123)).not.toThrow();
});

test("a digit that returns with no-slide goes on with its roll", () => {
  const el = create(row(), 115);
  el.update(5);
  freeze([el], 500);
  el.noSlide = true;
  el.update(105); // The tens were already rolling to 0
  expect(cells(el)[1]!.querySelector(".strip")!.getAnimations()).toHaveLength(1);
});

test("respects roundingIncrement, mutable locale arrays, and inherited format options", () => {
  const el = create(row(), 0, { format: { maximumFractionDigits: 0, roundingIncrement: 5 } as Intl.NumberFormatOptions });
  el.update(12);
  expect(cells(el).map((cell) => (cell.querySelector(".size") ?? cell).textContent).join("")).toBe("10");

  const locales = ["en-US"];
  const el2 = create(row(), 1234, { locales, animated: false });
  locales[0] = "de-DE";
  el2.update(1234);
  expect(text(el2)).toBe("1.234");

  const el3 = create(row(), 1, { format: {}, animated: false });
  el3.format = Object.create({ minimumIntegerDigits: 4 });
  el3.update(1);
  expect(text(el3)).toBe("0,001");
});

test("disappearing digits keep exact vertical and horizontal position even mid-slide", () => {
  const el = create(row(), 1);
  el.update(12);
  settle(el);
  el.update(123);
  freeze([el], 250);
  const tens = cells(el)[1]!;
  const before = tens.getBoundingClientRect();
  el.update(3);
  freeze([el]);
  const after = tens.getBoundingClientRect();
  expect(after.left).toBeCloseTo(before.left, 0);
  expect(after.top).toBeCloseTo(before.top, 0);
});

test("handles host direction: rtl, dynamic parent text-align changes, and reparenting cleanly", async () => {
  const rtlEl = create(row(), 1, { numberSuffix: " pts" });
  rtlEl.style.direction = "rtl";
  for (const value of [12, 123]) {
    rtlEl.update(value);
    settle(rtlEl);
  }
  const firstDigit = cells(rtlEl)[0]!;
  const beforeLeft = firstDigit.getBoundingClientRect().left;
  rtlEl.update(23);
  freeze([rtlEl]);
  expect(firstDigit.getBoundingClientRect().left).toBeCloseTo(beforeLeft, 0);

  const parent = row("text-align: left");
  const el = create(parent, 1, { numberSuffix: " pts" });
  el.update(12);
  settle(el);
  parent.style.textAlign = "right";
  await expectNoJump(el, () => el.update(123), 0.5);
});

test("preserves custom part opacity on removal and clears returning fade under noSlide", () => {
  const style = css("number-flood::part(integer-digit) { opacity: 0.25 }");
  const el = create(row(), 1);
  el.update(12);
  settle(el);
  el.update(2);
  freeze([el]);
  expect(Number(getComputedStyle(el.shadowRoot!.querySelector(".gone")!).opacity)).toBeCloseTo(0.25, 2);

  style.remove();
  const el2 = create(row(), 12);
  el2.update(1);
  freeze([el2], 500);
  el2.noSlide = true;
  el2.update(12);
  expect(Number(getComputedStyle(cells(el2)[0]!).opacity)).toBeCloseTo(1, 2);
});

test("dispatches animationsfinish after locale switch with paused roll or failed format update", async () => {
  const [el, el2] = [create(row(), 1), create(row(), 1)];
  const [finish, finish2] = [vi.fn(), vi.fn()];
  el!.addEventListener("animationsfinish", finish);
  el!.update(9);
  freeze([el!], 250);
  el!.locales = "ar-EG";
  el!.update(9);
  settle(el!);
  await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1));

  el2!.addEventListener("animationsfinish", finish2);
  el2!.update(9);
  el2!.format = { style: "currency" };
  expect(() => el2!.update()).toThrow(TypeError);
  settle(el2!);
  await vi.waitFor(() => expect(finish2).toHaveBeenCalledTimes(1));
});

test("a font size change in the same task or microtask as a digit count change does not make digits jump", async () => {
  for (const [fromSize, toSize] of [["32px", "50px"], ["50px", "32px"]] as const)
    for (const target of [91234, 999])
      for (const viaMicrotask of [false, true]) {
        const parent = row(`font: ${fromSize} Arial`);
        const el = create(parent, 1234);
        el.update(5678); // Learn the widths at fromSize
        settle(el);
        parent.style.fontSize = toSize; // No frame in between, so ResizeObserver has not run
        await expectNoJump(el, () => {
          if (!viaMicrotask) return el.update(target);
          el.value = target;
          return null;
        });
      }
});

test.each([
  ["fontWeight", "800"],
  ["letterSpacing", "4px"],
  ["fontFamily", "Georgia"],
  ["fontFamily", "Courier New"],
] as const)("a style change that keeps the height does not leave stale widths on first or second update: %s %s", async (name, value) => {
  const parent = row("font: 400 40px Arial");
  const el = create(parent, 1234);
  el.update(5678);
  settle(el);
  parent.style[name] = value;
  for (const target of [91234, 191234]) {
    await expectNoJump(el, () => el.update(target));
    settle(el);
  }
});

test("invalid opacityTiming does not break unrelated counters in the same batch", async () => {
  const report = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
  const a = create(row(), 1);
  const b = create(row(), 2);
  const start = vi.fn();
  b.addEventListener("animationsstart", start);
  a.opacityTiming = { duration: -1 };
  a.value = 11;
  b.value = 22;
  await null;
  expect(report).toHaveBeenCalledTimes(1);
  expect(b.shadowRoot!.querySelector(".probe")).toBeNull();
  expect(start).toHaveBeenCalledTimes(1);
  expect(cells(b)).toHaveLength(2);
});

test("same-shape update detects font swap and dynamic ::part() rules", async () => {
  const parent = row("font: 60px Arial");
  const el = create(parent, 1111);
  el.update(2222);
  settle(el);
  parent.style.fontFamily = "Georgia, serif";
  const beforeWidth = el.getBoundingClientRect().width;
  el.update(1111);
  // Stale tabular cache would skip updating .size until the roll settles
  expect(cells(el).map((c) => c.querySelector(".size")?.textContent ?? c.textContent)).toEqual(["1", ",", "1", "1", "1"]);
  // On systems with proportional Georgia, width also shrinks immediately (Linux fallback fonts can be tabular)
  const probe = Object.assign(document.createElement("span"), { style: "font: 60px Georgia, serif" });
  document.body.append(probe);
  probe.textContent = "2222";
  const w2 = probe.getBoundingClientRect().width;
  probe.textContent = "1111";
  const w1 = probe.getBoundingClientRect().width;
  probe.remove();
  if (w2 - w1 > 10) expect(el.getBoundingClientRect().width).toBeLessThan(beforeWidth - 10);

  css(".big number-flood::part(digit) { font-size: 100px } .bold-sym number-flood::part(symbol) { font-weight: 900 }");
  const parent2 = row("font: 60px Arial");
  const el2 = create(parent2, 222);
  el2.update(333);
  settle(el2);
  parent2.className = "big";
  await expectNoJump(el2, () => el2.update(1333));

  const parent3 = row("font: 400 40px Arial");
  const el3 = create(parent3, 123, { numberPrefix: "W" });
  el3.update(456);
  settle(el3);
  parent3.className = "bold-sym";
  await expectNoJump(el3, () => el3.update(1456));
});

test("re-enabling animation after a font-size change snaps cleanly", async () => {
  const parent = row("font: 60px Arial");
  const el = create(parent, 11);
  el.update(12);
  settle(el);
  parent.style.fontSize = "120px";
  el.animated = false;
  el.update(22);
  el.animated = true;
  el.update(222);
  settle(el);
  await expectNoJump(el, () => el.update(2222));
});

test("a hidden counter that is revealed snaps cleanly", async () => {
  const parent = row("display: none");
  const el = create(parent, 1);
  el.update(2);
  parent.style.display = "block";
  await expectNoJump(el, () => el.update(12));
});

test("enabling noSlide cancels the lingering slide of digits that stay", () => {
  const el = create(row(), 1);
  el.update(2);
  settle(el);
  el.update(12);
  el.noSlide = true;
  el.update(3);
  expect(cells(el)[0]!.getAnimations()).toHaveLength(0);
});

test("handles repeated Intl literals, resetting array locales to undefined, and formatter retry errors", () => {
  const format = { notation: "compact", compactDisplay: "long", style: "unit", unit: "liter", unitDisplay: "long" } as const;
  const el = create(row(), 123456, { format, animated: false });
  el.update(1);
  el.update(123456);
  expect(text(el)).toBe("123 thousand liters");

  const el2 = create(row(), 1234, { locales: ["de-DE"], animated: false });
  expect(text(el2)).toBe("1.234");
  el2.locales = undefined;
  el2.update(2345);
  expect(text(el2)).toBe(new Intl.NumberFormat(undefined).format(2345));

  // A wrong format keeps throwing instead of poisoning the cache
  const el3 = create(row(), 1);
  el3.format = { style: "currency" };
  expect(() => el3.update()).toThrow(TypeError);
  expect(() => el3.update()).toThrow(TypeError);
});

test("overshooting easing preserves visual continuity on mid-slide interruption", async () => {
  const el = create(row(), 2, { transformTiming: { duration: 1000, easing: "linear(0, 1.25, 1)" } });
  el.update(12);
  freeze([el], 500); // progress = 1.25 (overshoot!)
  await expectNoJump(el, () => el.update(112));
});

test("externally cancelling roll or fade-out cleans up visual state", async () => {
  const el = create(row(), 11);
  el.update(1);
  animations(el).forEach((animation) => animation.cancel());
  await vi.waitFor(() => expect(el.shadowRoot!.querySelectorAll(".gone")).toHaveLength(0));
  expect(text(el)).toBe("1");
});

test.each([
  ["absolute right", "position:absolute;right:0"],
  ["auto margins", "display:block;width:fit-content;margin:0 auto"],
  ["translate centre", "position:absolute;left:50%;transform:translateX(-50%)"],
  ["block host", "display:block;text-align:center"],
  ["min-width", "min-width:220px;text-align:right"],
  ["float", "float:right"],
])("digits keep their place when the digit count changes: %s", async (_, cssText) => {
  const el = create(row("font: 32px Arial; position: relative; width: 640px; height: 60px"), 1234);
  el.style.cssText = cssText;
  for (const value of [1235, 12345, 99, 55555555, 5]) {
    settle(el);
    await expectNoJump(el, () => el.update(value), 1.5);
  }
});

const column = "display: flex; flex-direction: column; align-items: center; width: 640px";
test.each<[string, () => HTMLElement, number[]]>([
  ["narrow centred parent, Arial", () => row("font: 32px Arial; width: 80px; text-align: center"), [12, 123, 1234568, 7, 1234568]],
  ["narrow centred parent, Georgia", () => row("font: 32px Georgia; width: 80px; text-align: center"), [12, 123, 1234568, 7, 1234568]],
  ["shrink-wrapped div centred by a flex column", () => wrap(row(`font: 32px Arial; ${column}`)), [1234, 1235, 12345, 99, 55555555]],
  // At 40px Arial, 12 is ~44.5px wide
  ["fixed parent as wide as one of the values", () => row("width: 45px; text-align: center"), [1, 12, 123456, 7]],
  ["fixed width from a stylesheet", () => {
    css(".fixed-ib { display: inline-block; width: 45px; text-align: center; }");
    return wrap(row(), "fixed-ib");
  }, [1, 12, 1234567, 7]],
])("digits keep their place in a container: %s", async (_, container, [first, ...values]) => {
  const el = create(container(), first!);
  for (const value of values) {
    settle(el);
    await expectNoJump(el, () => el.update(value), 1.5);
  }
});

// Each returns where the number goes, and what changes right before an update.
test.each<[string, number[], () => [HTMLElement, () => unknown], number?]>([
  ["justify-content", [1, 12, 123], () => {
    const parent = row("display: flex; justify-content: flex-start");
    return [parent, () => (parent.style.justifyContent = "center")];
  }, 0.6],
  ["width", [12, 123, 1234567], () => {
    const parent = row("width: 640px; text-align: center");
    return [parent, () => (parent.style.width = "120px")];
  }],
  ["align-items of a grandparent", [12, 123, 123456], () => {
    const parent = row(column);
    return [wrap(parent), () => (parent.style.alignItems = "flex-start")];
  }],
  ["width through a custom property", [12, 123, 1234567], () => {
    css(".var-box { width: var(--w, 640px); text-align: center; }");
    const parent = row();
    parent.className = "var-box";
    return [parent, () => parent.style.setProperty("--w", "120px")];
  }],
  ["padding", [12, 123, 1234567], () => {
    const parent = row("width: 640px; box-sizing: border-box; text-align: center");
    return [parent, () => (parent.style.paddingInline = "260px")];
  }],
  // A shrink-wrapped wrapper that gets a width. At 39.2px Arial, 12345 is ~119.97px wide.
  ...["inline", ".sw-var", "body"].map((where): [string, number[], () => [HTMLElement, () => unknown]] => [
    `shrink-wrapping, custom property on ${where}`, [1234, 12345, 1234567], () => {
      const style = css(".sw-var { display: inline-block; width: var(--w, auto); text-align: center; }");
      const wrapper = wrap(row("font: 39.2px Arial; text-align: center; width: 640px"), "sw-var");
      return [wrapper, () => (where === "inline" ? wrapper.style.setProperty("--w", "120px") : (style.textContent += ` ${where} { --w: 120px; }`))];
    },
  ]),
])("digits keep their place when the container changes in the same task: %s", async (_, [first, second, last], setup, tolerance = 1.5) => {
  const [parent, change] = setup();
  const el = create(parent, first!);
  el.update(second!);
  settle(el);
  change();
  await expectNoJump(el, () => el.update(last!), tolerance);
});

test("a changed alignment is not missed by an update that keeps the width", async () => {
  const parent = row("font: 40px Courier New; text-align: right");
  const el = create(parent, 1);
  el.update(123);
  settle(el);
  parent.style.textAlign = "center";
  el.update(1.5); // Needs a new measurement for the decimal separator
  settle(el);
  await expectNoJump(el, () => el.update(1), 0.6, cells(el)[0]!);
});

test("notifies previous owner when another slideSiblings counter takes over a shared sibling", () => {
  const parent = row();
  const a = create(parent, 9, { slideSiblings: true });
  const b = create(parent, 9, { slideSiblings: true });
  Object.assign(wrap(parent), { textContent: "tail" }).style.display = "inline-block";

  const events: string[] = [];
  a.addEventListener("animationsstart", () => events.push("start"));
  a.addEventListener("animationsfinish", () => events.push("finish"));

  // Update `a` and finish everything it owns EXCEPT its slide on the sibling
  a.update(10);
  [...a.shadowRoot!.getAnimations(), ...b.getAnimations()].forEach((anim) => anim.finish());
  expect(events).toEqual(["start"]);
  // Now `b` takes over sliding the sibling — `a` has no remaining running animations and must emit animationsfinish
  b.update(10);
  expect(events).toEqual(["start", "finish"]);
  // Subsequent update on `a` should emit animationsstart again
  a.update(11);
  expect(events).toEqual(["start", "finish", "start"]);
});

test("a dynamic ::part(group) font-size change is detected even when a suffix is present", async () => {
  css(".huge-group number-flood::part(group) { font-size: 120px }");
  const parent = row();
  const el = create(parent, 1234, { numberSuffix: " pts" });
  el.update(12345);
  settle(el);
  parent.className = "huge-group";
  await expectNoJump(el, () => el.update(123456), 1.5);
});

test("parts with CSS margins do not jump on repeated or dynamic updates", async () => {
  css(".margined number-flood::part(digit) { margin-inline: 4px }");
  const parent = row();
  parent.className = "margined";
  const el = create(parent, 1.23, { format: { minimumFractionDigits: 2 } });
  el.update(2.34);
  settle(el);
  await expectNoJump(el, () => el.update(3.45));

  // Adding margins dynamically after caching also stays smooth
  const parent2 = row();
  const el2 = create(parent2, 1.23, { format: { minimumFractionDigits: 2 } });
  el2.update(2.34);
  settle(el2);
  parent2.className = "margined";
  await expectNoJump(el2, () => el2.update(3.45));
});

test("skips valueless microtask renders", async () => {
  const el = document.createElement("number-flood");
  document.body.append(el);
  el.locales = "en-US";
  await null;
  expect(el.shadowRoot).toBeNull();
  el.value = 42;
  await null;
  expect(text(el)).toBe("42");
});

test("avoids lossy formatter cache keys", () => {
  const el = create(row(), 1234, { format: {}, animated: false });
  el.format = Object.defineProperty({}, "useGrouping", { value: false, enumerable: false });
  el.update(1234);
  expect(text(el)).toBe("1234");

  const el2 = create(row(), 1234, { locales: ["en-US", "de-DE"], animated: false });
  expect(text(el2)).toBe("1,234");
  el2.locales = "en-US,de-DE";
  expect(() => el2.update(1234)).toThrow(RangeError);
});
