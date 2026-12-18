// Isolated integration checks for the built Worker. Never contacts a hosted Site.
// Test identity headers model what Sites injects; application auth stays unchanged.
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { Miniflare } from "miniflare";
import { Chess } from "chess.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const state = await mkdtemp(path.join(tmpdir(), "knightline-api-check-"));
const origin = "https://knightline.test";
const server = path.join(root, "dist/server");
const moduleFiles = (await readdir(server, { recursive: true })).filter((name) => /\.m?js$/.test(name));
moduleFiles.sort((a, b) => a === "index.js" ? -1 : b === "index.js" ? 1 : a.localeCompare(b));
const mf = new Miniflare({
  modulesRoot: server,
  modules: moduleFiles.map((name) => ({ type: "ESModule", path: path.join(server, name) })),
  compatibilityDate: "2026-05-15",
  compatibilityFlags: ["nodejs_compat"],
  d1Databases: { DB: "isolated-knightline-d1" },
  r2Buckets: { BUCKET: "isolated-knightline-photos" },
  d1Persist: path.join(state, "d1"),
  r2Persist: path.join(state, "r2"),
  cf: false,
});

async function call(route, { user, body, method = "GET", extraHeaders = {} } = {}) {
  const headers = { origin, ...extraHeaders };
  if (user) {
    headers["oai-authenticated-user-id"] = `test-only-${user}`;
    headers["oai-authenticated-user-email"] = `${user}@knightline.test`;
  }
  let encodedBody = body;
  if (body && !(body instanceof FormData)) {
    headers["content-type"] = "application/json";
    encodedBody = JSON.stringify(body);
  }
  if (body instanceof FormData) {
    // Node's native FormData and Miniflare's undici version use different classes.
    // Serialize the browser-shaped multipart bytes before crossing that boundary.
    const encoded = new Request(origin + route, { method, headers, body });
    headers["content-type"] = encoded.headers.get("content-type");
    encodedBody = await encoded.arrayBuffer();
  }
  return mf.dispatchFetch(origin + route, { method, headers, body: encodedBody });
}

async function json(response, status) {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

try {
  const db = await mf.getD1Database("DB");
  const migrations = (await readdir(path.join(root, "drizzle"))).filter((name) => name.endsWith(".sql")).sort();
  for (const migration of migrations) {
    const sql = await readFile(path.join(root, "drizzle", migration), "utf8");
    const statements = sql.split("--> statement-breakpoint").map((part) => part.trim()).filter(Boolean);
    await db.batch(statements.map((statement) => db.prepare(statement)));
  }

  const anonymous = await json(await call("/api/me"), 200);
  assert.equal(anonymous.authenticated, false);
  await json(await call("/api/profile", { method: "POST", body: { username: "Nobody" } }), 401);
  await json(await call("/api/profile", { method: "POST", user: "alpha", body: { username: "TeddyFan" }, extraHeaders: { origin: "https://wrong.test" } }), 403);

  const created = await json(await call("/api/profile", { method: "POST", user: "alpha", body: { username: "TeddyFan" } }), 200);
  assert.equal(created.profile.username, "TeddyFan");
  await json(await call("/api/profile", { method: "POST", user: "beta", body: { username: "teddyfan" } }), 409);
  await json(await call("/api/profile", { method: "POST", user: "beta", body: { username: "OtherFan" } }), 200);
  const alpha = await json(await call("/api/me", { user: "alpha" }), 200);
  assert.equal(alpha.profile.username, "TeddyFan");
  assert.equal(alpha.profile.teddyPhotoUrl, null);
  assert.equal(alpha.stats.played, 0);

  const mate = new Chess();
  for (const move of ["f3", "e5", "g4", "Qh4#"]) mate.move(move);
  const gameId = randomUUID();
  const payload = { id: gameId, elo: 1200, color: "b", result: "win", pgn: mate.pgn(), moves: 999 };
  const saved = await json(await call("/api/games", { method: "POST", user: "alpha", body: payload }), 201);
  assert.equal(saved.game.moves, 4);
  assert.equal(saved.duplicate, false);
  assert.match(saved.game.pgn, /0-1$/);
  const duplicate = await json(await call("/api/games", { method: "POST", user: "alpha", body: payload }), 200);
  assert.equal(duplicate.duplicate, true);

  const opening = new Chess(); opening.move("e4");
  await json(await call("/api/games", { method: "POST", user: "alpha", body: { ...payload, id: randomUUID(), pgn: opening.pgn() } }), 400);
  const resigned = await json(await call("/api/games", { method: "POST", user: "beta", body: { ...payload, pgn: opening.pgn(), color: "w", result: "loss", resignation: true } }), 201);
  assert.equal(resigned.game.moves, 1);
  assert.match(resigned.game.pgn, /Termination "resignation"/);
  const alphaGames = await json(await call("/api/me", { user: "alpha" }), 200);
  const betaGames = await json(await call("/api/me", { user: "beta" }), 200);
  assert.deepEqual(alphaGames.stats, { played: 1, wins: 1, losses: 0, draws: 0 });
  assert.deepEqual(betaGames.stats, { played: 1, wins: 0, losses: 1, draws: 0 });
  assert.equal(alphaGames.games[0].moves, 4);
  assert.equal(betaGames.games[0].moves, 1);
  assert.equal(alphaGames.games[0].id, betaGames.games[0].id); // Same client ID remains isolated by owner.

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6LwAAAABJRU5ErkJggg==", "base64");
  const upload = new FormData();
  upload.set("photo", new File([png], "teddy-test.png", { type: "image/png" }));
  const uploaded = await json(await call("/api/teddy", { method: "POST", user: "alpha", body: upload }), 200);
  assert.match(uploaded.photoUrl, /^\/api\/teddy\?v=/);
  const photo = await call(uploaded.photoUrl, { user: "alpha" });
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), png);
  await json(await call(uploaded.photoUrl, { user: "beta" }), 404);
  await json(await call(uploaded.photoUrl), 401);
  const afterPhoto = await json(await call("/api/me", { user: "alpha" }), 200);
  assert.equal(afterPhoto.profile.teddyPhotoUrl, uploaded.photoUrl);

  console.log("PASS: production Worker account creation, case-insensitive uniqueness, owner isolation, finished/resigned games, idempotency, protected R2 photo upload/retrieval, and CSRF/auth rejection.");
} finally {
  await mf.dispose();
  await rm(state, { recursive: true, force: true });
}
