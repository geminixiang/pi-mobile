import { type Static, type TEnum, type TSchema, type TSchemaOptions, Type } from "typebox";
import { Locale } from "typebox/system";
import { Value } from "typebox/value";
import { Compile, type Validator } from "typebox/compile";

const english = Locale.Get();
Locale.Set((error) => {
	if (error.keyword === "enum") return `must be one of ${error.params.allowedValues.map((value) => JSON.stringify(value)).join(", ")}`;
	if (error.keyword === "type" && error.instancePath === "" && error.params.type === "object") return "must be one object of named arguments, as in tools.weather({ place: \"台北\" }), not positional values";
	if (error.keyword === "type" && error.params.type === "array") return "must be an array, even for one value: [\"2330\"]";
	return english(error);
});

export function oneOf<const T extends readonly string[]>(values: T, options?: TSchemaOptions): TEnum<T[number][]> {
	return Type.Enum<T[number][]>([...values], { type: "string", ...options });
}

export type Checked<T> = { ok: true; value: T } | { ok: false; problem: string };

// why: JSON.stringify and the bridge to native code drop a field that is undefined, so a value on its way into either may spell an optional field out as undefined
export type Sparse<T> = T extends readonly unknown[] ? { [K in keyof T]: Sparse<T[K]> } : T extends object ? { [K in keyof T]: {} extends Pick<T, K> ? Sparse<T[K]> | undefined : Sparse<T[K]> } : T;

const NOT_JSON = Symbol("not JSON");

function jsonOrMarker(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return NOT_JSON;
	}
}

export function check<T extends TSchema>(schema: T, value: unknown, what: string): Checked<Static<T>> {
	if (Value.Check(schema, value)) return { ok: true, value };
	const [first] = Value.Errors(schema, value);
	return { ok: false, problem: `${what}格式不符${first ? `：${first.instancePath || "/"} ${first.message}` : ""}` };
}

export function checkJson<T extends TSchema>(schema: T, text: string, what: string): Checked<Static<T>> {
	const value = jsonOrMarker(text);
	if (value === NOT_JSON) return { ok: false, problem: `${what}不是有效的 JSON` };
	return check(schema, value, what);
}

export function valueOrThrow<T>(checked: Checked<T>): T {
	if (!checked.ok) throw new Error(checked.problem);
	return checked.value;
}

const validators = new WeakMap<TSchema, Validator>();

export function parse<T extends TSchema>(schema: T, value: unknown, what: string): Static<T> {
	// why: each schema maps to its own compiled validator, a pairing one WeakMap value type cannot carry.
	const validator = (validators.get(schema) ?? Compile(schema)) as Validator<{}, T>;
	validators.set(schema, validator);
	if (validator.Check(value)) return value;
	return valueOrThrow(check(schema, value, what));
}

export function hostOf(url: string): string {
	return URL.canParse(url) ? new URL(url).host : url;
}

export function jsonOrText(text: string): unknown {
	const value = jsonOrMarker(text);
	return value === NOT_JSON ? text : value;
}

export function parseJson(text: string, what: string): unknown {
	const value = jsonOrMarker(text);
	if (value === NOT_JSON) throw new Error(`${what}不是有效的 JSON`);
	return value;
}

export function decode<T extends TSchema>(schema: T, text: string | null | undefined): Static<T> | undefined {
	if (!text) return undefined;
	const checked = checkJson(schema, text, "");
	return checked.ok ? checked.value : undefined;
}

export function decodeEach<T extends TSchema>(schema: T, text: string | null | undefined): Static<T>[] {
	return (decode(Type.Array(Type.Unknown()), text) ?? []).filter((item): item is Static<T> => Value.Check(schema, item));
}

export function readStored<T extends TSchema>(schema: T, key: string): Static<T> | undefined {
	return decode(schema, localStorage.getItem(key));
}
