import { DEFAULT_ERROR_POLICY } from "./constants"
import {
	classifyErrorType,
	extractStatusCode,
	getErrorMessage,
} from "./error-classifier"
import type { ErrorAction, ErrorClass, ErrorPolicy, FallbackPluginConfig } from "./types"

const NETWORK_PATTERNS = [
	/fetch failed/i,
	/network(?: error| failure| unreachable)?/i,
	/econnreset/i,
	/econnrefused/i,
	/econnaborted/i,
	/econnclosed/i,
	/etimedout/i,
	/enotfound/i,
	/eai_again/i,
	/epipe/i,
	/socket hang up/i,
	/connection (?:reset|refused|closed|aborted)/i,
	/tls handshake/i,
]

const CONTEXT_OVERFLOW_PATTERNS = [
	/context (?:window|length|limit)/i,
	/maximum context/i,
	/too many tokens/i,
	/prompt is too long/i,
	/input is too long/i,
	/exceeds? (?:the )?(?:maximum|context|token)/i,
	/token limit/i,
]

const QUOTA_PATTERNS = [
	/quota/i,
	/usage\s+limit/i,
	/credit.*balance/i,
	/insufficient.?(?:credits?|funds?|balance)/i,
	/billing/i,
	/exceeded your current quota/i,
]

const RATE_LIMIT_PATTERNS = [/rate.?limit/i, /too.?many.?requests/i, /(?:^|\s)429(?:\s|$)/]

/** Clasifica un error en una clase estable para aplicar la política configurada. */
export function classifyErrorClass(error: unknown, retryOnErrors?: number[]): ErrorClass {
	const message = getErrorMessage(error)
	const statusCode = extractStatusCode(error, retryOnErrors)
	const errorType = classifyErrorType(error)

	if (
		errorType === "missing_api_key" ||
		errorType === "invalid_api_key" ||
		statusCode === 401 ||
		statusCode === 403
	) {
		return "auth"
	}

	if (errorType === "model_not_found" || (statusCode === 404 && /model/i.test(message))) {
		return "modelUnavailable"
	}

	if (CONTEXT_OVERFLOW_PATTERNS.some((pattern) => pattern.test(message))) return "contextOverflow"
	if (QUOTA_PATTERNS.some((pattern) => pattern.test(message))) return "quota"
	if (statusCode === 429 || RATE_LIMIT_PATTERNS.some((pattern) => pattern.test(message))) {
		return "rateLimit"
	}
	if (NETWORK_PATTERNS.some((pattern) => pattern.test(message))) return "network"
	if (statusCode !== undefined && statusCode >= 500) return "server"
	if (statusCode !== undefined && statusCode >= 400) return "client"

	return "unknown"
}

/** Política efectiva: defaults + configuración del usuario. */
export function getErrorPolicy(config?: Partial<FallbackPluginConfig>): ErrorPolicy {
	return { ...DEFAULT_ERROR_POLICY, ...(config?.errorPolicy ?? {}) }
}

function headerValue(headers: unknown, name: string): string | undefined {
	if (!headers || typeof headers !== "object") return undefined
	if (typeof (headers as Headers).get === "function") {
		const value = (headers as Headers).get(name)
		return value ?? undefined
	}
	for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
		if (key.toLowerCase() === name && value !== undefined && value !== null) {
			return String(value)
		}
	}
	return undefined
}

/**
 * Extrae `Retry-After` / `retry-after-ms` del error, en segundos.
 * Acepta segundos, milisegundos y fecha HTTP.
 */
export function extractRetryAfterSeconds(error: unknown, now = Date.now()): number | undefined {
	const candidate = error as Record<string, any> | undefined
	const sources = [
		candidate?.headers,
		candidate?.response?.headers,
		candidate?.data?.headers,
		candidate?.error?.headers,
		candidate?.cause?.headers,
	]

	for (const headers of sources) {
		const ms = headerValue(headers, "retry-after-ms")
		if (ms !== undefined) {
			const parsed = Number(ms)
			if (Number.isFinite(parsed) && parsed > 0) return Math.ceil(parsed / 1000)
		}
		const raw = headerValue(headers, "retry-after")
		if (raw === undefined) continue

		const seconds = Number(raw)
		if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds)

		const date = Date.parse(raw)
		if (!Number.isNaN(date) && date > now) return Math.ceil((date - now) / 1000)
	}

	return undefined
}

export interface ErrorDecision {
	action: ErrorAction
	errorClass: ErrorClass
	statusCode?: number
	retryAfterSeconds?: number
}

/** Decide qué hacer con un error: mantener modelo, pasar al siguiente o abortar. */
export function decideErrorAction(
	error: unknown,
	config?: Partial<FallbackPluginConfig>,
): ErrorDecision {
	const errorClass = classifyErrorClass(error, config?.retry_on_errors)
	const policy = getErrorPolicy(config)

	return {
		action: policy[errorClass] ?? "retry_same",
		errorClass,
		statusCode: extractStatusCode(error, config?.retry_on_errors),
		retryAfterSeconds: extractRetryAfterSeconds(error),
	}
}
