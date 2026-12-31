import type { Format, Value } from "./index.js";

export interface FormatOptions {
  locales?: Intl.LocalesArgument;
  format?: Format;
  numberPrefix?: string;
  numberSuffix?: string;
}

/** The number as plain text. Put it inside the tag on a server, and it shows until the script has loaded. */
export function formatToText(value: Value, { locales, format, numberPrefix, numberSuffix }: FormatOptions = {}): string {
  return (numberPrefix ?? "") + new Intl.NumberFormat(locales, format).format(value as number) + (numberSuffix ?? "");
}
