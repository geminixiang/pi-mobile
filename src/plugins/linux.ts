import { Type } from "typebox";
import { definePlugin } from "./define.ts";

const Session = { session: Type.Integer() };

export const Linux = definePlugin(
	"Linux",
	{
		open: { args: Type.Object({ token: Type.String(), github: Type.Optional(Type.String()) }), result: Type.Object(Session) },
		write: { args: Type.Object({ ...Session, data: Type.String() }) },
		close: { args: Type.Object(Session) },
	},
	{
		data: Type.Object({ ...Session, data: Type.String() }),
		closed: Type.Object({ ...Session, reason: Type.String() }),
	},
);
