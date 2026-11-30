import { execute } from "./execute.ts";
import {
	type AnyProcedure,
	PROCEDURE,
	type Router,
	type RouterClient,
} from "./types.ts";

/** A context value, or a factory resolved fresh on every call. */
export type ContextSource<TContext> =
	| TContext
	| (() => TContext | Promise<TContext>);

const isProcedure = <TContext>(
	value: AnyProcedure<TContext> | Router<TContext>,
): value is AnyProcedure<TContext> => PROCEDURE in value;

const resolveContext = async <TContext>(
	source: ContextSource<TContext>,
): Promise<TContext> =>
	typeof source === "function"
		? await (source as () => TContext | Promise<TContext>)()
		: source;

const build = <TContext>(
	router: Router<TContext>,
	context: ContextSource<TContext>,
): Record<string, unknown> => {
	const out: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(router)) {
		out[key] = isProcedure(value)
			? async (input: unknown) =>
					execute(value, input, await resolveContext(context))
			: build(value, context);
	}

	return out;
};

/**
 * Calls a router in-process, with no serialization and no network hop.
 * The returned client satisfies the same `RouterClient<T>` as the HTTP client.
 */
export const createCaller = <TContext, TRouter extends Router<TContext>>(
	router: TRouter,
	options: { readonly context: ContextSource<TContext> },
): RouterClient<TRouter> =>
	build<TContext>(router, options.context) as RouterClient<TRouter>;

