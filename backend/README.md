# Cashbackus API

Backend приложения «Кэшбекус»: авторизация через Яндекс ID, пользовательская сессия и синхронизация состояния в Yandex Database.

## Runtime

- Node.js 22+
- Yandex Serverless Container
- Yandex Database (YDB)
- Yandex service account attached to the container with access to the target database

## Required environment variables

| Variable | Description |
| --- | --- |
| `YANDEX_CLIENT_ID` | OAuth application Client ID |
| `YANDEX_CLIENT_SECRET` | OAuth application Client Secret |
| `YDB_CONNECTION_STRING` | Full YDB connection string from the database Connection section |\n| `YDB_SERVICE_ACCOUNT_KEY_JSON` | Full authorized-key JSON for a service account with access to the YDB database. Store as a secret environment variable in the Serverless Container revision. Alternatively use `YDB_SERVICE_ACCOUNT_KEY_FILE_CREDENTIALS` with a mounted key-file path. |

## Recommended environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `FRONTEND_URL` | `https://hacksore-erik.github.io/Keshbek/` | Published frontend URL |
| `ALLOWED_ORIGINS` | Origin from FRONTEND_URL | Exact comma-separated browser origins allowed by CORS |
| `YANDEX_REDIRECT_URI` | API URL + `/auth/yandex/callback` | Must exactly match the URI in the Yandex OAuth application |
| `API_BASE_URL` | Current Yandex container URL | Public API base URL |
| `SESSION_SECRET` | YANDEX_CLIENT_SECRET | Separate random session-signing secret, recommended 32+ characters |
| `PORT` | `8080` | HTTP port provided by the container platform |

Never commit secrets to the repository or send them in chat. After rotating the Yandex Client Secret, update the active container revision and publish it.

## Endpoints

- `GET /health` — process health check; does not require YDB.
- `GET /ready` — YDB readiness check.
- `GET /auth/yandex/start` — starts OAuth Authorization Code + PKCE.
- `GET /auth/yandex/callback` — validates state, exchanges the code, reads the Yandex profile and creates a signed session.
- `GET /auth/me` — returns the authenticated user.
- `POST /auth/logout` — clears the session cookie.
- `GET /api/state` — reads the authenticated user's app state.
- `PUT /api/state` — saves the authenticated user's app state.

## Yandex OAuth settings

Register this exact callback URI in the Yandex OAuth application:

```text
https://bbagobeclastjo861ctv.containers.yandexcloud.net/auth/yandex/callback
```

Required access: `login:info` and `login:email`.

## Database

The service uses a Yandex Cloud service-account authorized key and automatically refreshes IAM tokens. Serverless Containers do not support the YDB metadata-auth flow used by VMs and Cloud Functions; do not rely on `MetadataCredentialsProvider` here. The first initialization creates the `users` and `user_settings` tables if they do not exist. Initialization is safe to repeat and does not delete existing data.

After deploying the new image, check `GET /ready`. It must return HTTP 200 and `{"ok":true,"database":"connected"}`.

## Local checks

```bash
cd backend
npm install
npm run check
npm start
```

## Deployment note

The GitHub Actions workflow builds and pushes the image to Yandex Container Registry. It does not activate a new Serverless Container revision. After a successful image build, select the newly pushed image tag in Yandex Cloud and create/activate a new revision with the environment variables above.
