import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

const COOKIE_NAME = "cashbackus_oauth";
const SESSION_SECONDS = 60 * 60 * 24 * 7;

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

function sign(value) {
  return createHmac("sha256", requiredEnv("YANDEX_CLIENT_SECRET"))
    .update(value)
    .digest("base64url");
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

function encodeSigned(value) {
  const body = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${body}.${sign(body)}`;
}

function decodeSigned(value) {
  if (!value || typeof value !== "string") return null;
  const [body, signature, extra] = value.split(".");
  if (!body || !signature || extra) return null;
  if (!safeEqual(sign(body), signature)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function readCookies(header = "") {
  return Object.fromEntries(header.split(";").map(part => {
    const index = part.indexOf("=");
    if (index < 0) return ["", ""];
    return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

function setCookie(res, value, maxAge) {
  res.append("Set-Cookie", `${COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`);
}

function clearCookie(res) {
  setCookie(res, "", 0);
}

export function registerYandexAuth(app, { upsertYandexUser }) {
  const redirectUri = requiredEnv("YANDEX_REDIRECT_URI");
  const clientId = requiredEnv("YANDEX_CLIENT_ID");
  requiredEnv("YANDEX_CLIENT_SECRET");

  app.get("/auth/yandex", (_req, res) => {
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const authCookie = encodeSigned({
      state,
      verifier,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
    setCookie(res, authCookie, 600);

    const url = new URL("https://oauth.yandex.ru/authorize");
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", "login:info login:email");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("force_confirm", "yes");
    res.redirect(302, url.toString());
  });

  app.get("/auth/yandex/callback", async (req, res) => {
    clearCookie(res);
    const cookies = readCookies(req.headers.cookie);
    const pending = decodeSigned(cookies[COOKIE_NAME]);
    if (!pending || pending.expiresAt < Date.now() || !safeEqual(req.query.state || "", pending.state)) {
      return res.status(400).send("Не удалось подтвердить запрос авторизации. Вернитесь в Кэшбекус и попробуйте снова.");
    }
    if (req.query.error) {
      return res.status(401).send("Вход через Яндекс отменён или не выполнен. Вернитесь в Кэшбекус.");
    }
    if (typeof req.query.code !== "string" || req.query.code.length > 4096) {
      return res.status(400).send("Яндекс не вернул код авторизации. Попробуйте войти ещё раз.");
    }

    try {
      const tokenResponse = await fetch("https://oauth.yandex.ru/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: req.query.code,
          client_id: clientId,
          client_secret: requiredEnv("YANDEX_CLIENT_SECRET"),
          redirect_uri: redirectUri,
          code_verifier: pending.verifier,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!tokenResponse.ok) {
        console.error("Yandex token exchange failed:", tokenResponse.status);
        return res.status(502).send("Яндекс не подтвердил вход. Попробуйте ещё раз.");
      }
      const token = await tokenResponse.json();
      if (typeof token.access_token !== "string") {
        return res.status(502).send("Яндекс вернул некорректный ответ авторизации.");
      }

      const profileResponse = await fetch("https://login.yandex.ru/info?format=json", {
        headers: { Authorization: `OAuth ${token.access_token}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!profileResponse.ok) {
        console.error("Yandex profile request failed:", profileResponse.status);
        return res.status(502).send("Не удалось получить профиль Яндекса.");
      }
      const profile = await profileResponse.json();
      if (!profile.id || String(profile.client_id || "") !== clientId) {
        return res.status(401).send("Не удалось проверить аккаунт Яндекса.");
      }

      const user = {
        userId: `yandex:${String(profile.id)}`,
        providerSubject: String(profile.id),
        displayName: String(profile.display_name || profile.real_name || profile.login || "Пользователь").slice(0, 160),
        email: typeof profile.default_email === "string" ? profile.default_email.slice(0, 254) : null,
      };
      await upsertYandexUser(user);

      const session = encodeSigned({
        sub: user.userId,
        provider: "yandex",
        name: user.displayName,
        email: user.email,
        exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
      });
      const appUrl = new URL(requiredEnv("APP_URL"));
      appUrl.hash = new URLSearchParams({ auth_token: session }).toString();
      res.redirect(302, appUrl.toString());
    } catch (error) {
      console.error("Yandex authorization callback failed:", error.message);
      res.status(502).send("Ошибка входа через Яндекс. Попробуйте позже.");
    }
  });

  app.get("/api/me", (req, res) => {
    const authorization = req.get("authorization") || "";
    const match = authorization.match(/^Bearer ([A-Za-z0-9._-]{20,4096})$/);
    if (!match) return res.status(401).json({ error: "unauthorized" });
    const session = decodeSigned(match[1]);
    if (!session || !session.sub || session.provider !== "yandex" || session.exp < Math.floor(Date.now() / 1000)) {
      return res.status(401).json({ error: "unauthorized" });
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      authenticated: true,
      user: { id: session.sub, name: session.name, email: session.email },
    });
  });

  app.post("/api/logout", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true });
  });
}
