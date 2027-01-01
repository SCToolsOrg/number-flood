// A light animated number with NumberFlow's API (https://number-flow.barvian.me).
// Each digit is one strip with only the numbers it rolls through, moved by a single transform animation.
// When a number changes, everything in it slides to its new place, new parts fade in and old ones fade out.
// That takes some measuring. Numbers that change together share it, and once a number knows how wide its glyphs are,
// it calculates where everything goes. The "no-slide" attribute turns the sliding off.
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
  /** Timing for digit roll animations. Falls back to transformTiming when unset. */
  spinTiming?: EffectTiming;
  /** Timing for fading parts in and out. Falls back to transformTiming when unset. */
  opacityTiming?: EffectTiming;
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
// In CSS pixels from the corner of the number's box. Digits are centered in their column, so their x is the center.
type Place = { el: Element; width: number; x: number; top: number; opacity?: number };
type Places = Map<Key | Element, Place>;
type Glyph = { width: number; top: number; opacity: number };

/** A digit or a piece of text. */
interface Item {
  el: HTMLElement;
  cell?: Cell; // Only for digits
  box?: Place; // Where it is without its slide
  opacity: number; // What the page gives it, without its fade
}

interface Cell {
  size: Text;
  strip: HTMLElement;
  rows: Text;
  digit: number; // Where it is, or where it's rolling to
  steps: number; // How many digits the last update rolls through, for #slide
}

/** The values that an animation goes through, and when. */
interface Course {
  offsets: number[];
  values: number[]; // Pixels for a slide, opacities for a fade, and for a roll where it is in its path
  path?: number[]; // The digits a roll passes, in order
  direction?: number;
}

type Motion = { store: Store; el: Element; owner: NumberFlood; animation: Animation; timing: Timing; course: Course };
type Store = WeakMap<Element, Motion>; // The running slides, fades or rolls

interface Timing {
  key: string;
  source: EffectTiming;
  fill: "both" | "backwards"; // Backwards waits at the old place during a delay
  effect: KeyframeEffect; // Copying it is faster than reading the easing again
  stops?: number[]; // The values of a linear easing
  time?: number; // The last time that its progress was asked for, and the answer
  progress?: number | null;
}
type Timings = { options: unknown[]; both: Timing; backwards: Timing };

interface Formatter {
  formatter: Intl.NumberFormat;
  glyphs: string[]; // The locale's digits, 0 to 9
}

// The style is live, and the values are what it was when the element was measured.
type Snapshot = { el: Element; style: CSSStyleDeclaration; read: (style: CSSStyleDeclaration, isFading: boolean) => unknown[]; values: unknown[] };

/** Everything that has to be measured to calculate a layout. */
interface Metrics {
  epoch: number;
  parent: Element | null;
  integer: Glyph[];
  fraction?: Glyph[];
  symbols: Map<string, Glyph>;
  tabular: boolean; // Whether all integer digits are equally wide
  spaced: boolean; // Whether RTL or part margins prevent calculating positions from glyph widths alone
  width: number; // Of all parts together
  height: number;
  align?: number; // Which part of a change in width goes to the left: 0, 0.5 or 1. Unknown until the width has changed.
  room: number; // How wide the number can get before its place depends on something else
  container?: Element; // What limits the room
  styles: Snapshot[]; // What decides how wide the glyphs are
  layout?: Snapshot; // This and the ancestors decide the alignment
  ancestors: (Snapshot & { className: string; css?: string; clientWidth: number })[];
}

interface Update {
  parts: Part[];
  shape: string;
  hasFraction: boolean;
  newGlyphs: boolean; // Whether the digits are now written with other characters
  trend: number;
  slide: boolean;
  known: boolean; // Whether the layout can be calculated
  shift: number; // How far that moves the parts that stay, because the box itself moves
  before: Places;
  after?: Places;
  host?: DOMRect; // Where the number was
  probes: { integer?: HTMLElement; fraction?: HTMLElement };
  back: Key[]; // Parts that return before they have faded out
  removed: Key[];
  timing: { roll?: Timing; slide?: Timing; fadeIn?: Timing; fadeOut?: Timing };
}

const CSS_TEXT = `
  :host { display: inline-block; direction: ltr; white-space: nowrap; line-height: 1;
    --k: round(nearest, calc(var(--number-flow-mask-height, 0.25em) / 2), 1px);
    --row: calc(1em + 2 * var(--k)); }
  .n { position: relative; display: flex; align-items: baseline; padding-block: var(--k); overflow-y: clip; }
  .n > span { display: block; position: relative; height: var(--row); line-height: var(--row); white-space: pre; }
  .n > .gone { position: absolute; pointer-events: none; }
  .n > .probe { position: absolute; top: var(--k); left: 0; width: 0; overflow: hidden; display: flex; visibility: hidden; pointer-events: none; }
  .n > .probe > span { flex: none; display: block; height: var(--row); line-height: var(--row); white-space: pre; }
  /* The final digit sets the width. The strip rolls on top of it, centered, and never affects the layout. */
  .size { visibility: hidden; }
  /* As wide as its widest digit. Anything more would make a page scroll sideways when the number is at its edge. */
  .strip { position: absolute; top: 0; left: 50%; width: max-content; translate: -50% 0; text-align: center; pointer-events: none; contain: layout style; }`;

