# Cashbackus API

Backend starter for the Cashbackus web app. It runs in a Yandex Serverless Container and connects to Yandex Managed Service for YDB using the container's attached service account metadata credentials.

## Current scope

- `GET /health`: process health.
- `GET /ready`: checks YDB connectivity.
- `POST /internal/initialize`: applies the initial schema; disabled unless `BOOTSTRAP_TOKEN` is configured.
- `/api/*`: intentionally returns 501 until Yandex ID authentication and per-user authorization are implemented.

The browser must never connect to YDB directly, and the API must never trust a user ID supplied by the browser.

## Environment

Set these in the Serverless Container revision:

- `YDB_CONNECTION_STRING`: full connection string copied from the YDB database's Connection section. It contains the endpoint and database path.
- `PORT`: use the container platform's provided port, default 8080.
- `ALLOWED_ORIGINS`: comma-separated exact origins allowed by CORS, e.g. the published Cashbackus site origin.
- `BOOTSTRAP_TOKEN`: temporary long random secret used only for the one-time schema initialization. Store it as a secret; do not commit it.

Attach the `cashbackus-backend` service account to the container. Its YDB permissions should be scoped to the `cashbackus` database.

## Build locally

Requires Node.js 22+.

```bash
cd backend
npm install
npm run check
npm start
```

## Build container

```bash
docker build -t cashbackus-api:0.1.0 .
docker run --rm -p 8080:8080 \
  -e YDB_CONNECTION_STRING='grpcs://ydb.serverless.yandexcloud.net:2135/<database-path>' \
  cashbackus-api:0.1.0
```

## Initialize the database

After deploying the container and configuring its environment, call the private initialization endpoint once:

```bash
curl -X POST 'https://<container-url>/internal/initialize' \
  -H 'Authorization: Bearer <BOOTSTRAP_TOKEN>'
```

Remove `BOOTSTRAP_TOKEN` from the container environment after successful initialization.

## Next implementation step

Implement Yandex ID OIDC login and verify tokens server-side. Only then add user-scoped CRUD routes and migrate the current localStorage state. Do not enable public data writes before authentication is in place.
