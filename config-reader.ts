/**
 * Config reader for the standalone fallback plugin.
 *
 * Reads `fallback_models` from OpenCode's agent config section
 * (passed via the plugin config hook), NOT from oh-my-opencode.jsonc.
 */

import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

type AgentRecord = Record<string, unknown>

const SESSION_ID_NOISE_WORDS = new Set(["ses", "work", "task", "session"])

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function normalizeFallbackModelsField(
	value: unknown
): string[] {
	if (!value) return []
	if (typeof value === "string") return [value]
	if (Array.isArray(value)) {
		return value.filter((item): item is string => typeof item === "string")
	}
	return []
}

export function readFallbackModels(
	agentName: string,
	agents: AgentRecord | undefined
): string[] {
	if (!agents) return []

	// Comodín: cualquier agente sin entrada propia hereda la cadena de "*".
	const agentConfig = agents[agentName] ?? agents["*"]
	if (!isRecord(agentConfig)) return []

	return normalizeFallbackModelsField(agentConfig.fallback_models)
}

export function resolveAgentForSession(
	sessionID: string,
	eventAgent?: string
): string | undefined {
	if (eventAgent && eventAgent.trim().length > 0) {
		return eventAgent.trim().toLowerCase()
	}

	const segments = sessionID.split(/[\s_\-/]+/).filter(Boolean)
	for (const segment of segments) {
		const candidate = segment.toLowerCase()
		const isAlphaOnly = /^[a-z][a-z-]*$/.test(candidate)
		if (candidate.length > 2 && isAlphaOnly && !SESSION_ID_NOISE_WORDS.has(candidate)) {
			return candidate
		}
	}

	return undefined
}

export function getFallbackModelsForSession(
	sessionID: string,
	eventAgent: string | undefined,
	agents: AgentRecord | undefined,
	globalFallbackModels?: string[]
): string[] {
	const resolvedAgent = resolveAgentForSession(sessionID, eventAgent)

	// Tier 1: Per-agent fallback_models
	if (resolvedAgent && agents) {
		const models = readFallbackModels(resolvedAgent, agents)
		
		// Implicitly include the agent's configured primary model as a
		// last-resort fallback candidate — but only when fallback_models
		// was explicitly configured with entries.  If the user didn't set
		// fallback_models at all (or set it to []), we don't inject the
		// primary — they didn't opt into fallback for this agent.
		//
		// This handles the case where the user manually switches to a
		// fallback model and it later fails: the configured primary
		// becomes available as a recovery target instead of the chain
		// appearing exhausted.
		if (models.length > 0) {
			const agentConfig = agents[resolvedAgent]
			if (isRecord(agentConfig) && typeof agentConfig.model === "string") {
				const primaryModel = agentConfig.model
				if (!models.includes(primaryModel)) {
					models.unshift(primaryModel)
				}
			}
			return withPlannerModels(models)
		}
	}

	// Tier 2: Global fallback_models from plugin config
	if (globalFallbackModels && globalFallbackModels.length > 0) {
		return withPlannerModels(globalFallbackModels)
	}

	// Tier 3: solo el plan del planner, si existe
	return withPlannerModels([])
}

/** Ruta por defecto del plan del planner. */
export function defaultPlannerPath(): string {
	const stateHome = process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state")
	return join(stateHome, "opencode", "fallback-plan.json")
}

/** Lee la cadena ordenada del planner. Solo lectura; nunca la escribe. */
export function readPlannerModels(path?: string): string[] {
	try {
		const parsed = JSON.parse(
			readFileSync(path && path.length > 0 ? path : defaultPlannerPath(), "utf8")
		) as { entries?: Array<{ id?: unknown }> }
		const entries = Array.isArray(parsed.entries) ? parsed.entries : []
		return entries
			.map((entry) => (typeof entry?.id === "string" ? entry.id : undefined))
			.filter((id): id is string => Boolean(id))
	} catch {
		return []
	}
}

let plannerSettings: { enabled?: boolean; path?: string } = { enabled: false }

/** El motor lo llama al resolver su configuración; el planner nunca escribe aquí. */
export function setPlannerSettings(settings: { enabled?: boolean; path?: string }): void {
	plannerSettings = settings
}

function withPlannerModels(models: string[]): string[] {
	const planned = plannerSettings.enabled ? readPlannerModels(plannerSettings.path) : []
	if (planned.length === 0) return models
	return [...new Set([...planned, ...models])]
}

/**
 * Limita el salto entre modelos:
 * - `all`: sin límite.
 * - `provider`: solo modelos del mismo proveedor que el actual.
 * - `model`: ninguno (se mantiene el modelo y se propaga el error).
 */
export function applyFallbackScope(
	chain: string[],
	currentModel: string,
	scope: "all" | "provider" | "model" = "all"
): string[] {
	if (scope === "all") return chain
	if (scope === "model") return []
	const provider = currentModel.split("/")[0]
	return chain.filter((model) => model.split("/")[0] === provider)
}

/** Antepone modelos de contexto grande cuando el error es de contexto. */
export function preferLargeContextModels(
	chain: string[],
	largeContextModels: string[] | undefined,
	errorClass: string
): string[] {
	if (errorClass !== "contextOverflow" || !largeContextModels || largeContextModels.length === 0) {
		return chain
	}
	return [...new Set([...largeContextModels, ...chain])]
}
