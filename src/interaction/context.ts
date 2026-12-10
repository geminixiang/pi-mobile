import { createContext } from "react";
import type { Asked } from "./answers.ts";
import type { Forms, FormsState } from "../agent/forms.ts";
import type { Page } from "./pages.ts";
import type { ResultCard } from "../agent/results.ts";

export type Interaction = {
	questions: ReadonlyMap<string, Asked>;
	reply: (text: string) => void;
	forms: FormsState;
	answerForm: Forms["answer"];
	results: readonly ResultCard[];
	pages: ReadonlyMap<string, Page>;
};

export const InteractionContext = createContext<Interaction | undefined>(undefined);
