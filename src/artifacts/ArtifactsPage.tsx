import { useMemo, useState, useSyncExternalStore } from "react";
import { ChevronRight, FileText, FileImage, LayoutTemplate, Paperclip, ScrollText } from "lucide-react";
import { isBack } from "pi-mobile-ui/platform";
import { Sheet } from "pi-mobile-ui/shell";
import { useLoaded } from "pi-mobile-ui/store";
import mascot from "pi-mobile-ui/candy/mascot.svg";
import type { ConversationId } from "@earendil-works/pi-durable";
import type { Bot } from "../agent/bots.ts";
import type { Workspace } from "../agent/sandbox/workspace.ts";
import { FileViewer, handProblem } from "../app/files/FileViewer.tsx";
import { fullText, loadAttachment } from "../attachments/attachments.ts";
import { AlertCard, WeatherCard } from "../interaction/ResultCards.tsx";
import { native } from "../native.ts";
import { Apps } from "../phone-apps/plugin.ts";
import { appFile } from "../phone-apps/tool.ts";
import { isHtml, resolvePath } from "../mime.ts";
import type { ArtifactShelf } from "./shelf.ts";

export function ArtifactsPage({ bots, shelf, workspace }: { bots: readonly Bot[]; shelf: ArtifactShelf; workspace: (id: ConversationId) => Promise<Workspace | undefined> }) {
	const source = useMemo(() => shelf.view(bots.map((bot) => bot.id)), [bots, shelf]);
	const { rows, loading, offline, problems } = useSyncExternalStore(source.subscribe, source.read);
	const names = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots]);
	const [selected, select] = useState<string>();
	const shown = rows.find((item) => item.key === selected);
	return (
		<section className="tab-page artifacts-page" aria-label="成果">
			<header className="tab-head"><h1>成果</h1></header>
			<div className="artifacts-scroll">
				{rows.length === 0 && loading ? <div className="artifact-loading" role="status"><img src={`${mascot}#mood-thinking`} alt="" width={108} height={99} />整理中</div> : null}
				{rows.length === 0 && !loading && problems.length === 0 ? <p>{offline ? "電腦尚未連線" : "還沒有成果"}</p> : null}
				{rows.map((item) => {
					const { target } = item;
					const Icon = target.kind === "file" ? isHtml(target.path) ? LayoutTemplate : FileText : target.kind === "attachment" ? Paperclip : ScrollText;
					return (
						<button className="artifact-entry" type="button" key={item.key} data-kind={target.kind} onClick={() => select(item.key)}>
							<span className="artifact-emblem"><Icon size={23} aria-hidden="true" /></span>
							<span className="artifact-copy"><strong>{item.title}</strong><span>{names.get(item.bot)} · {item.label}</span>{item.detail ? <span className="artifact-detail">{item.detail}</span> : null}</span>
							<ChevronRight size={16} aria-hidden="true" />
						</button>
					);
				})}
				{problems.map((problem) => <p key={problem.id} role="alert">{names.get(problem.id)}：{problem.message}</p>)}
			</div>
			{shown?.target.kind === "file" ? <ArtifactFile key={shown.key} bot={shown.bot} path={shown.target.path} load={workspace} close={() => select(undefined)} /> : null}
			<Sheet open={shown !== undefined && shown.target.kind !== "file"} title={shown?.title ?? "成果"} onClose={() => select(undefined)}>
				{shown?.target.kind === "attachment" ? <AttachmentPreview key={shown.key} bot={shown.bot} id={shown.target.id} /> : null}
				{shown?.target.kind === "result" ? shown.target.card.kind === "weather" ? <WeatherCard card={shown.target.card} /> : <AlertCard card={shown.target.card} /> : null}
			</Sheet>
		</section>
	);
}

function ArtifactFile({ bot, path, load, close }: { bot: ConversationId; path: string; load: (id: ConversationId) => Promise<Workspace | undefined>; close: () => void }) {
	const { value, error } = useLoaded(async () => ({ workspace: await load(bot) }), [load, bot]);
	return (
		<div className="artifact-preview" data-back onKeyDown={(event) => { if (isBack(event)) close(); }}>
			{value?.workspace ? <FileViewer workspace={value.workspace} path={resolvePath(value.workspace.root, path)} frame={{ kind: "page", onClose: close }} /> : (
				<div className="artifact-preview-status">
					<button className="btn" type="button" onClick={close}>返回成果</button>
					<p>{error || (!value ? "讀取中…" : "原來的工作區目前無法使用。")}</p>
				</div>
			)}
		</div>
	);
}

function AttachmentPreview({ bot, id }: { bot: ConversationId; id: string }) {
	const { value, error } = useLoaded(async () => ({ attachment: await loadAttachment(id) }), [id]);
	const [problem, fail] = useState("");
	const attachment = value?.attachment;
	if (!attachment || attachment.conversationId !== String(bot)) return <p>{error || (!value ? "讀取附件中…" : "原附件已不在這支手機。")}</p>;
	const blob = attachment.blob;
	return (
		<div className="artifact-attachment">
			{blob && native.implements(Apps.openFile) ? <button type="button" className="btn" onClick={() => {
				fail("");
				void blob.arrayBuffer().then((bytes) => Apps.openFile(appFile(attachment.name, new Uint8Array(bytes)))).catch((reason: unknown) => fail(handProblem(reason)));
			}}><FileImage size={16} aria-hidden="true" />用其他 app 開啟</button> : null}
			{problem ? <p role="alert">{problem}</p> : null}
			<pre>{fullText(attachment) || "這份附件沒有可顯示的文字。"}</pre>
		</div>
	);
}