// Not lists of names, because the browser looks those up a lot slower.
const fontStyles = (s: CSSStyleDeclaration) => [
  s.fontSize, s.fontFamily, s.fontWeight, s.fontStyle, s.fontStretch, s.letterSpacing, s.wordSpacing, s.textTransform,
  s.fontVariantNumeric, s.fontFeatureSettings, s.fontVariationSettings,
];
const hostStyles = (s: CSSStyleDeclaration) => [...fontStyles(s), s.direction];
const partStyles = (s: CSSStyleDeclaration, isFading: boolean) => [
  isFading || s.opacity, ...fontStyles(s), s.marginLeft, s.marginRight, s.paddingLeft, s.paddingRight,
];
const layoutStyles = (s: CSSStyleDeclaration) => [s.display, s.position, s.float, s.minWidth, s.maxWidth];
const ancestorStyles = (s: CSSStyleDeclaration) => [
  s.display, s.textAlign, s.direction, s.justifyContent, s.justifyItems, s.alignItems, s.flexDirection, s.paddingLeft, s.paddingRight,
];
const timingOptions = (t: EffectTiming) => [t.duration, t.easing, t.delay, t.endDelay, t.iterations, t.direction, t.iterationStart];

let sheet: CSSStyleSheet | undefined;
const waiting = new Set<NumberFlood>(); // Numbers that change in the next microtask, all together
const slides: Store = new WeakMap();
const fades: Store = new WeakMap(); // Kept apart, so that a new slide doesn't end a fade
const rolls: Store = new WeakMap(); // By strip

let epoch = 0; // Changes when anything that was measured before can be wrong
globalThis.document?.fonts?.addEventListener?.("loadingdone", () => epoch++);
globalThis.addEventListener?.("resize", () => epoch++, { passive: true });

