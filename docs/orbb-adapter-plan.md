# Orbb Adapter Plan

Orbit is a stable client contract over the Orbb backend. The backend
(`orbbCloudV2`, a Cloudflare Worker over Neon Postgres) does not yet serve
`/orbit/v1`; today clients reach it through `https://api.orbb.app/v2` with
`apiPath: false`. This plan says how the protocol maps onto what exists.

## Source data (current)

| Orbit type | Orbb store |
| --- | --- |
| `OrbitItem` | saves (bookmarks) in Postgres |
| `OrbitEvidenceChunk` | `evidence_chunks`; vectors live only in Vectorize |
| `OrbitResource` | resources extracted from saves |
| `OrbitUserFact` | `memories` rows with `scope = 'user'` (structured), plus legacy `user_collection_records` collection `orbbMemory` |
| `OrbitRelation` | related-saves edges |

The older Firestore layout (`users/{uid}/orbbMemory/{id}`) is gone.

## User facts

| Orbit | Orbb today |
| --- | --- |
| `basis` | `memories.basis`: `stated`, `confirmed`, `derived_from_saves`, `inferred_from_chat` (`extracted_from_content` has `scope = 'content'` and is not a user fact: do not expose it) |
| `kind` | `memories.kind` |
| `content` | `coalesce(display_text, canonical_text)` |
| `version` | `memories.version` |
| `expiresAt` | `coalesce(expires_at, valid_to)` |
| `supersedes` / `supersededBy` | `is_latest` and the supersession link; a replaced memory is hidden from lists |
| `GET /user-facts` | `GET /v2/orbb-memory` and `GET /v2/orbb-memory/about-me` (the second has basis, kind, confidence, version) |
| `GET /user-facts/{id}` | `GET /v2/orbb-memory/{id}` |
| `PATCH /user-facts/{id}` | `PATCH /v2/orbb-memory/{id}` with `{ text, expectedVersion }`; 409 `memory_version_conflict` |
| `DELETE /user-facts/{id}` | `DELETE /v2/orbb-memory/{id}` or `POST /v2/orbb-memory/forget` |
| `POST /user-facts` | no direct equivalent. `POST /v2/orbb-memory/learned` takes up to 5 facts, each starting with "User", with the person's exact words as `evidence`, an `operationKey`, and answers `queued` or `capped`. |

The gap in the last row is a backend decision, not an SDK one. Options:

1. Add a synchronous stated-fact route to the Worker that writes
   `basis = 'stated'` with provenance `user_action` or `chat_message`
   (`classifyMemory` in `src/memory/basis.ts` decides the basis; a writer never
   passes one), idempotent on `idempotency-key`.
2. Map `create` onto `/learned`. This needs the SDK to send `evidence` (the
   person's own words) and to accept an asynchronous "queued" answer.

Until one exists, `userFacts.create` works against any Orbit-compatible
service and `LocalOrbitStore`, not against `api.orbb.app`.

## Consent and allowance

- `GET /v2/consent/ai` maps directly to `consent.ai.get()`. `PUT` is not
  wrapped.
- Orbb answers a refused AI route with 403 `{ "error": "ai_permission_required" }`
  and holds queued runs until consent is granted.
- Plan allowance errors are 429 `product_limit_exceeded`.

## What stays private

- Orbb app UI.
- Billing and quota logic.
- Production prompts.
- Provider keys.
- Orbb-specific recommendation and engagement flows.
- Synced state (`/v2/synced-state`: feeds, watch lists), which is app
  settings, not saved content.

## What opens

- JSON schemas.
- OpenAPI contract.
- TypeScript SDK.
- Local adapter.
- MCP adapter (Orbb's MCP exposes `get_memories`, `get_user_model`,
  `get_memory_context` and `get_user_profile`; these are read tools and are not
  part of the SDK).
