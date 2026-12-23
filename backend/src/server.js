import express from "express";
import helmet from "helmet";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import {
  checkDatabase,
  closeDatabase,
  initializeSchema,
  upsertYandexUser,
  getUserState,
  saveUserState,
} from "./database.js";

const app = express();
const PORT = Number(process.env.PORT || 8080);
const FRONTEND_URL = new URL(
  process.env.FRONTEND_URL || "https://hacksore-erik.github.io/Keshbek/"
);
const API_BASE_URL = process.env.API_BASE_URL || "https://bbagobeclastjo861ctv.containers.yandexcloud.net";
const YANDEX_REDIRECT_URI = process.env.YANDEX_REDIRECT_URI || `${API_BASE_URL}/auth/yandex/callback`;
const YANDEX_AUTHORIZE_URL = "https://oauth.yandex.ru/authorize";
const YANDEX_TOKEN_URL = "https://oauth.yandex.ru/token";
const YANDEX_PROFILE_URL = "https://login.yandex.ru/info?format=json";
const SESSION_COOKIE = "cashbackus_session";
const OAUTH_COOKIE = "cashbackus_oauth";
const SESSION_TTL = 7 * 24 * 60 * 60;
const OAUTH_TTL = 10 * 60;

// Normalize configured values to pure origins. Yandex Cloud variables are
// sometimes entered as full frontend URLs (including /Keshbek/), while the
// browser sends only the origin header.
const configuredOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const allowedOrigins = new Set([FRONTEND_URL.origin]);
for (const value of configuredOrigins) {
  try { allowedOrigins.add(new URL(value).origin); }
  catch { console.warn("[cors] ignored_invalid_allowed_origin"); }
}

app.disable("x-powered-by");
app.set("trust proxy", 1);

// Handle CORS preflight before parsers/security middleware so OPTIONS is
// answered immediately and the requested headers are reflected explicitly.
app.use((req, res, next) => {
  const origin = req.get("origin");
  res.vary("Origin");
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", req.get("access-control-request-headers") || "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", req.get("access-control-request-method") || "GET, POST, PUT, OPTIONS");
    res.setHeader("Access-Control-Max-Age", "600");
    res.vary("Access-Control-Request-Headers");
    res.vary("Access-Control-Request-Method");
  }
  if (req.method === "OPTIONS") {
    if (!origin || !allowedOrigins.has(origin)) {
      console.warn("[cors] preflight_origin_rejected", { origin: origin || "missing" });
      return res.sendStatus(403);
    }
    console.info("[cors] preflight_accepted", {
      origin,
      requestedMethod: req.get("access-control-request-method") || "",
      requestedHeaders: req.get("access-control-request-headers") || ""
    });
    return res.status(204).end();
  }
  next();
});

app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(express.text({ type: "text/plain", limit: "256kb" }));
app.use((req, _res, next) => {
  if (typeof req.body === "string") {
    try { req.body = JSON.parse(req.body); }
    catch { return next(Object.assign(new Error("invalid_json"), { status: 400 })); }
  }
  next();
});
app.use(express.json({ limit: "256kb", strict: true }));

function getCookie(req, name) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      try { return decodeURIComponent(part.slice(index + 1).trim()); }
      catch { return null; }
    }
  }
  return null;
}

function getOAuthConfig() {
  const clientId = process.env.YANDEX_CLIENT_ID;
  const clientSecret = process.env.YANDEX_CLIENT_SECRET;
  if (!clientId || !clientSecret || clientSecret.length < 16) {
    throw new Error("Yandex OAuth credentials are not configured");
  }
  return { clientId, clientSecret };
}

function getSigningSecret() {
  const secret = process.env.SESSION_SECRET || process.env.YANDEX_CLIENT_SECRET;
  if (!secret || secret.length < 16) throw new Error("SESSION_SECRET is not configured");
  return secret;
}

function sign(value) {
  return createHmac("sha256", getSigningSecret())
    .update("cashbackus-session-v2:")
    .update(value)
    .digest("base64url");
}

