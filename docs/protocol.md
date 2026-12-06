# Orbit Protocol

Orbit defines JSON request and response shapes. Authentication, persistence,
content processing, and search implementation remain the service's
responsibility.

## Ownership

All private reads and writes are scoped by `ownerId`.

Public API adapters must derive `ownerId` from the authenticated request and
reject caller-supplied owner identifiers. Local stores may accept `ownerId`
explicitly because they do not have an authentication boundary.

```txt
ownerId=user_raj
  items/
  evidenceChunks/
  userFacts/
  relations/
```

Cross-user search is invalid unless an item has an explicit shared or public
scope.

## Search

The public contract contains saved content, searchable evidence, filters, and
ranked results. Search indexes and provider-specific data stay behind the
service boundary and are not included in SDK types, schemas, or API responses.

`EvidenceChunk` is the searchable unit. A saved item is convenient for display;
smaller evidence records let a service return the exact text that matched.

Evidence records may copy relevant entities, tags, and resources from their
source item so clients can filter and display results without another request.

## Privacy

Services must default saved content to private. They must apply
`privacy.redaction` before adding evidence to any search index. Redaction values
are source-field paths such as `summary`, `note`, `content.text`, or
`content.transcript`; a parent path such as `content` redacts every child field.

The local JavaScript store enforces this by skipping evidence whose
`sourceFields` match a redacted path.

## Item lifecycle

Items support update and delete in addition to create, get, and list.

Update (`PATCH /items/{itemId}`) accepts only client-owned fields: `title`,
`summary`, `note`, `tags`, `privacy`, and `metadata`. Server-derived fields
(`source`, `content`, `entities`, `resources`) are not client-writable. After
an update, a service must rebuild or drop the item's derived evidence so
search never returns text the update removed or newly redacted.

Delete (`DELETE /items/{itemId}`) must remove the item and purge its evidence
from every search index. User-owned content requires real deletion; retaining
searchable derivatives of a deleted item violates the contract.

## Errors and retries

Errors use a JSON envelope with a machine-readable code:

```json
{ "error": { "code": "not_found", "message": "Item not found." } }
```

The Orbb Worker uses a flat form, `{ "error": "not_found", "message": "..." }`.
Clients accept both.

Write routes accept an `idempotency-key` header. A service must treat a
repeated key as a replay of the original operation, not a new one, so clients
can retry timeouts and 5xx responses safely. The reference SDK retries
idempotent requests automatically with exponential backoff and honors
`Retry-After` on 429 responses.

## Place coordinates

Place resources may include coordinates. They describe the place mentioned in
the saved item, not necessarily the user's capture location.

```json
{
  "name": "Neko Cafe",
  "type": "Place",
  "geo": {
    "latitude": 35.6613,
    "longitude": 139.6665,
    "precision": "approximate",
    "source": "google_places"
  },
  "address": {
    "label": "Shimokitazawa, Setagaya City, Tokyo, Japan",
    "locality": "Tokyo",
    "country": "Japan",
    "countryCode": "JP"
  }
}
```

The standalone schema is `specs/schemas/orbit-resource.schema.json`. Saved
items and evidence records both reference it.

## User facts and provenance

A user fact is something the service holds about the person. Every fact has a
`basis` that says where it came from:

| `basis` | Meaning | Person's own words? |
| --- | --- | --- |
| `stated` | The person said it. | yes |
| `confirmed` | The service asked and the person agreed. | yes |
| `derived_from_saves` | Counted from what they saved. A behavioural signal. | no |
| `inferred_from_chat` | Older, unverified inference from conversation. | no |

Rules for services and clients:

- Saves are signals. Do not describe a person's feelings or preferences from
  `derived_from_saves` or `inferred_from_chat` facts as if they said them.
- Clients write only facts the person is stating. `POST /user-facts` accepts
  `content` (1 to 1,000 characters), and optionally `kind`, `expiresAt`,
  `supersedes` and `metadata`. The service sets `basis: "stated"`, `ownerId`
  and timestamps. A request that carries `basis`, `source`, `confidence` or
  `status` is invalid.
- `PATCH /user-facts/{id}` replaces the text of a `stated` or `confirmed` fact
  and sends `expectedVersion`. The service answers 409 if the version moved and
  must not change `basis` to anything but `stated`/`confirmed`. Derived and
  inferred facts cannot be corrected, only removed.
- `DELETE /user-facts/{id}` works for every basis. Removal is the person's
  right and must also remove anything the service derived from the fact.
- A correction supersedes rather than overwrites when the service keeps
  history: the old fact gets `status: "superseded"` and `supersededBy`, the new
  one gets `supersedes`. Superseded and expired facts are not listed as
  current.
- `POST` and `PATCH` honour `idempotency-key` (8 to 120 characters of
  `A-Za-z0-9:_.-`). A repeated key replays the first result.

## AI consent

`GET /consent/ai` returns `{ granted, allowed, required, ... }`. `granted` is
`true`, `false`, or `null` (not answered). A service must not send saved
content to AI services when `allowed` is false: it either refuses with 403
`ai_permission_required` or holds the work until the person grants consent.
Reading, listing, editing and keyword search keep working.

Consent is the person's choice. The protocol has no client call to grant it.
The reference SDK offers `consent.ai.get()` and an opt-in preflight
(`aiConsent: "check"`) that stops the client from uploading content or writing
a fact when the person has declined or not answered.

## Item status reasons, posters and summaries

`status: "degraded"` means the save is kept but not fully analysed.
`statusReason` says why when the service knows (`ai_allowance_exhausted`,
`provider_monthly_limit`, `ai_consent_declined`; unknown values are possible).
`poster` is an optional image for an item that has a picture but no analysed
content. `summary` is at most 1,200 characters.

## Allowance errors

429 `product_limit_exceeded` means the plan's allowance is used up. It differs
from `rate_limited`: waiting a second does not help, so clients should stop and
show the allowance state rather than retry in a loop.
