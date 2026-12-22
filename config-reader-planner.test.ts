import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
	getFallbackModelsForSession,
	preferLargeContextModels,
	readPlannerModels,
	setPlannerSettings,
} from "./config-reader"

afterEach(() => {
	setPlannerSettings({ enabled: false })
})

describe("config-reader", () => {
	test("hereda la cadena del comodín '*'", () => {
		const agents = { "*": { fallback_models: ["wild/one", "wild/two"] } }
		expect(getFallbackModelsForSession("ses_x", "build", agents, undefined)).toEqual([
			"wild/one",
			"wild/two",
		])
	})

	test("lee la cadena del planner y la antepone", () => {
		const dir = mkdtempSync(join(tmpdir(), "planner-"))
		const plan = join(dir, "fallback-plan.json")
		writeFileSync(plan, JSON.stringify({ entries: [{ id: "planned/one" }, { id: "planned/two" }] }))

		expect(readPlannerModels(plan)).toEqual(["planned/one", "planned/two"])

		setPlannerSettings({ enabled: true, path: plan })
		expect(getFallbackModelsForSession("ses_x", "build", {}, ["global/one"])).toEqual([
			"planned/one",
			"planned/two",
			"global/one",
		])
	})

	test("plan corrupto no rompe", () => {
		const dir = mkdtempSync(join(tmpdir(), "planner-"))
		const plan = join(dir, "fallback-plan.json")
		writeFileSync(plan, "{no json")
		expect(readPlannerModels(plan)).toEqual([])
	})

	test("context overflow antepone modelos de contexto grande", () => {
		expect(preferLargeContextModels(["a/one"], ["big/model"], "contextOverflow")[0]).toBe("big/model")
		expect(preferLargeContextModels(["a/one"], ["big/model"], "network")).toEqual(["a/one"])
	})
})
