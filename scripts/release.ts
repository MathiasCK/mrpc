/**
 * Releases @mrpc/core to npm from a local machine.
 *
 *   bun run deploy          # prompts before publishing
 *   bun run deploy --yes    # no prompt
 *
 * The version bump is committed and tagged *before* the publish, and pushed
 * only after it succeeds: a failed publish leaves nothing on the remote, and
 * npm never holds a version that no commit corresponds to.
 */

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";

const BRANCH = process.env.RELEASE_BRANCH ?? "main";

/**
 * Paths that must appear in the tarball. A release that silently drops an
 * entry point is the failure mode this guards against — including one `.d.ts`,
 * since a build that emits JS but no declarations installs fine and then has
 * no types.
 */
const REQUIRED_FILES = [
	"dist/mod.js",
	"dist/client.js",
	"dist/server.js",
	"dist/mod.d.ts",
];

type ExecResult = {
	exitCode: number;
	stdout: string;
	stderr: string;
	missing: boolean;
};

/** Never rejects — a missing binary and a failing one need different advice. */
const exec = (command: string, args: string[], { interactive = false } = {}) =>
	new Promise<ExecResult>((resolve) => {
		const child = spawn(command, args, {
			stdio: interactive ? "inherit" : ["ignore", "pipe", "pipe"],
		});

		let stdout = "";
		let stderr = "";

		child.stdout?.setEncoding("utf8");
		child.stderr?.setEncoding("utf8");

		child.stdout?.on("data", (chunk: string) => {
			stdout += chunk;
		});

		child.stderr?.on("data", (chunk: string) => {
			stderr += chunk;
		});

		child.on("error", (error: NodeJS.ErrnoException) => {
			resolve({
				exitCode: 127,
				stdout,
				stderr,
				missing: error.code === "ENOENT",
			});
		});

		child.on("close", (code) => {
			resolve({ exitCode: code ?? 1, stdout, stderr, missing: false });
		});
	});

const info = (message: string) => {
	console.log(`→  ${message}`);
};

/**
 * The explicit `never` annotation is load-bearing: TypeScript only narrows the
 * code after a call when the callee is a declaration or an annotated const.
 */
const die: (...lines: string[]) => never = (...lines) => {
	console.error(`\n${lines.join("\n")}\n`);
	process.exit(1);
};

const indent = (block: string) =>
	block
		.trim()
		.split("\n")
		.map((line) => `   ${line}`)
		.join("\n");

const run = async (
	command: string,
	args: string[],
	{ interactive = false } = {},
) => {
	const result = await exec(command, args, { interactive });

	if (result.missing) die(`✖  \`${command}\` not found on PATH.`);

	if (result.exitCode !== 0) {
		const captured = result.stderr || result.stdout;

		die(
			`✖  \`${command} ${args.join(" ")}\` failed.`,
			...(captured.trim() ? ["", indent(captured)] : []),
		);
	}

	return result;
};

const capture = async (command: string, args: string[]) =>
	(await run(command, args)).stdout.trim();

const readManifest = async () =>
	JSON.parse(await readFile("package.json", "utf8")) as {
		name?: string;
		version?: string;
		scripts?: Record<string, string>;
	};

const confirm = async (question: string) => {
	if (!process.stdin.isTTY) {
		die(
			"✖  Not an interactive terminal — rerun with `--yes` if that's intended.",
		);
	}

	const readline = createInterface({
		input: process.stdin,
		output: process.stdout,
	});
	const answer = await readline.question(`${question} [y/N] `);

	readline.close();

	return answer.trim().toLowerCase() === "y";
};

/**
 * `@changesets/changelog-github` reads commit authors from the GitHub API, so
 * `changeset version` needs a token. Borrow the one `gh` already holds rather
 * than asking for a second personal access token.
 */
const ensureGithubToken = async () => {
	if (process.env.GITHUB_TOKEN) return;

	const token = await exec("gh", ["auth", "token"]);

	if (token.missing || token.exitCode !== 0) {
		die(
			"✖  No GITHUB_TOKEN, and `gh auth token` couldn't supply one.",
			"",
			"   The changelog generator needs it to attribute entries.",
			"",
			"   Either:  gh auth login",
			"       or:  GITHUB_TOKEN=<token> bun run deploy",
		);
	}

	process.env.GITHUB_TOKEN = token.stdout.trim();
};