function encodeSigned(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

function decodeSigned(value) {
  if (typeof value !== "string" || value.length > 8192) return null;
  const parts = value.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  let expected;
  try { expected = Buffer.from(sign(parts[0])); }
  catch { return null; }
  const supplied = Buffer.from(parts[1]);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (!payload || !Number.isInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

function setCookie(res, name, value, maxAge, sameSite = "Lax") {
  res.append("Set-Cookie", `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=${sameSite}; Max-Age=${maxAge}`);
}

function clearCookie(res, name, sameSite = "Lax") {
  setCookie(res, name, "", 0, sameSite);
}

function frontendRedirect(params = {}) {
  const target = new URL(FRONTEND_URL);
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
  return target.toString();
}

function noStore(res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
}

app.get("/", (_req, res) => res.redirect(302, FRONTEND_URL.toString()));

app.get("/health", (_req, res) => {
  noStore(res);
  res.status(200).json({ ok: true, service: "cashbackus-api" });
});

app.get("/ready", async (_req, res) => {
  try {
    const database = await checkDatabase();
    noStore(res);
    res.status(database ? 200 : 503).json({ ok: database, database: database ? "connected" : "unavailable" });
  } catch (error) {
    console.error("Readiness check failed:", error.message);
    noStore(res);
    res.status(503).json({ ok: false, database: "unavailable" });
  }
});

app.get("/auth/yandex/start", (_req, res) => {
  console.info("[oauth] start");
  try {
    const { clientId } = getOAuthConfig();
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const pending = encodeSigned({
      state,
      verifier,
      exp: Math.floor(Date.now() / 1000) + OAUTH_TTL,
    });
    setCookie(res, OAUTH_COOKIE, pending, OAUTH_TTL, "Lax");

    const authorize = new URL(YANDEX_AUTHORIZE_URL);
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("client_id", clientId);
    authorize.searchParams.set("redirect_uri", YANDEX_REDIRECT_URI);
    authorize.searchParams.set("scope", "login:info login:email");
    authorize.searchParams.set("state", state);
    authorize.searchParams.set("code_challenge", challenge);
    authorize.searchParams.set("code_challenge_method", "S256");
    noStore(res);
    console.info("[oauth] redirect_to_yandex");
    res.redirect(302, authorize.toString());
  } catch (error) {
    console.error("[oauth] start_failed", error.message);
    noStore(res);
    res.redirect(302, frontendRedirect({ auth: "failed" }));
  }
});

app.get("/auth/yandex/callback", async (req, res) => {
  noStore(res);
  console.info("[oauth] callback_received", { hasCode: typeof req.query.code === "string", hasState: typeof req.query.state === "string", hasError: Boolean(req.query.error), hasOAuthCookie: Boolean(getCookie(req, OAUTH_COOKIE)) });
  const pending = decodeSigned(getCookie(req, OAUTH_COOKIE));
  clearCookie(res, OAUTH_COOKIE, "Lax");

  if (req.query.error) {
    console.warn("[oauth] yandex_denied", { error: String(req.query.error).slice(0, 80) });
    return res.redirect(302, frontendRedirect({ auth: "denied" }));
  }
  if (
    !pending ||
    typeof req.query.state !== "string" ||
    req.query.state !== pending.state ||
    typeof req.query.code !== "string" ||
    req.query.code.length > 4096
  ) {
    console.warn("[oauth] state_or_cookie_validation_failed", { pendingValid: Boolean(pending), statePresent: typeof req.query.state === "string", codePresent: typeof req.query.code === "string" });
    return res.redirect(302, frontendRedirect({ auth: "failed" }));
  }

  try {
    const { clientId, clientSecret } = getOAuthConfig();
    const tokenResponse = await fetch(YANDEX_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: req.query.code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: YANDEX_REDIRECT_URI,
        code_verifier: pending.verifier,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const token = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || typeof token.access_token !== "string") {
      console.error("[oauth] token_exchange_failed", { status: tokenResponse.status, error: token.error || "missing_access_token" });
      return res.redirect(302, frontendRedirect({ auth: "failed" }));
    }

    const profileResponse = await fetch(YANDEX_PROFILE_URL, {
      headers: { Authorization: `OAuth ${token.access_token}` },
      signal: AbortSignal.timeout(15000),
    });
    const profile = await profileResponse.json().catch(() => ({}));
    if (!profileResponse.ok || !profile.id) {
      console.error("[oauth] profile_fetch_failed", { status: profileResponse.status, hasId: Boolean(profile.id) });
      return res.redirect(302, frontendRedirect({ auth: "failed" }));
    }
    if (profile.client_id && String(profile.client_id) !== String(clientId)) {
      console.error("[oauth] profile_client_id_mismatch");
      return res.redirect(302, frontendRedirect({ auth: "failed" }));
    }

    const user = {
      userId: `yandex:${String(profile.id)}`,
      providerSubject: String(profile.id),
      displayName: String(profile.display_name || profile.real_name || profile.login || "Пользователь").slice(0, 160),
      email: String(profile.default_email || profile.emails?.[0] || "").slice(0, 254) || null,
    };
    console.info("[oauth] profile_received", { hasEmail: Boolean(user.email) });
    await upsertYandexUser(user);
    console.info("[oauth] user_saved");

    const session = encodeSigned({
      sub: user.userId,
      provider: "yandex",
      name: user.displayName,
      email: user.email,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL,
    });
    setCookie(res, SESSION_COOKIE, session, SESSION_TTL, "None");

    const target = new URL(FRONTEND_URL);
    target.hash = new URLSearchParams({ session }).toString();
    console.info("[oauth] session_created_redirecting");
    res.redirect(302, target.toString());
  } catch (error) {
    console.error("[oauth] callback_failed", error.message);
    res.redirect(302, frontendRedirect({ auth: "failed" }));
  }
});

function getSession(req) {
  const authorization = req.get("authorization") || "";
  const bearer = authorization.match(/^Bearer ([A-Za-z0-9._-]{20,8192})$/)?.[1];
  const bodyToken = typeof req.body?.sessionToken === "string" ? req.body.sessionToken : null;
  const session = decodeSigned(bearer || bodyToken || getCookie(req, SESSION_COOKIE));
  if (!session || session.provider !== "yandex" || typeof session.sub !== "string") return null;
  return session;
}

function requireAllowedOrigin(req, res, next) {
  const origin = req.get("origin");
  if (!origin || !allowedOrigins.has(origin)) {
    noStore(res);
    return res.status(403).json({ error: "origin_not_allowed" });
  }
  next();
}

function requireSession(req, res, next) {
  const session = getSession(req);
  if (!session) {
    noStore(res);
    return res.status(401).json({ authenticated: false, error: "unauthorized" });
  }
  req.user = session;
  next();
}

app.post("/auth/session", requireAllowedOrigin, requireSession, (req, res) => {
  noStore(res);
  res.json({
    authenticated: true,
    user: { id: req.user.sub, name: req.user.name || "Пользователь", email: req.user.email || "" },
  });
});

app.post("/auth/logout", requireAllowedOrigin, (_req, res) => {
  noStore(res);
  clearCookie(res, SESSION_COOKIE, "None");
  res.status(200).json({ ok: true });
});

app.post("/api/state/read", requireAllowedOrigin, requireSession, async (req, res) => {
  try {
    const state = await getUserState(req.user.sub);
    noStore(res);
    res.json({ ok: true, state });
  } catch (error) {
    console.error("State read failed:", error.message);
    res.status(500).json({ error: "state_load_failed" });
  }
});

app.post("/api/state", requireAllowedOrigin, requireSession, async (req, res) => {
  const { sessionToken: _sessionToken, ...state } = req.body || {};
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    return res.status(400).json({ error: "invalid_state" });
  }
  if (Buffer.byteLength(JSON.stringify(state), "utf8") > 200 * 1024) {
    return res.status(413).json({ error: "state_too_large" });
  }
  try {
    await saveUserState(req.user.sub, state);
    noStore(res);
    res.json({ ok: true, saved: true });
  } catch (error) {
    console.error("State save failed:", error.message);
    res.status(500).json({ error: "state_save_failed" });
  }
});

app.use((error, _req, res, _next) => {
  console.error("Unhandled API error:", error.message);
  noStore(res);
  res.status(error.status || 500).json({ error: error.status === 413 ? "request_too_large" : "internal_server_error" });
});

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Cashbackus API listening on ${PORT}`);
});

async function shutdown() {
  server.close(async () => {
    await closeDatabase().catch((error) => console.error("Database shutdown failed:", error.message));
    process.exit(0);
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
