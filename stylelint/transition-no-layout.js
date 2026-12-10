import { list } from "postcss";
import stylelint from "stylelint";

const name = "pi-mobile/transition-no-layout";
const ALLOWED = new Set(["none", "opacity", "transform", "translate", "scale", "rotate"]);
const messages = stylelint.utils.ruleMessages(name, {
	rejected: (property) => `"${property}" in a transition: name a compositor property first (opacity, transform, translate, scale, rotate), or use none (CSS skill §4)`,
});

const rule = (enabled) => (root, result) => {
	if (!enabled) return;
	root.walkDecls((decl) => {
		const property = decl.prop.toLowerCase();
		if (property !== "transition" && property !== "transition-property") return;
		for (const item of list.comma(decl.value)) {
			const [animated = ""] = list.space(item.toLowerCase());
			if (!ALLOWED.has(animated)) stylelint.utils.report({ ruleName: name, result, node: decl, message: messages.rejected(animated) });
		}
	});
};
rule.ruleName = name;
rule.messages = messages;

export default stylelint.createPlugin(name, rule);
