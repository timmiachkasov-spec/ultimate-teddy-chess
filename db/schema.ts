import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, date, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex } from "drizzle-orm/pg-core";
import type { RoomGameState } from "../lib/online-rules";

const epochMillis = (name: string) => bigint(name, { mode: "number" });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  passwordHash: text("password_hash").notNull(),
  recoveryHash: text("recovery_hash").notNull(),
  createdAt: epochMillis("created_at").notNull(),
});

export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: epochMillis("expires_at").notNull(),
  createdAt: epochMillis("created_at").notNull(),
}, table => [index("sessions_user").on(table.userId), index("sessions_expiry").on(table.expiresAt)]);

export const authRateLimits = pgTable("auth_rate_limits", {
  bucketKey: text("bucket_key").primaryKey(),
  windowStart: epochMillis("window_start").notNull(),
  attempts: integer("attempts").notNull(),
}, table => [
  check("auth_rate_limits_attempts_nonnegative", sql`${table.attempts} >= 0`),
  index("auth_rate_limits_window_start").on(table.windowStart),
]);

export const profiles = pgTable("profiles", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  username: text("username").notNull(),
  usernameKey: text("username_key").notNull(),
  createdAt: epochMillis("created_at").notNull(),
  updatedAt: epochMillis("updated_at").notNull(),
  teddyKey: text("teddy_key"),
  teddyVersion: text("teddy_version"),
}, (table) => [
  uniqueIndex("profiles_username_unique").on(table.usernameKey),
  check("profiles_username_format", sql`${table.username} ~ '^[A-Za-z0-9_]{3,20}$'`),
  check("profiles_username_normalized", sql`${table.usernameKey} = lower(${table.username})`),
]);

export const teddyPhotos = pgTable("teddy_photos", {
  userId: text("user_id").primaryKey().references(() => profiles.userId, { onDelete: "cascade" }),
  bytes: bytea("bytes").notNull(),
  contentType: text("content_type").notNull(),
  version: text("version").notNull(),
  updatedAt: epochMillis("updated_at").notNull(),
}, table => [
  check("teddy_photos_size", sql`octet_length(${table.bytes}) BETWEEN 1 AND 5242880`),
  check("teddy_photos_type", sql`${table.contentType} IN ('image/jpeg', 'image/png', 'image/webp')`),
]);

export const onlineRooms = pgTable("online_rooms", {
  id: text("id").primaryKey(),
  code: text("code").notNull(),
  mode: text("mode", { enum: ["teddychess", "teddy960", "secret", "trapdoor", "xiangqi", "chaotic"] }).notNull().default("teddychess"),
  hostUserId: text("host_user_id").notNull().references(() => profiles.userId, { onDelete: "cascade" }),
  guestUserId: text("guest_user_id").references(() => profiles.userId, { onDelete: "cascade" }),
  hostName: text("host_name").notNull(),
  guestName: text("guest_name"),
  hostColor: text("host_color", { enum: ["w", "b"] }).notNull(),
  status: text("status", { enum: ["waiting", "playing", "finished", "cancelled"] }).notNull(),
  stateJson: jsonb("state_json").$type<RoomGameState>().notNull(),
  revision: integer("revision").notNull().default(0),
  createdAt: epochMillis("created_at").notNull(),
  updatedAt: epochMillis("updated_at").notNull(),
  expiresAt: epochMillis("expires_at").notNull(),
}, (table) => [
  uniqueIndex("online_rooms_code_unique").on(table.code),
  index("online_rooms_host_updated").on(table.hostUserId, table.updatedAt),
  index("online_rooms_guest_updated").on(table.guestUserId, table.updatedAt),
  index("online_rooms_host_waiting").on(table.hostUserId, table.status, table.expiresAt),
  check("online_rooms_different_players", sql`${table.guestUserId} IS NULL OR ${table.hostUserId} <> ${table.guestUserId}`),
  check("online_rooms_state_status", sql`${table.stateJson}->>'status' = ${table.status}`),
  check("online_rooms_revision_nonnegative", sql`${table.revision} >= 0`),
]);

// Persist accepted IDs beyond the bounded recent-request cache in the game state.
export const onlineRoomRequests = pgTable("online_room_requests", {
  roomId: text("room_id").notNull().references(() => onlineRooms.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => profiles.userId, { onDelete: "cascade" }),
  requestId: text("request_id").notNull(),
  payload: text("payload").notNull(),
  baseRevision: integer("base_revision").notNull(),
  appliedRevision: integer("applied_revision").notNull(),
  createdAt: epochMillis("created_at").notNull(),
}, (table) => [primaryKey({ columns: [table.roomId, table.userId, table.requestId] })]);

export const games = pgTable("games", {
  id: text("id").notNull(),
  userId: text("user_id").notNull().references(() => profiles.userId, { onDelete: "cascade" }),
  elo: integer("elo").notNull(),
  color: text("color", { enum: ["w", "b"] }).notNull(),
  result: text("result", { enum: ["win", "loss", "draw"] }).notNull(),
  pgn: text("pgn").notNull(),
  moves: integer("moves").notNull(),
  resignation: boolean("resignation").notNull().default(false),
  opponentType: text("opponent_type", { enum: ["teddy", "online"] }).notNull().default("teddy"),
  opponentName: text("opponent_name"),
  mode: text("mode", { enum: ["teddychess", "teddy960", "secret", "trapdoor", "xiangqi", "chaotic"] }).notNull().default("teddychess"),
  roomId: text("room_id").references(() => onlineRooms.id, { onDelete: "set null" }),
  createdAt: epochMillis("created_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
  index("games_user_created").on(table.userId, table.createdAt),
  uniqueIndex("games_user_room_unique").on(table.userId, table.roomId),
]);

export const dailyRewards = pgTable("daily_rewards", {
  userId: text("user_id").primaryKey().references(() => profiles.userId, { onDelete: "cascade" }),
  xp: integer("xp").notNull(),
  streak: integer("streak").notNull(),
  lastDay: date("last_day").notNull(),
});
