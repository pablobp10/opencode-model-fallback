import type { ErrorPolicy, FallbackPluginConfig } from "./types"

export const PLUGIN_NAME = "opencode-fallback"
export const RECONNECT_AGENT = "reconnect"

/** Red y 4xx mantienen el modelo; 5xx, cuota, rate limit, modelo y auth pasan al siguiente. */
export const DEFAULT_ERROR_POLICY: ErrorPolicy = {
	network: "retry_same",
	client: "retry_same",
	server: "next_model",
	rateLimit: "next_model",
	quota: "next_model",
	modelUnavailable: "next_model",
	contextOverflow: "next_model",
	auth: "next_model",
	unknown: "retry_same",
}

export const DEFAULT_CONFIG: Required<FallbackPluginConfig> = {
	enabled: true,
	errorPolicy: DEFAULT_ERROR_POLICY,
	retry_on_errors: [401, 402, 429, 500, 502, 503, 504],
	retryable_error_patterns: [],
	max_fallback_attempts: 10,
	cooldown_seconds: 60,
	large_context_models: [],
	use_planner: false,
	planner_path: "",
	replay_guard: "block",
	fallback_scope: "all",
	timeout_seconds: 30,
	notify_on_fallback: true,
	fallback_models: [],
	reconnect_interval_seconds: 60,
	reconnect_strategy: "primary",
}

export const RETRYABLE_ERROR_PATTERNS = [
	/rate.?limit/i,
	/too.?many.?requests/i,
	/quota.?exceeded/i,
	/quota.?protection/i,
	/key.?limit.?exceeded/i,
	/usage\s+limit\s+has\s+been\s+reached/i,
	/service.?unavailable/i,
	/overloaded/i,
	/temporarily.?unavailable/i,
	/try.?again/i,
	/credit.*balance.*too.*low/i,
	/insufficient.?(?:credits?|funds?|balance)/i,
	/(?:^|\s)429(?:\s|$)/,
	/(?:^|\s)503(?:\s|$)/,
	/(?:^|\s)529(?:\s|$)/,
]
