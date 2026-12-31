// The build for a plain <script> tag. It works from a local file too, where browsers and OBS block modules.
import NumberFlood from "./index.js";

(globalThis as Record<string, unknown>).NumberFlood = NumberFlood;
