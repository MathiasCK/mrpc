import { defineConfig } from "tsdown";

export default defineConfig({
	entry: ["src/mod.ts", "src/client.ts", "src/server.ts"],
	format: "esm",
	dts: true,
	clean: true,
	treeshake: true,
	outDir: "dist",
	outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
});
