import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createFallbackRuntime } from "./v1"
import { setPlannerSettings } from "./config-reader"
import { extractStatusCode } from "./error-classifier"
import { decideErrorAction } from "./error-policy"
import type { PluginContext } from "./types"

function makeCtx(dir: string): { ctx: PluginContext; calls: string[] } {
	const calls: string[] = []
	const ctx: any = {
		directory: dir,
		client: {
			session: {
				get: async () => ({ data: { id: "ses_test", agent: "build", model: "opencode/hy4-flash-free" } }),
				messages: async () => ({
					data: [{ info: { role: "user" }, parts: [{ type: "text", text: "hola" }] }],
				}),
				abort: async () => undefined,
				promptAsync: async ({ body }: any) => {
					calls.push(`${body.model.providerID}/${body.model.modelID}`)
				},
			},
			tui: { showToast: async () => undefined },
		},
	}
	return { ctx, calls }
}

afterEach(() => {
	setPlannerSettings({ enabled: false })
})

describe("v2 fixes", () => {
	test("extractStatusCode lee error.status anidado de session.execution.failed", () => {
		const err = {
			type: "AI.Error.QuotaExceeded",
			message: "Free usage limit reached.",
			status: 429,
		}
		expect(extractStatusCode({ error: err })).toBe(429)
		expect(decideErrorAction({ error: err }).errorClass).toBe("quota")
		expect(decideErrorAction({ error: err }).action).toBe("next_model")
	})

	test("createFallbackRuntime respeta options.fallback_models sin archivo en disco", async () => {
		const dir = mkdtempSync(join(tmpdir(), "fb-opts-"))
		const { ctx, calls } = makeCtx(dir)
		const runtime = createFallbackRuntime(ctx, {
			fallback_models: ["openrouter/openrouter/free", "groq/qwen/qwen3.8-27b"],
			notify_on_fallback: false,
		})
		try {
			await runtime.hooks.event({
				event: {
					type: "session.error",
					properties: {
						sessionID: "ses_test",
						model: "opencode/hy4-flash-free",
						error: { type: "AI.Error.QuotaExceeded", message: "Free usage limit reached.", status: 429 },
					},
				},
			})
			expect(calls).toEqual(["openrouter/openrouter/free"])
		} finally {
			runtime.dispose()
		}
	})

	test("createFallbackRuntime inicializa plannerSettings de inmediato", async () => {
		const dir = mkdtempSync(join(tmpdir(), "fb-plan-"))
		const planPath = join(dir, "fallback-plan.json")
		writeFileSync(
			planPath,
			JSON.stringify({
				entries: [
					{ id: "opencode/hy4-flash-free" },
					{ id: "openrouter/openrouter/free" },
				],
			}),
		)
		const { ctx, calls } = makeCtx(dir)
		const runtime = createFallbackRuntime(ctx, {
			use_planner: true,
			planner_path: planPath,
			notify_on_fallback: false,
		})
		try {
			await runtime.hooks.event({
				event: {
					type: "session.error",
					properties: {
						sessionID: "ses_test",
						model: "opencode/hy4-flash-free",
						error: { type: "AI.Error.QuotaExceeded", message: "Free usage limit reached.", status: 429 },
					},
				},
			})
			expect(calls).toEqual(["openrouter/openrouter/free"])
		} finally {
			runtime.dispose()
		}
	})

	test("triggerImmediateFallback respeta fallback_scope=provider", async () => {
		const dir = mkdtempSync(join(tmpdir(), "fb-scope-"))
		const { ctx, calls } = makeCtx(dir)
		const runtime = createFallbackRuntime(ctx, {
			fallback_models: ["openrouter/openrouter/free", "groq/qwen/qwen3.8-27b"],
			fallback_scope: "provider",
			timeout_seconds: 1,
			notify_on_fallback: false,
		})
		runtime.hooks.config({
			agent: { build: { model: "local/my-model" } },
		})
		try {
			await runtime.hooks.event({
				event: {
					type: "session.status",
					properties: {
						sessionID: "ses_test",
						status: {
							type: "retry",
							attempt: 2,
							message: "Rate limit exceeded",
							next: Date.now() + 60_000,
						},
					},
				},
			})
			expect(calls).toEqual([])
		} finally {
			runtime.dispose()
		}
	})
})
