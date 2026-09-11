import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { LocalOrbitStore, OrbitClient, OrbitTimeoutError, OrbitAbortError, OrbitApiError } from "../src/index.js";

for (const baseUrl of ["http://api.example.com", "https://user:pass@example.com", "https://example.com#fragment", "https://example.com?token=secret", "file:///tmp/orbit"]) {
  test(`rejects unsafe API configuration: ${baseUrl}`, () => {
    assert.throws(() => new OrbitClient({ baseUrl }));
  });
}

test("transport omits ambient credentials, referrers and caching", async () => {
  const client = new OrbitClient({
    baseUrl: "https://api.example.com", apiKey: "test-token",
    fetch: async (_input, init) => {
      assert.equal(init?.redirect, "error");
      assert.equal(init?.credentials, "omit");
      assert.equal(init?.cache, "no-store");
      assert.equal(init?.referrerPolicy, "no-referrer");
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-token");
      return Response.json({ items: [] });
    },
  });
  await client.items.list();
});

test("real fetch refuses a redirect before sending private request bodies to its target", async () => {
  let redirected = 0;
  const server = createServer((req, res) => {
    if (req.url === "/target") { redirected++; res.end("{}"); }
    else { res.writeHead(307, { location: "/target" }); res.end(); }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address() as { port: number };
    const client = new OrbitClient({ baseUrl: `http://127.0.0.1:${address.port}`, retry: false });
    await assert.rejects(client.items.create({ source: { type: "text", text: "private note" } }));
    assert.equal(redirected, 0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

for (const status of [200, 500]) {
  test(`body timeout remains active after headers (HTTP ${status})`, async () => {
    let cancelled = false;
    // The stream eventually closes even on an unfixed SDK, so the regression cannot hang.
    let timer: ReturnType<typeof setTimeout>;
    const client = new OrbitClient({
      baseUrl: "https://api.example.com", retry: false, requestTimeoutMs: 15,
      fetch: async () => new Response(new ReadableStream({
        start(controller) { timer = setTimeout(() => { controller.enqueue(new TextEncoder().encode("{}")); controller.close(); }, 150); },
        cancel() { cancelled = true; clearTimeout(timer); },
      }), { status }),
    });
    await assert.rejects(client.items.list(), OrbitTimeoutError);
    assert.equal(cancelled, true);
  });
}

test("caller can abort while reading a response body", async () => {
  const caller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const client = new OrbitClient({
    baseUrl: "https://api.example.com", retry: false,
    fetch: async () => new Response(new ReadableStream({
      start(controller) { timer = setTimeout(() => { controller.enqueue(new TextEncoder().encode("{}")); controller.close(); }, 150); setTimeout(() => caller.abort(), 10); },
      cancel() { clearTimeout(timer); },
    })),
  });
  await assert.rejects(client.items.list({ signal: caller.signal }), OrbitAbortError);
});

for (const status of [200, 500]) {
  test(`caps streaming bodies without Content-Length (HTTP ${status})`, async () => {
    const client = new OrbitClient({
      baseUrl: "https://api.example.com", retry: false, maxResponseBytes: 8,
      fetch: async () => new Response(new ReadableStream({
        start(c) { c.enqueue(new TextEncoder().encode('{"items":')); c.enqueue(new TextEncoder().encode('[]}')); c.close(); },
      }), { status }),
    });
    await assert.rejects(client.items.list(), /maxResponseBytes/);
  });
}

for (const uploadUrl of ["http://uploads.example.com/file", "http://127.0.0.1/private", "https://untrusted.example.com/file"]) {
  test(`blocks unsafe or unapproved media target ${uploadUrl}`, async () => {
    let uploads = 0;
    const client = new OrbitClient({
      baseUrl: "https://api.example.com", retry: false,
      allowedUploadOrigins: ["https://uploads.example.com"],
      fetch: async (input) => {
        if (String(input).endsWith("/media/upload-url")) return Response.json({ data: { uploadUrl, mediaObjectId: "m1" } });
        uploads++;
        return Response.json({ data: { id: "b1" } });
      },
    });
    await assert.rejects(client.bookmarks.createItem({ source: { type: "image", raw: { dataUrl: "data:image/png;base64,aGVsbG8=" } } }));
    assert.equal(uploads, 0);
  });
}

test("JSON server error messages are bounded", async () => {
  const client = new OrbitClient({ baseUrl: "https://api.example.com", retry: false,
    fetch: async () => Response.json({ error: { message: "x".repeat(5000) } }, { status: 400 }),
  });
  await assert.rejects(client.items.list(), (error: unknown) => error instanceof OrbitApiError && error.message.length < 500);
});

test("redacted metadata cannot leak through unrelated evidence or search scoring", async () => {
  const store = new LocalOrbitStore();
  const item = await store.putItem({ ownerId: "alice", source: { type: "text" }, title: "Public release planning",
    tags: ["secrettag"], entities: { people: ["secretperson"] },
    resources: [{ name: "secretresource", type: "place" }], metadata: { category: "secretcategory" },
    privacy: { scope: "private", redaction: ["tags", "entities.people", "resources", "metadata.category"] },
  });
  const chunks = await store.indexItem(item.id, item.ownerId);
  assert.ok(chunks.length > 0);
  assert.doesNotMatch(JSON.stringify(chunks), /secret(tag|person|resource|category)/);
  assert.deepEqual(await store.searchEvidence({ ownerId: "alice", query: "secretperson secrettag" }), []);
});

test("replacing an item removes previously indexed private content", async () => {
  const store = new LocalOrbitStore();
  const item = await store.putItem({ ownerId: "alice", source: { type: "text" }, title: "obsoletepassword" });
  await store.indexItem(item.id, "alice");
  await store.putItem({ ...item, title: "Public release planning" });
  assert.deepEqual(await store.searchEvidence({ ownerId: "alice", query: "obsoletepassword" }), []);
  await store.indexItem(item.id, "alice");
  assert.deepEqual(await store.searchEvidence({ ownerId: "alice", query: "obsoletepassword" }), []);
});

test("an approved signed upload preserves its query and receives no bearer credential", async () => {
  let uploaded = false;
  const signedUrl = "https://uploads.example.com/file?signature=test&expires=123";
  const client = new OrbitClient({
    baseUrl: "https://api.example.com", apiKey: "test-token",
    allowedUploadOrigins: ["https://uploads.example.com"],
    fetch: async (input, init) => {
      if (String(input).endsWith("/media/upload-url")) return Response.json({ data: { uploadUrl: signedUrl, mediaObjectId: "m1" } });
      if (String(input) === signedUrl) {
        uploaded = true;
        assert.equal(new Headers(init?.headers).has("authorization"), false);
        assert.equal(init?.redirect, "error");
        return new Response(null, { status: 204 });
      }
      return Response.json({ data: { id: "b1" } });
    },
  });
  await client.bookmarks.createItem({ source: { type: "image", raw: { dataUrl: "data:image/png;base64,aGVsbG8=" } } });
  assert.equal(uploaded, true);
});

test("accepts a response at the configured byte limit", async () => {
  const client = new OrbitClient({ baseUrl: "https://api.example.com", maxResponseBytes: 12,
    fetch: async () => new Response('{"items":[]}'),
  });
  assert.deepEqual(await client.items.list(), { items: [] });
});
