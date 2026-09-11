import { OrbitError } from "./errors.js";

/** HTTP is only permitted for explicit loopback development endpoints. */
export function validateTransportUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new OrbitError("Orbit requires an absolute HTTPS URL.");
  }
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new OrbitError("Orbit requires HTTPS except on loopback development hosts.");
  }
  if (url.username || url.password || url.hash) {
    throw new OrbitError("Orbit URLs must not contain credentials or fragments.");
  }
  return url;
}

/** Bound decoded response bytes, including chunked bodies without Content-Length. */
export async function bufferResponse(response: Response, maxBytes: number, signal: AbortSignal): Promise<Response> {
  if (!response.body) return response;
  const reader = response.body.getReader();
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", onAbort, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (signal.aborted) throw new OrbitError("Orbit response aborted.");
    const declared = Number(response.headers.get("content-length"));
    if (declared > maxBytes) throw new OrbitError("Orbit response exceeds maxResponseBytes.");
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new OrbitError("Orbit response aborted.");
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new OrbitError("Orbit response exceeds maxResponseBytes.");
      chunks.push(value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Response(bytes, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
