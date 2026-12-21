import express from "express";
import helmet from "helmet";
import { checkDatabase, closeDatabase, initializeSchema } from "./database.js";

const app = express();
const port = Number(process.env.PORT || 8080);
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "256kb" }));

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Bootstrap-Token");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.get("/health", (_req, res) => {
  res.status(200).json({ ok: true, service: "cashbackus-api" });
});

app.get("/ready", async (_req, res) => {
  try {
    const connected = await checkDatabase();
    if (!connected) {
      return res.status(503).json({ ok: false, database: "unavailable" });
    }
    res.status(200).json({ ok: true, database: "connected" });
  } catch (error) {
    console.error("Readiness check failed:", error.message);
    res.status(503).json({ ok: false, database: "unavailable" });
  }
});

// One-time schema setup. Keep this route disabled unless a private setup token is configured.
app.post("/internal/initialize", async (req, res) => {
  const expected = process.env.BOOTSTRAP_TOKEN;
  const supplied = req.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!expected || !supplied || supplied !== expected) {
    return res.sendStatus(404);
  }

  try {
    await initializeSchema();
    res.status(200).json({ ok: true, schema: "initialized" });
  } catch (error) {
    console.error("Schema initialization failed:", error.message);
    res.status(500).json({ ok: false, error: "schema_initialization_failed" });
  }
});

// Data routes will be enabled only after Yandex ID token verification is implemented.
// Never trust a user ID supplied by the browser without verifying its identity.
app.use("/api", (_req, res) => {
  res.status(501).json({
    error: "authentication_not_configured",
    message: "API доступен после подключения и проверки Яндекс ID.",
  });
});

app.use((error, _req, res, _next) => {
  console.error("Unhandled API error:", error.message);
  res.status(500).json({ error: "internal_server_error" });
});

const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Cashbackus API listening on ${port}`);
});

async function shutdown() {
  server.close(async () => {
    await closeDatabase().catch((error) => console.error("YDB shutdown error:", error.message));
    process.exit(0);
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
