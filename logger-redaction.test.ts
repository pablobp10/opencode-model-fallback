import { describe, expect, test } from "bun:test"
import { redactForLog } from "./logger"

describe("redactForLog", () => {
	test("redacta por nombre de campo", () => {
		const out = redactForLog({ apiKey: "cualquier-cosa", token: "otra" }) as Record<string, unknown>
		expect(out.apiKey).toBe("[redacted]")
		expect(out.token).toBe("[redacted]")
	})

	test("redacta valores con forma de secreto", () => {
		const out = redactForLog({ message: "fallo con sk-abcdef1234567890 y Bearer abc.def.ghi" }) as Record<string, string>
		expect(out.message).not.toContain("sk-abcdef1234567890")
		expect(out.message).not.toContain("abc.def.ghi")
	})

	test("conserva datos normales", () => {
		const out = redactForLog({ statusCode: 429, model: "groq/qwen" }) as Record<string, unknown>
		expect(out).toEqual({ statusCode: 429, model: "groq/qwen" })
	})

	test("no muta la entrada", () => {
		const input = { apiKey: "x" }
		redactForLog(input)
		expect(input.apiKey).toBe("x")
	})
})
