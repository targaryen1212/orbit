import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  LocalOrbitStore,
  OrbitApiError,
  OrbitClient,
  OrbitRefusedError,
  isAssertedUserFact,
  type OrbitUserFact,
} from "../src/index.js";

interface Recorded {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
}

const schemaDir = fileURLToPath(new URL("../../../specs/schemas/", import.meta.url));

function loadValidator(name: string) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats.default(ajv);
  for (const file of ["orbit-resource.schema.json", "orbit-item.schema.json", "orbit-user-fact.schema.json"]) {
    ajv.addSchema(JSON.parse(readFileSync(`${schemaDir}${file}`, "utf8")));
  }
  return ajv.getSchema(`https://orbit.dev/schemas/${name}`)!;
}

function harness(
  respond: (request: Recorded, count: number) => Response | Promise<Response>,
  config: Partial<ConstructorParameters<typeof OrbitClient>[0]> = {},
) {
  const requests: Recorded[] = [];
  const client = new OrbitClient({
    baseUrl: "https://api.example.com",
    apiKey: "token",
    retry: { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 2 },
    ...config,
    fetch: async (input, init = {}) => {
      const recorded: Recorded = {
        url: String(input),
        method: init.method ?? "GET",
        headers: new Headers(init.headers),
        body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      };
      requests.push(recorded);
      return respond(recorded, requests.length);
    },
  });
  return { client, requests };
}

const stated: OrbitUserFact = {
  schemaVersion: "orbit.user_fact.v0",
  id: "fact-1",
  ownerId: "u",
  content: "Lives in Pune.",
  source: "conversation",
  basis: "stated",
  version: "7",
  createdAt: "2026-12-01T00:00:00.000Z",
};

test("userFacts.create posts a stated fact with an idempotency key", async () => {
  const { client, requests } = harness(() => Response.json({ ...stated }, { status: 201 }));
  const created = await client.userFacts.create({ content: "  Lives in Pune.  ", kind: "fact" });

  assert.equal(created.basis, "stated");
  assert.equal(requests[0]?.method, "POST");
  assert.equal(requests[0]?.url, "https://api.example.com/orbit/v1/user-facts");
  assert.deepEqual(requests[0]?.body, { content: "Lives in Pune.", kind: "fact" });
  assert.match(requests[0]?.headers.get("idempotency-key") ?? "", /^orbit-fact:/);
});

test("a retried fact write replays the same idempotency key", async () => {
  const { client, requests } = harness((_request, count) =>
    count === 1 ? new Response("{}", { status: 503 }) : Response.json({ ...stated }),
  );
  await client.userFacts.create({ content: "Lives in Pune." });

  assert.equal(requests.length, 2);
  assert.equal(requests[0]?.headers.get("idempotency-key"), requests[1]?.headers.get("idempotency-key"));
});

test("a caller-supplied idempotency key is used and validated", async () => {
  const { client, requests } = harness(() => Response.json({ ...stated }));
  await client.userFacts.create({ content: "Lives in Pune." }, { idempotencyKey: "memo-2026-12-07-a" });
  assert.equal(requests[0]?.headers.get("idempotency-key"), "memo-2026-12-07-a");

  await assert.rejects(
    client.userFacts.create({ content: "Lives in Pune." }, { idempotencyKey: "short" }),
    OrbitRefusedError,
  );
  assert.equal(requests.length, 1);
});

test("fact writes refuse provenance fields, unknown fields and bad content before sending", async () => {
  const { client, requests } = harness(() => Response.json({ ...stated }));
  const create = (input: unknown) => client.userFacts.create(input as never);

  for (const field of ["basis", "source", "confidence", "status", "origin"]) {
    await assert.rejects(
      create({ content: "Likes jazz.", [field]: "derived_from_saves" }),
      (error: unknown) => error instanceof OrbitRefusedError && error.reason === "fact_not_asserted",
      field,
    );
  }
  await assert.rejects(create({ content: "Likes jazz.", ownerId: "someone-else" }), OrbitRefusedError);
  await assert.rejects(create({ content: "   " }), OrbitRefusedError);
  await assert.rejects(create({ content: "x".repeat(1001) }), OrbitRefusedError);
  await assert.rejects(create({ content: "bad\u0000text" }), OrbitRefusedError);
  await assert.rejects(create({ content: 42 }), OrbitRefusedError);
  await assert.rejects(create({ content: "Likes jazz.", kind: "mood" }), OrbitRefusedError);
  await assert.rejects(create({ content: "Likes jazz.", expiresAt: "tomorrow-ish" }), OrbitRefusedError);
  assert.equal(requests.length, 0);
});

