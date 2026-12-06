import { OrbitRefusedError } from "./errors.js";
import {
  ORBIT_ASSERTED_FACT_BASES,
  ORBIT_FACT_MAX_CHARS,
  type CreateOrbitUserFactRequest,
  type OrbitFactKind,
  type OrbitUserFact,
} from "./types.js";

const FACT_KINDS: readonly OrbitFactKind[] = [
  "fact", "preference", "intent", "recommendation", "thought", "event", "relationship", "reference",
];
const CREATE_KEYS = new Set(["content", "kind", "expiresAt", "supersedes", "metadata"]);
const PROVENANCE_KEYS = ["basis", "source", "confidence", "status", "origin"];
const IDEMPOTENCY_KEY = /^[A-Za-z0-9:_.-]{8,120}$/;

/** True when the person asserted this fact (stated or confirmed it) rather than Orbb guessing it. */
export function isAssertedUserFact(fact: Pick<OrbitUserFact, "basis" | "source">): boolean {
  if (fact.basis !== undefined) return ORBIT_ASSERTED_FACT_BASES.includes(fact.basis);
  // Stores that predate `basis` only have the legacy source.
  return fact.source === "explicit" || fact.source === "conversation";
}

/** Throws unless `content` is usable fact text, and returns it trimmed. */
export function validateFactContent(content: unknown): string {
  if (typeof content !== "string") {
    throw new OrbitRefusedError("fact_invalid", "A fact's content must be a string.");
  }
  const trimmed = content.trim();
  if (trimmed.length < 1 || trimmed.length > ORBIT_FACT_MAX_CHARS) {
    throw new OrbitRefusedError(
      "fact_invalid",
      `A fact must contain between 1 and ${ORBIT_FACT_MAX_CHARS} characters.`,
    );
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed)) {
    throw new OrbitRefusedError("fact_invalid", "A fact must not contain control characters.");
  }
  return trimmed;
}

/**
 * Validates a create request and returns the body to send. The SDK only ever
 * writes facts the person is stating, so provenance fields are refused rather
 * than ignored: a caller that tries to write `basis: "derived_from_saves"`
 * has a bug worth surfacing.
 */
export function buildCreateFactBody(input: CreateOrbitUserFactRequest): CreateOrbitUserFactRequest {
  if (!input || typeof input !== "object") {
    throw new OrbitRefusedError("fact_invalid", "A fact request must be an object.");
  }
  for (const key of PROVENANCE_KEYS) {
    if (key in input) {
      throw new OrbitRefusedError(
        "fact_not_asserted",
        `The SDK only writes facts the person states; "${key}" is set by the service and cannot be sent.`,
      );
    }
  }
  for (const key of Object.keys(input)) {
    if (!CREATE_KEYS.has(key)) {
      throw new OrbitRefusedError("fact_invalid", `Unknown fact field "${key}".`);
    }
  }
  const body: CreateOrbitUserFactRequest = { content: validateFactContent(input.content) };
  if (input.kind !== undefined) {
    if (!FACT_KINDS.includes(input.kind)) throw new OrbitRefusedError("fact_invalid", `Unknown fact kind "${String(input.kind)}".`);
    body.kind = input.kind;
  }
  if (input.expiresAt !== undefined) {
    if (typeof input.expiresAt !== "string" || Number.isNaN(Date.parse(input.expiresAt))) {
      throw new OrbitRefusedError("fact_invalid", "expiresAt must be an ISO 8601 timestamp.");
    }
    body.expiresAt = input.expiresAt;
  }
  if (input.supersedes !== undefined) {
    if (typeof input.supersedes !== "string" || !input.supersedes.trim()) {
      throw new OrbitRefusedError("fact_invalid", "supersedes must be a fact id.");
    }
    body.supersedes = input.supersedes;
  }
  if (input.metadata !== undefined) body.metadata = input.metadata;
  return body;
}

export function factIdempotencyKey(prefix: string, supplied?: string): string {
  if (supplied !== undefined) {
    const key = supplied.trim();
    if (!IDEMPOTENCY_KEY.test(key)) {
      throw new OrbitRefusedError("fact_invalid", "idempotencyKey must be 8 to 120 letters, digits, or : _ . -");
    }
    return key;
  }
  return `${prefix}:${globalThis.crypto.randomUUID()}`;
}
