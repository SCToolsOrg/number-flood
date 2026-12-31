// A light animated number with NumberFlow's API (https://number-flow.barvian.me).
// Each digit is one strip with only the numbers it rolls through, moved by a single transform animation.
// When a number changes, everything in it slides to its new place, new parts fade in and old ones fade out. That takes some measuring,
// so pages that update many numbers at once can turn it off with the "no-slide" attribute.
// Add "slide-siblings" to also slide the elements that come after the number in the same parent.
// Those can't be "display: inline", because CSS transforms don't move inline elements.

export type Value = number | bigint | `${number}`;
export type Format = Intl.NumberFormatOptions;
export type Digits = Record<number, { max?: number }>;
/** Above 0 digits roll up, below 0 they roll down, and at 0 each digit takes its own direction. */
export type Trend = number | ((oldValue: number, value: number) => number);

/** What the framework components take, besides the usual attributes. */
export interface Props {
  value: Value;
  locales?: Intl.LocalesArgument;
  format?: Format;
  numberPrefix?: string;
  numberSuffix?: string;
  trend?: Trend;
  digits?: Digits;
  transformTiming?: EffectTiming;
  animated?: boolean;
  /** Set to false to animate even when the user asked their system for reduced motion. */
  respectMotionPreference?: boolean;
  /** Only rolls the digits, without measuring. Everything else goes to its new place right away. */
  noSlide?: boolean;
  /** Also slides the elements that come after the number in the same parent. */
  slideSiblings?: boolean;
}

export { formatToText, type FormatOptions } from "./format.js";

type Key = string | number; // Digits use their position, text uses a name
type Part = { digit: number; pos: number; key: number } | { text: string; type: string; pos?: undefined; key: string };
type Place = { el: Element; width: number; x: number; top: number }; // The top is relative to the number

interface Cell {
  el: HTMLElement;
  size: HTMLElement;
  strip: HTMLElement;
  digit: number; // Where it is, or where it's rolling to
  steps: number; // How many digits the last update rolls through, for #slide
  roll?: Roll;
}

interface Roll {
  animation: Animation;
  path: number[]; // The digits it passes, in order
  start: number; // Where in the path it began. Not a whole number when it took over from another roll.
  direction: number;
}

const CSS_TEXT = `
  :host { display: inline-block; direction: ltr; white-space: nowrap; line-height: 1;
    --k: round(nearest, calc(var(--number-flow-mask-height, 0.25em) / 2), 1px);
    --row: calc(1em + 2 * var(--k)); }
  .n { position: relative; display: flex; align-items: baseline; padding-block: var(--k); overflow-y: clip; }
  .n > span { display: block; position: relative; height: var(--row); line-height: var(--row); white-space: pre; }
  .n > .gone { position: absolute; pointer-events: none; }
  /* The final digit sets the width. The strip rolls on top of it, centered, and never affects the layout. */
  .size { visibility: hidden; }
  /* As wide as its widest digit. Anything more would make a page scroll sideways when the number is at its edge. */
  .strip { position: absolute; top: 0; left: 50%; width: max-content; translate: -50% 0; text-align: center; pointer-events: none; }`;

const make = (className: string, text = "") =>
  Object.assign(document.createElement("span"), { className, textContent: text });

/** One update of one number, on its way through show(). */
interface Update {
  parts: Part[];
  shape: string;
  newGlyphs: boolean;
  first: boolean;
  animate: boolean;
  trend: number;
  before?: Map<Key | Element, Place>; // Only when things slide
  opacities: Map<Key, number>; // Of the parts that leave or return
  back: { el: HTMLElement; key: Key }[]; // Parts that return before they have faded out
  removed: Key[];
  after?: Map<Key | Element, Place>;
  host?: DOMRect; // Where the whole number was
  scale: number;
  boxLeft: number;
}

const waiting = new Set<NumberFlood>(); // Numbers that change in the next microtask, all together

const slides = new WeakMap<Element, Animation>(); // Element -> its running slide
const fades = new WeakMap<Element, Animation>(); // Kept apart, so that a new slide doesn't end a fade

// Every property a page can set before this script has loaded.
const PROPS = [
  "value", "locales", "format", "numberPrefix", "numberSuffix", "trend", "digits", "transformTiming",
  "animated", "respectMotionPreference", "noSlide", "slideSiblings",
] as const;