test("userFacts.correct sends the read version and refuses derived facts", async () => {
  const { client, requests } = harness(() => Response.json({ ...stated, content: "Lives in Mumbai.", version: "8" }));
  const fixed = await client.userFacts.correct(stated, "Lives in Mumbai.");

  assert.equal(fixed.content, "Lives in Mumbai.");
  assert.equal(requests[0]?.method, "PATCH");
  assert.equal(requests[0]?.url, "https://api.example.com/orbit/v1/user-facts/fact-1");
  assert.deepEqual(requests[0]?.body, { content: "Lives in Mumbai.", expectedVersion: "7" });
  assert.ok(requests[0]?.headers.get("idempotency-key"));

  for (const fact of [
    { id: "d", basis: "derived_from_saves", source: "inference" },
    { id: "i", basis: "inferred_from_chat", source: "conversation" },
    { id: "legacy", source: "inference" },
    { id: "import", source: "import" },
  ] as const) {
    await assert.rejects(
      client.userFacts.correct(fact as never, "Anything."),
      (error: unknown) => error instanceof OrbitRefusedError && error.reason === "fact_not_asserted",
      fact.id,
    );
  }
  assert.equal(requests.length, 1);
});

test("a version conflict on correct is exposed and not retried", async () => {
  const { client, requests } = harness(() =>
    Response.json({ error: "memory_version_conflict", message: "Changed elsewhere." }, { status: 409 }),
  );
  await assert.rejects(client.userFacts.correct(stated, "Lives in Delhi."), (error: unknown) => {
    assert.ok(error instanceof OrbitApiError);
    assert.equal(error.isVersionConflict, true);
    assert.equal(error.code, "memory_version_conflict");
    return true;
  });
  assert.equal(requests.length, 1);
});

test("userFacts.get and delete address the fact by an encoded id", async () => {
  const { client, requests } = harness((request) =>
    request.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({ ...stated }),
  );
  await client.userFacts.get("a/b c");
  await client.userFacts.delete("derived-1");

  assert.equal(requests[0]?.url, "https://api.example.com/orbit/v1/user-facts/a%2Fb%20c");
  assert.equal(requests[1]?.method, "DELETE");
});

test("fact writes keep the transport safety rules", async () => {
  assert.throws(() => new OrbitClient({ baseUrl: "http://api.example.com" }), /HTTPS|https/i);

  let redirect: RequestRedirect | undefined;
  let credentials: RequestCredentials | undefined;
  const client = new OrbitClient({
    baseUrl: "https://api.example.com",
    fetch: async (_input, init) => {
      redirect = init?.redirect;
      credentials = init?.credentials;
      return Response.json({ ...stated });
    },
  });
  await client.userFacts.create({ content: "Lives in Pune." });
  assert.equal(redirect, "error");
  assert.equal(credentials, "omit");

  const small = new OrbitClient({
    baseUrl: "https://api.example.com",
    maxResponseBytes: 64,
    fetch: async () => Response.json({ ...stated, content: "x".repeat(500) }),
  });
  await assert.rejects(small.userFacts.get("fact-1"));
});

test("the Worker's flat error envelope yields a code and the allowance helpers", async () => {
  const { client } = harness(() =>
    Response.json({ error: "product_limit_exceeded", message: "Free allowance used." }, { status: 429, headers: { "retry-after": "0" } }),
    { retry: false },
  );
  await assert.rejects(client.userFacts.create({ content: "Lives in Pune." }), (error: unknown) => {
    assert.ok(error instanceof OrbitApiError);
    assert.equal(error.code, "product_limit_exceeded");
    assert.equal(error.isAllowanceExhausted, true);
    assert.equal(error.isRateLimit, true);
    return true;
  });

  const denied = harness(() => Response.json({ error: "ai_permission_required", message: "No." }, { status: 403 }), { retry: false });
  await assert.rejects(denied.client.userFacts.create({ content: "Lives in Pune." }), (error: unknown) =>
    error instanceof OrbitApiError && error.isAiPermissionRequired,
  );
});

test("consent.ai.get reads the person's AI permission without sending content", async () => {
  const { client, requests } = harness(() =>
    Response.json({ data: { granted: false, allowed: false, required: false, currentVersion: "2026-12-03" } }),
  );
  const consent = await client.consent.ai.get();
  assert.equal(consent.allowed, false);
  assert.equal(requests[0]?.method, "GET");
  assert.equal(requests[0]?.url, "https://api.example.com/orbit/v1/consent/ai");
  assert.equal(requests[0]?.body, undefined);
});

