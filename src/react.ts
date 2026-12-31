"use client";

import {
  createElement,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DetailedHTMLProps,
  type HTMLAttributes,
} from "react";
import NumberFloodElement, { formatToText, type Format, type Props } from "./index.js";

export type { Digits, Format, Trend, Value } from "./index.js";
export type { NumberFloodElement };

export interface NumberFloodProps extends Props, Omit<HTMLAttributes<NumberFloodElement>, "children" | keyof Props> {
  onAnimationsStart?: (event: Event) => void;
  onAnimationsFinish?: (event: Event) => void;
}

// React 18 warns about layout effects on a server.
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

// Takes the same space as the finished element, so that nothing shifts when the script has loaded.
const fallbackStyle: CSSProperties = {
  display: "inline-block",
  direction: "ltr",
  whiteSpace: "nowrap",
  lineHeight: 1,
  padding: "calc(2 * round(nearest, calc(var(--number-flow-mask-height, 0.25em) / 2), 1px)) 0",
};

const NumberFlood = forwardRef<NumberFloodElement, NumberFloodProps>(function NumberFlood(
  {
    value, locales, format, numberPrefix, numberSuffix, trend, digits, transformTiming, spinTiming, opacityTiming, animated,
    respectMotionPreference, noSlide, slideSiblings, onAnimationsStart, onAnimationsFinish, className, ...rest
  },
  ref
) {
  const inner = useRef<NumberFloodElement>(null);
  useImperativeHandle(ref, () => inner.current!, []);
  // Only for the server and until the first effect. After that the element covers it.
  const [text] = useState(() => formatToText(value, { locales, format, numberPrefix, numberSuffix }));

  useListener(inner, "animationsstart", onAnimationsStart);
  useListener(inner, "animationsfinish", onAnimationsFinish);

  // Set as properties here and not on the tag: React 18 turns those into text, and React 19 skips them when hydrating.
  useBrowserLayoutEffect(() => {
    const defaults = NumberFloodElement.defaultProps;
    Object.assign(inner.current!, {
      trend,
      digits,
      transformTiming,
      spinTiming,
      opacityTiming,
      respectMotionPreference: respectMotionPreference ?? defaults.respectMotionPreference,
      noSlide: noSlide ?? false,
      slideSiblings: slideSiblings ?? false,
      animated: animated ?? defaults.animated,
    });
  });

  // Compared by content for plain format objects, and by identity for objects with custom prototypes.
  useBrowserLayoutEffect(() => {
    const el = inner.current!;
    Object.assign(el, { locales, format, numberPrefix, numberSuffix });
    // The first number shows right away, so that layout effects can measure it. Changes wait for a microtask, which is still
    // before the browser draws, so that all numbers that change in this render share their measuring.
    if (el.shadowRoot) el.value = value;
    else el.update(value);
  }, [value, String(locales), formatDep(format), numberPrefix, numberSuffix]);

  return createElement(
    "number-flood",
    { ...rest, class: className, ref: inner },
    // The browser's locale can differ from the server's.
    createElement("span", { style: fallbackStyle, suppressHydrationWarning: true }, text)
  );
});

function formatDep(format: Format | undefined): unknown {
  if (!format) return "";
  const proto = Object.getPrototypeOf(format);
  return proto === Object.prototype || proto === null ? JSON.stringify(format) : format;
}

function useListener(
  ref: { readonly current: NumberFloodElement | null },
  type: string,
  listener: ((event: Event) => void) | undefined
): void {
  useBrowserLayoutEffect(() => {
    const el = ref.current!;
    if (!listener) return;
    el.addEventListener(type, listener);
    return () => el.removeEventListener(type, listener);
  }, [listener]);
}

export default NumberFlood;

/** What <number-flood> itself takes in JSX. */
export type NumberFloodTagProps = Partial<Props> & {
  class?: string;
  onanimationsstart?: (event: Event) => void;
  onanimationsfinish?: (event: Event) => void;
} & Omit<DetailedHTMLProps<HTMLAttributes<NumberFloodElement>, NumberFloodElement>, keyof Props>;

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "number-flood": NumberFloodTagProps;
    }
  }
}
