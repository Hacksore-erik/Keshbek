import { Driver } from "@ydbjs/core";
import { query } from "@ydbjs/query";
import { MetadataCredentialsProvider } from "@ydbjs/auth/metadata";

let driver;
let sql;
let connecting;

export async function getDatabase() {
  if (sql) return sql;
  if (connecting) return connecting;

  connecting = (async () => {
    const connectionString = process.env.YDB_CONNECTION_STRING;
    if (!connectionString) throw new Error("YDB_CONNECTION_STRING is not configured");

    const nextDriver = new Driver(connectionString, {
      credentialsProvider: new MetadataCredentialsProvider(),
    });
    try {
      await nextDriver.ready();
      driver = nextDriver;
      sql = query(nextDriver);
      return sql;
    } catch (error) {
      await nextDriver.close().catch(() => {});
      throw error;
    } finally {
      connecting = undefined;
    }
  })();

  return connecting;
}

export async function checkDatabase() {
  const client = await getDatabase();
  const result = await client`SELECT 1 AS ok`;
  const value = result?.[0]?.[0]?.ok;
  return value === 1 || value === 1n || value === "1";
}

export async function initializeSchema() {
  const client = await getDatabase();
  await client`CREATE TABLE IF NOT EXISTS users (
    user_id Utf8 NOT NULL,
    auth_provider Utf8 NOT NULL,
    provider_subject Utf8 NOT NULL,
    display_name Utf8,
    email Utf8,
    created_at Timestamp NOT NULL,
    updated_at Timestamp NOT NULL,
    PRIMARY KEY (user_id)
  )`;
  await client`CREATE TABLE IF NOT EXISTS user_settings (
    user_id Utf8 NOT NULL,
    settings_json JsonDocument NOT NULL,
    updated_at Timestamp NOT NULL,
    PRIMARY KEY (user_id)
  )`;
}

export async function upsertYandexUser(user) {
  const client = await getDatabase();
  await client`UPSERT INTO users (
    user_id, auth_provider, provider_subject, display_name, email, created_at, updated_at
  ) VALUES (
    ${user.userId}, "yandex", ${user.providerSubject}, ${user.displayName},
    ${user.email}, CurrentUtcTimestamp(), CurrentUtcTimestamp()
  )`;
}

export async function getUserState(userId) {
  const client = await getDatabase();
  const result = await client`SELECT settings_json FROM user_settings WHERE user_id = ${userId}`;
  const row = result?.[0]?.[0];
  if (!row?.settings_json) return null;
  const value = row.settings_json;
  if (typeof value === "string") return JSON.parse(value);
  return value;
}

export async function saveUserState(userId, state) {
  const client = await getDatabase();
  const payload = JSON.stringify(state);
  await client`UPSERT INTO user_settings (user_id, settings_json, updated_at)
    VALUES (${userId}, CAST(${payload} AS JsonDocument), CurrentUtcTimestamp())`;
}

export async function closeDatabase() {
  const current = driver;
  driver = undefined;
  sql = undefined;
  connecting = undefined;
  if (current) await current.close();
}
