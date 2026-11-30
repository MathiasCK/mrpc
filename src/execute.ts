import { RPCError } from "./error.ts";
import type { AnyProcedure, StandardSchema } from "./types.ts";

const validate = async <TOutput>(
	schema: StandardSchema<unknown, TOutput>,
	input: unknown,
): Promise<TOutput> => {
  	const result = await schema["~standard"].validate(input);

			if (result.issues) {
				throw new RPCError("BAD_REQUEST", {
					message: result.issues.map((issue) => issue.message).join("; "),
					data: { issues: result.issues },
				});
			}

			return result.value;
};

/** Runs a procedure's middleware chain, validates its input, calls its handler. */
export const execute = async <TContext>(
	procedure: AnyProcedure<TContext>,
	input: unknown,
	context: TContext,
): Promise<unknown> => {
	let called = -1;

	const dispatch = async (index: number): Promise<unknown> => {
		if (index <= called) {
			throw new RPCError("INTERNAL_SERVER_ERROR", {
				message: "next() was called more than once",
			});
		}

		called = index;

		const middleware = procedure.middlewares[index];

		if (!middleware) {
			const parsed = procedure.schema
				? await validate(procedure.schema, input)
				: input;

			return procedure.handler({ input: parsed, context });
		}

		return middleware({ context, next: () => dispatch(index + 1) });
	};

	return dispatch(0);
};
