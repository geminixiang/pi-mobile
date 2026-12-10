import stylelint from "stylelint";

const name = "pi-mobile/no-endless-animation";
const messages = stylelint.utils.ruleMessages(name, {
	rejected: () => `an endless animation wakes the GPU every frame and show the state still, or give the animation a finite end (CSS skill §4)`,
});

const endless = (decl) => {
	const property = decl.prop.toLowerCase();
	if (property !== "animation" && property !== "animation-iteration-count") return false;
	return decl.value.toLowerCase().split(/[\s,]+/).includes("infinite");
};

const rule = (enabled) => (root, result) => {
	if (!enabled) return;
	root.walkDecls((decl) => {
		if (!endless(decl)) return;
		stylelint.utils.report({ ruleName: name, result, node: decl, message: messages.rejected() });
	});
};
rule.ruleName = name;
rule.messages = messages;

export default stylelint.createPlugin(name, rule);
