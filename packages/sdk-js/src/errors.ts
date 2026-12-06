/** Base class for every error thrown by the Orbit SDK. */
export class OrbitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/**
 * A response the Orbit service answered with a non-2xx status. Carries the
 * HTTP status, the service's machine-readable error code when present, and
 * the parsed response body so callers can branch without parsing messages.
 */
export class OrbitApiError extends OrbitError {
  readonly status: number;
  readonly code?: string;
  readonly body?: unknown;

  constructor(message: string, options: { status: number; code?: string; body?: unknown }) {
    super(message);
    this.status = options.status;
    this.code = options.code;
    this.body = options.body;
  }

  get isAuthError(): boolean {
    return this.status === 401 || this.status === 403;
  }

  get isRateLimit(): boolean {
    return this.status === 429;
  }

  /**
   * The account's plan allowance is used up (`product_limit_exceeded`), as
   * opposed to a short-lived rate limit. Waiting for `Retry-After` will not
   * help until the allowance renews.
   */
  get isAllowanceExhausted(): boolean {
    return this.code === "product_limit_exceeded";
  }

  /** The person has not allowed AI use of their content (`ai_permission_required`). */
  get isAiPermissionRequired(): boolean {
    return this.status === 403 && this.code === "ai_permission_required";
  }

  /** The record changed since it was read (`memory_version_conflict`, or any 409). */
  get isVersionConflict(): boolean {
    return this.status === 409;
  }
}

/** The SDK refused to send a request before it left the client. Nothing was sent. */
export class OrbitRefusedError extends OrbitError {
  readonly reason: "fact_not_asserted" | "fact_invalid" | "ai_consent_declined" | "ai_consent_required";
  constructor(reason: OrbitRefusedError["reason"], message: string) {
    super(message);
    this.reason = reason;
  }
}

/** A request attempt that exceeded its timeout budget, including the response body. */
export class OrbitTimeoutError extends OrbitError {
  constructor(message = "Orbit request timed out. An idempotent operation can be retried safely.") {
    super(message);
  }
}

/** A wait or request cancelled through a caller-supplied AbortSignal. */
export class OrbitAbortError extends OrbitError {
  constructor(message = "Orbit operation aborted.") {
    super(message);
  }
}

const MAX_ERROR_BODY_CHARS = 300;

export async function orbitApiErrorFromResponse(response: Response, fallback: string): Promise<OrbitApiError> {
  const text = await response.text().catch(() => "");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }

  // Two envelopes exist: the protocol's { error: { code, message } } and the
  // Orbb Worker's flat { error: "code", message }.
  const envelope = body as { error?: { code?: string; message?: string } | string; message?: string; code?: string } | undefined;
  const nested = envelope && typeof envelope.error === "object" && envelope.error !== null ? envelope.error : undefined;
  const rawCode = nested?.code ?? (typeof envelope?.error === "string" ? envelope.error : undefined) ?? envelope?.code;
  const code = typeof rawCode === "string" ? truncate(rawCode, MAX_ERROR_BODY_CHARS) : undefined;
  const rawMessage =
    nested?.message ??
    envelope?.message ??
    (text ? truncate(text, MAX_ERROR_BODY_CHARS) : undefined);
  const message = typeof rawMessage === "string" ? truncate(rawMessage, MAX_ERROR_BODY_CHARS) : undefined;

  return new OrbitApiError(`${fallback}: ${response.status}${message ? ` ${message}` : ""}`, {
    status: response.status,
    code,
    body,
  });
}

function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength)}…`;
}
