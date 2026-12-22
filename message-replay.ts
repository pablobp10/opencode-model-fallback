import type { MessagePart, ReplayTier, ReplayResult } from "./types"

const TIER_2_TYPES = new Set(["text", "image"])

export type ReplayGuardMode = "off" | "block" | "annotate"

export interface ExecutedToolCall {
	id?: string
	name?: string
}

export interface ReplayGuardOutcome {
	allowed: boolean
	parts: MessagePart[]
	toolCalls: ExecutedToolCall[]
}

type LoosePart = { type?: string } & Record<string, unknown>

interface ReplayMessage {
	info?: { role?: string }
	role?: string
	parts?: LoosePart[]
}

function asToolCall(part: LoosePart): ExecutedToolCall | undefined {
	const type = String(part.type ?? "")
	const record = part as Record<string, unknown>
	const rawId = record.callID ?? record.callId ?? record.toolCallId ?? record.tool_call_id ?? record.id
	const rawName = record.tool ?? record.toolName ?? record.name

	const looksLikeTool =
		type === "tool" ||
		type.startsWith("tool") ||
		(typeof rawId === "string" && (record.args !== undefined || record.input !== undefined))

	if (!looksLikeTool) return undefined
	return {
		id: typeof rawId === "string" ? rawId : undefined,
		name: typeof rawName === "string" ? rawName : undefined,
	}
}

/**
 * Herramientas ejecutadas después del último mensaje de usuario.
 * Sirve para decidir si un replay puede duplicar efectos.
 */
export function collectExecutedToolCalls(messages: ReplayMessage[] | undefined): ExecutedToolCall[] {
	if (!messages || messages.length === 0) return []

	let lastUser = -1
	for (let i = messages.length - 1; i >= 0; i--) {
		const role = String(messages[i]?.info?.role ?? messages[i]?.role ?? "").toLowerCase()
		if (role === "user") {
			lastUser = i
			break
		}
	}

	const seen = new Set<string>()
	const calls: ExecutedToolCall[] = []
	for (let i = lastUser + 1; i < messages.length; i++) {
		for (const part of messages[i]?.parts ?? []) {
			const call = asToolCall(part)
			if (!call) continue
			const key = call.id ?? `${call.name ?? "tool"}:${i}`
			if (seen.has(key)) continue
			seen.add(key)
			calls.push(call)
		}
	}
	return calls
}

/**
 * Guard de replay: si el turno fallido ya ejecutó herramientas, bloquea
 * (`block`), anota el prompt (`annotate`) o deja pasar (`off`).
 */
export function guardReplay(
	parts: MessagePart[],
	messages: ReplayMessage[] | undefined,
	mode: ReplayGuardMode = "block"
): ReplayGuardOutcome {
	if (mode === "off") return { allowed: true, parts, toolCalls: [] }

	const toolCalls = collectExecutedToolCalls(messages)
	if (toolCalls.length === 0) return { allowed: true, parts, toolCalls }
	if (mode === "block") return { allowed: false, parts, toolCalls }

	const names = toolCalls
		.map((call, index) => `${call.name ?? "tool"}${call.id ? ` (${call.id})` : ` #${index + 1}`}`)
		.join(", ")

	return {
		allowed: true,
		parts: [
			...parts,
			{
				type: "text",
				text: `[Nota del sistema: en este turno ya se ejecutaron estas herramientas: ${names}. No las repitas; reutiliza sus resultados.]`,
			},
		],
		toolCalls,
	}
}

export function filterPartsByTier(parts: MessagePart[], tier: ReplayTier): MessagePart[] {
	switch (tier) {
		case 1:
			return parts
		case 2:
			return parts.filter((p) => TIER_2_TYPES.has(p.type))
		case 3:
			return parts.filter((p) => p.type === "text")
	}
}

export async function replayWithDegradation(
	allParts: MessagePart[],
	sendFn: (parts: MessagePart[]) => Promise<void>
): Promise<ReplayResult> {
	if (allParts.length === 0) {
		return { success: false, error: "No parts to replay" }
	}

	const tiers: ReplayTier[] = [1, 2, 3]
	let lastError: unknown
	let previousLength = -1

	for (const tier of tiers) {
		const filtered = filterPartsByTier(allParts, tier)

		// Skip empty or duplicate tiers
		if (filtered.length === 0) continue
		if (filtered.length === previousLength) continue
		previousLength = filtered.length

		try {
			await sendFn(filtered)

			// Compute dropped types
			const sentTypes = new Set(filtered.map((p) => p.type))
			const allTypes = new Set(allParts.map((p) => p.type))
			const droppedTypes = [...allTypes].filter((t) => !sentTypes.has(t))

			return {
				success: true,
				tier,
				sentParts: filtered,
				droppedTypes,
			}
		} catch (err) {
			lastError = err
		}
	}

	return {
		success: false,
		error: lastError instanceof Error ? lastError.message : String(lastError),
	}
}
