import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Driver } from "@ydbjs/core";
import { query } from "@ydbjs/query";
import { MetadataCredentialsProvider } from "@ydbjs/auth/metadata";

let driver;
let sql;

export async function getDatabase() {
  if (sql) return sql;

  const connectionString = process.env.YDB_CONNECTION_STRING;
  if (!connectionString) {
    throw new Error("YDB_CONNECTION_STRING is not configured");
  }

  driver = new Driver(connectionString, {
    credentialsProvider: new MetadataCredentialsProvider(),
  });

  await driver.ready();
  sql = query(driver);
  return sql;
}

export async function initializeSchema() {
  const client = await getDatabase();
  const migrationPath = fileURLToPath(new URL("../migrations/001_initial.sql", import.meta.url));
  const migration = await readFile(migrationPath, "utf8");

  // YDB executes DDL statements individually; split only on statement terminators.
  const statements = migration
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);

  for (const statement of statements) {
    // Recreate a standards-compliant template strings array for trusted migration SQL.
    const template = [statement];
    template.raw = [statement];
    await client(template);
  }
}

export async function checkDatabase() {
  const client = await getDatabase();
  const result = await client`SELECT 1 AS ok`;
  const value = result?.[0]?.[0]?.ok;
  return value === 1 || value === 1n || value === "1";
}

export async function closeDatabase() {
  if (driver) {
    await driver.close();
    driver = undefined;
    sql = undefined;
  }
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
