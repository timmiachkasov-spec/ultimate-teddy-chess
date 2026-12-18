import { and, eq, ne } from "drizzle-orm";
import { getCurrentUser } from "../../../lib/auth";
import { getDb } from "../../../db";
import { profiles } from "../../../db/schema";
import { ApiError, apiError, privateJson, publicProfile, readJson, requireSameOrigin, validUsername } from "../../../lib/server-validation";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const user = await getCurrentUser();
    if (!user) throw new ApiError(401, "Sign in to create your Ultimate Teddy Chess account.");
    const body = await readJson(request);
    const username = validUsername(body.username);
    const usernameKey = username.toLowerCase();
    const db = getDb();
    const [taken] = await db.select({ userId: profiles.userId }).from(profiles)
      .where(and(eq(profiles.usernameKey, usernameKey), ne(profiles.userId, user.userId))).limit(1);
    if (taken) throw new ApiError(409, "That username is already taken. Try another one.");
    const now = Date.now();
    let profile;
    try {
      [profile] = await db.insert(profiles).values({ userId: user.userId, username, usernameKey, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: profiles.userId, set: { username, usernameKey, updatedAt: now } }).returning();
    } catch (error) {
      const cause = error && typeof error === "object" && "cause" in error ? error.cause : error;
      if (cause && typeof cause === "object" && "code" in cause && cause.code === "23505") {
        throw new ApiError(409, "That username is already taken. Try another one.");
      }
      throw error;
    }
    return privateJson({ profile: publicProfile(profile) });
  } catch (error) { return apiError(error); }
}