// Servers have no HTMLElement. The class only has to exist there, so that importing it works.
const Base = typeof HTMLElement === "undefined" ? (class {} as typeof HTMLElement) : HTMLElement;

export default class NumberFlood extends Base {
  static defaultProps = {
    transformTiming: {
      duration: 900,
      // The start of NumberFlow's spring: quick, then a long soft landing.
      easing:
        "linear(0,.005,.019,.039,.066,.096,.129,.165,.202,.24,.278,.316,.354,.39,.426,.461,.494,.526,.557,.586,.614,.64,.665,.689,.711,.731,.751,.769,.786,.802,.817,.831,.844,.856,.867,.877,.887,.896,.904,.912,.919,.925,.931,.937,.942,.947,.951,.955,.959,.962,.965,.968,.971,.973,.976,.978,.98,.981,.983,.984,.986,.987,.988,.989,.99,.991,.992,.992,.993,.994,.994,.995,.995,.996,.996,.9963,.9967,.9969,.9972,.9975,.9977,.9979,.9981,.9982,.9984,.9985,.9987,.9988,.9989,1)",
    } as EffectTiming,
    trend: ((oldValue, value) => Math.sign(value - oldValue)) as Trend,
    animated: true,
    respectMotionPreference: true,
  };

  static observedAttributes = ["value", "locales", "number-prefix", "number-suffix"];

  // All of these are accessors and not fields, because Svelte only sets properties that have a setter.
  accessor trend: Trend | undefined = NumberFlood.defaultProps.trend;
  accessor digits: Digits | undefined;
  accessor transformTiming: EffectTiming | undefined = NumberFlood.defaultProps.transformTiming;
  /** Set to false to animate even when the user asked their system for reduced motion. */
  accessor respectMotionPreference: boolean = NumberFlood.defaultProps.respectMotionPreference;

  #value?: Value;
  #locales?: Intl.LocalesArgument;
  #format?: Format;
  #numberPrefix?: string;
  #numberSuffix?: string;
  #animated = NumberFlood.defaultProps.animated;
  #pending = false; // Whether a property changed and the number still has to show it
  #moving?: object; // The animations that animationsfinish is waiting for
  #shown?: Value;
  #cells = new Map<number, Cell>();
  #items = new Map<Key, Element>(); // Everything in the number, by key, so it can be found again after a rebuild
  #gone = new Map<Key, { el: HTMLElement; cell?: Cell }>(); // Parts that the number no longer has, while they fade out
  #shape?: string;
  #box?: HTMLElement;
  #internals?: ElementInternals;
  #formatter?: Intl.NumberFormat;
  #formatterKey?: string;
  #glyphs: string[] = []; // The locale's digits, 0 to 9

  constructor() {
    super();
    // Properties that were set before the element was defined hide the accessors. Set them again.
    const self = this as Record<string, unknown>;
    for (const prop of PROPS) {
      if (!Object.hasOwn(this, prop)) continue;
      const value = self[prop];
      delete self[prop];
      self[prop] = value;
    }
  }

  attributeChangedCallback(name: string, _: string | null, text: string | null): void {
    if (name === "value") this.value = text?.trim() ? Number(text) : undefined;
    else if (name === "locales") this.locales = text || undefined;
    else if (name === "number-prefix") this.numberPrefix = text ?? undefined;
    else this.numberSuffix = text ?? undefined;
  }

  // Setting these shows the change in a microtask, so several can be set together, in any order.
  // Use update() to show it right away.
  get value(): Value | undefined {
    return this.#value;
  }

  /** Setting it to undefined or null keeps the current number. */
  set value(value: Value | null | undefined) {
    if (value == null) return;
    this.#value = value;
    this.#schedule();
  }

  get locales(): Intl.LocalesArgument {
    return this.#locales;
  }

  set locales(locales: Intl.LocalesArgument) {
    this.#locales = locales;
    this.#schedule();
  }

  get format(): Format | undefined {
    return this.#format;
  }

  set format(format: Format | undefined) {
    this.#format = format;
    this.#schedule();
  }

  get numberPrefix(): string | undefined {
    return this.#numberPrefix;
  }

  set numberPrefix(prefix: string | undefined) {
    this.#numberPrefix = prefix;
    this.#schedule();
  }

  get numberSuffix(): string | undefined {
    return this.#numberSuffix;
  }

  set numberSuffix(suffix: string | undefined) {
    this.#numberSuffix = suffix;
    this.#schedule();
  }

