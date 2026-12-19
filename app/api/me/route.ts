import { desc, eq, sql } from "drizzle-orm";
import { getCurrentUser } from "../../../lib/auth";
import { getDb } from "../../../db";
import { games, profiles } from "../../../db/schema";
import { apiError, privateJson, publicProfile } from "../../../lib/server-validation";

export const dynamic = "force-dynamic";

export async function GET(request:Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return privateJson({ authenticated: false, profile: null, games: [], stats: { played: 0, wins: 0, losses: 0, draws: 0 } });
    const offset=Number(new URL(request.url).searchParams.get("offset")??0);
    const db = getDb();
    const [profile] = await db.select().from(profiles).where(eq(profiles.userId, user.userId)).limit(1);
    if (!profile) return privateJson({ authenticated: true, profile: null, games: [], stats: { played: 0, wins: 0, losses: 0, draws: 0 } });
    const [recent, totals] = await Promise.all([
      db.select({ id: games.id, elo: games.elo, color: games.color, result: games.result, pgn: games.pgn, moves: games.moves,
        opponentType: games.opponentType, opponentName: games.opponentName, mode: games.mode, roomId: games.roomId, createdAt: games.createdAt })
        .from(games).where(eq(games.userId, user.userId)).orderBy(desc(games.createdAt), desc(games.id)).limit(50).offset(Number.isSafeInteger(offset)&&offset>=0?offset:0),
      db.select({
        played: sql<number>`count(*)::int`,
        wins: sql<number>`coalesce(sum(case when ${games.result} = 'win' then 1 else 0 end), 0)::int`,
        losses: sql<number>`coalesce(sum(case when ${games.result} = 'loss' then 1 else 0 end), 0)::int`,
        draws: sql<number>`coalesce(sum(case when ${games.result} = 'draw' then 1 else 0 end), 0)::int`,
      }).from(games).where(eq(games.userId, user.userId)),
    ]);
    return privateJson({
      authenticated: true,
      profile: publicProfile(profile),
      games: recent.map((game) => ({ ...game, createdAt: new Date(game.createdAt).toISOString() })),
      stats: totals[0] ?? { played: 0, wins: 0, losses: 0, draws: 0 },
    });
  } catch (error) { return apiError(error); }
}
