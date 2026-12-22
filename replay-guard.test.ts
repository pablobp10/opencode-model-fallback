import { describe, expect, test } from "bun:test"
import { collectExecutedToolCalls, guardReplay } from "./message-replay"
import type { MessagePart } from "./types"

const userMessage = { info: { role: "user" }, parts: [{ type: "text", text: "hazlo" }] as MessagePart[] }
const toolTurn = [
	userMessage,
	{
		info: { role: "assistant" },
		parts: [
			{ type: "tool_call", callID: "call-1", tool: "write" },
		] as MessagePart[],
	},
	{
		info: { role: "tool" },
		parts: [{ type: "tool_result", callID: "call-1", tool: "write" }] as MessagePart[],
	},
]

const prompt: MessagePart[] = [{ type: "text", text: "hazlo" }]

describe("collectExecutedToolCalls", () => {
	test("detecta llamadas tras el último mensaje de usuario", () => {
		expect(collectExecutedToolCalls(toolTurn)).toEqual([{ id: "call-1", name: "write" }])
	})

	test("ignora turnos anteriores al último usuario", () => {
		const messages = [
			...toolTurn,
			userMessage,
		]
		expect(collectExecutedToolCalls(messages)).toEqual([])
	})

	test("sin mensajes", () => {
		expect(collectExecutedToolCalls(undefined)).toEqual([])
	})
})

describe("guardReplay", () => {
	test("block impide el replay si hubo herramientas", () => {
		const outcome = guardReplay(prompt, toolTurn, "block")
		expect(outcome.allowed).toBe(false)
		expect(outcome.toolCalls).toHaveLength(1)
	})

	test("annotate añade una nota sin bloquear", () => {
		const outcome = guardReplay(prompt, toolTurn, "annotate")
		expect(outcome.allowed).toBe(true)
		expect(outcome.parts).toHaveLength(2)
		expect(String(outcome.parts[1].text)).toContain("No las repitas")
	})

	test("off conserva el comportamiento anterior", () => {
		const outcome = guardReplay(prompt, toolTurn, "off")
		expect(outcome.allowed).toBe(true)
		expect(outcome.parts).toEqual(prompt)
	})

	test("sin herramientas deja pasar", () => {
		expect(guardReplay(prompt, [userMessage], "block").allowed).toBe(true)
	})
})
