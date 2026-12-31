<script>
  import { untrack } from "svelte";
  import NumberFloodElement, { formatToText } from "../index.js";

  let {
    value,
    locales,
    format,
    numberPrefix,
    numberSuffix,
    trend,
    digits,
    transformTiming,
    animated = NumberFloodElement.defaultProps.animated,
    respectMotionPreference = NumberFloodElement.defaultProps.respectMotionPreference,
    noSlide = false,
    slideSiblings = false,
    element = $bindable(),
    ...rest
  } = $props();

  // Only for the server and until the first effect. After that the element covers it.
  const text = untrack(() => formatToText(value, { locales, format, numberPrefix, numberSuffix }));

  // Set here and not on the tag, because a server would write objects as "[object Object]".
  $effect(() => {
    Object.assign(element, {
      trend, digits, transformTiming, respectMotionPreference, noSlide, slideSiblings, animated,
    });
  });

  $effect(() => {
    Object.assign(element, { locales, format, numberPrefix, numberSuffix });
    // The first number shows right away. Changes wait for a microtask, which is still before the browser draws,
    // so that all numbers that change together share their measuring.
    if (element.shadowRoot) element.value = value;
    else element.update(value);
  });
</script>

<!-- The span takes the same space as the finished element, so that nothing shifts when the script has loaded. -->
<number-flood bind:this={element} {...rest}
  ><span
    style="display: inline-block; direction: ltr; white-space: nowrap; line-height: 1; padding: calc(2 * round(nearest, calc(var(--number-flow-mask-height, 0.25em) / 2), 1px)) 0"
    >{text}</span
  ></number-flood
>
