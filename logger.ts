import { PLUGIN_NAME } from "./constants"
import { appendFileSync, mkdirSync } from "fs"
import { join } from "path"
import { homedir } from "os"

const LOG_FILE = join(homedir(), ".config", "opencode", "opencode-fallback.log")

// Ensure directory exists
try {
	mkdirSync(join(homedir(), ".config", "opencode"), { recursive: true })
} catch {
	// Directory might already exist
}

const SECRET_KEY_PATTERN = /(api[_-]?key|token|authorization|secret|password|credential|bearer)/i
const SECRET_VALUE_PATTERNS: RegExp[] = [
	/\bsk-[A-Za-z0-9_-]{8,}/g,
	/\bghp_[A-Za-z0-9]{8,}/g,
	/\bAIza[0-9A-Za-z_-]{8,}/g,
	/\bBearer\s+[A-Za-z0-9._-]{8,}/gi,
]

/** Redacta secretos antes de escribir en el log. Nunca loguea el valor crudo. */
export function redactForLog(value: unknown, key?: string, depth = 0): unknown {
	if (depth > 5) return "[depth]"
	if (typeof value === "string") {
		if (key && SECRET_KEY_PATTERN.test(key)) return "[redacted]"
		return SECRET_VALUE_PATTERNS.reduce(
			(acc, pattern) => acc.replace(pattern, "[redacted]"),
			value
		)
	}
	if (Array.isArray(value)) return value.map((item) => redactForLog(item, key, depth + 1))
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {}
		for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
			out[k] = redactForLog(v, k, depth + 1)
		}
		return out
	}
	return value
}

function writeToFile(level: string, message: string, context?: Record<string, unknown>): void {
	const timestamp = new Date().toISOString()
	const safeContext = context ? (redactForLog(context) as Record<string, unknown>) : undefined
	const contextStr = safeContext ? ` ${JSON.stringify(safeContext)}` : ""
	const logLine = `[${timestamp}] [${level}] [${PLUGIN_NAME}] ${message}${contextStr}\n`
	
	try {
		appendFileSync(LOG_FILE, logLine)
	} catch {
		// Silently fail if can't write to file
	}
}

// Set to true to enable console logging (for debugging only)
const DEBUG_MODE = false

export function logInfo(message: string, context?: Record<string, unknown>): void {
	if (DEBUG_MODE) {
		const contextStr = context ? ` ${JSON.stringify(redactForLog(context))}` : ""
		console.log(`[${PLUGIN_NAME}] ${message}${contextStr}`)
	}
	writeToFile("INFO", message, context)
}

export function logError(message: string, context?: Record<string, unknown>): void {
	if (DEBUG_MODE) {
		const contextStr = context ? ` ${JSON.stringify(redactForLog(context))}` : ""
		console.error(`[${PLUGIN_NAME}] ${message}${contextStr}`)
	}
	writeToFile("ERROR", message, context)
}

export function getLogFilePath(): string {
	return LOG_FILE
}
