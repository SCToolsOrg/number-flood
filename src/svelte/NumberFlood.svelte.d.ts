import type { Component } from "svelte";
import type { HTMLAttributes } from "svelte/elements";
import type NumberFloodElement from "../index.js";
import type { Props } from "../index.js";

interface Events {
  onanimationsstart?: (event: Event) => void;
  onanimationsfinish?: (event: Event) => void;
}

export interface NumberFloodProps
  extends Props, Events, Omit<HTMLAttributes<NumberFloodElement>, "children" | keyof Props | keyof Events> {
  /** The element itself, for bind:element. */
  element?: NumberFloodElement;
}

declare const NumberFlood: Component<NumberFloodProps, {}, "element">;
export default NumberFlood;

declare module "svelte/elements" {
  interface SvelteHTMLElements {
    "number-flood": Partial<Props> & Events & Omit<HTMLAttributes<NumberFloodElement>, keyof Props | keyof Events>;
  }
}
