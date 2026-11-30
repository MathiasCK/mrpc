import {
	type InferSchemaOutput,
	type Middleware,
	PROCEDURE,
	type Procedure,
	type StandardSchema,
} from "./types.ts";

export interface Builder<TContext, TInput> {
		use(middleware: Middleware<TContext>): Builder<TContext, TInput>;
		input<TSchema extends StandardSchema>(
			schema: TSchema,
		): Builder<TContext, InferSchemaOutput<TSchema>>;
		handler<TOutput>(
			fn: (options: {
				readonly input: TInput;
				readonly context: TContext;
			}) => TOutput | Promise<TOutput>,
		): Procedure<TContext, TInput, TOutput>;
	}

  const createBuilder = <TContext, TInput>(
			middlewares: ReadonlyArray<Middleware<TContext>>,
			schema: StandardSchema<unknown, TInput> | undefined,
		): Builder<TContext, TInput> => ({
			use: (middleware) => createBuilder([...middlewares, middleware], schema),
			input: <TSchema extends StandardSchema>(next: TSchema) =>
				createBuilder<TContext, InferSchemaOutput<TSchema>>(
					middlewares,
					next as unknown as StandardSchema<
						unknown,
						InferSchemaOutput<TSchema>
					>,
				),
			handler: (fn) => ({
				[PROCEDURE]: true,
				schema,
				middlewares,
				handler: fn,
			}),
		});

    /** Starts a builder chain bound to a context type. */
export const init = <TContext = unknown>(): Builder<TContext, void> =>
	createBuilder<TContext, void>([], undefined);
