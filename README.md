# 🔌 @mrpc/core

**micro RPC** — end-to-end typed RPC for TypeScript, with **zero dependencies**.

Define a router as a plain object. Call it in-process or over HTTP with identical types, and let the compiler prove the two match.

## ✨ Why

| | |
| --- | --- |
| 🪶 **Zero dependencies** | Nothing in `dependencies`. Not a goal that slipped — an invariant. |
| 🧬 **One type, two transports** | The in-process caller and the HTTP client both satisfy `RouterClient<T>`, so swapping them can't drift. |
| 📦 **Plain objects** | A router *is* an object. No codegen, no decorators, no build step, no registration. |
| 🔌 **Rich wire format** | `Date`, `Map`, `Set`, `RegExp`, `URL`, `BigInt`, `undefined`, `NaN` and `±Infinity` all survive HTTP. |
| ✅ **Bring your own validator** | Any [Standard Schema](https://standardschema.dev) library — zod, valibot, arktype — with nothing installed. |
| 🛡️ **Errors that don't leak** | Only `RPCError` reaches the client. Everything else is a flat 500 with the real error routed to your logger. |

## 📦 Install

```bash
bunx jsr add @mrpc/core
```

<details>
<summary>Other runtimes</summary>

```bash
deno add jsr:@mrpc/core     # Deno
npx jsr add @mrpc/core      # npm
pnpm dlx jsr add @mrpc/core # pnpm
```
</details>

## 🚀 Quick start

### 1️⃣ Define

```ts
import { init, RPCError } from "@mrpc/core";
import { z } from "zod";

type Context = { session?: { role: string } };

const base = init<Context>();

const authed = base.use(({ context, next }) => {
  if (!context.session) throw new RPCError("UNAUTHORIZED");
  return next();
});

const admin = authed.use(({ context, next }) => {
  if (context.session?.role !== "admin") throw new RPCError("FORBIDDEN");
  return next();
});

export const appRouter = {
  redirects: {
    list: authed.handler(() => db.redirects.all()),
    create: admin
      .input(z.object({ from: z.string().min(1), to: z.string() }))
      .handler(({ input }) => db.redirects.insert(input)),
  },
};
```

Builders are **immutable** — `authed` and `admin` are independent values, reusable across as many procedures as you like.

### 2️⃣ Serve

```ts
import { createFetchHandler } from "@mrpc/core/server";

const handler = createFetchHandler(appRouter, {
  prefix: "/api/rpc",
  context: (request) => ({ session: readSession(request) }),
  onError: (error) => logger.error(error),
});

export const POST = handler;
```

Any `Request` → `Response` runtime: Next.js route handlers, Hono, Bun.serve, Deno, Cloudflare Workers.

### 3️⃣ Call

```ts
import { createClient } from "@mrpc/core/client";
import type { RouterClient } from "@mrpc/core";

const rpc: RouterClient<typeof appRouter> = createClient<typeof appRouter>({
  url: "/api/rpc",
});

await rpc.redirects.list();                        // no argument
await rpc.redirects.create({ from: "/a", to: "/b" }); // typed, validated
```

…or skip the network entirely:

```ts
import { createCaller } from "@mrpc/core/server";

const rpc: RouterClient<typeof appRouter> = createCaller(appRouter, {
  context: () => ({ session: currentSession() }),
});
```

> 💡 The context factory runs **per call**, not once — so reading per-request state (headers, cookies) inside it is safe.

## 📁 Entry points

| Import | Exports | Safe in the browser |
| --- | --- | --- |
| `@mrpc/core` | `init` · `RPCError` · `isRPCError` · `encode`/`decode` · all types | ✅ |
| `@mrpc/core/server` | `createCaller` · `createFetchHandler` | ❌ runs your handlers |
| `@mrpc/core/client` | `createClient` | ✅ |

```
mrpc/
├── src/
│   ├── mod.ts        # 🧬 root entry — builder, errors, wire, types
│   ├── server.ts     # 🖥️ server entry — re-exports caller + fetch
│   ├── client.ts     # 🌐 client entry — Proxy-based HTTP client
│   ├── types.ts      #    Procedure, Router, RouterClient, StandardSchema
│   ├── builder.ts    #    init() — the chainable .use/.input/.handler
│   ├── execute.ts    # 🚫 internal — middleware chain + validation
│   ├── caller.ts     #    in-process transport
│   ├── fetch.ts      #    HTTP transport (server half)
│   ├── error.ts      # 🛡️ RPCError + code→status map
│   └── wire.ts       # 🔌 serializer
├── jsr.json          # 📦 publish manifest (name, version, exports)
└── scripts/release.ts # 🚀 local release — changesets → JSR
```

## 🧬 One type, two transports

```ts
const http:   RouterClient<typeof appRouter> = createClient<typeof appRouter>({ url });
const inproc: RouterClient<typeof appRouter> = createCaller(appRouter, { context });
```

Both are annotated with the **same named type**, so if the two surfaces ever diverge it's a compile error, not a runtime surprise. This is what makes the conditional-export trick safe:

```jsonc
// package.json
"imports": {
  "#rpc": {
    "types":        "./data/rpc.client.ts",
    "react-server": "./data/rpc.server.ts",  // in-process, no HTTP hop
    "import":       "./data/rpc.client.ts"   // browser, over HTTP
  }
}
```

Call sites write `rpc.redirects.list()` and never learn which one they got.

## 🔌 Wire format

Values are sent as plain JSON plus a **sidecar** of `[path, tag]` pairs — so a key literally named `$type` can't be mistaken for metadata.

```json
{ "json": { "at": "2026-11-30T10:20:30.000Z" }, "meta": [[["at"], "Date"]] }
```

| Type | Notes |
| --- | --- |
| `Date` | ISO string · invalid dates round-trip too |
| `Map` / `Set` | Including non-string keys and nested values |
| `BigInt` | Decimal string |
| `RegExp` | Source + flags |
| `URL` | `href` |
| `undefined` | Preserved in objects, arrays, and at the root |
| `NaN` / `±Infinity` | ⚠️ plain `JSON.stringify` turns all three into `null` |

> `meta` is omitted entirely when nothing needs tagging, so ordinary payloads carry no overhead.

## 🛡️ Errors

```ts
throw new RPCError("NOT_FOUND", { message: "No such redirect" });
```

| Code | Status |
| --- | --- |
| `BAD_REQUEST` | 400 |
| `UNAUTHORIZED` | 401 |
| `FORBIDDEN` | 403 |
| `NOT_FOUND` | 404 |
| `CONFLICT` | 409 |
| `UNPROCESSABLE_CONTENT` | 422 |
| `TOO_MANY_REQUESTS` | 429 |
| `INTERNAL_SERVER_ERROR` | 500 |

Anything that **isn't** an `RPCError` becomes a flat `500 Internal server error`; the real error goes to `onError`. A thrown `Error("DATABASE_URL=…")` is a log line, never a response body.

On the client, errors arrive as `RPCError` with the original code and status:

```ts
import { isRPCError } from "@mrpc/core";

try {
  await rpc.redirects.create({ from: "", to: "/b" });
} catch (error) {
  if (isRPCError(error)) console.log(error.code, error.status); // BAD_REQUEST 400
}
```

> ⚠️ Prefer `isRPCError(e)` over `e instanceof RPCError`. Split module graphs — Next.js server vs client bundles — can produce two constructors and break `instanceof`. `isRPCError` checks a registry symbol, which can't.

## ✅ Validation

`.input()` accepts anything implementing [Standard Schema](https://standardschema.dev):

```ts
admin.input(z.object({ id: z.string().uuid() })).handler(({ input }) => …) // zod
admin.input(v.object({ id: v.string() })).handler(({ input }) => …)        // valibot
admin.input(z.string()).handler(({ input }) => input.toUpperCase())        // non-object input
```

Failures become `BAD_REQUEST` with the issue list in `error.data`.

> 🔒 Validation runs **after** the middleware chain. An anonymous caller sending malformed input gets `401`, not a `400` describing your input shape.

## 🧰 API

| Export | From | Signature |
| --- | --- | --- |
| `init<Context>()` | `@mrpc/core` | → `Builder<Context, void>` |
| `.use(mw)` | — | → `Builder` — guards, runs outside-in |
| `.input(schema)` | — | → `Builder` — binds and validates the input type |
| `.handler(fn)` | — | → `Procedure` — terminal |
| `createCaller(router, { context })` | `/server` | → `RouterClient<T>` |
| `createFetchHandler(router, { prefix, context, onError? })` | `/server` | → `(req: Request) => Promise<Response>` |
| `createClient<T>({ url, headers?, fetch? })` | `/client` | → `RouterClient<T>` |
| `RPCError` · `isRPCError` | `@mrpc/core` | typed errors |
| `encode` · `decode` | `@mrpc/core` | the wire format, if you need it directly |

## ⚠️ Limitations

- **`POST` only.** Input is a structured payload with sidecar metadata; cramming that into a query string isn't worth it. Non-`POST` gets `405`.
- **Reference identity isn't preserved.** `{ x: shared, y: shared }` arrives as two equal but distinct objects.
- **Class instances degrade to plain objects**, same as `JSON.stringify`. Only the tagged types above are reconstructed.
- **Circular references throw** a named `INTERNAL_SERVER_ERROR` pointing at the offending path, rather than hanging.
- **Middleware guards but doesn't extend context.** `authed` can't yet narrow `session?: Session` to `session: Session` downstream.

## 📄 License

MIT
