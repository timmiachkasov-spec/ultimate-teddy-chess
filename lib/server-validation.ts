export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

export const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

export function privateJson(value: unknown, status = 200) {
  return Response.json(value, { status, headers: PRIVATE_HEADERS });
}

export function apiError(error: unknown) {
  if (error instanceof ApiError) return privateJson({ error: error.message }, error.status);
  const cause = error && typeof error === "object" && "cause" in error ? error.cause : error;
  console.error("Ultimate Teddy Chess request failed", {
    name: error instanceof Error ? error.name : "UnknownError",
    code: cause && typeof cause === "object" && "code" in cause ? String(cause.code) : undefined,
  });
  return privateJson({ error: "Something went wrong. Please try again." }, 500);
}

/** Compare against our public origin even when a reverse proxy uses internal HTTP. */
export function requireSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const configuredOrigin = process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL;
  if (!configuredOrigin && process.env.NODE_ENV === "production") {
    throw new ApiError(503, "The application address is not configured. Please try again later.");
  }
  const expectedOrigin = new URL(configuredOrigin || request.url).origin;
  if (!origin || origin !== expectedOrigin) {
    throw new ApiError(403, "Please make this change from Ultimate Teddy Chess.");
  }
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site") throw new ApiError(403, "Please make this change from Ultimate Teddy Chess.");
}

export async function readBody(request: Request, limit: number): Promise<ArrayBuffer> {
  const advertised = Number(request.headers.get("content-length"));
  if (Number.isFinite(advertised) && advertised > limit) throw new ApiError(413, "This upload is too large.");
  if (!request.body) throw new ApiError(400, "A request body is required.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new ApiError(413, "This upload is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

export async function readJson(request: Request, limit = 4096): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new ApiError(415, "Please send JSON data.");
  }
  const bytes = await readBody(request, limit);
  let value: unknown;
  try { value = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new ApiError(400, "The request could not be read. Please try again."); }
  if (!value || Array.isArray(value) || typeof value !== "object") throw new ApiError(400, "Invalid request.");
  return value as Record<string, unknown>;
}

export function validUsername(value: unknown) {
  const username = typeof value === "string" ? value.trim() : "";
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    throw new ApiError(400, "Choose a username with 3–20 letters, numbers, or underscores.");
  }
  return username;
}

export function publicProfile(profile: {
  username: string; createdAt: number; teddyKey: string | null; teddyVersion: string | null;
}) {
  return {
    username: profile.username,
    createdAt: new Date(profile.createdAt).toISOString(),
    teddyPhotoUrl: profile.teddyKey ? `/api/teddy?v=${encodeURIComponent(profile.teddyVersion ?? "1")}` : null,
  };
}

export function imageContentType(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)) return "image/png";
  if (bytes.length >= 12 && [82, 73, 70, 70].every((n, i) => bytes[i] === n)
    && [87, 69, 66, 80].every((n, i) => bytes[i + 8] === n)) return "image/webp";
  return null;
}
