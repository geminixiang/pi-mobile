export default {
	extends: ["stylelint-config-recommended"],
	plugins: ["./stylelint/keyframes-compositor-only.js", "./stylelint/transition-no-layout.js", "./stylelint/no-endless-animation.js"],
	rules: {
		"pi-mobile/keyframes-compositor-only": true,
		"pi-mobile/transition-no-layout": true,
		"pi-mobile/no-endless-animation": true,
		"declaration-no-important": true,
		"selector-max-id": 0,
		"selector-max-compound-selectors": 4,
		"selector-max-specificity": "0,4,2",
		"no-duplicate-selectors": true,
		"no-descending-specificity": null,
		"property-disallowed-list": [["backdrop-filter"], { message: "backdrop-filter costs a GPU pass every frame the content under it moves; see the CSS skill" }],
		"declaration-property-value-allowed-list": [
			{
				"font-weight": ["/^(?:[1-8][0-9]{2}|900|inherit)$/"],
				"border-radius": ["/^(?:0|inherit|var\\(--(?:radius-(?:sm|md|lg|xl|full)|card-radius|candy-radius-(?:hero|card|button|sheet))\\))(?: (?:0|var\\(--(?:radius-(?:sm|md|lg|xl|full)|card-radius|candy-radius-(?:hero|card|button|sheet))\\))){0,3}$/"],
			},
			{ message: "use a font weight from 100 to 900 or inherit, and use a radius token, 0, or inherit (DESIGN.md)" },
		],
		"selector-pseudo-class-disallowed-list": [["active"], { message: "style a press with [data-pressed] (src/app/press.ts sets it at touch-down on Android and iOS alike); :active comes 100 ms late on Android and differently on iOS" }],
	},
};
