import { describe, expect, test } from "bun:test"
import {
	classifyErrorClass,
	decideErrorAction,
	extractRetryAfterSeconds,
} from "./error-policy"
import {
	createFallbackState,
	isModelInCooldown,
	setCooldownOverride,
} from "./fallback-state"

describe("classifyErrorClass", () => {
	const cases: Array<[string, unknown, string]> = [
		["red", { message: "fetch failed" }, "network"],
		["red DNS", { message: "getaddrinfo ENOTFOUND api.example.com" }, "network"],
		["cliente 400", { statusCode: 400, message: "invalid request" }, "client"],
		["servidor 500", { statusCode: 500, message: "internal error" }, "server"],
		["servidor 503", { statusCode: 503, message: "service unavailable" }, "server"],
		["rate limit", { statusCode: 429, message: "too many requests" }, "rateLimit"],
		["cuota", { message: "quota exceeded" }, "quota"],
		["contexto", { message: "maximum context length exceeded" }, "contextOverflow"],
		["modelo", { message: "model is not available" }, "modelUnavailable"],
		["auth", { statusCode: 401, message: "unauthorized" }, "auth"],
	]

	for (const [name, error, expected] of cases) {
		test(name, () => {
			expect(classifyErrorClass(error)).toBe(expected as any)
		})
	}
})

describe("decideErrorAction", () => {
	test("red mantiene el modelo", () => {
		expect(decideErrorAction({ message: "fetch failed" }).action).toBe("retry_same")
	})

	test("cuota pasa al siguiente", () => {
		expect(decideErrorAction({ message: "quota exceeded" }).action).toBe("next_model")
	})

	test("modelo no disponible pasa al siguiente", () => {
		expect(decideErrorAction({ message: "model not found" }).action).toBe("next_model")
	})

	test("desbordamiento de contexto pasa al siguiente", () => {
		expect(decideErrorAction({ message: "prompt is too long: context window exceeded" }).action).toBe(
			"next_model",
		)
	})

	test("la política del usuario manda", () => {
		const decision = decideErrorAction(
			{ statusCode: 500, message: "internal error" },
			{ errorPolicy: { server: "next_model" } },
		)
		expect(decision.errorClass).toBe("server")
		expect(decision.action).toBe("next_model")
	})

	test("abort es posible", () => {
		expect(
			decideErrorAction({ statusCode: 400, message: "bad request" }, { errorPolicy: { client: "abort" } })
				.action,
		).toBe("abort")
	})
})

describe("extractRetryAfterSeconds", () => {
	test("segundos", () => {
		expect(extractRetryAfterSeconds({ headers: { "retry-after": "120" } })).toBe(120)
	})

	test("milisegundos", () => {
		expect(extractRetryAfterSeconds({ response: { headers: { "retry-after-ms": "1500" } } })).toBe(2)
	})

	test("fecha HTTP", () => {
		const now = Date.parse("2026-12-22T10:00:00Z")
		expect(extractRetryAfterSeconds({ headers: { "Retry-After": "Tue, 22 Dec 2026 10:01:00 GMT" } }, now)).toBe(60)
	})

	test("sin cabecera", () => {
		expect(extractRetryAfterSeconds({ message: "nope" })).toBeUndefined()
	})
})

describe("cooldown override", () => {
	test("Retry-After alarga el cooldown del modelo", () => {
		const state = createFallbackState("groq/qwen")
		state.failedModels.set("groq/qwen", Date.now())
		setCooldownOverride(state, "groq/qwen", 3600)
		expect(isModelInCooldown("groq/qwen", state, 1)).toBe(true)
	})

	test("sin override usa el cooldown global", () => {
		const state = createFallbackState("groq/qwen")
		state.failedModels.set("groq/qwen", Date.now() - 5_000)
		expect(isModelInCooldown("groq/qwen", state, 1)).toBe(false)
		expect(isModelInCooldown("groq/qwen", state, 60)).toBe(true)
	})
})
