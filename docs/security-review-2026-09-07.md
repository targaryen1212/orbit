# Orbit SDK security review — 7 September 2026

## Assessment and scope

Orbit 0.4.0 has useful foundations: no declared runtime dependencies, explicit
bearer authentication, no bearer forwarding to storage PUTs, POST bodies for QR
polling secrets, owner-separated local storage, and bounded retries by default.
However, the reviewed version has reproducible privacy and transport weaknesses.
It should not be described as security-audited or hardened for arbitrary
untrusted endpoints.

Reviewed SDK source at commit `7cf9a875a3bf6b044c19d5e92cdcb0a99e7c2162` from
https://github.com/targaryen1212/orbit and the 0.4.0 tarball vendored in Nextra's
browser extensions. Briefly inspected Nextra's V2 QR-auth routes and repository:
these use distinct random polling/approval secrets, hashed stored secrets,
expiration, and session revocation. That inspection is not an audit of the
backend, authorization gateway, deployed infrastructure, or native apps.

## Findings and implemented changes

| Finding | Impact and conditions | Local remediation |
| --- | --- | --- |
| Redacted evidence metadata leaks | Medium: entities/resources/tags/category excluded from indexing can still be attached to unrelated search results; entities/tags also affect matching. Applies to LocalOrbitStore consumers. | Omit redacted metadata from every derived chunk; a nested redaction conservatively omits the whole related metadata field. |
| Old evidence survives item replacement | Medium: replacing an item with `putItem` can leave removed private text searchable. | Invalidate evidence on replacement and replace the index on re-indexing. |
| Insecure destinations and redirect replay | Medium, potentially high for sensitive payloads: a misconfigured HTTP API sends tokens in plaintext; a redirecting service can replay private POST/PUT bodies to another destination. This is not a demonstrated cross-origin bearer leak. | Require HTTPS except explicit loopback development, reject ambiguous base URL components and redirects, and omit ambient credentials/referrers/cache. |
| Unrestricted media destination | Conditional: a malicious/misconfigured API can choose where private media is sent. The SDK previously accepted plaintext and local targets from a remote API. | Validate transport; allow plaintext uploads only to the API's own loopback origin; expose an exact-origin upload allowlist. HTTPS storage origins remain trusted by default. |
| Response download escapes timeout and memory bounds | Medium availability risk: after headers arrive, a slow or oversized body can hold requests open or exhaust memory, including error responses. | Keep abort/timeout active during body reading and limit decoded bodies to configurable 10 MiB. Bound JSON error messages as well as text errors. |
| Vulnerable development dependency | npm audit reports high severity in fast-uri 3.1.4 through development tooling. This dependency is not shipped as an SDK runtime dependency. | Lockfile updated to fast-uri 3.1.7; current audit reports zero vulnerabilities. |

Dependency advisory examples:
https://github.com/advisories/GHSA-7p8r-x3mc-p8w7 and
https://github.com/advisories/GHSA-f65p-4m7j-42xc.

## Verification

- The first 18 regression tests all fail on an isolated copy of the reviewed
  commit and pass with the changes, demonstrating the previous behavior.
- Includes a real loopback HTTP server demonstrating 307 POST replay before the
  fix and rejection afterward; all network regression traffic stays local.
- Added positive checks for approved signed media uploads, no bearer forwarding,
  and bodies at the configured size limit.
- Full SDK suite: 52 tests pass. TypeScript build and workspace checks pass.
- Dependency audit after lockfile update: zero reported vulnerabilities.
- No live account attack tests or production deployment were performed.

## Compatibility and remaining work

Applications using remote plaintext HTTP or redirects must configure a direct
HTTPS endpoint. Applications receiving responses over 10 MiB must explicitly
raise the limit. Configure an upload-origin allowlist matching the actual storage
service before rollout. Loopback HTTP is a development concession.

This change does not provide a general SSRF firewall: DNS rebinding, private
addresses behind HTTPS hostnames, and outbound network policy require separate
server controls. Custom fetch implementations are trusted to honor redirect,
abort, and credential options. Tokens returned by resolvers and data read from
local storage remain the host application's responsibility.

The local store accepts caller-provided owner IDs, returns mutable objects, and
has no encryption, authentication, or transaction isolation. It must remain a
trusted development adapter. Redaction means exclusion from derived evidence,
not encryption or removal from the source item. A dedicated backend review is
still needed for tenant authorization, scopes, QR session exchanges, upload
ownership, rate limiting, and revocation enforcement.

These fixes were published as `@orbb/orbit-sdk@0.4.1` on 7 September 2026.
Chrome 1.2.3 and Safari 1.1.5 were rebuilt with identical vendored copies of the
published SDK; 24 Chrome tests and 27 Safari tests passed. Browser-store submission
remains a separate release step.
