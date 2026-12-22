# Plan del fork del motor de fallback

Base: clon de `VastFuture/opencode-model-fallback` (MIT) en esta carpeta.

> **Nota de naming**: el `package.json` del clon declara `"name": "opencode-runtime-fallback"` (v1.0.4) aunque el README se titula `opencode-model-fallback`. El fork debe renombrarse para no arrastrar el nombre del upstream.

## Estado actual verificado en el código

- TypeScript plano en la raíz: `index.ts`, `event-handler.ts`, `chat-message-handler.ts`, `auto-retry.ts`, `message-replay.ts`, `error-classifier.ts`, `fallback-state.ts`, `config-reader.ts`, `logger.ts`, `install.ts`, `constants.ts`.
- Ya existe clasificación de errores por mensaje + `statusCode` (`error-classifier.ts`).
- Ya existe estado por sesión con `attemptCount`, cooldown y `findNextAvailableFallback` (`fallback-state.ts`).
- Opciones actuales: `enabled`, `fallback_models`, `retry_on_errors`, `retryable_error_patterns`, `max_fallback_attempts`, `cooldown_seconds`, `timeout_seconds`, `notify_on_fallback`, `reconnect_interval_seconds`, `reconnect_strategy`.
- Patrones integrados: rate limit, quota, service/temporarily unavailable. No hay patrones de red (correcto: la red la reintenta el host).
- No hay política por clase de error, ni trigger de desbordamiento de contexto, ni comando de estado.

## Qué añadir (priorizado)

### P0 - Política por clase de error (implementado)

Mapa configurable:

```jsonc
"errorPolicy": {
  "network": "retry_same",
  "client4xx": "retry_same",
  "server5xx": "next_model",
  "rateLimit": "next_model",
  "quota": "next_model",
  "modelUnavailable": "next_model",
  "auth": "next_model"
}
```

Valores: `retry_same`, `next_model`, `abort`.

Implementación: clasificar en `error-classifier.ts` (clase + status + mensaje + `isRetryable` del SDK si viene), y decidir en `event-handler.ts` / `auto-retry.ts`. Conserva el comportamiento actual como default.

### P0 - Respetar `Retry-After` (implementado)

Si el proveedor envía `Retry-After` o `retry-after-ms`, el cooldown del modelo debe ser al menos ese valor (`fallback-state.ts`).

### P1 - Desbordamiento de contexto (implementado)

Detectar errores de contexto/longitud y cambiar a un modelo de contexto grande declarado, para volver al original al terminar. Nuevo campo:

```jsonc
"large_context_models": ["google/gemini-4-hydrogen"]
```

### P1 - Cadena desde el planner (implementado)

Leer `~/.local/state/opencode/fallback-plan.json` (solo lectura, generado por `opencode-fallback-planner`) cuando `use_planner: true`. Si no existe, usar `fallback_models` como hasta ahora. El motor nunca escribe el plan.

### P1 - Comando `/fallback-status` (implementado)

Exponer el snapshot de estado: modelo actual, cadena y posición, cooldown restante, intentos, último error y salud por modelo. Reutiliza `snapshotFallbackState`.

### P2 - Saltar modelos en cooldown antes de enviar (implementado)

Auditar `chat-message-handler.ts`: ya hay lógica de recuperación al modelo original; añadir selección preventiva del primer modelo sano si el primario está en cooldown.

### P2 - Logs redactados y comodín de agente (implementado)

- Redactar el texto libre del proveedor antes de loguear.
- Soportar `"*"` como cadena por defecto de cualquier agente, además de la cadena global.

### P2 - Idempotencia del replay (implementado)

`collectExecutedToolCalls` detecta las herramientas ejecutadas después del último mensaje de usuario y `guardReplay` aplica `replay_guard`:

- `block` (defecto): no replaya si hubo tool calls.
- `annotate`: replaya añadiendo al prompt la lista de llamadas ya ejecutadas para que el modelo no las repita.
- `off`: comportamiento anterior.

Es una solución teórica verificada con fixtures unitarios, sin pruebas en vivo con el plugin instalado.

### P2 - Aislamiento por proveedor (implementado)

`fallback_scope`: `all` (defecto), `provider` (solo modelos del mismo proveedor) o `model` (sin cambio de modelo, el error se propaga). Se aplica antes de planificar, también en el salto preventivo. Pensado para proyectos privados que no deben salir a la nube ante un fallo.

## No-goals del fork

- No rotar API keys.
- No descubrir modelos: eso es del planner/descubridores.
- No escribir `opencode.json` en ejecución.
- No añadir Ralph loop ni auto-continue.
- No convertirse en un segundo motor junto a otro.

## Contrato con los otros plugins

1. El planner solo lee catálogo y salud; el motor solo consume el plan.
2. Un proveedor, un escritor de catálogo (`opencode-config-discovery` para `local`; `opencode-models-discovery` para remotos).
3. Un único dueño del 429: o el rotador de keys o el motor.
4. Presupuesto global de intentos y un único almacén de cooldowns.

## Pruebas mínimas

- Tabla de clasificación: red, 400, 500, 429, quota, model-not-found, auth.
- Replay con una tool call ya ejecutada.
- Cooldown respetando `Retry-After`.
- Context overflow ida y vuelta.
- Plan del planner válido/ausente/corrupto.
