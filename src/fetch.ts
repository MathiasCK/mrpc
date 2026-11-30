import { isRPCError, RPCError, type RPCErrorCode } from "./error.ts";
import { execute } from "./execute.ts";
import { type AnyProcedure, PROCEDURE, type Router } from "./types.ts";
import { decode, encode, type WirePayload } from "./wire.ts";

/** A context value, or a factory given the incoming request. */
export type RequestContext<TContext> =
	| TContext
	| ((request: Request) => TContext | Promise<TContext>);

export interface FetchHandlerOptions<TContext> {
	readonly prefix: string;
	readonly context: RequestContext<TContext>;
	readonly onError?: (error: unknown) => void;
}

export interface WireError {
	readonly error: {
		readonly code: RPCErrorCode;
		readonly message: string;
		readonly data?: WirePayload;
	};
}

const resolve = <TContext>(
	router: Router<TContext>,
	segments: ReadonlyArray<string>,
): AnyProcedure<TContext> | undefined => {
	let node: Router<TContext> | AnyProcedure<TContext> = router;

	for (const segment of segments) {
		if (PROCEDURE in node || !Object.hasOwn(node, segment)) return undefined;

		const next: Router<TContext> | AnyProcedure<TContext> | undefined = (
			node as Router<TContext>
		)[segment];

		if (next === undefined) return undefined;

		node = next;
	}

	return PROCEDURE in node ? (node as AnyProcedure<TContext>) : undefined;
};

const json = (body: unknown, status: number): Response =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});

const failure = (error: RPCError): WireError => ({
	error: {
		code: error.code,
		message: error.message,
		...(error.data === undefined ? {} : { data: encode(error.data) }),
	},
});

/** Turns a router into a `Request` → `Response` function. */
export const createFetchHandler = <TContext, TRouter extends Router<TContext>>(
	router: TRouter,
	options: FetchHandlerOptions<TContext>,
): ((request: Request) => Promise<Response>) => {
	const prefix = options.prefix.replace(/\/$/, "");

	return async (request: Request): Promise<Response> => {
		const { pathname } = new URL(request.url);

		if (!pathname.startsWith(`${prefix}/`)) {
			return json(failure(new RPCError("NOT_FOUND")), 404);
		}

		const segments = pathname
			.slice(prefix.length + 1)
			.split("/")
			.filter(Boolean);
		const procedure = resolve(router, segments);

		if (!procedure) {
			return json(
				failure(
					new RPCError("NOT_FOUND", {
						message: `No procedure at ${segments.join(".")}`,
					}),
				),
				404,
			);
		}

		if (request.method !== "POST") {
			return json(
				failure(new RPCError("BAD_REQUEST", { message: "Expected POST" })),
				405,
			);
		}

		let input: unknown;

		try {
			const text = await request.text();
			input = text ? decode(JSON.parse(text) as WirePayload) : undefined;
		} catch {
			return json(
				failure(
					new RPCError("BAD_REQUEST", { message: "Malformed request body" }),
				),
				400,
			);
		}

		try {
			const context =
				typeof options.context === "function"
					? await (
							options.context as (r: Request) => TContext | Promise<TContext>
						)(request)
					: options.context;

			return json(encode(await execute(procedure, input, context)), 200);
		} catch (error) {
			options.onError?.(error);

			if (isRPCError(error)) return json(failure(error), error.status);

			return json(
				failure(
					new RPCError("INTERNAL_SERVER_ERROR", {
						message: "Internal server error",
					}),
				),
				500,
			);
		}
	};
};
