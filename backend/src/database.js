import { Driver } from "@ydbjs/core";
import { query } from "@ydbjs/query";
import { ServiceAccountCredentialsProvider } from "@ydbjs/auth-yandex-cloud";

let driver;
let sql;
let connecting;
let schemaReady;
let schemaInitializing;

export async function getDatabase() {
  if (sql) return sql;
  if (connecting) return connecting;

  connecting = (async () => {
    const connectionString = process.env.YDB_CONNECTION_STRING;
    if (!connectionString) throw new Error("YDB_CONNECTION_STRING is not configured");

    const rawKey = process.env.YDB_SERVICE_ACCOUNT_KEY_JSON;
    const keyFile = process.env.YDB_SERVICE_ACCOUNT_KEY_FILE_CREDENTIALS;
    let credentialsProvider;
    if (rawKey) {
      let key;
      try { key = JSON.parse(rawKey); }
      catch { throw new Error("YDB_SERVICE_ACCOUNT_KEY_JSON must contain valid service-account key JSON"); }
      credentialsProvider = new ServiceAccountCredentialsProvider(key);
    } else if (keyFile) {
      credentialsProvider = ServiceAccountCredentialsProvider.fromFile(keyFile);
    } else {
      throw new Error("YDB auth is not configured for Serverless Containers. Set YDB_SERVICE_ACCOUNT_KEY_JSON or YDB_SERVICE_ACCOUNT_KEY_FILE_CREDENTIALS.");
    }
    const nextDriver = new Driver(connectionString, { credentialsProvider });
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
  await initializeSchema();
  const client = await getDatabase();
  const result = await client`SELECT 1 AS ok`;
  const value = result?.[0]?.[0]?.ok;
  return value === 1 || value === 1n || value === "1";
}

export async function initializeSchema() {
  if (schemaReady) return;
  if (schemaInitializing) return schemaInitializing;

  schemaInitializing = (async () => {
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
    // Store serialized app state as Utf8 JSON. This avoids JsonDocument
    // parameter inference issues in the serverless YDB query path.
    await client`CREATE TABLE IF NOT EXISTS user_settings_v2 (
      user_id Utf8 NOT NULL,
      settings_json Utf8 NOT NULL,
      updated_at Timestamp NOT NULL,
      PRIMARY KEY (user_id)
    )`;
    schemaReady = true;
  })();

  try {
    await schemaInitializing;
  } finally {
    schemaInitializing = undefined;
  }
}

export async function upsertYandexUser(user) {
  await initializeSchema();
  const client = await getDatabase();
  await client`UPSERT INTO users (
    user_id, auth_provider, provider_subject, display_name, email, created_at, updated_at
  ) VALUES (
    ${user.userId}, "yandex", ${user.providerSubject}, ${user.displayName},
    ${user.email}, CurrentUtcTimestamp(), CurrentUtcTimestamp()
  )`;
}

export async function getUserState(userId) {
  await initializeSchema();
  const client = await getDatabase();
  const result = await client`SELECT settings_json FROM user_settings_v2 WHERE user_id = ${userId}`;
  const row = result?.[0]?.[0];
  if (!row?.settings_json) return null;
  return typeof row.settings_json === "string"
    ? JSON.parse(row.settings_json)
    : row.settings_json;
}

export async function saveUserState(userId, state) {
  await initializeSchema();
  const client = await getDatabase();
  const payload = JSON.stringify(state);
  await client`UPSERT INTO user_settings_v2 (user_id, settings_json, updated_at)
    VALUES (${userId}, ${payload}, CurrentUtcTimestamp())`;
}

export async function closeDatabase() {
  const current = driver;
  driver = undefined;
  sql = undefined;
  connecting = undefined;
  schemaReady = undefined;
  schemaInitializing = undefined;
  if (current) await current.close();
}
