import type { ConversationId, Extension, ToolRegistration } from "@earendil-works/pi-durable";
import { createToolSearchExtension } from "@earendil-works/pi-durable/tool-search";
import { BotExtension } from "../agent/bots.ts";
import type { CalendarAccess } from "../agent/calendar-access.ts";
import { createPhoneCodemode } from "../agent/codemode.ts";
import { createMemoryExtension } from "../memory/memory.ts";
import { createFilesExtension } from "../agent/files/extension.ts";
import { createOnDemandExtension } from "../agent/on-demand.ts";
import { createSandboxExtension } from "../agent/sandbox/sandbox.ts";
import { CodingTools, createBashTool } from "@earendil-works/pi-durable/tools";
import { BACKGROUND_NOTE, JOB_BASH_PARAMETERS, jobsOnComputers } from "../jobs/bash.ts";
import { createAppNotes, createSkillsExtension } from "../skills/skills.ts";
import { type ActsAsUser, AppsExtension, openScreen } from "../phone-apps/tool.ts";
import { AttachmentsExtension } from "../attachments/tool.ts";
import { createCalendarExtension } from "../calendar/tool.ts";
import { type CloudService, createCloudExtensions } from "../clouds/tool.ts";
import { createControlExtension } from "../phone-control/tool.ts";
import { DatabaseExtension } from "../database/tool.ts";
import { DeviceExtension } from "../device/tool.ts";
import { createGitHubExtension } from "../github/tool.ts";
import { HealthExtension } from "../health/tool.ts";
import { NotificationsExtension } from "../notifications/tool.ts";
import { createComputerExtension } from "../computer-screen/tool.ts";
import { createComputerAgentsExtension } from "../computer-agents/tool.ts";
import { BriefExtension } from "../inbox/tool.ts";
import { createItemsExtension } from "../items/tool.ts";
import { PhoneScreenExtension } from "../phone-screen/tool.ts";
import { BrowserExtension } from "../browser/tool.ts";
import { ContactsExtension, PhotosExtension } from "../people/tool.ts";
import { PlacesExtension } from "../places/tool.ts";
import { RecordsExtension, ScreenTimeExtension } from "../records/tool.ts";
import { SpeechExtension } from "../speech/tool.ts";
import { TwStocksExtension } from "../tw-stocks/tool.ts";
import { WeatherExtension } from "../weather/tool.ts";
import { createWebExtension } from "../web/tool.ts";
import type { WebConfig } from "../agent/available-models.ts";
import { createTriggerExtension, type TriggerHost } from "../triggers/tool.ts";
import { InteractionExtension } from "../interaction/tool.ts";
import type { Platform } from "../agent/platform.ts";
import { type Groups, usableGroups } from "../agent/toolsets.ts";
import { adopt, declarationOf, gated, type ToolDeclaration } from "../agent/tools/common.ts";
import { type AskForm, permissionGate } from "../agent/permissions.ts";
import type { Workplaces } from "../agent/workplaces.ts";

interface CatalogDeps {
	platform: Pick<Platform, "native" | "permissions" | "apps">;
	userSaid: (id: ConversationId) => Promise<readonly string[]>;
	assistant: Extension;
	calendarAccess: CalendarAccess;
	githubToken?: string;
	clouds: readonly CloudService[];
	web: WebConfig;
	triggers: TriggerHost;
	memory: { changed(): void };
	skills: { changed(): void };
	workplaces: Pick<Workplaces, "at" | "hosts">;
	waitForJob: (conversationId: ConversationId, job: string) => void;
	labelOf: (tool: string, extension: string, conversationId: string) => string | undefined;
	actsAsUser: ActsAsUser;
	ask: AskForm;
}

const TOOL_SEARCH =
	"Load a tool listed under \"Load these with tool_search\", the tools whose result is an image you see; it is callable from your next call. Every other tool is offered already or called from codemode scripts: never search for those.";

