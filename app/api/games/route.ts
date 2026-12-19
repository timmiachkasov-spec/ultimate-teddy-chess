import { Chess } from "chess.js";
import { and, eq } from "drizzle-orm";
import { getCurrentUser } from "../../../lib/auth";
import { getDb } from "../../../db";
import { games, profiles } from "../../../db/schema";
import {validatePracticeArchive} from "../../../lib/variant-archive";
import { DEFAULT_GAME_MODE, isGameMode } from "../../../lib/game-modes";
import { ApiError, apiError, privateJson, readJson, requireSameOrigin } from "../../../lib/server-validation";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const user = await getCurrentUser();
    if (!user) throw new ApiError(401, "Sign in to save this game.");
    const body = await readJson(request, 512 * 1024);
    const { id, elo, color, result, pgn } = body;
    if(body.expectedUsername!==undefined&&body.expectedUsername!==user.username)throw new ApiError(403,"This match belongs to a different account.");
    const mode = body.mode ?? DEFAULT_GAME_MODE;
    if (!isGameMode(mode)) throw new ApiError(400, "Choose a supported game mode.");
    if ((body.opponentType !== undefined && body.opponentType !== "teddy") || body.roomId !== undefined) {
      throw new ApiError(400, "Online games are saved automatically by their room.");
    }
    if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw new ApiError(400, "Invalid game ID.");
    if (typeof elo !== "number" || !Number.isInteger(elo) || elo < 200 || elo > 2400) throw new ApiError(400, "Choose a Teddy strength from 200 to 2400.");
    if (color !== "w" && color !== "b") throw new ApiError(400, "Invalid player color.");
    if (result !== "win" && result !== "loss" && result !== "draw") throw new ApiError(400, "Invalid game result.");
    if (typeof pgn !== "string" || pgn.length === 0 || pgn.length > (mode==='teddychess'?64:480) * 1024) throw new ApiError(400, "Invalid game moves.");
    if (body.resignation !== undefined && typeof body.resignation !== "boolean") throw new ApiError(400, "Invalid resignation value.");
    const resignation = body.resignation === true;
    let canonicalPgn:string,moves:number;
    if(mode!=='teddychess'){
      try{const archive=validatePracticeArchive(pgn,mode,color,result,resignation);canonicalPgn=archive.pgn;moves=archive.moves;}catch(e){throw new ApiError(400,e instanceof Error?e.message:"Invalid variant game.");}
    }else{
    const game = new Chess();
    try { game.loadPgn(pgn, { strict: true }); }
    catch { throw new ApiError(400, "The saved game contains an invalid move."); }
    const headers = game.getHeaders();
    if (headers.FEN || headers.SetUp === "1") throw new ApiError(400, "Only games played from the normal starting position can be saved.");
    moves = game.history().length;
    if (moves === 0) throw new ApiError(400, "Play a move before saving this game.");
    if (moves > 2000) throw new ApiError(400, "This game is too long to save.");
    let verifiedResult: "win" | "loss" | "draw";
    if (game.isCheckmate()) verifiedResult = game.turn() === color ? "loss" : "win";
    else if (game.isDraw()) verifiedResult = "draw";
    else if (resignation && result === "loss") verifiedResult = "loss";
    else throw new ApiError(400, "Only a finished game or a resignation can be saved.");
    if (result !== verifiedResult) throw new ApiError(400, "The result does not match the game.");
    const whiteWon = (result === "win" && color === "w") || (result === "loss" && color === "b");
    game.setHeader("Result", result === "draw" ? "1/2-1/2" : whiteWon ? "1-0" : "0-1");
    if (resignation && !game.isGameOver()) game.setHeader("Termination", "resignation");
    canonicalPgn=game.pgn();
    }
    const db = getDb();
    const [profile] = await db.select({ userId: profiles.userId }).from(profiles).where(eq(profiles.userId, user.userId)).limit(1);
    if (!profile) throw new ApiError(409, "Create your Ultimate Teddy Chess profile before saving games.");
    const now = Date.now();
    // The primary key includes the authenticated user: a client never controls record ownership.
    const inserted = await db.insert(games).values({ id, userId: user.userId, elo, color, result, pgn: canonicalPgn, moves, resignation,
      opponentType: "teddy", opponentName: "Teddy", mode, roomId: null, createdAt: now })
      .onConflictDoNothing().returning({ id: games.id });
    const [saved] = await db.select({ id: games.id, elo: games.elo, color: games.color, result: games.result, pgn: games.pgn, moves: games.moves,
      opponentType: games.opponentType, opponentName: games.opponentName, mode: games.mode, roomId: games.roomId, createdAt: games.createdAt })
      .from(games).where(and(eq(games.userId, user.userId), eq(games.id, id))).limit(1);
    if (!saved) throw new ApiError(500, "The game could not be saved. Please try again.");
    return privateJson({ game: { ...saved, createdAt: new Date(saved.createdAt).toISOString() }, duplicate: inserted.length === 0 }, inserted.length ? 201 : 200);
  } catch (error) { return apiError(error); }
}
