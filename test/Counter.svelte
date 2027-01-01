<script lang="ts">
  import NumberFlood, { type NumberFloodElement } from "../dist/svelte/index.js";
  let { onfinish }: { onfinish: () => void } = $props();
  let value = $state(12);
  let format = $state<Intl.NumberFormatOptions>({ style: "percent" });
  let other = $state({ trend: 1, animated: true, noSlide: true, slideSiblings: true, respectMotionPreference: false, digits: { 0: { max: 9 } } });
  let element = $state<NumberFloodElement>();
  export const change = {
    value: () => value++,
    format: () => (format.style = "decimal"),
    other: () => (other = { trend: 0, animated: false, noSlide: false, slideSiblings: false, respectMotionPreference: true, digits: { 0: { max: 5 } } }),
    element: () => element,
  };
</script>

<NumberFlood bind:element {value} {format} {...other} locales="en-US" numberSuffix="!" class="big" transformTiming={{ duration: 50 }} spinTiming={{ duration: 40 }} opacityTiming={{ duration: 30 }} onanimationsfinish={onfinish} />