  get animated(): boolean {
    return this.#animated;
  }

  set animated(animated: boolean) {
    this.#animated = animated;
    if (animated) return;
    this.#finish();
    this.#track();
  }

  get noSlide(): boolean {
    return this.hasAttribute("no-slide");
  }

  set noSlide(on: boolean) {
    this.toggleAttribute("no-slide", on);
  }

  get slideSiblings(): boolean {
    return this.hasAttribute("slide-siblings");
  }

  set slideSiblings(on: boolean) {
    this.toggleAttribute("slide-siblings", on);
  }

  /** Shows a new value right away. Without one, shows the current value with the current format. */
  update(value?: Value): void {
    if (value != null) this.#value = value;
    if (this.#value !== undefined) NumberFlood.#show([this]);
  }

  #schedule(): void {
    if (this.#pending) return;
    this.#pending = true;
    if (!waiting.size) queueMicrotask(NumberFlood.#showWaiting);
    waiting.add(this);
  }

  static #showWaiting(): void {
    const numbers = [...waiting].filter((number) => number.#pending);
    waiting.clear();
    // One number with a wrong format doesn't stop the others.
    for (const round of rounds(numbers)) NumberFlood.#show(round, reportError);
  }

  // Every step is done for all numbers before the next one starts. Reading a position after a change makes the browser
  // do its layout again, so going number by number would do that a few times for each of them.
  static #show(numbers: NumberFlood[], onError?: (error: unknown) => void): void {
    let updates: [NumberFlood, Update][] = [];
    const each = (step: (number: NumberFlood, update: Update) => void) => {
      updates = updates.filter(([number, update]) => {
        try {
          step(number, update);
          return true;
        } catch (error) {
          if (!onError) throw error;
          onError(error);
          return false;
        }
      });
    };
    progresses.clear();
    updates = numbers.map((number) => [number, {} as Update]);
    each((number, update) => Object.assign(update, number.#prepare()));
    each((number, update) => number.#readBefore(update));
    each((number, update) => number.#write(update));
    each((number, update) => number.#readAfter(update, numbers.length > 1));
    each((number, update) => number.#move(update));
    each((number) => number.#track()); // Last, because it runs the page's event listeners
  }

  #prepare(): Update {
    this.#pending = false;
    const value = this.#value!;
    this.#box ??= this.#create();
    const newGlyphs = this.#prepareFormatter();
    const setTrend = this.trend ?? NumberFlood.defaultProps.trend;
    const trend = Math.sign(
      typeof setTrend === "function" ? setTrend(Number(this.#shown ?? value), Number(value)) : setTrend
    );
    this.#shown = value;

    const { parts, text } = this.#split(value);
    // Screen readers get the finished number. The box with the rolling digits is hidden from them.
    this.#internals!.ariaLabel = text;

    // Test environments such as jsdom can't animate.
    const animate = this.#animated && "animate" in this && !(this.respectMotionPreference && prefersReducedMotion());
    if (!animate) this.#finish();
    if (newGlyphs) for (const key of [...this.#gone.keys()]) this.#drop(key);
    const shape = parts.map((part) => (part.pos === undefined ? part.text : "#" + part.pos)).join("|");
    const first = this.#shape === undefined;
    return { parts, shape, newGlyphs, first, animate, trend, opacities: new Map(), back: [], removed: [], scale: 1, boxLeft: 0 };
  }

  #readBefore(update: Update): void {
    if (this.noSlide || !update.animate || update.first) return;
    update.before = this.#measure();
    update.host = this.getBoundingClientRect();
    if (update.shape === this.#shape && !update.newGlyphs) return;
    const keys = new Set(update.parts.map(({ key }) => key));
    for (const [key, el] of this.#items) if (!keys.has(key)) update.opacities.set(key, opacity(el));
    for (const [key, { el }] of this.#gone) if (keys.has(key)) update.opacities.set(key, opacity(el));
  }

  #write(update: Update): void {
    const { parts, shape, newGlyphs, first, animate, trend, before, back, removed } = update;
    if (shape !== this.#shape || newGlyphs) {
      this.#shape = shape;
      const old = this.#cells;
      this.#cells = new Map();
      const oldItems = this.#items;
      this.#items = new Map();
      const els = parts.map((part) => {
        const gone = this.#gone.get(part.key);
        let el: HTMLElement;
        if (part.pos === undefined) {
          // Text that stays keeps its element too, for a fade that is still running.
          el = (oldItems.get(part.key) as HTMLElement | undefined) ?? gone?.el ?? make("");
          if (el.textContent !== part.text) el.textContent = part.text;
          el.setAttribute("part", `symbol ${part.type}`);
        } else {
          // Digits that stay keep their element, so a roll that is still running just goes on.
          const kept = old.get(part.pos) ?? gone?.cell;
          const cell = kept && !newGlyphs ? kept : this.#cell(kept?.digit ?? (first ? part.digit : 0), part.pos);
          this.#cells.set(part.pos, cell);
          el = cell.el;
        }
        if (gone) {
          this.#gone.delete(part.key);
          el.classList.remove("gone");
          el.style.cssText = "";
          back.push({ el, key: part.key });
        }
        this.#items.set(part.key, el);
        return el;
      });
      if (before)
        for (const [key, el] of oldItems) {
          if (this.#items.has(key)) continue;
          el.classList.add("gone");
          this.#gone.set(key, { el: el as HTMLElement, cell: typeof key === "number" ? old.get(key) : undefined });
          removed.push(key);
        }
      this.#box!.replaceChildren(...els, ...[...this.#gone.values()].map(({ el }) => el));
    }
    for (const part of parts)
      if (part.pos !== undefined)
        this.#roll(this.#cells.get(part.pos)!, part.digit, part.pos, animate && !first, trend);
    if (!before) return;
    // The opposite of new digits, which start at 0
    for (const key of removed) if (typeof key === "number") this.#roll(this.#gone.get(key)!.cell!, 0, key, true, trend);
    for (const { el } of before.values()) slides.get(el)?.cancel();
  }

  #readAfter(update: Update, together: boolean): void {
    if (!update.before) return;
    const { left, width } = this.getBoundingClientRect();
    update.scale = width / this.offsetWidth || 1; // The page may be scaled with a transform
    if (together) {
      // Another number can have moved this one, even to the next line. That isn't a reason to slide.
      // On its own, a number moves at most as far as it grew, which is when it's aligned to the right.
      const moved = left - update.host!.left;
      const grew = width - update.host!.width;
      const byOthers = moved - Math.min(Math.max(0, -grew), Math.max(Math.min(0, -grew), moved));
      for (const place of update.before.values()) place.x += byOthers;
    }
    update.boxLeft = this.#box!.getBoundingClientRect().left;
    update.after = this.#measure(false);
  }

  #move({ before, after, back, removed, opacities, scale, boxLeft }: Update): void {
    if (before && after) {
      this.#slide(before, after, scale, boxLeft);
      for (const key of removed) this.#fadeOut(key, opacities.get(key)!);
    }
    for (const { el, key } of back) before ? this.#fadeIn(el, opacities.get(key)!) : fades.get(el)?.cancel();
  }

  #create(): HTMLElement {
    this.#internals = this.attachInternals();
    this.#internals.role = "img";
    const style = document.createElement("style");
    style.textContent = CSS_TEXT;
    const box = document.createElement("div");
    box.className = "n";
    box.ariaHidden = "true";
    this.attachShadow({ mode: "open" }).append(style, box);
    return box;
  }

  // Returns whether the digits are now written with other characters.
  #prepareFormatter(): boolean {
    // Compared by content, because frameworks often pass a new but equal object.
    const key = `${this.locales} ${JSON.stringify(this.format)}`;
    if (key === this.#formatterKey) return false;
    this.#formatterKey = key;
    this.#formatter = new Intl.NumberFormat(this.locales, this.format);
    const { numberingSystem } = this.#formatter.resolvedOptions();
    const all = new Intl.NumberFormat("en", { numberingSystem, useGrouping: false }).format(9876543210);
    const changed = this.#glyphs.length > 0 && this.#glyphs.join("") !== [...all].reverse().join("");
    this.#glyphs = [...all].reverse();
    return changed;
  }

  // Integer digits are counted from the right, so 999 -> 1,000 keeps each digit in its own column.
  #split(value: Value): { parts: Part[]; text: string } {
    const formatted = this.#formatter!.formatToParts(value as number);
    const parts: Part[] = [];
    const prefix = this.numberPrefix ?? "";
    const suffix = this.numberSuffix ?? "";
    // Some digits take two UTF-16 units, so count characters and not the string's length.
    let whole = formatted.reduce((n, p) => n + (p.type === "integer" ? [...p.value].length : 0), 0);
    let fraction = 0;
    let started = false;
    if (prefix) parts.push({ text: prefix, type: "prefix", key: "prefix" });
    for (const { type, value: text } of formatted) {
      if (type === "integer" || type === "fraction") {
        started = true;
        for (const glyph of text) {
          const pos = type === "integer" ? --whole : --fraction;
          parts.push({ digit: this.#glyphs.indexOf(glyph), pos, key: pos });
        }
      } else parts.push({ text, type: /Sign$/.test(type) && type !== "percentSign" ? "sign" : type, key: started ? type + whole : type });
    }
    if (suffix) parts.push({ text: suffix, type: "suffix", key: "suffix" });
    return { parts, text: prefix + formatted.map((p) => p.value).join("") + suffix };
  }

  #cell(digit: number, pos: number): Cell {
    const el = document.createElement("span");
    el.setAttribute("part", `digit ${pos < 0 ? "fraction" : "integer"}-digit`);
    const size = make("size", this.#glyphs[digit]);
    const strip = make("strip", this.#glyphs[digit]);
    el.append(size, strip);
    return { el, size, strip, digit, steps: 0 };
  }

  // Where everything is on screen right now, including slides that are still running.
  // With slide-siblings, what comes after the number in the same row counts too.
  #measure(withGone = true): Map<Key | Element, Place> {
    const items = new Map<Key | Element, Element>(this.#items);
    if (withGone) for (const [key, { el }] of this.#gone) items.set(key, el);
    if (this.slideSiblings)
      for (let el = this.nextElementSibling; el; el = el.nextElementSibling) items.set(el, el);
    const places = new Map<Key | Element, Place>();
    const boxTop = this.#box!.getBoundingClientRect().top;
    for (const [key, el] of items) {
      const { left, top, width } = el.getBoundingClientRect();
      // Digits are centered in their column. Text starts at its left edge.
      places.set(key, { el, width, top: top - boxTop, x: typeof key === "number" ? left + width / 2 : left });
    }
    return places;
  }

  // Starts everything at its old place and moves it to the new one, in time with the digits.
  #slide(before: Map<Key | Element, Place>, after: Map<Key | Element, Place>, scale: number, boxLeft: number): void {
    // What is gone stays where it was on screen, also when the number itself moves.
    for (const [key, { el }] of this.#gone) {
      const { x, top, width } = before.get(key)!;
      const left = typeof key === "number" ? x - width / 2 : x;
      Object.assign(el.style, { left: `${(left - boxLeft) / scale}px`, top: `${top / scale}px`, width: `${width / scale}px` });
    }
    const timing: EffectTiming = { ...this.#timing(), fill: "backwards" }; // Waits at the old place during a delay
    const resizes: { by: number; start: number; end: number }[] = []; // Columns so far that change width. Each one pushes everything after it.
    for (const [key, { el, x, width }] of after) {
      const old = before.get(key);
      if (!old) {
        this.#fadeIn(el, 0);
        continue;
      }
      // A column widens during the first step of its roll and narrows during the last one.
      // Otherwise the wide digits between a 1 and a 9 would overlap.
      const pushes = [...resizes];
      const by = (old.width - width) / scale;
      const steps = typeof key === "number" ? this.#cells.get(key)?.steps : 0;
      if (steps && Math.abs(by) > 0.05) {
        const [start, end] = by < 0 ? [0, 1 / steps] : [1 - 1 / steps, 1];
        resizes.push({ by, start, end });
        pushes.push({ by: by / 2, start, end }); // Its own center only moves half as far
      }
      const pushed = (p: number) =>
        pushes.reduce((sum, { by, start, end }) => sum + by * Math.min(1, Math.max(0, (end - p) / (end - start))), 0);
      // Whatever the columns don't explain: right-aligned text, a new digit, or a slide that was interrupted.
      const rest = (old.x - x) / scale - pushed(0);
      const offsets = [...new Set([0, 1, ...pushes.flatMap(({ start, end }) => [start, end])])].sort((a, b) => a - b);
      const moves = offsets.map((p) => rest * (1 - p) + pushed(p));
      if (moves.every((move) => Math.abs(move) < 0.05)) continue;
      const frames = moves.map((move, i) => ({ offset: offsets[i], transform: `translateX(${move}px)` }));
      slides.get(el)?.cancel(); // Of another number that slides the same sibling
      slides.set(el, animateWith(el, frames, timing));
    }
  }

  // Ends at the page's own opacity for the part, which isn't always 1.
  #fadeIn(el: Element, from: number): void {
    fades.get(el)?.cancel();
    fades.set(el, animateWith(el, [{ offset: 0, opacity: from }], { ...this.#timing(), fill: "backwards" }));
  }

  #fadeOut(key: Key, from: number): void {
    const { el } = this.#gone.get(key)!;
    fades.get(el)?.cancel();
    const fade = animateWith(el, { opacity: [from, 0] }, { ...this.#timing(), fill: "both" });
    fades.set(el, fade);
    fade.onfinish = () => {
      if (this.#gone.get(key)?.el === el && fades.get(el) === fade) this.#drop(key);
    };
  }

  #drop(key: Key): void {
    const { el, cell } = this.#gone.get(key)!;
    this.#gone.delete(key);
    el.remove();
    fades.get(el)?.cancel();
    if (cell) this.#settle(cell);
  }

  #timing(): EffectTiming {
    return this.transformTiming ?? NumberFlood.defaultProps.transformTiming;
  }

  #roll(cell: Cell, to: number, pos: number, animate: boolean, trend: number): void {
    cell.steps = 0;
    if (cell.digit === to) return; // Already there, or on its way
    const direction = trend || Math.sign(to - visibleDigit(cell));
    const { path, start } = departure(cell, direction);
    cell.digit = to;
    cell.size.textContent = this.#glyphs[to]!;
    if (!animate || !direction) return this.#settle(cell);

    const length = (this.digits?.[pos]?.max ?? 9) + 1;
    for (let n = 0; n < length && path.at(-1) !== to; n++)
      path.push((path.at(-1)! + direction + length) % length);
    if (path.at(-1) !== to) path.push(to); // Above this position's max
    const end = path.length - 1;
    if (end === 0) return this.#settle(cell);
    cell.steps = Math.max(1, end - start);

    // Roll a new strip each time. Chrome can keep the old text color on a strip that was animated before.
    cell.roll?.animation.cancel();
    const rows = path.map((digit) => this.#glyphs[digit]);
    if (direction < 0) rows.reverse();
    const strip = make("strip", rows.join("\n"));
    cell.strip.replaceWith(strip);
    cell.strip = strip;
    // In parts of the strip's own height, which the browser reads faster than calc() with a variable.
    const at = (step: number) => `translateY(${((direction > 0 ? -step : step - end) / path.length) * 100}%)`;
    const animation = animateWith(strip, { transform: [at(start), at(end)] }, { ...this.#timing(), fill: "both" });
    cell.roll = { animation, path, start, direction };
    animation.onfinish = () => {
      if (cell.roll?.animation === animation) this.#settle(cell);
    };
  }

  // Shows the digit without rolling.
  #settle(cell: Cell): void {
    cell.strip.textContent = this.#glyphs[cell.digit]!;
    cell.roll?.animation.cancel();
    cell.roll = undefined;
  }

  // The running slides and fades, of the number's own parts and of its siblings.
  #slides(): Animation[] {
    const els = [...this.#items.values(), ...[...this.#gone.values()].map(({ el }) => el)];
    if (this.slideSiblings)
      for (let el = this.nextElementSibling; el; el = el.nextElementSibling) els.push(el);
    return els.flatMap((el) => [slides.get(el) ?? [], fades.get(el) ?? []].flat()).filter((slide) => slide.playState !== "idle" && slide.playState !== "finished");
  }

  // Ends everything that is still moving.
  #finish(): void {
    for (const cell of this.#cells.values()) if (cell.roll) this.#settle(cell);
    for (const key of [...this.#gone.keys()]) this.#drop(key);
    for (const slide of this.#slides()) slide.cancel();
  }

  // Tells the page when the number starts moving and when all of it has stopped.
  // An update in the middle of an animation makes it last longer, but doesn't start another one.
  #track(): void {
    const animations = this.#slides();
    const cells = [...this.#cells.values(), ...[...this.#gone.values()].flatMap(({ cell }) => cell ?? [])];
    for (const { roll } of cells) if (roll) animations.push(roll.animation);
    const wasMoving = this.#moving;
    if (!animations.length) {
      this.#moving = undefined;
      if (wasMoving) this.dispatchEvent(new Event("animationsfinish"));
      return;
    }
    const moving = (this.#moving = {});
    Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (this.#moving !== moving) return;
      this.#moving = undefined;
      this.dispatchEvent(new Event("animationsfinish"));
    });
    if (!wasMoving) this.dispatchEvent(new Event("animationsstart"));
  }
}

// Slide-siblings moves whole elements. When there is another number in them, both would make up for the same distance,
// so those numbers change one after the other.
function rounds(numbers: NumberFlood[]): NumberFlood[][] {
  if (!numbers.some((number) => number.slideSiblings)) return [numbers];
  const result: NumberFlood[][] = [];
  let left = numbers;
  while (left.length) {
    const round: NumberFlood[] = [];
    const later: NumberFlood[] = [];
    const around = new Set<Node>(); // Everything that has a number of this round in it
    const sliding = new Set<Node>(); // The parents whose children are moved in this round
    for (const number of left) {
      const parents: Node[] = [];
      for (let node: Node | null = number; (node = node.parentNode ?? (node as ShadowRoot).host ?? null); ) parents.push(node);
      const parent = number.slideSiblings ? parents[0] : undefined;
      if ((parent && around.has(parent)) || parents.some((node) => sliding.has(node))) {
        later.push(number);
        continue;
      }
      round.push(number);
      for (const node of parents) around.add(node);
      if (parent) sliding.add(parent);
    }
    result.push(round);
    left = later;
  }
  return result;
}

const timings = new Map<string, KeyframeEffect>();
const timingKeys = new WeakMap<Animation, string>();
const progresses = new Map<string, number>(); // Only for the update that is going on

// Rolls that began together are equally far, and working that out for a long linear() easing is slow. So it's done once.
function progressOf(animation: Animation): number {
  const key = `${animation.currentTime}|${timingKeys.get(animation)}`;
  let progress = progresses.get(key);
  if (progress === undefined)
    progresses.set(key, (progress = animation.effect?.getComputedTiming().progress ?? 1));
  return progress;
}

// The same as el.animate(). Reading a long linear() easing takes the browser longer than all the rest of it,
// so that is done once, and every animation starts as a copy.
function animateWith(el: Element, frames: Keyframe[] | PropertyIndexedKeyframes, timing: EffectTiming): Animation {
  const key = Object.entries(timing).join("|");
  let source = timings.get(key);
  if (!source) {
    if (timings.size > 50) timings.clear();
    timings.set(key, (source = new KeyframeEffect(null, null, timing)));
  }
  const effect = new KeyframeEffect(source);
  effect.target = el;
  effect.setKeyframes(frames);
  const animation = new Animation(effect, el.ownerDocument.timeline);
  animation.play();
  timingKeys.set(animation, key);
  return animation;
}

// Where a roll is in its path right now. 2.5 is halfway between the third digit and the fourth.
function position({ animation, path, start }: Roll): number {
  const end = path.length - 1;
  const progress = progressOf(animation);
  return Math.min(end, Math.max(0, start + (end - start) * progress));
}

function visibleDigit({ digit, roll }: Cell): number {
  if (!roll) return digit;
  const at = position(roll);
  const from = roll.path[Math.floor(at)]!;
  return from + (roll.path[Math.ceil(at)]! - from) * (at % 1);
}

// The digit a new roll leaves from. In the middle of another roll, that is the two digits
// that are visible right now and how far it is between them, so that nothing jumps.
function departure({ digit, roll }: Cell, direction: number): { path: number[]; start: number } {
  if (!roll) return { path: [digit], start: 0 };
  const at = position(roll);
  const index = Math.min(roll.path.length - 2, Math.floor(at));
  const pair = [roll.path[index]!, roll.path[index + 1]!];
  let start = at - index;
  if (direction !== roll.direction) {
    pair.reverse();
    start = 1 - start;
  }
  if (start < 0.001) return { path: [pair[0]!], start: 0 };
  if (start > 0.999) return { path: [pair[1]!], start: 0 };
  return { path: pair, start };
}

const opacity = (el: Element) => Number(getComputedStyle(el).opacity);

function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

if (typeof customElements !== "undefined" && !customElements.get("number-flood"))
  customElements.define("number-flood", NumberFlood);

declare global {
  interface HTMLElementTagNameMap {
    "number-flood": NumberFlood;
  }
}
