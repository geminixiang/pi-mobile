import assert from "node:assert/strict";
import stylelint from "stylelint";

const allowed = await stylelint.lint({
	code: `
		.menu:focus-visible {
			border-left: 1px solid currentColor;
			border-radius: var(--candy-radius-card);
			font-weight: 500;
			transition: opacity 200ms, transform 180ms cubic-bezier(0.2, 0.9, 0.3, 1.1);
		}
	`,
	quietDeprecationWarnings: true,
});
assert.deepEqual(allowed.results.flatMap((entry) => entry.warnings), []);

const rejected = await stylelint.lint({
	code: `
		.bad[data-live] {
			animation: mark 1s infinite;
			transition: background-color 150ms;
		}
		@keyframes mark { from { visibility: hidden; } }
	`,
	quietDeprecationWarnings: true,
});
assert.deepEqual(rejected.results.flatMap((entry) => entry.warnings.map((warning) => warning.rule)).sort(), [
	"pi-mobile/keyframes-compositor-only",
	"pi-mobile/no-endless-animation",
	"pi-mobile/transition-no-layout",
]);
console.log("style rules: role shapes and keyboard focus allowed; repainting transitions, keyframes and infinite animation rejected");