function toolSearch(): Extension {
	const extension = createToolSearchExtension();
	return { ...extension, tools: (extension.tools ?? []).map((tool) => adopt({ ...tool, description: TOOL_SEARCH }, { groups: "always", effect: "read", needs: [] })) };
}

function declared(tool: ToolRegistration): ToolDeclaration {
	const declaration = declarationOf(tool);
	if (!declaration) throw new Error(`${tool.name} has no declaration: define it with defineAppTool or adopt it in catalog.ts`);
	return declaration;
}

export function builtinExtensions(deps: CatalogDeps): { extensions: Extension[]; owners: ReadonlyMap<string, Groups> } {
	const bash = createBashTool();
	const workplace = (conversationId: string) => deps.workplaces.at(conversationId);
	const jobBash = { ...bash, parameters: JOB_BASH_PARAMETERS, description: bash.description + BACKGROUND_NOTE, execute: jobsOnComputers(bash.execute, workplace, deps.triggers, deps.waitForJob) };
	const codingTools = (CodingTools.tools ?? []).map((tool) =>
		adopt(tool.name === bash.name ? jobBash : tool, {
			groups: ["files", "computer_shell"],
			effect: "direct",
			needs: [],
		}),
	);
	const appNotes = createAppNotes({ unattended: deps.triggers.unattended, apps: deps.platform.apps, actsAsUser: deps.actsAsUser });
	const extensions: Extension[] = [
		appNotes.context,
		deps.assistant,
		BotExtension,
		DeviceExtension,
		WeatherExtension,
		PlacesExtension,
		TwStocksExtension,
		DatabaseExtension,
		AppsExtension,
		SpeechExtension,
		NotificationsExtension,
		PhoneScreenExtension,
		appNotes.notes,
		BrowserExtension,
		createControlExtension(deps.actsAsUser),
		ContactsExtension,
		PhotosExtension,
		RecordsExtension,
		ScreenTimeExtension,
		HealthExtension,
		createSkillsExtension({ changed: () => deps.skills.changed(), unattended: deps.triggers.unattended }),
		AttachmentsExtension,
		createCalendarExtension(deps.calendarAccess),
		createPhoneCodemode(deps.labelOf),
		...(deps.githubToken ? [createGitHubExtension(deps.githubToken)] : []),
		...createCloudExtensions(deps.clouds),
		createWebExtension(deps.web),
		createTriggerExtension(deps.triggers),
		createItemsExtension(deps.triggers),
		BriefExtension,
		createMemoryExtension(deps.memory),
		InteractionExtension,
		createSandboxExtension(workplace),
		createFilesExtension(workplace),
		createComputerExtension(workplace),
		createComputerAgentsExtension({ workplaces: deps.workplaces, triggers: deps.triggers, userSaid: deps.userSaid }),
		{ ...CodingTools, tools: codingTools },
		toolSearch(),
		createOnDemandExtension(deps.labelOf),
	];
	const installable = (tool: ToolRegistration) =>
		usableGroups(declared(tool).groups, deps.platform.native) && declared(tool).needs.every((method) => deps.platform.native.implements(method));
	const obtain = permissionGate(deps.platform.permissions, deps.ask);
	const usable = extensions
		.map((extension) => ({ extension, tools: extension.tools?.filter(installable) }))
		.filter(({ tools }) => tools === undefined || tools.length > 0)
		.map(({ extension, tools }) => {
			if (tools === undefined) return extension;
			const gatedTools = tools.map((tool) => {
				const { effect, asks } = declared(tool);
				if (effect === "screen") return gated(tool, (api) => openScreen(deps.actsAsUser, api.conversationId));
				return asks ? gated(tool, (api, context) => obtain(asks, api, context)) : tool;
			});
			return { ...extension, tools: gatedTools };
		});
	return {
		extensions: usable,
		owners: new Map(usable.flatMap((extension) => (extension.tools ?? []).map((tool) => [tool.name, declared(tool).groups] as const))),
	};
}
