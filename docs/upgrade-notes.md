# Upgrade notes: SDK 0.4.1 to 0.5.0

Written before the code changes. It lists what was stale or missing in 0.4.1
against what Orbb does today, and what 0.5.0 does about each item. "Verified"
means checked in `orbbCloudV2` source on 2026-12-07; "Not verified" means the
change was described but not found in the checkout used for this review (the
checkout was on a feature branch, so it may live on `origin/main`).

## Stale or wrong in 0.4.1

| Area | What 0.4.1 says | What Orbb does | 0.5.0 |
| --- | --- | --- | --- |
| Error envelope | `{ "error": { "code", "message" } }` only. A real Worker response is `{ "error": "code", "message" }`, so `OrbitApiError.code` was `undefined` for every Orbb error. Verified: `src/shared/http.ts` `errorResponse`. | Flat form | Parser accepts both forms. New getters `isAllowanceExhausted`, `isAiPermissionRequired`, `isVersionConflict`. |
| `OrbitUserFact.source` | `explicit \| conversation \| import \| inference` | The memory model records `basis`: `stated`, `confirmed`, `derived_from_saves`, `inferred_from_chat` (and `extracted_from_content`, which is about saved content, not the person). Verified: `src/memory/basis.ts`. | `basis` added; `source` kept as the legacy field. |
| Fact fields | `content`, `source`, `confidence`, `status`, `metadata` | Memories also have `kind` (8 values), a `version` used for optimistic concurrency, expiry (`expiresAt`/`valid_to`), and supersession (a replaced memory is history, not listed). Verified: `src/memory/contracts.ts`, `src/api/orbb-memory.ts`, `src/memory/confirmations.ts`. | `kind`, `version`, `expiresAt`, `supersedes`, `supersededBy`, status `superseded` added. |
| Fact writes | None. Only `list` and `delete`. | Correct (`PATCH /v2/orbb-memory/:id` with `text`, `expectedVersion`), forget (`DELETE`, `POST /forget`), confirm, and phone-learned facts (`POST /v2/orbb-memory/learned`, queued, grounded in the person's words). | `userFacts.get / create / correct`. See "How the protocol maps onto Orbb". |
| Item `status` | `pending .. failed`, no reason | Saves can be `degraded` with a reason such as `ai_allowance_exhausted` or `provider_monthly_limit`. Verified: `src/index.ts`, `src/processing/repository.ts`. | `statusReason` added. |
| Item poster | none | A save can have a poster only (no analysed content). Not verified: no poster field found in `src/contracts/bookmarks.ts`. | Optional `poster {url, width?, height?}` added to the type and schema; adapters fill it when they have one. |
| Item `summary` | unbounded string | Search documents include the AI summary, up to 1,200 characters. Not verified in this checkout. | Schema `maxLength: 1200`; constant `ORBIT_SUMMARY_MAX_CHARS`. |
| Synced state | not covered | `GET/POST /v2/synced-state` stores per-device state. Kinds in this checkout: `feed`, `feed_folder`, `watch`, `feed_watch_later`. A `read` kind (books) was described but is not in `src/repositories/synced-state.ts` here. Rows are free-form payloads up to 8 KiB, at most 500 rows per request. | Not added. Synced state is app settings, not saved content; it has no Orbit protocol shape. Listed as a follow-up decision. |
| Non-Latin text | n/a | Indexed server-side. The SDK's `LocalOrbitStore` tokenizer already keeps short non-ASCII terms. | No change needed. |
| AI consent | not covered | `GET/PUT /v2/consent/ai` (branch `claude/ai-consent-backend`, not in this checkout's `src`). State: `granted` true / false / null. `required` and `allowed` say whether AI may run. An AI route answers 403 `{ "error": "ai_permission_required" }`. | Read-only `consent.ai.get()`, optional client preflight (`aiConsent: "check"`), `OrbitRefusedError`. |
| Plan allowance | not covered | Free tier AI budget is $0.05 a month (from the brief; the amount was not checked in code). The error code is `product_limit_exceeded`, status 429 on the developer API and MCP. Verified: `src/product-limits.ts`, `src/developer-api/reference.ts`. A 429 here means "wait for the allowance to renew", not "retry in a second". | `isAllowanceExhausted` getter. Retries still treat 429 as retryable (unchanged). |
| Adapter plan | Maps facts to `users/{uid}/orbbMemory/{id}` in Firestore | The store is Neon/Postgres: `memories` table (structured) plus legacy `user_collection_records` collection `orbbMemory`. There is no `/orbit/v1` router in `orbbCloudV2`; the Orbb routes are `/v2/...`. | `orbb-adapter-plan.md` rewritten for the current store and routes. |

## Source drift to settle before release

- `origin/main` of the Orbit repo is 0.4.1 (security hardening). The local
  checkout at `orbit/` is on an older commit (`7cf9a87`) with uncommitted edits
  that report version 0.4.3 and add a `retryable` request option and an
  `InternalRequestOptions` type. Those edits are not in this branch.
- The Chrome extension vendors 0.4.1, 0.4.2 and 0.4.3 tarballs
  (`orbb-chrome-extension/vendor`). The 0.4.3 tarball's `dist` differs from
  this source (it has `retryable`; this source has the hardening). Someone has
  to merge the two lines before a vendored copy of 0.5.0 makes sense.
- Hence 0.5.0 is built on `origin/main` (0.4.1). Raj decides what happens to
  the `retryable` work.

## Backwards compatibility

0.5.0 is additive. No existing method, type name or required field changed.
Behaviours that differ:

- `OrbitApiError.code` is now filled for Orbb's flat error envelope. Code that
  relied on it being `undefined` there is unlikely, but it is a change.
- `OrbitUserFact.status` gains the value `superseded`. A TypeScript `switch`
  with an exhaustive `never` check on `status` stops compiling.
- `LocalOrbitStore.listUserFacts` hides `superseded` facts.
- The item JSON schema now caps `summary` at 1,200 characters.
- `OrbitStore` gains an optional `getUserFact`.
- `aiConsent` defaults to `"off"`, so request sequences do not change.

## Consent: what each SDK call does with saved content

The SDK never calls an AI model itself. It sends content to a service that may.

| Call | Content leaves the client | AI use on the server | Consent handling |
| --- | --- | --- | --- |
| `bookmarks.createItem` | yes | analysis, summary, embeddings (queue types in `src/consent/ai-consent.ts`) | preflight with `aiConsent: "check"`; server holds the run when consent is missing |
| `userFacts.create`, `userFacts.correct` | yes | remembering is a listed AI purpose | preflight with `aiConsent: "check"` |
| `evidence.search` | the query | semantic search is off when declined; keyword search keeps working | none; the server degrades |
| `items.*`, `userFacts.list/get/delete`, `consent.ai.get` | no AI use | none | none |

The SDK cannot grant consent (`PUT /consent/ai` is deliberately not wrapped).
