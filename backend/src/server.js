import express from "express";
import helmet from "helmet";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { checkDatabase, closeDatabase, initializeSchema, upsertYandexUser, getUserState, saveUserState } from "./database.js";

const app = express();
const port = Number(process.env.PORT || 8080);
const frontendUrl = process.env.FRONTEND_URL || "https://hacksore-erik.github.io/Keshbek/";
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const YANDEX_AUTHORIZE_URL = "https://oauth.yandex.ru/authorize";
const YANDEX_TOKEN_URL = "https://oauth.yandex.ru/token";
const YANDEX_INFO_URL = "https://login.yandex.ru/info?format=json";
const YANDEX_REDIRECT_URI = "https://bbagobeclastjo861ctv.containers.yandexcloud.net/auth/yandex/callback";
const COOKIE_NAME = "cashbackus_session";
const OAUTH_COOKIE_NAME = "cashbackus_oauth";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "256kb" }));

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

function getCookie(req, name) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return decodeURIComponent(value.join("="));
  }
  return null;
}

function sign(value) {
  const secret = process.env.YANDEX_CLIENT_SECRET;
  if (!secret || secret.length < 16) throw new Error("YANDEX_CLIENT_SECRET is not configured");
  const signingKey = createHmac("sha256", secret).update("cashbackus-session-signing-v1").digest();
  return createHmac("sha256", signingKey).update(value).digest("base64url");
}

function makeSignedValue(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return encoded + "." + sign(encoded);
}

