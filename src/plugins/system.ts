import { type Static, Type } from "typebox";
import { definePlugin } from "./define.ts";
import { oneOf } from "../parse.ts";

const NetworkChange = Type.Object({ online: Type.Boolean(), transport: oneOf(["wifi", "cellular", "ethernet", "multiple", "other", "none"]) });
export type NetworkChange = Static<typeof NetworkChange>;

export const System = definePlugin("System", {
	openExternal: { args: Type.Object({ url: Type.String() }) },
	haptic: { args: Type.Object({ kind: oneOf(["tick", "press", "confirm"]) }) },
	network: { args: Type.Object({}), result: Type.Object({ online: Type.Boolean() }) },
	watchNetwork: { args: Type.Object({ enabled: Type.Boolean() }) },
	appendLog: { args: Type.Object({ lines: Type.Array(Type.String()) }) },
	readLog: { args: Type.Object({}), result: Type.Object({ text: Type.String() }) },
	clipboardText: { args: Type.Object({}), result: Type.Object({ text: Type.String() }) },
	assistant: { args: Type.Object({}), result: Type.Object({ held: Type.Boolean() }) },
	openAssistantSettings: { args: Type.Object({}) },
	installUpdate: { args: Type.Object({ url: Type.String(), sha256: Type.String() }) },
}, { networkChange: NetworkChange });
