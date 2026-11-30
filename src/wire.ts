import { RPCError } from "./error.ts";

export type WirePath = ReadonlyArray<string | number>;
export type WireTag =
	| "undefined"
	| "bigint"
	| "number"
	| "Date"
	| "RegExp"
	| "URL"
	| "Map"
	| "Set";
export type WireMeta = ReadonlyArray<readonly [WirePath, WireTag]>;

export interface WirePayload {
	readonly json: unknown;
	readonly meta?: WireMeta;
}

const INVALID_DATE = "Invalid Date";

const encodeValue = (
	value: unknown,
	path: WirePath,
	meta: Array<readonly [WirePath, WireTag]>,
	seen: WeakSet<object>,
): unknown => {
	if (value === undefined) {
		meta.push([path, "undefined"]);
		return null;
	}

	if (typeof value === "bigint") {
		meta.push([path, "bigint"]);
		return value.toString();
	}

	if (typeof value === "number" && !Number.isFinite(value)) {
		meta.push([path, "number"]);
		return String(value);
	}

	if (value === null || typeof value !== "object") return value;

	if (seen.has(value)) {
		throw new RPCError("INTERNAL_SERVER_ERROR", {
			message: `Cannot serialize a circular reference at /${path.join("/")}`,
		});
	}

	seen.add(value);

	try {
		if (value instanceof Date) {
			meta.push([path, "Date"]);
			return Number.isNaN(value.getTime()) ? INVALID_DATE : value.toISOString();
		}

		if (value instanceof RegExp) {
			meta.push([path, "RegExp"]);
			return [value.source, value.flags];
		}

		if (value instanceof URL) {
			meta.push([path, "URL"]);
			return value.href;
		}

		if (value instanceof Map) {
			meta.push([path, "Map"]);
			return [...value].map((entry, index) => [
				encodeValue(entry[0], [...path, index, 0], meta, seen),
				encodeValue(entry[1], [...path, index, 1], meta, seen),
			]);
		}

		if (value instanceof Set) {
			meta.push([path, "Set"]);
			return [...value].map((item, index) =>
				encodeValue(item, [...path, index], meta, seen),
			);
		}

		if (Array.isArray(value)) {
			return value.map((item, index) =>
				encodeValue(item, [...path, index], meta, seen),
			);
		}

		const out: Record<string, unknown> = {};

		for (const [key, item] of Object.entries(value)) {
			out[key] = encodeValue(item, [...path, key], meta, seen);
		}

		return out;
	} finally {
		seen.delete(value);
	}
};

/** Converts a value into JSON-safe form plus the metadata needed to restore it. */
export const encode = (value: unknown): WirePayload => {
	const meta: Array<readonly [WirePath, WireTag]> = [];
	const json = encodeValue(value, [], meta, new WeakSet());

	return meta.length > 0 ? { json, meta } : { json };
};

const readAt = (root: unknown, path: WirePath): unknown =>
	path.reduce<unknown>(
		(node, key) => (node as Record<string | number, unknown>)[key],
		root,
	);

const writeAt = (root: unknown, path: WirePath, value: unknown): void => {
	const parent = readAt(root, path.slice(0, -1)) as Record<
		string | number,
		unknown
	>;

	parent[path[path.length - 1] as string | number] = value;
};

const revive = (tag: WireTag, raw: unknown): unknown => {
	switch (tag) {
		case "undefined":
			return undefined;
		case "bigint":
			return BigInt(raw as string);
		case "number":
			return Number(raw);
		case "Date":
			return raw === INVALID_DATE
				? new Date(Number.NaN)
				: new Date(raw as string);
		case "RegExp": {
			const [source, flags] = raw as [string, string];
			return new RegExp(source, flags);
		}
		case "URL":
			return new URL(raw as string);
		case "Map":
			return new Map(raw as Array<[unknown, unknown]>);
		case "Set":
			return new Set(raw as unknown[]);
	}
};

/** Inverse of `encode`. */
export const decode = (payload: WirePayload): unknown => {
	const entries = [...(payload.meta ?? [])].sort(
		(a, b) => b[0].length - a[0].length,
	);

	let root = payload.json;

	for (const [path, tag] of entries) {
		const revived = revive(tag, readAt(root, path));

		if (path.length === 0) root = revived;
		else writeAt(root, path, revived);
	}

	return root;
};
