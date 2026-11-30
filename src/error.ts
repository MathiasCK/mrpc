/**
 * Registry symbol, so two copies of mrpc in one process still recognise each
 * other's errors. `instanceof` cannot be relied on across module graphs.
 */
export const RPC_ERROR: unique symbol = Symbol.for("mrpc.error");

export const RPC_ERROR_STATUS = {
	BAD_REQUEST: 400,
	UNAUTHORIZED: 401,
	FORBIDDEN: 403,
	NOT_FOUND: 404,
	CONFLICT: 409,
	UNPROCESSABLE_CONTENT: 422,
	TOO_MANY_REQUESTS: 429,
	INTERNAL_SERVER_ERROR: 500,
} as const satisfies Record<string, number>;

export type RPCErrorCode = keyof typeof RPC_ERROR_STATUS;

export interface RPCErrorOptions {
	readonly message?: string;
	readonly data?: unknown;
	readonly cause?: unknown;
}

/** An error with a code that survives the wire and maps to an HTTP status. */
export class RPCError extends Error {
	readonly [RPC_ERROR]: true = true;
	readonly code: RPCErrorCode;
	readonly status: number;
	readonly data: unknown;

	constructor(code: RPCErrorCode, options: RPCErrorOptions = {}) {
		super(options.message ?? code, { cause: options.cause });
		this.name = "RPCError";
		this.code = code;
		this.status = RPC_ERROR_STATUS[code];
		this.data = options.data;
	}
}

/** Prefer this over `instanceof RPCError`. */
export const isRPCError = (value: unknown): value is RPCError =>
	typeof value === "object" && value !== null && RPC_ERROR in value;
