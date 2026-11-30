/** Marks a procedure so the router walker can distinguish it from a nested router. */
export const PROCEDURE: unique symbol = Symbol.for("mrpc.procedure");

/** A single validation failure, as reported by a Standard Schema validator. */
export interface StandardIssue {
	readonly message: string;
}

/** The result of validating a value: either the parsed output, or the issues. */
export type StandardResult<TOutput> =
	| { readonly value: TOutput; readonly issues?: undefined }
	| { readonly issues: ReadonlyArray<StandardIssue> };

/**
 * Structural copy of the Standard Schema v1 interface.
 *
 * Restated rather than depended on: `@standard-schema/spec` ships no runtime
 * code, so matching its shape gives zod, valibot and arktype support for free
 * while keeping this package dependency-free.
 */
export interface StandardSchema<TInput = unknown, TOutput = TInput> {
	readonly "~standard": {
		readonly version: 1;
		readonly vendor: string;
		readonly validate: (
			value: unknown,
		) => StandardResult<TOutput> | Promise<StandardResult<TOutput>>;
		readonly types?:
			| { readonly input: TInput; readonly output: TOutput }
			| undefined;
	};
}

/** The parsed type a schema produces. */
export type InferSchemaOutput<TSchema extends StandardSchema> = NonNullable<
	TSchema["~standard"]["types"]
>["output"];

/** Runs before a handler. Call `next()` to continue, or throw to reject. */
export type Middleware<TContext> = (options: {
	readonly context: TContext;
	readonly next: () => Promise<unknown>;
}) => Promise<unknown>;

/** A single callable endpoint: optional input schema, guards, and a handler. */
export interface Procedure<TContext, TInput, TOutput> {
	readonly [PROCEDURE]: true;
	readonly schema: StandardSchema<unknown, TInput> | undefined;
	readonly middlewares: ReadonlyArray<Middleware<TContext>>;
	readonly handler: (options: {
		readonly input: TInput;
		readonly context: TContext;
	}) => TOutput | Promise<TOutput>;
}

export type AnyProcedure<TContext = any> = Procedure<TContext, any, any>;

/** A plain nested object of procedures. Nesting is just nesting. */
export type Router<TContext = any> = {
	readonly [key: string]: AnyProcedure<TContext> | Router<TContext>;
};

/** A procedure as the caller sees it — input-less ones take no argument. */
export type ProcedureClient<TInput, TOutput> = [TInput] extends [void]
	? () => Promise<TOutput>
	: (input: TInput) => Promise<TOutput>;

/**
 * The single type both transports satisfy. Annotating the in-process caller
 * and the HTTP client with this is what makes the compiler prove they match.
 */
export type RouterClient<TRouter> = {
	[K in keyof TRouter]: TRouter[K] extends Procedure<
		any,
		infer TInput,
		infer TOutput
	>
		? ProcedureClient<TInput, Awaited<TOutput>>
		: TRouter[K] extends Router
			? RouterClient<TRouter[K]>
			: never;
};

/** The resolved return type of every procedure in a router, mirroring its shape. */
export type InferRouterOutputs<TRouter> = {
	[K in keyof TRouter]: TRouter[K] extends Procedure<any, any, infer TOutput>
		? Awaited<TOutput>
		: TRouter[K] extends Router
			? InferRouterOutputs<TRouter[K]>
			: never;
};

/** The validated input type of every procedure in a router, mirroring its shape. */
export type InferRouterInputs<TRouter> = {
	[K in keyof TRouter]: TRouter[K] extends Procedure<any, infer TInput, any>
		? TInput
		: TRouter[K] extends Router
			? InferRouterInputs<TRouter[K]>
			: never;
};

/**
 * The context a router's procedures require. Depth-bounded so a generic
 * `Router` (whose index signature is self-referential) terminates.
 */
export type ContextOf<
	TRouter,
	TDepth extends readonly unknown[] = [],
> = TDepth["length"] extends 6
	? never
	: TRouter extends Procedure<infer TContext, any, any>
		? TContext
		: TRouter extends Record<string, unknown>
			? ContextOf<TRouter[keyof TRouter], [...TDepth, unknown]>
			: never;
