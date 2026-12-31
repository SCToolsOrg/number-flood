# number-flood

A light animated number for the web, with [NumberFlow](https://number-flow.barvian.me)'s API. It's a custom element, with components for React and Svelte.

> **Not on npm yet.** It's still being tested in more browsers. Try the [demo](https://sctoolsorg.github.io/number-flood/) and [report what looks wrong](https://github.com/SCToolsOrg/number-flood/issues).

## Usage

### HTML and JavaScript

```html
<number-flood value="1234" locales="en-US" number-suffix=" likes"></number-flood>

<script type="module">
  import "number-flood";

  const el = document.querySelector("number-flood");
  el.format = { notation: "compact" };
  el.value = 5678;
</script>
```

Properties that are set together show together. `el.update(5678)` shows a value right away. To change many numbers at once, set `value`: the numbers then share their measuring, which is a lot faster than calling `update()` on each.

### OBS and plain script tags

Browsers and OBS don't load modules from local files, so there is a single file for a normal script tag. Download [`number-flood.global.js`](https://sctoolsorg.github.io/number-flood/number-flood.global.js), put it beside your HTML file, and add that HTML file as a browser source. It needs OBS 31 or newer.

```html
<number-flood id="subs" value="1234" locales="en-US"></number-flood>

<script src="number-flood.global.js"></script>
<script>
  document.getElementById("subs").value = 1240;
</script>
```

The class is available as `window.NumberFlood`. If the numbers don't roll because animations are turned off in Windows, set `respectMotionPreference` to `false` on the element.

### React 18 and 19

```jsx
import NumberFlood from "number-flood/react";

<NumberFlood value={likes} locales="en-US" format={{ notation: "compact" }} onAnimationsFinish={done} />
```

### Svelte 5

```svelte
<script>
  import NumberFlood from "number-flood/svelte";
</script>

<NumberFlood value={likes} locales="en-US" format={{ notation: "compact" }} onanimationsfinish={done} />
```

After the first render, both components show a change in a microtask, before the browser draws. Code that measures the number right after a change, such as in a layout effect, still sees the old size.

Both components render the number on the server. Set `locales` there, because the server's language can differ from the browser's.

## Properties

| Property | Default | |
| --- | --- | --- |
| `value` | | The number |
| `locales`, `format` | The browser's language | The arguments of [`Intl.NumberFormat`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat/NumberFormat) |
| `numberPrefix`, `numberSuffix` | | Text around the number |
| `trend` | The direction of the change | `1` rolls up, `-1` rolls down, `0` lets each digit choose. Or a function: `(oldValue, value) => number` |
| `digits` | | The highest digit per position, such as `{ 1: { max: 5 } }` for the tens of a clock |
| `transformTiming` | 900 ms, spring | [Timing options](https://developer.mozilla.org/en-US/docs/Web/API/KeyframeEffect/KeyframeEffect#options) of the animation |
| `animated` | `true` | |
| `respectMotionPreference` | `true` | Doesn't animate when the system asks for reduced motion |
| `noSlide` | `false` | Only rolls the digits. Everything else goes to its new place right away. It skips some measuring, for pages that update many numbers at once |
| `slideSiblings` | `false` | Also slides the elements after the number in the same parent. They can't be `display: inline` |

In HTML, `value`, `locales`, `number-prefix`, `number-suffix`, `no-slide` and `slide-siblings` work as attributes.

**Events:** `animationsstart` and `animationsfinish`.

**Styling:** `::part(digit)`, `::part(integer-digit)`, `::part(fraction-digit)`, `::part(symbol)`, and the kind of symbol, such as `::part(currency)` or `::part(suffix)`.

## Coming from NumberFlow

Rename the tag to `<number-flood>`. These parts of NumberFlow aren't supported: `spinTiming`, `opacityTiming`, plugins and groups.

## Development

```sh
npm install
npm test
```

The browser tests use the Chrome that is installed on your computer.

`npm run bench` measures 20, 50 and 100 numbers that update at once. The options are at the top of [`bench/run.mjs`](bench/run.mjs).

## License

[MIT](LICENSE). The API, the default easing curve and some of the styles come from [NumberFlow](https://github.com/barvian/number-flow) by Maxwell Barvian.
