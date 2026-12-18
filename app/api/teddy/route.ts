import { eq } from "drizzle-orm";
import { getCurrentUser } from "../../../lib/auth";
import { getDb } from "../../../db";
import { profiles, teddyPhotos } from "../../../db/schema";
import { ApiError, apiError, imageContentType, privateJson, readBody, requireSameOrigin } from "../../../lib/server-validation";

export const dynamic = "force-dynamic";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) throw new ApiError(401, "Sign in to see Teddy's photo.");
    const [photo] = await getDb().select().from(teddyPhotos).where(eq(teddyPhotos.userId, user.userId)).limit(1);
    if (!photo) throw new ApiError(404, "Teddy's photo has not been added yet.");
    return new Response(new Uint8Array(photo.bytes).buffer, { headers: {
      "Content-Type": photo.contentType,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Length": String(photo.bytes.length),
    } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const user = await getCurrentUser();
    if (!user) throw new ApiError(401, "Sign in to add Teddy's photo.");
    const contentType = request.headers.get("content-type");
    if (!contentType?.toLowerCase().startsWith("multipart/form-data;")) throw new ApiError(415, "Choose a JPG, PNG, or WebP photo.");
    const db = getDb();
    const [profile] = await db.select({ userId: profiles.userId }).from(profiles).where(eq(profiles.userId, user.userId)).limit(1);
    if (!profile) throw new ApiError(409, "Create your Ultimate Teddy Chess profile before adding Teddy's photo.");
    const body = await readBody(request, MAX_IMAGE_BYTES + 32 * 1024);
    let data: FormData;
    try { data = await new Response(body, { headers: { "content-type": contentType } }).formData(); }
    catch { throw new ApiError(400, "The photo could not be read. Please choose it again."); }
    const photo = data.get("photo");
    if (!(photo instanceof File) || photo.size === 0) throw new ApiError(400, "Choose a photo of Teddy.");
    if (photo.size > MAX_IMAGE_BYTES) throw new ApiError(413, "Choose a photo smaller than 5 MB.");
    const bytes = new Uint8Array(await photo.arrayBuffer());
    const detectedType = imageContentType(bytes);
    if (!detectedType || detectedType !== photo.type.toLowerCase()) throw new ApiError(415, "Choose a JPG, PNG, or WebP photo.");
    const key = "postgres-portrait";
    const version = crypto.randomUUID();
    const now = Date.now();
    await db.transaction(async transaction => {
      await transaction.insert(teddyPhotos).values({ userId: user.userId, bytes: Buffer.from(bytes), contentType: detectedType, version, updatedAt: now })
        .onConflictDoUpdate({ target: teddyPhotos.userId, set: { bytes: Buffer.from(bytes), contentType: detectedType, version, updatedAt: now } });
      await transaction.update(profiles).set({ teddyKey: key, teddyVersion: version, updatedAt: now }).where(eq(profiles.userId, user.userId));
    });
    return privateJson({ photoUrl: `/api/teddy?v=${version}` });
  } catch (error) { return apiError(error); }
}