test("aiConsent: 'check' stops fact writes and saves when the person declined", async () => {
  const { client, requests } = harness(
    () => Response.json({ data: { granted: false, allowed: false, required: false } }),
    { aiConsent: "check", baseUrl: "https://api.example.com/v2", apiPath: false },
  );
  await assert.rejects(
    client.userFacts.create({ content: "Lives in Pune." }),
    (error: unknown) => error instanceof OrbitRefusedError && error.reason === "ai_consent_declined",
  );
  await assert.rejects(
    client.bookmarks.createItem({ source: { type: "url", url: "https://example.com/a" } }),
    (error: unknown) => error instanceof OrbitRefusedError && error.reason === "ai_consent_declined",
  );
  // Only the consent lookup left the client: no fact, no bookmark, no media.
  assert.ok(requests.every((request) => request.url.endsWith("/consent/ai")));
});

test("aiConsent: 'check' reports an unanswered question and caches a yes", async () => {
  const unanswered = harness(
    () => Response.json({ granted: null, allowed: false, required: true }),
    { aiConsent: "check" },
  );
  await assert.rejects(
    unanswered.client.userFacts.create({ content: "Lives in Pune." }),
    (error: unknown) => error instanceof OrbitRefusedError && error.reason === "ai_consent_required",
  );

  const allowed = harness(
    (request) => request.url.endsWith("/consent/ai") ? Response.json({ granted: true, allowed: true, required: false }) : Response.json({ ...stated }),
    { aiConsent: "check" },
  );
  await allowed.client.userFacts.create({ content: "One." });
  await allowed.client.userFacts.create({ content: "Two." });
  assert.equal(allowed.requests.filter((request) => request.url.endsWith("/consent/ai")).length, 1);
});

test("aiConsent: 'check' defers to the service when it has no consent route", async () => {
  const { client, requests } = harness(
    (request) => request.url.endsWith("/consent/ai") ? new Response("{}", { status: 404 }) : Response.json({ ...stated }),
    { aiConsent: "check" },
  );
  await client.userFacts.create({ content: "Lives in Pune." });
  assert.equal(requests.at(-1)?.method, "POST");
});

test("isAssertedUserFact separates what the person said from what Orbb guessed", () => {
  assert.equal(isAssertedUserFact({ basis: "stated", source: "inference" }), true);
  assert.equal(isAssertedUserFact({ basis: "confirmed", source: "conversation" }), true);
  assert.equal(isAssertedUserFact({ basis: "derived_from_saves", source: "explicit" }), false);
  assert.equal(isAssertedUserFact({ source: "explicit" }), true);
  assert.equal(isAssertedUserFact({ source: "inference" }), false);
});

test("LocalOrbitStore keeps fact provenance and hides superseded history", async () => {
  const store = new LocalOrbitStore();
  const first = await store.upsertUserFact({ ownerId: "u", content: "Lives in Pune.", source: "conversation", basis: "stated", kind: "fact" });
  const second = await store.upsertUserFact({
    ownerId: "u", content: "Lives in Mumbai.", source: "conversation", basis: "stated", supersedes: first.id,
  });
  await store.upsertUserFact({ ...first, ownerId: "u", status: "superseded", supersededBy: second.id });

  const current = await store.listUserFacts("u");
  assert.deepEqual(current.map((fact) => fact.content), ["Lives in Mumbai."]);
  assert.equal(current[0]?.supersedes, first.id);
  assert.equal((await store.getUserFact(second.id, "u"))?.basis, "stated");
  assert.equal(await store.getUserFact(second.id, "other-user"), null);
});

test("the published user-fact schema accepts provenance fields and rejects bad ones", () => {
  const validate = loadValidator("orbit-user-fact.schema.json");
  const fact = {
    schemaVersion: "orbit.user_fact.v0", id: "f", ownerId: "u", content: "Lives in Pune.", source: "conversation",
    basis: "stated", kind: "fact", version: "3", supersedes: null, supersededBy: "g", expiresAt: null,
    status: "superseded", createdAt: "2026-12-01T00:00:00.000Z",
  };
  assert.equal(validate(fact), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...fact, basis: "guessed" }), false);
  assert.equal(validate({ ...fact, content: "" }), false);
});

test("item schema accepts status reasons, posters and 1,200-character summaries", () => {
  const validate = loadValidator("orbit-item.schema.json");
  const item = {
    schemaVersion: "orbit.item.v0", id: "i", ownerId: "u", source: { type: "url" }, createdAt: "2026-12-01T00:00:00.000Z",
    status: "degraded", statusReason: "ai_allowance_exhausted", summary: "s".repeat(1200),
    poster: { url: "https://cdn.example.com/p.jpg", width: 640, height: 360 },
  };
  assert.equal(validate(item), true, JSON.stringify(validate.errors));
  assert.equal(validate({ ...item, summary: "s".repeat(1201) }), false);
  assert.equal(validate({ ...item, poster: { width: 1 } }), false);
});