function readSignedValue(value) {
  if (!value || typeof value !== "string") return null;
  const [encoded, signature] = value.split(".");
  if (!encoded || !signature) return null;
  const expected = Buffer.from(sign(encoded));
  const supplied = Buffer.from(signature);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function setCookie(res, name, value, maxAge) {
  res.append("Set-Cookie", `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${maxAge}`);
}

function clearCookie(res, name) {
  res.append("Set-Cookie", `${name}=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0`);
}

function requiredYandexConfig() {
  const { YANDEX_CLIENT_ID, YANDEX_CLIENT_SECRET } = process.env;
  if (!YANDEX_CLIENT_ID || !YANDEX_CLIENT_SECRET || YANDEX_CLIENT_SECRET.length < 16) {
    throw new Error("Yandex OAuth environment variables are not configured");
  }
  return { clientId: YANDEX_CLIENT_ID, clientSecret: YANDEX_CLIENT_SECRET };
}

app.get("/health", (_req, res) => {
  res.status(200).json({ ok: true, service: "cashbackus-api" });
});

app.get("/ready", async (_req, res) => {
  try {
    const connected = await checkDatabase();
    if (!connected) return res.status(503).json({ ok: false, database: "unavailable" });
    res.status(200).json({ ok: true, database: "connected" });
  } catch (error) {
    console.error("Readiness check failed:", error.message);
    res.status(503).json({ ok: false, database: "unavailable" });
  }
});

// One-time schema setup. Disabled when BOOTSTRAP_TOKEN is absent.
app.post("/internal/initialize", async (req, res) => {
  const expected = process.env.BOOTSTRAP_TOKEN;
  const supplied = req.get("x-bootstrap-token");
  if (!expected || !supplied || supplied !== expected) return res.sendStatus(404);
  try {
    await initializeSchema();
    res.status(200).json({ ok: true, schema: "initialized" });
  } catch (error) {
    console.error("Schema initialization failed:", error.message);
    res.status(500).json({ ok: false, error: "schema_initialization_failed" });
  }
});

app.get("/auth/yandex/start", (_req, res) => {
  try {
    const { clientId } = requiredYandexConfig();
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const oauthState = makeSignedValue({
      state,
      verifier,
      exp: Math.floor(Date.now() / 1000) + 10 * 60,
    });
    setCookie(res, OAUTH_COOKIE_NAME, oauthState, 600);

    const url = new URL(YANDEX_AUTHORIZE_URL);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", YANDEX_REDIRECT_URI);
    url.searchParams.set("scope", "login:info login:email");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    res.redirect(302, url.toString());
  } catch (error) {
    console.error("Yandex OAuth start failed:", error.message);
    res.status(503).json({ error: "oauth_not_configured" });
  }
});

app.get("/auth/yandex/callback", async (req, res) => {
  const saved = readSignedValue(getCookie(req, OAUTH_COOKIE_NAME));
  clearCookie(res, OAUTH_COOKIE_NAME);

  if (req.query.error) return res.redirect(302, frontendUrl + "?auth=denied");
  if (!saved || typeof req.query.state !== "string" || req.query.state !== saved.state || typeof req.query.code !== "string") {
    return res.status(400).send("Не удалось подтвердить запрос авторизации. Попробуйте войти ещё раз.");
  }

  try {
    const { clientId, clientSecret } = requiredYandexConfig();
    const tokenResponse = await fetch(YANDEX_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: req.query.code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: YANDEX_REDIRECT_URI,
        code_verifier: saved.verifier,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok || !tokenData.access_token) {
      console.error("Yandex token exchange rejected:", tokenData.error || tokenResponse.status);
      return res.redirect(302, frontendUrl + "?auth=failed");
    }

    const profileResponse = await fetch(YANDEX_INFO_URL, {
      headers: { Authorization: `OAuth ${tokenData.access_token}` },
      signal: AbortSignal.timeout(10000),
    });
    const profile = await profileResponse.json();
    if (!profileResponse.ok || !profile.id) {
      console.error("Yandex profile request failed:", profileResponse.status);
      return res.redirect(302, frontendUrl + "?auth=failed");
    }

    const user = {
      userId: `yandex:${String(profile.id)}`,
      providerSubject: String(profile.id),
      displayName: profile.display_name || profile.real_name || profile.login || "Пользователь",
      email: profile.default_email || (Array.isArray(profile.emails) ? profile.emails[0] : null) || null,
    };
    await upsertYandexUser(user);

    const session = makeSignedValue({
      sub: user.userId,
      name: user.displayName,
      email: user.email,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    });
    setCookie(res, COOKIE_NAME, session, SESSION_TTL_SECONDS);
    res.redirect(302, frontendUrl + "#session=" + encodeURIComponent(session));
  } catch (error) {
    console.error("Yandex OAuth callback failed:", error.message);
    res.redirect(302, frontendUrl + "?auth=failed");
  }
});

function getRequestSession(req) {
  const authorization = req.headers.authorization || "";
  const bearer = authorization.startsWith("Bearer ") ? authorization.slice(7) : null;
  return readSignedValue(bearer || getCookie(req, COOKIE_NAME));
}

app.get("/auth/me", (req, res) => {
  try {
    const session = getRequestSession(req);
    if (!session?.sub) return res.status(401).json({ authenticated: false });
    res.json({
      authenticated: true,
      user: { id: session.sub, name: session.name, email: session.email },
    });
  } catch (error) {
    console.error("Session check failed:", error.message);
    res.status(401).json({ authenticated: false });
  }
});

app.post("/auth/logout", (_req, res) => {
  clearCookie(res, COOKIE_NAME);
  res.status(200).json({ ok: true });
});

function requireSession(req, res, next) {
  try {
    const session = getRequestSession(req);
    if (!session?.sub) return res.status(401).json({ error: "unauthorized" });
    req.userId = session.sub;
    next();
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
}

app.get("/api/state", requireSession, async (req, res) => {
  try {
    const state = await getUserState(req.userId);
    res.json({ ok: true, state });
  } catch (error) {
    console.error("User state load failed:", error.message);
    res.status(500).json({ error: "state_load_failed" });
  }
});

app.put("/api/state", requireSession, async (req, res) => {
  try {
    const state = req.body;
    if (!state || typeof state !== "object" || Array.isArray(state)) {
      return res.status(400).json({ error: "invalid_state" });
    }
    await saveUserState(req.userId, state);
    const persisted = await getUserState(req.userId);
    if (!persisted || JSON.stringify(persisted) !== JSON.stringify(state)) {
      console.error("User state verification failed:", req.userId);
      return res.status(500).json({ error: "state_verification_failed" });
    }
    res.json({ ok: true, saved: true, verified: true });
  } catch (error) {
    console.error("User state save failed:", {
      userId: req.userId,
      message: error.message,
      code: error.code,
      stack: error.stack
    });
    res.status(500).json({ error: "state_save_failed" });
  }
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
