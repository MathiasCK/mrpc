import { RPC_ERROR_STATUS, RPCError, type RPCErrorCode } from "./error.ts";
import type { Router, RouterClient } from "./types.ts";
import { decode, encode, type WirePayload } from "./wire.ts";

export interface ClientOptions {
	readonly url: string;
	readonly headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>);
	readonly fetch?: typeof globalThis.fetch;
}

const isCode = (value: unknown): value is RPCErrorCode =>
	typeof value === "string" && Object.hasOwn(RPC_ERROR_STATUS, value);


const toError = (body: unknown, status: number): RPCError => {
	const error = (body as { error?: unknown }).error as
		| { code?: unknown; message?: unknown; data?: WirePayload }
		| undefined;

	const code = isCode(error?.code) ? error.code : "INTERNAL_SERVER_ERROR";

	return new RPCError(code, {
		message:
			typeof error?.message === "string"
				? error.message
				: `Request failed with ${status}`,
		data: error?.data ? decode(error.data) : undefined,
	});
};

const createProxy = (
	path: ReadonlyArray<string>,
	call: (path: ReadonlyArray<string>, input: unknown) => Promise<unknown>,
): unknown =>
	new Proxy(
		Object.assign(() => undefined, { path }),
		{
			get: (_target, key) =>
				typeof key === "string" && key !== "then"
					? createProxy([...path, key], call)
					: undefined,
			apply: (_target, _thisArg, args: unknown[]) => call(path, args[0]),
		},
	);

  /** Calls a router over HTTP. Satisfies the same `RouterClient<T>` as the caller. */
export const createClient = <TRouter extends Router>(
	options: ClientOptions,
): RouterClient<TRouter> => {
	const base = options.url.replace(/\/$/, "");
	const doFetch = options.fetch ?? globalThis.fetch;

	const call = async (
		path: ReadonlyArray<string>,
		input: unknown,
	): Promise<unknown> => {
		const headers = new Headers(
			typeof options.headers === "function"
				? await options.headers()
				: options.headers,
		);

		headers.set("content-type", "application/json");

		const response = await doFetch(`${base}/${path.join("/")}`, {
			method: "POST",
			headers,
			...(input === undefined ? {} : { body: JSON.stringify(encode(input)) }),
		});

		const text = await response.text();
		let body: unknown;

		try {
			body = text ? JSON.parse(text) : undefined;
		} catch {
			throw new RPCError("INTERNAL_SERVER_ERROR", {
				message: `Expected JSON from ${path.join(".")}, got ${response.status}`,
			});
		}

		if (!response.ok) throw toError(body, response.status);

		return decode(body as WirePayload);
	};

	return createProxy([], call) as RouterClient<TRouter>;
};