const preflight = async () => {
	const branch = await capture("git", ["rev-parse", "--abbrev-ref", "HEAD"]);

	if (branch !== BRANCH) {
		die(
			`✖  On branch "${branch}", expected "${BRANCH}".`,
			"",
			"   Release from the default branch, or set RELEASE_BRANCH.",
		);
	}

	const dirty = await capture("git", ["status", "--porcelain"]);

	if (dirty) {
		die(
			"✖  Working tree isn't clean. A publish ships your files as they are on disk.",
			"",
			indent(dirty),
		);
	}

	await run("git", ["fetch", "--quiet", "origin", BRANCH]);

	const unpushed = await capture("git", [
		"log",
		`origin/${BRANCH}..HEAD`,
		"--oneline",
	]);

	if (unpushed) {
		die(
			"✖  Local commits aren't pushed, so the published version wouldn't match the remote.",
			"",
			indent(unpushed),
		);
	}

	const pending = (
		await capture("git", ["ls-files", "--others", "--cached", ".changeset"])
	)
		.split("\n")
		.filter((file) => file.endsWith(".md") && !file.endsWith("README.md"));

	if (pending.length === 0) {
		die(
			"✖  No pending changesets — nothing to release.",
			"",
			"   Describe the change first:  bun run changeset",
		);
	}

	await ensureGithubToken();

	// `exec`, not `capture` — `run` dies on a non-zero exit, so the advice below
	// would be unreachable behind the generic "command failed" message.
	const whoami = await exec("npm", ["whoami"]);

	if (whoami.exitCode !== 0) {
		die(
			"✖  Not logged in to npm. Run `npm login`.",
			"",
			"   Publishing @mrpc/core also needs membership of the `mrpc` org.",
		);
	}

	info(
		`${pending.length} pending changeset(s), publishing as ${whoami.stdout.trim()}.`,
	);
};

const release = async () => {
	const assumeYes = process.argv
		.slice(2)
		.some((arg) => arg === "--yes" || arg === "-y");

	await preflight();

	info("Applying changesets (package.json + CHANGELOG.md)…");
	await run("bunx", ["changeset", "version"], { interactive: true });

	const { name = "this package", version, scripts = {} } = await readManifest();

	if (!(await capture("git", ["status", "--porcelain"]))) {
		die(
			"✖  changeset version changed nothing.",
			"",
			`   Do the pending changesets target "${name}"?`,
		);
	}

	if (!version) die("✖  No version in package.json after changeset version.");

	info(`Releasing ${name}@${version}`);

	info("Typechecking…");
	await run("bun", ["run", "typecheck"]);

	if (scripts.build) {
		info("Building…");
		await run("bun", ["run", "build"]);
	}

	info("Inspecting the tarball…");
	// --dry-run writes no file; the listing goes to stderr, hence both streams.
	const packed = await exec("npm", ["pack", "--dry-run"]);
	const listing = `${packed.stdout}${packed.stderr}`;

	console.log(listing);

	if (packed.exitCode !== 0) die("✖  `npm pack --dry-run` failed.");

	const missing = REQUIRED_FILES.filter((file) => !listing.includes(file));

	if (missing.length > 0) {
		die(
			`✖  Missing from the tarball: ${missing.join(", ")}`,
			"",
			'   Check "files" in package.json, and that the build produced them.',
		);
	}

	if (
		!assumeYes &&
		!(await confirm(
			`\nPublish ${name}@${version} to npm? This cannot be undone.`,
		))
	) {
		die(
			"✖  Aborted. The version bump is uncommitted — `git checkout .` to undo it.",
		);
	}

	info("Committing and tagging…");
	await run("git", ["add", "package.json", "CHANGELOG.md", ".changeset"]);
	await run("git", ["commit", "--message", `Release ${name}@${version}`]);
	await run("git", ["tag", `v${version}`]);

	info("Publishing…");
	await run("npm", ["publish", "--access", "public"], { interactive: true });

	info("Pushing…");
	await run("git", ["push", "origin", BRANCH, "--follow-tags"]);

	console.log(`\n✓  ${name}@${version} published and pushed.\n`);
};

await release();
