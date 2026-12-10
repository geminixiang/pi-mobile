---
name: css
description: Rules for pi mobile's CSS. Read before changing styles, animations, touch gestures that move elements, or overlays. Covers cascade layers, specificity, role tokens, compositor-only motion and device evidence.
---

# CSS in pi mobile

Read `DESIGN.md` for the look and `docs/feature-map.md` for the names. `npm run check` runs Stylelint and checks that each class has an owner, each sheet is imported, and JSX sets only custom properties.

## Where a rule lives

- A feature owns its classes in its sheet (`src/browser/browser.css`, `src/app/chat/chat.css`). The app shell uses `src/app/styles.css`. Shared tokens, defaults and looks live in `packages/pi-mobile-ui/src/styles/`.
- `src/app/index.css` imports plain CSS into the `app` layer, package first. Within a layer, later wins a tie. If a rule must beat every component (the `hidden` attribute, reduced motion), use the small unlayered section of `index.css`. Never use `!important`.
- Name a class rather than reaching through parents. No IDs. Maximum specificity `0,4,2` and four compound selectors; use `:where()` to keep a condition from raising specificity. Put a property in one rule rather than adding a second copy of the selector.
- Use palette, text roles, radii and motion tokens from `tokens.css`. Huninn is a single 400 face; use system CJK for reading and fallback. Labels that can contain Chinese don't get letter spacing. Use built-in focus affordances or `:focus-visible` with a visible indicator.
- The app uses `[data-pressed]` (`src/app/press.ts`) at touch-down; Android's `:active` arrives late. Match an icon optically to the text and give it a complete hit area. Draw the rim and shadow at rest; don't animate the radius, shadow or color.

## One owner for motion

- For `PageStack`, `--stack` is a non-inherited number on each page. `Motion` (`pi-mobile-ui/gesture`) owns dragging and settling. Count the drag from gesture recognition, not touch-down; the re-anchor prevents the first frame from jumping. A new drag stops the settle where it is. Don't make a CSS transition also drive that transform.
- WebKit held on to an old transform when CSS/WAAPI settling handed off to a finger in the old side panels. Use the same position owner when an element is dragged and released. Clip the root: when moving a panel widened the page, Android WebView kept the larger layout viewport after close.
- Draw a background on a static layer or pseudo-element when that keeps it from being painted with the page. On the emulator, moving the old drafting grid off the sliding app card cut raster tiles from 366 to 4 over 31 frames. Use a trace (`Paint` and `RasterTask`) rather than guessing.
- Keep the indigo tab's gradient in the `.tab-page::before` compositing layer. On the Android emulator, switching tabs could leave a strip of old pixels in the displayed frame even when a DevTools screenshot had the correct tab. Promoting just the background fixed the repeatable switch without adding motion or promoting the page contents.

## 4. Animate opacity or transform

- Both `@keyframes` and CSS transitions are limited to `opacity`, `transform`, `translate`, `scale`, `rotate`. In a transition name the property first. Do not use `all` or transition a custom property. For a tint or shadow, draw it once and fade a layer; a change of color with no transition is fine.
- No infinite animation even if a panel is open. A status is a dot, label or reading; a real start or finish can have a short response. Leave streamed words still: fading each word missed 61% of frames on the S24, versus 9% without it.
- No `backdrop-filter`. It redraws what's underneath every frame; removing the frosted layer on the transcript cut late frames from 19% to 12% on the S24. Use an opaque panel or a static fade to separate fixed controls from moving content.
- Test reduced motion, safe areas, keyboard, drag/reversal, and return paths. Capture before/after in the emulator or simulator. Use `test/perf/run.ts` (`docs/development.md`) for S24 numbers, not an emulator trace. Measure changes separately where possible.