// Every property a page can set before this script has loaded.
const PROPS = [
  "value", "locales", "format", "numberPrefix", "numberSuffix", "trend", "digits", "transformTiming",
  "spinTiming", "opacityTiming", "animated", "respectMotionPreference", "noSlide", "slideSiblings",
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

  static observedAttributes = ["value", "locales", "number-prefix", "number-suffix", "style", "class", "dir"];

  // All of these are accessors and not fields, because Svelte only sets properties that have a setter.
  accessor trend: Trend | undefined = NumberFlood.defaultProps.trend;
  accessor digits: Digits | undefined;
  accessor transformTiming: EffectTiming | undefined = NumberFlood.defaultProps.transformTiming;
  accessor spinTiming: EffectTiming | undefined;
  accessor opacityTiming: EffectTiming | undefined;
  /** Set to false to animate even when the user asked their system for reduced motion. */
  accessor respectMotionPreference: boolean = NumberFlood.defaultProps.respectMotionPreference;

  #value?: Value;
  #locales?: Intl.LocalesArgument;
  #format?: Format;
  #numberPrefix?: string;
  #numberSuffix?: string;
  #animated = NumberFlood.defaultProps.animated;
  #updating = false;
  #moving = false; // Whether the page was told that the number moves
  #started = false; // Whether the last update started an animation
  #running = new Set<Motion>();
  #sliding = 0; // How many of those are slides
  #shown?: Value;
  #text?: string;
  #items = new Map<Key, Item>(); // Everything in the number, by key, so it can be found again after a rebuild
  #gone = new Map<Key, Item>(); // Parts that the number no longer has, while they fade out
  #shape?: string;
  #box?: HTMLElement;
  #internals?: ElementInternals;
  #formatter?: Formatter;
  #metrics?: Metrics;
  #observer?: ResizeObserver; // Of the number, and of what limits its room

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

  connectedCallback(): void {
    if (this.#box) this.#observer?.observe(this);
  }

  disconnectedCallback(): void {
    this.#forget();
    this.#observer?.disconnect();
  }

  attributeChangedCallback(name: string, _: string | null, text: string | null): void {
    if (name === "value") this.value = text?.trim() ? Number(text) : undefined;
    else if (name === "locales") this.locales = text || undefined;
    else if (name === "number-prefix") this.numberPrefix = text ?? undefined;
    else if (name === "number-suffix") this.numberSuffix = text ?? undefined;
    else this.#forget();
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
    this.#updating = true;
    this.#started = false;
    this.#finish();
    this.#updating = false;
    this.#track();
  }

  get noSlide(): boolean {
    return this.hasAttribute("no-slide");
  }

  set noSlide(on: boolean) {
    this.toggleAttribute("no-slide", Boolean(on));
  }

  get slideSiblings(): boolean {
    return this.hasAttribute("slide-siblings");
  }

  set slideSiblings(on: boolean) {
    this.toggleAttribute("slide-siblings", Boolean(on));
  }

  /** Shows a new value right away. Without one, shows the current value with the current format. */
  update(value?: Value): void {
    if (value != null) this.#value = value;
    if (this.#value !== undefined) NumberFlood.#show([this]);
  }

  #schedule(): void {
    if (!waiting.size) queueMicrotask(NumberFlood.#showWaiting);
    waiting.add(this);
  }

  static #showWaiting(): void {
    const numbers = [...waiting].filter((number) => number.#value !== undefined);
    waiting.clear();
    // One number with a wrong format doesn't stop the others.
    for (const round of rounds(numbers)) NumberFlood.#show(round, reportError);
  }

  // Every step is done for all numbers before the next one starts. Reading a position after a change makes the browser
  // do its layout again, so going number by number would do that a few times for each of them.
  static #show(numbers: NumberFlood[], onError?: (error: unknown) => void): void {
    const reducedMotion = prefersReducedMotion();
    const together = numbers.length > 1;
    const updates = new Map<NumberFlood, Update>();
    const each = (all: Iterable<NumberFlood>, step: (number: NumberFlood, update: Update) => void) => {
      for (const number of all)
        try {
          step(number, updates.get(number)!);
        } catch (error) {
          updates.delete(number);
          number.#updating = false;
          number.#box?.querySelectorAll(".probe").forEach((probe) => probe.remove());
          number.#forget();
          if (!onError) throw error;
          onError(error);
        }
    };
    each(numbers, (number) => updates.set(number, number.#prepare(reducedMotion)));
    each(updates.keys(), (number, update) => update.slide && number.#readBefore(update));
    each(updates.keys(), (number, update) => number.#write(update));
    each(updates.keys(), (number, update) => {
      if (update.slide) update.known ? number.#calculate(update) : number.#readAfter(update, together);
    });
    each(updates.keys(), (number, update) => update.slide && number.#move(update));
    // Last, because it runs the page's event listeners
    each(updates.keys(), (number) => {
      number.#updating = false;
      number.#track();
    });
  }

  // Everything that can fail because of a wrong option comes first here, so that the number stays as it was.
  #prepare(reducedMotion: boolean): Update {
    waiting.delete(this);
    const value = this.#value!;
    this.#box ??= this.#create();
    // Test environments such as jsdom can't animate.
    const animate = this.#animated && "animate" in this && !(this.respectMotionPreference && reducedMotion);
    const first = this.#shape === undefined;
    let slide = animate && !first && !this.noSlide;

    const transform = this.transformTiming ?? NumberFlood.defaultProps.transformTiming;
    const timing: Update["timing"] = {};
    const roll = animate ? getTimings(this.spinTiming ?? transform).both : undefined;
    if (!first) timing.roll = roll;
    if (slide) {
      timing.slide = getTimings(transform).backwards;
      const fades = getTimings(this.opacityTiming ?? transform);
      timing.fadeIn = fades.backwards;
      timing.fadeOut = fades.both;
    }
    const formatter = getFormatter(this.#locales, this.#format);
    const setTrend = this.trend ?? NumberFlood.defaultProps.trend;
    const trend = Math.sign(
      typeof setTrend === "function" ? setTrend(Number(this.#shown ?? value), Number(value)) : setTrend
    );
    const { text, ...content } = this.#split(value, formatter);
    const newGlyphs = !!this.#formatter && this.#formatter !== formatter && this.#formatter.glyphs.join() !== formatter.glyphs.join();
    this.#formatter = formatter;
    this.#shown = value;
    this.#updating = true;
    this.#started = false;
    // Screen readers get the finished number. The box with the rolling digits is hidden from them.
    if (this.#text !== text) this.#internals!.ariaLabel = this.#text = text;

    if (!animate) this.#finish();
    if (newGlyphs) for (const key of [...this.#gone.keys()]) this.#drop(key);
    const old = this.#metrics;
    if (old && (newGlyphs || old.epoch !== epoch || old.parent !== this.parentElement || old.styles.some(isChanged))) this.#forget();

    let known = false;
    let shift = 0;
    const metrics = this.#metrics;
    if (slide && metrics && !metrics.spaced && !this.slideSiblings) {
      if (content.shape === this.#shape && metrics.tabular && !content.hasFraction && !this.#gone.size && !this.#sliding) {
        slide = false; // Only the digits change, and those are all equally wide
      } else {
        let width = 0;
        known = content.parts.every((part) => {
          const glyph = this.#glyph(part);
          if (glyph) width += glyph.width;
          return glyph;
        });
        const grew = width - metrics.width;
        if (known && Math.abs(grew) > 0.05) {
          known = metrics.align !== undefined && !this.previousElementSibling && Math.max(metrics.width, width) < metrics.room - 1;
          if (known && this.#alignmentChanged(metrics)) {
            metrics.align = undefined;
            known = false;
          }
        }
        shift = grew * (metrics.align ?? 0);
        if (Math.abs(shift) < 0.001) shift = 0;
      }
    }
    return { ...content, newGlyphs, trend, slide, known, shift, timing, before: new Map(), probes: {}, back: [], removed: [] };
  }

  #alignmentChanged({ ancestors, align, layout }: Metrics): boolean {
    return isChanged(layout!) || ancestors.some(
      (old) =>
        !old.el.isConnected || isChanged(old) || old.el.className !== old.className || (old.el as HTMLElement).style?.cssText !== old.css ||
        (align !== 0 && old.el.clientWidth !== old.clientWidth)
    );
  }

  // Where everything is on screen right now, including slides that are still running.
  #readBefore(update: Update): void {
    const { parts, known, shift } = update;
    if (known) {
      for (const [key, { el, box }] of this.#items)
        update.before.set(key, { ...box!, x: box!.x + shift + (this.#sliding ? valueNow(slides.get(el), 0) : 0) });
      for (const [key, { box }] of this.#gone) update.before.set(key, shift ? { ...box!, x: box!.x + shift } : box!);
    } else {
      update.before = this.#measure([...this.#items, ...this.#gone], 0, this.#box!.getBoundingClientRect().top, 1);
      update.host = this.getBoundingClientRect();
    }
    if (update.shape === this.#shape) return;
    const keys = new Set<Key>(parts.map(({ key }) => key));
    const read = (key: Key, { el, opacity }: Item) =>
      (update.before.get(key)!.opacity = known
        ? Math.min(1, Math.max(0, valueNow(fades.get(el), opacity)))
        : getOpacity(el));
    for (const [key, item] of this.#items) if (!keys.has(key)) read(key, item);
    for (const [key, item] of this.#gone) if (keys.has(key)) read(key, item);
  }

  #write(update: Update): void {
    const { parts, trend, slide, known, hasFraction, before, probes, timing } = update;
    const newParts = update.shape !== this.#shape || update.newGlyphs;
    if (newParts) this.#replaceParts(update);
    for (const part of parts)
      if (part.pos !== undefined) this.#roll(this.#items.get(part.pos)!.cell!, part.digit, part.pos, trend, timing.roll);

    if (!slide) {
      if (this.#sliding && this.noSlide)
        for (const el of [...[...this.#items.values()].map(({ el }) => el), ...this.#siblings()]) this.#stop(slides, el);
      // Nobody measured where everything is now.
      if (newParts || !this.#metrics?.tabular || hasFraction || this.#gone.size) this.#forget();
      return;
    }
    // The opposite of new digits, which start at 0
    for (const key of update.removed)
      if (typeof key === "number") this.#roll(this.#gone.get(key)!.cell!, 0, key, trend, timing.roll);
    if (known) return;
    for (const { el } of before.values()) this.#stop(slides, el);
    // All digits, so that one layout is enough to learn how wide they are
    if (!this.#metrics) probes.integer = this.#probe("integer");
    if (hasFraction && !this.#metrics?.fraction) probes.fraction = this.#probe("fraction");
  }

  #replaceParts({ parts, shape, newGlyphs, slide, back, removed }: Update): void {
    this.#shape = shape;
    const old = this.#items;
    this.#items = new Map();
    for (const part of parts) {
      const gone = this.#gone.get(part.key);
      // What stays keeps its element, so a roll or a fade that is still running just goes on.
      let item = old.get(part.key) ?? gone;
      if (part.pos === undefined) {
        item ??= { el: make("", part.text, `symbol ${part.type}`), opacity: 1 };
        const text = item.el.firstChild as Text;
        if (text.data !== part.text) text.data = part.text;
      } else if (!item || newGlyphs) item = this.#digit(item?.cell!.digit ?? (old.size ? 0 : part.digit), part.digit, part.pos);
      if (gone) {
        this.#gone.delete(part.key);
        gone.el.className = gone.el.style.cssText = "";
        if (slide) back.push(part.key);
        else this.#stop(fades, gone.el);
      }
      this.#items.set(part.key, item);
    }
    for (const [key, item] of old) {
      if (this.#items.get(key) === item) continue;
      if (slide && !this.#items.has(key)) {
        this.#stop(slides, item.el); // It stays where it was on screen
        item.el.className = "gone";
        this.#gone.set(key, item);
        removed.push(key);
      } else {
        this.#still(item);
        item.el.remove();
      }
    }
    // Only touches what changed. Taking an element out and putting it back makes the browser do its layout again.
    let next = this.#box!.firstElementChild;
    for (const { el } of this.#items.values()) {
      while (next?.className === "gone") next = next.nextElementSibling;
      if (next === el) next = next.nextElementSibling;
      else this.#box!.insertBefore(el, next);
    }
  }

  // The layout after the change, from glyphs that were measured before.
  #calculate(update: Update): void {
    const after = (update.after = new Map());
    let left = 0;
    for (const part of update.parts) {
      const { width, top, opacity } = this.#glyph(part)!;
      const item = this.#items.get(part.key)!;
      item.box = { el: item.el, width, top, x: part.pos === undefined ? left : left + width / 2 };
      item.opacity = opacity;
      after.set(part.key, item.box);
      left += width;
    }
    this.#metrics!.width = left;
  }

  // The layout after the change, from the page. Also learns what #calculate needs the next time.
  #readAfter(update: Update, together: boolean): void {
    const { before, probes } = update;
    const host = this.getBoundingClientRect();
    if (!host.width && !host.height) return this.#forget(); // Hidden
    // The page may be scaled with a transform. The offsetWidth is rounded, so a small difference means nothing.
    const { offsetWidth } = this;
    const scale = offsetWidth && Math.abs(host.width - offsetWidth) > 0.5 ? host.width / offsetWidth : 1;
    const moved = host.left - update.host!.left;
    const grew = host.width - update.host!.width;
    // Another number can have moved this one, even to the next line. That isn't a reason to slide.
    const byOthers = together ? moved - Math.min(Math.max(0, -grew), Math.max(Math.min(0, -grew), moved)) : 0;
    const { left, top } = this.#box!.getBoundingClientRect();
    const after = (update.after = this.#measure(this.#items, left, top, scale));
    for (const place of before.values()) {
      place.x = (place.x + byOthers - left) / scale;
      place.width /= scale;
      place.top /= scale;
    }

    const read = (probe?: HTMLElement): Glyph[] | undefined =>
      probe && [...probe.children].map((el) => {
        const rect = el.getBoundingClientRect();
        return { width: rect.width / scale, top: (rect.top - top) / scale, opacity: getOpacity(el) };
      });
    const oldWidth = this.#metrics?.width;
    const metrics: Metrics = (this.#metrics ??= {
      epoch, parent: this.parentElement, integer: read(probes.integer)!, symbols: new Map(), tabular: false, spaced: false, width: 0,
      height: 0, room: Infinity, styles: [], ancestors: [],
    });
    if (probes.integer) {
      const widths = metrics.integer.map(({ width }) => width);
      metrics.tabular = Math.max(...widths) - Math.min(...widths) < 0.02;
    }
    metrics.fraction ??= read(probes.fraction);
    metrics.height = host.height / scale;
    metrics.width = 0;
    let spaced = false;
    for (const part of update.parts) {
      const item = this.#items.get(part.key)!;
      const { x, width, top } = (item.box = after.get(part.key)!);
      if (Math.abs(x - (part.pos === undefined ? metrics.width : metrics.width + width / 2)) > 0.25) spaced = true;
      metrics.width += width;
      if (part.pos === undefined) {
        const key = symbolKey(part);
        item.opacity = metrics.symbols.get(key)?.opacity ?? (fades.has(item.el) ? item.opacity : getOpacity(item.el));
        if (metrics.symbols.size >= 64 && !metrics.symbols.has(key)) metrics.symbols.clear();
        metrics.symbols.set(key, { width, top, opacity: item.opacity });
      } else {
        const glyphs = part.pos < 0 ? metrics.fraction! : metrics.integer;
        for (const glyph of glyphs) glyph.top = top; // The probe isn't aligned to the baseline
        item.opacity = glyphs[0]!.opacity;
      }
    }

    // One of each kind of part is enough to notice when the page changes the ::part() styles.
    // For the digits that's the last one, because it never leaves.
    const kinds = new Map<string | null, Snapshot>();
    for (const [key, { el, opacity }] of this.#items) {
      const kind = el.getAttribute("part");
      if (kinds.has(kind) || (key as number) > 0) continue;
      const styles = snapshot(el, partStyles);
      if (styles.style.marginLeft !== "0px" || styles.style.marginRight !== "0px") spaced = true;
      if (fades.has(el)) styles.values[0] = String(opacity);
      kinds.set(kind, styles);
    }
    metrics.styles = [snapshot(this, hostStyles), ...kinds.values()];
    if (metrics.layout && this.#alignmentChanged(metrics)) metrics.align = undefined;
    metrics.layout = snapshot(this, layoutStyles);
    this.#readAncestors(metrics);

    // How the number is aligned only shows when its width changes, and only when nothing but its parts decides that width.
    const { direction, minWidth, maxWidth } = metrics.layout.style;
    metrics.spaced = spaced || direction === "rtl";
    const by = grew / scale;
    if (
      !["0px", "auto"].includes(minWidth) || maxWidth !== "none" ||
      Math.abs(host.width / scale - metrics.width) > 0.25 ||
      (oldWidth !== undefined && Math.abs(by - (metrics.width - oldWidth)) > 0.25) ||
      Math.max(host.width, update.host!.width) / scale >= metrics.room - 1
    )
      metrics.align = undefined;
    else if (Math.abs(by) > 0.5 && Math.abs(byOthers) < 0.05 && !this.previousElementSibling)
      metrics.align = [0, 0.5, 1].find((align) => Math.abs(-moved / grew - align) < 0.02);
  }

  // The narrowest element around the number limits how far it can grow and still be aligned the same way.
  #readAncestors(metrics: Metrics): void {
    let container: Element | undefined;
    metrics.room = Infinity;
    metrics.ancestors = [];
    for (let el = this.parentElement; el; el = el === document.body ? null : el.parentElement) {
      const { clientWidth, className } = el;
      if (!clientWidth) continue;
      const styles = snapshot(el, ancestorStyles);
      metrics.ancestors.push({ ...styles, className, css: el.style?.cssText, clientWidth });
      const { paddingLeft, paddingRight, maxWidth, boxSizing } = styles.style;
      const padding = parseFloat(paddingLeft) + parseFloat(paddingRight);
      const max = maxWidth.endsWith("px") ? parseFloat(maxWidth) - (boxSizing === "border-box" ? padding : 0) : 0;
      const room = Math.min(clientWidth - padding, max > 0 ? max : Infinity);
      if (room >= metrics.room) continue;
      metrics.room = room;
      container = el;
    }
    if (container === document.body) container = undefined;
    if (metrics.container === container) return;
    if (metrics.container) this.#observer?.unobserve(metrics.container);
    if (container) this.#observer?.observe(container);
    metrics.container = container;
  }

  #move(update: Update): void {
    const { before, after, probes, back, removed, timing } = update;
    probes.integer?.remove();
    probes.fraction?.remove();
    if (after) this.#slide(before, after, timing);
    for (const key of removed) this.#fade(key, this.#gone.get(key)!.el, before.get(key)!.opacity!, 0, timing.fadeOut!);
    for (const key of back) {
      const { el, opacity } = this.#items.get(key)!;
      this.#fade(key, el, before.get(key)!.opacity!, opacity, timing.fadeIn!);
    }
  }

  #create(): HTMLElement {
    this.#internals = this.attachInternals();
    this.#internals.role = "img";
    const box = document.createElement("div");
    box.className = "n";
    box.ariaHidden = "true";
    const shadow = this.attachShadow({ mode: "open" });
    if ("adoptedStyleSheets" in shadow) {
      if (!sheet) (sheet = new CSSStyleSheet()).replaceSync(CSS_TEXT);
      shadow.adoptedStyleSheets = [sheet];
    } else {
      const style = document.createElement("style");
      style.textContent = CSS_TEXT;
      (shadow as ShadowRoot).append(style);
    }
    shadow.append(box);
    if (typeof ResizeObserver !== "undefined") this.#observer = new ResizeObserver((entries) => entries.forEach(this.#resized));
    if (this.isConnected) this.#observer?.observe(this);
    return box;
  }

  // Integer digits are counted from the right, so 999 -> 1,000 keeps each digit in its own column.
  #split(value: Value, { formatter, glyphs }: Formatter): Pick<Update, "parts" | "shape" | "hasFraction"> & { text: string } {
    const formatted = formatter.formatToParts(value as number);
    const parts: Part[] = [];
    const prefix = this.#numberPrefix ?? "";
    const suffix = this.#numberSuffix ?? "";
    // Some digits take two UTF-16 units, so count characters and not the string's length.
    let whole = 0;
    for (const { type, value } of formatted) if (type === "integer") whole += [...value].length;
    let fraction = 0;
    let started = false;
    let text = prefix;
    let shape = prefix;
    if (prefix) parts.push({ text: prefix, type: "prefix", key: "prefix" });
    for (const { type, value } of formatted) {
      text += value;
      if (type === "integer" || type === "fraction") {
        started = true;
        for (const glyph of value) {
          const pos = type === "integer" ? --whole : --fraction;
          parts.push({ digit: glyphs.indexOf(glyph), pos, key: pos });
          shape += `|#${pos}`;
        }
      } else {
        const name = started ? type + whole : type;
        let key = name;
        for (let n = 1; parts.some((part) => part.key === key); n++) key = `${name}#${n}`;
        parts.push({ text: value, type: /Sign$/.test(type) && type !== "percentSign" ? "sign" : type, key });
        shape += `|${key}:${value}`;
      }
    }
    if (suffix) parts.push({ text: suffix, type: "suffix", key: "suffix" });
    return { parts, text: text + suffix, shape: `${shape}|${suffix}`, hasFraction: fraction < 0 };
  }

  #digit(digit: number, final: number, pos: number): Item {
    const { glyphs } = this.#formatter!;
    const el = make("", "", `digit ${pos < 0 ? "fraction" : "integer"}-digit`);
    const size = make("size", glyphs[final]);
    const strip = make("strip", glyphs[digit]);
    el.append(size, strip);
    return { el, cell: { size: size.firstChild as Text, strip, rows: strip.firstChild as Text, digit, steps: 0 }, opacity: 1 };
  }

  // Every digit once. Hidden, and only there to be measured.
  #probe(kind: "integer" | "fraction"): HTMLElement {
    const probe = make("probe");
    probe.append(...this.#formatter!.glyphs.map((glyph) => make("", glyph, `digit ${kind}-digit`)));
    this.#box!.append(probe);
    return probe;
  }

  #glyph(part: Part): Glyph | undefined {
    const { symbols, integer, fraction } = this.#metrics!;
    return part.pos === undefined ? symbols.get(symbolKey(part)) : (part.pos < 0 ? fraction : integer)?.[part.digit];
  }

  // With slide-siblings, what comes after the number in the same row counts too.
  #measure(items: Iterable<[Key, Item]>, x: number, y: number, scale: number): Places {
    const places: Places = new Map();
    const add = (key: Key | Element, el: Element) => {
      const { left, top, width } = el.getBoundingClientRect();
      const start = typeof key === "number" ? left + width / 2 : left;
      places.set(key, { el, width: width / scale, top: (top - y) / scale, x: (start - x) / scale });
    };
    for (const [key, { el }] of items) add(key, el);
    for (const el of this.#siblings()) add(el, el);
    return places;
  }

  #siblings(): Element[] {
    const els: Element[] = [];
    if (this.slideSiblings) for (let el = this.nextElementSibling; el; el = el.nextElementSibling) els.push(el);
    return els;
  }

  // Starts everything at its old place and moves it to the new one, in time with the digits.
  #slide(before: Places, after: Places, timing: Update["timing"]): void {
    // What is gone stays where it was on screen, also when the number itself moves.
    for (const [key, item] of this.#gone) {
      const box = before.get(key)!;
      if (item.box === box) continue;
      item.box = box;
      const left = typeof key === "number" ? box.x - box.width / 2 : box.x;
      Object.assign(item.el.style, { left: `${left}px`, top: `${box.top}px`, width: `${box.width}px` });
    }
    const resizes: { by: number; start: number; end: number }[] = []; // Columns so far that change width. Each one pushes everything after it.
    for (const [key, { el, x, width }] of after) {
      const old = before.get(key);
      const item = typeof key === "object" ? undefined : this.#items.get(key);
      if (!old) {
        if (item) this.#fade(key as Key, el, 0, item.opacity, timing.fadeIn!);
        continue;
      }
      // A column widens during the first step of its roll and narrows during the last one.
      // Otherwise the wide digits between a 1 and a 9 would overlap.
      const pushes = [...resizes];
      const by = old.width - width;
      const steps = item?.cell?.steps;
      if (steps && Math.abs(by) > 0.05) {
        const [start, end] = by < 0 ? [0, 1 / steps] : [1 - 1 / steps, 1];
        resizes.push({ by, start, end });
        pushes.push({ by: by / 2, start, end }); // Its own center only moves half as far
      }
      const pushed = (p: number) =>
        pushes.reduce((sum, { by, start, end }) => sum + by * Math.min(1, Math.max(0, (end - p) / (end - start))), 0);
      // Whatever the columns don't explain: right-aligned text, a new digit, or a slide that was interrupted.
      const rest = old.x - x - pushed(0);
      const offsets = pushes.length
        ? [...new Set([0, 1, ...pushes.flatMap(({ start, end }) => [start, end])])].sort((a, b) => a - b)
        : [0, 1];
      const values = offsets.map((p) => rest * (1 - p) + pushed(p));
      if (values.every((move) => Math.abs(move) < 0.05)) {
        this.#stop(slides, el);
        continue;
      }
      const transform = values.map((move) => `translateX(${move}px)`);
      this.#play(slides, el, timing.slide!, pushes.length ? { offset: offsets, transform } : { transform }, { offsets, values });
    }
  }

  // A part that comes in ends at the page's own opacity for it, which isn't always 1.
  #fade(key: Key, el: Element, from: number, to: number, timing: Timing): void {
    const frames = timing.fill === "both" ? { opacity: [from, to] } : [{ offset: 0, opacity: from }];
    this.#play(fades, el, timing, frames, { offsets: [0, 1], values: [from, to] }, () => {
      if (this.#gone.get(key)?.el === el) this.#drop(key);
    });
  }

  #drop(key: Key): void {
    const item = this.#gone.get(key)!;
    this.#gone.delete(key);
    item.el.remove();
    this.#still(item);
  }

  #roll(cell: Cell, to: number, pos: number, trend: number, timing?: Timing): void {
    cell.steps = 0;
    if (cell.digit === to) return; // Already there, or on its way
    const direction = trend || Math.sign(to - visibleDigit(cell));
    const { path, start } = departure(cell, direction);
    cell.digit = to;
    if (!timing || !direction) return this.#settle(cell);
    const { glyphs } = this.#formatter!;
    // When all digits are equally wide, this can wait until the roll ends. Then the browser doesn't have to do its layout.
    if (!this.#metrics?.tabular || pos < 0) cell.size.data = glyphs[to]!;

    const length = (this.digits?.[pos]?.max ?? 9) + 1;
    for (let n = 0; n < length && path.at(-1) !== to; n++)
      path.push((path.at(-1)! + direction + length) % length);
    if (path.at(-1) !== to) path.push(to); // Above this position's max
    const end = path.length - 1;
    if (end === 0) return this.#settle(cell);
    cell.steps = Math.max(1, end - start);

    const rows = path.map((digit) => glyphs[digit]);
    if (direction < 0) rows.reverse();
    cell.rows.data = rows.join("\n");
    const at = (step: number) => `translateY(${((direction > 0 ? -step : step - end) / path.length) * 100}%)`;
    this.#play(rolls, cell.strip, timing, { transform: [at(start), at(end)] }, { offsets: [0, 1], values: [start, end], path, direction }, () =>
      this.#settle(cell)
    );
  }

  // Shows the digit without rolling.
  #settle({ size, strip, rows, digit }: Cell): void {
    const glyph = this.#formatter!.glyphs[digit]!;
    if (size.data !== glyph) size.data = glyph;
    if (rows.data !== glyph) rows.data = glyph;
    this.#stop(rolls, strip);
  }

  // Starts an animation, or lets the one that is running start over, which is a lot faster than making another one.
  #play(
    store: Store, el: Element, timing: Timing, frames: Keyframe[] | PropertyIndexedKeyframes, course: Course, onEnd?: () => void
  ): void {
    this.#started = true;
    const old = store.get(el);
    if (old?.owner === this && old.timing.key === timing.key && old.animation.playState === "running") {
      (old.animation.effect as KeyframeEffect).setKeyframes(frames);
      old.animation.currentTime = 0;
      old.course = course;
      return;
    }
    this.#stop(store, el);
    const effect = new KeyframeEffect(timing.effect);
    effect.target = el;
    effect.setKeyframes(frames);
    const animation = new Animation(effect, el.ownerDocument.timeline);
    animation.play();
    const motion: Motion = { store, el, owner: this, animation, timing, course };
    store.set(el, motion);
    this.#running.add(motion);
    if (store === slides) this.#sliding++;
    // The page can also cancel it.
    animation.onfinish = animation.oncancel = () => {
      const wasRunning = this.#running.delete(motion);
      if (store.get(el) === motion) {
        this.#stop(store, el);
        onEnd?.();
      }
      if (wasRunning && !this.#updating && !this.#running.size) this.#tell(false);
    };
  }

  #stop(store: Store, el: Element): void {
    const motion = store.get(el);
    if (!motion) return;
    const { owner, animation } = motion;
    store.delete(el);
    owner.#running.delete(motion);
    if (store === slides) owner.#sliding--;
    animation.onfinish = animation.oncancel = null;
    animation.cancel();
    // It can be a sibling that another number was moving. That could be the last thing that number was waiting for.
    if (owner === this || owner.#updating) return;
    owner.#started = false;
    owner.#track();
  }

  #still({ el, cell }: Item): void {
    if (cell) this.#stop(rolls, cell.strip);
    this.#stop(slides, el);
    this.#stop(fades, el);
  }

  // Ends everything that is still moving.
  #finish(): void {
    for (const { cell } of this.#items.values()) if (cell && rolls.has(cell.strip)) this.#settle(cell);
    for (const key of [...this.#gone.keys()]) this.#drop(key);
    for (const el of this.#siblings()) this.#stop(slides, el);
    for (const { store, el } of [...this.#running]) this.#stop(store, el);
  }

  // Tells the page when the number starts moving and when all of it has stopped.
  // An update in the middle of an animation makes it last longer, but doesn't start another one.
  #track(): void {
    if (this.#moving && this.#started) return;
    if (!this.#started)
      for (const motion of this.#running)
        if (["idle", "finished"].includes(motion.animation.playState)) this.#running.delete(motion);
    this.#tell(this.#running.size > 0);
  }

  #tell(moving: boolean): void {
    if (moving === this.#moving) return;
    this.#moving = moving;
    this.dispatchEvent(new Event(moving ? "animationsstart" : "animationsfinish"));
  }

  // Everything has to be measured again.
  #forget(): void {
    if (this.#metrics?.container) this.#observer?.unobserve(this.#metrics.container);
    this.#metrics = undefined;
  }

  // Also runs once when it starts observing, without a change.
  #resized = ({ target, contentRect: { width, height } }: ResizeObserverEntry) => {
    const metrics = this.#metrics;
    if (!metrics) return;
    if (target !== this) {
      if (Math.abs(width - metrics.room) > 0.5) metrics.align = undefined;
    } else if (Math.abs(height - metrics.height) > 0.5 || Math.abs(width - metrics.width) > 1.5) this.#forget();
  };
}

function make(className: string, text = "", part?: string): HTMLElement {
  const el = document.createElement("span");
  if (className) el.className = className;
  if (part) el.setAttribute("part", part);
  if (text) el.append(text);
  return el;
}

const symbolKey = ({ type, text }: { type: string; text: string }) => `${type}\0${text}`;

function snapshot(el: Element, read: Snapshot["read"]): Snapshot {
  const style = getComputedStyle(el);
  return { el, style, read, values: read(style, fades.has(el)) };
}

// Parts that have left the number don't count, and neither does the opacity of a part that is fading.
function isChanged({ el, style, read, values }: Snapshot): boolean {
  const isFading = fades.has(el);
  return el.isConnected && !isSame(read(style, isFading), values, isFading ? 1 : 0);
}

function isSame(a: unknown[], b: unknown[], start = 0): boolean {
  for (let i = start; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const formatters = new Map<string, Formatter>();

function getFormatter(locales: Intl.LocalesArgument, format: Format | undefined): Formatter {
  // Compared by content, because frameworks often pass a new but equal object.
  // That leaves out inherited and hidden options and what is inside an Intl.Locale, so those get a new formatter every time.
  const isPlain =
    (locales === undefined || typeof locales === "string" ||
      (Array.isArray(locales) && locales.every((locale) => typeof locale === "string"))) &&
    (format === undefined ||
      ([Object.prototype, null].includes(Object.getPrototypeOf(format)) &&
        Object.getOwnPropertyNames(format).length === Object.keys(format).length));
  const key = isPlain ? JSON.stringify([locales, format]) : "";
  const known = formatters.get(key);
  if (known) return known;

  const formatter = new Intl.NumberFormat(locales, format);
  const { numberingSystem } = formatter.resolvedOptions();
  const glyphs = [...new Intl.NumberFormat("en", { numberingSystem, useGrouping: false }).format(9876543210)].reverse();
  const result: Formatter = { formatter, glyphs };
  if (key) {
    if (formatters.size > 100) formatters.clear();
    formatters.set(key, result);
  }
  return result;
}

// Slide-siblings moves whole elements. When there is another number in them, both would make up for the same distance,
// so those numbers change one after the other.
function rounds(numbers: NumberFlood[]): NumberFlood[][] {
  if (!numbers.some((number) => number.slideSiblings)) return [numbers];
  const round: NumberFlood[] = [];
  const later: NumberFlood[] = [];
  const around = new Set<Node>(); // Everything that has a number of this round in it
  const sliding = new Set<Node>(); // The parents whose children are moved in this round
  for (const number of numbers) {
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
  return later.length ? [round, ...rounds(later)] : [round];
}

const timings = new Map<string, Timings>();
const timingsBySource = new WeakMap<EffectTiming, Timings>();

// Throws when the timing is wrong.
function getTimings(source: EffectTiming): Timings {
  const known = timingsBySource.get(source);
  const options = timingOptions(source);
  if (known && isSame(options, known.options)) return known;
  const key = options.join("|");
  let result = timings.get(key);
  if (!result) {
    const make = (fill: Timing["fill"]): Timing => ({
      key: fill + key, fill, effect: new KeyframeEffect(null, null, { ...source, fill }), source: { ...source }, stops: linearStops(source),
    });
    result = { options, both: make("both"), backwards: make("backwards") };
    if (timings.size > 60) timings.clear();
    timings.set(key, result);
  }
  timingsBySource.set(source, result);
  return result;
}

// Only for timings that play once, from start to end.
function linearStops({ duration, easing = "linear", endDelay, iterations = 1, direction = "normal", iterationStart }: EffectTiming) {
  if (typeof duration !== "number" || endDelay || iterations !== 1 || direction !== "normal" || iterationStart) return;
  if (easing.trim() === "linear") return [0, 1];
  const stops = /^linear\((.*)\)$/s.exec(easing.trim())?.[1]!.split(",").map(Number);
  return stops && stops.length > 1 && !stops.some(Number.isNaN) ? stops : undefined;
}

// How far an animation is, with its easing. Null when it no longer has an effect.
// The browser's getComputedTiming() is slow, so this only asks when it has to, and once for everything that started together.
function getProgress({ animation, timing }: Motion, time: number): number | null {
  const { stops, fill, source } = timing;
  if (!stops) {
    if (timing.time !== time) {
      timing.progress = animation.effect!.getComputedTiming().progress;
      timing.time = time;
    }
    return timing.progress!;
  }
  const { delay = 0 } = source;
  const duration = source.duration as number;
  const isOver = time >= delay + duration;
  if (isOver && fill === "backwards") return null;
  const at = (isOver ? 1 : time < delay ? 0 : (time - delay) / duration) * (stops.length - 1);
  const i = Math.min(Math.floor(at), stops.length - 2);
  return stops[i]! + (stops[i + 1]! - stops[i]!) * (at - i);
}

// The value that is on screen right now. The easing can overshoot, so it can be outside of the values.
function valueNow(motion: Motion | undefined, rest: number): number {
  const time = motion?.animation.currentTime;
  if (!motion || typeof time !== "number") return rest;
  const { offsets, values } = motion.course;
  const progress = getProgress(motion, time);
  if (progress === null) return values.at(-1)!;
  let i = 1;
  while (i < offsets.length - 1 && progress > offsets[i]!) i++;
  const start = offsets[i - 1]!;
  const from = values[i - 1]!;
  return from + ((values[i]! - from) * (progress - start)) / (offsets[i]! - start);
}

// Where a roll is in its path right now. 2.5 is halfway between the third digit and the fourth.
function position(roll: Motion): number {
  const end = roll.course.path!.length - 1;
  return Math.min(end, Math.max(0, valueNow(roll, end)));
}

function visibleDigit({ digit, strip }: Cell): number {
  const roll = rolls.get(strip);
  if (!roll) return digit;
  const at = position(roll);
  const path = roll.course.path!;
  const from = path[Math.floor(at)]!;
  return from + (path[Math.ceil(at)]! - from) * (at % 1);
}

// The digit a new roll leaves from. In the middle of another roll, that is the two digits
// that are visible right now and how far it is between them, so that nothing jumps.
function departure({ digit, strip }: Cell, direction: number): { path: number[]; start: number } {
  const roll = rolls.get(strip);
  if (!roll) return { path: [digit], start: 0 };
  const at = position(roll);
  const path = roll.course.path!;
  const index = Math.min(path.length - 2, Math.floor(at));
  const pair = [path[index]!, path[index + 1]!];
  let start = at - index;
  if (direction !== roll.course.direction) {
    pair.reverse();
    start = 1 - start;
  }
  if (start < 0.001) return { path: [pair[0]!], start: 0 };
  if (start > 0.999) return { path: [pair[1]!], start: 0 };
  return { path: pair, start };
}

const getOpacity = (el: Element) => Number(getComputedStyle(el).opacity);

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
