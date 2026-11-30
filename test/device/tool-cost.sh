#!/bin/bash
set -e
cd "$(dirname "$0")/../.."
PORT=$1
shift
BOT_NAMES=$(node -e 'const p = process.env.TOOL_COST_BOT_PREFIX; console.log(JSON.stringify(p ? [p + " 全開", p + " 全關"] : ["量測全開", "量測全關"]));')
MODEL=$(node -e 'const { LINUX_TEST_PROVIDER: p, LINUX_TEST_MODEL: m } = process.env; console.log(JSON.stringify(p && m ? [p, m] : null));')
SERVICES=$(for service in "$@"; do printf '"%s",' "$service"; done)
CDP_PORT=$PORT ./test/device/ui.sh "async () => {
	const rt = window.piRuntime;
	await until(() => rt, 40000);
	await sleep(1500);
	const open = async (name) => {
		click('Bot 列表');
		await sleep(600);
		[...document.querySelectorAll('.drawer-open')].find((b) => b.textContent.includes(name)).click();
		await sleep(1500);
	};
	const prompt = async (name) => {
		await open(name);
		const model = ${MODEL};
		if (model) await window.piController.setModel(...model);
		let view;
		const stop = window.piController.subscribe((v) => (view = v));
		const n = view?.entries?.length ?? 0;
		const answer = () => (view?.entries ?? []).slice(n).find((e) => e.kind === 'pi.assistant' && e.model?.[0]?.stopReason !== 'error')?.model?.[0];
		try {
			await window.piController.send([{ type: 'text', text: '你好，一個字回答' }]);
			if (!await until(() => answer() && !view.docs['pi.live']?.run, 28000)) {
				await window.piController.stop();
				throw new Error('模型沒有完成工具成本量測：' + name);
			}
			const usage = answer()?.usage;
			if (!usage?.totalTokens) throw new Error('模型沒有回報工具成本：' + name);
			return usage.input + usage.cacheRead + usage.cacheWrite;
		} finally {
			stop();
		}
	};
	const [fullName, bareName] = ${BOT_NAMES};
	const full = await rt.createBot({ name: fullName, job: '', avatar: 'coder' });
	const bare = await rt.createBot({ name: bareName, job: '', avatar: 'coder' });
	for (const service of [${SERVICES}]) await rt.setToolset(full, service, true);
	for (const t of await rt.toolsets(bare)) if (t.kind === 'builtin') await rt.setToolset(bare, t.id, false);
	const cost = await rt.toolCost(full);
	const toolsets = await rt.toolsets(full);
	const allOn = await prompt(fullName);
	const allOff = await prompt(bareName);
	await rt.removeBot(full);
	await rt.removeBot(bare);
	const rows = Object.entries(cost).map(([extension, c]) => {
		const toolset = toolsets.find((t) => (t.kind === 'service' ? t.extension : t.id) === extension);
		const fixed = { triggers: '排程', memory: '記憶', 'tool-search': '工具搜尋', skills: 'skills' }[extension];
		const label = toolset ? toolset.label + (toolset.kind === 'service' ? '（MCP）' : '') : (fixed ?? extension) + '（固定開啟）';
		return { extension, label, load: c.deferred > 0 ? '需要時載入' : '常駐', chars: c.offered + c.deferred, tools: c.tools.length };
	}).sort((a, b) => (a.load === b.load ? b.chars - a.chars : a.load === '常駐' ? -1 : 1));
	const offered = rows.filter((r) => r.load === '常駐').reduce((n, r) => n + r.chars, 0);
	return [
		'| 工具組 | 擴充 | 載入 | 工具數 | 字元 | 約 tokens |',
		'|---|---|---|---:|---:|---:|',
		...rows.map((r) => '| ' + r.label + ' | \`' + r.extension + '\` | ' + r.load + ' | ' + r.tools + ' | ' + r.chars.toLocaleString() + ' | ' + Math.round(r.chars / 4.9).toLocaleString() + ' |'),
		'',
		'常駐的定義合計 ' + offered.toLocaleString() + ' 字元。短請求的提示：內建工具全開 ' + allOn.toLocaleString() + ' tokens，全關 ' + allOff.toLocaleString() + ' tokens。',
	].join('\\n');
}" | python3 -c "import json,sys; print(json.load(sys.stdin))"
