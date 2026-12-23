# Cashbackus API

Backend приложения «Кэшбекус». Текущая версия frontend: **beta 1.93**. Версия backend package: **0.1.1**.

## Архитектура

- Node.js 22+
- Yandex Serverless Containers
- Yandex Database (YDB)
- Яндекс ID OAuth 2.0 Authorization Code + PKCE
- Подписанная сервером сессия приложения (HMAC-SHA256)

## Переменные окружения

### Обязательные

| Переменная | Назначение |
|---|---|
| `YANDEX_CLIENT_ID` | Client ID OAuth-приложения Яндекса |
| `YANDEX_CLIENT_SECRET` | Client Secret OAuth-приложения |
| `YDB_CONNECTION_STRING` | Полная строка подключения YDB |
| `YDB_SERVICE_ACCOUNT_KEY_JSON` | Полное содержимое JSON авторизованного ключа сервисного аккаунта с доступом к базе |

Вместо JSON-переменной можно использовать `YDB_SERVICE_ACCOUNT_KEY_FILE_CREDENTIALS` с путём к смонтированному файлу ключа. Для Serverless Containers используется `ServiceAccountCredentialsProvider` из `@ydbjs/auth-yandex-cloud`; metadata credentials для VM/Cloud Functions здесь не подходят.

### Рекомендуемые / дополнительные

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `FRONTEND_URL` | `https://hacksore-erik.github.io/Keshbek/` | Адрес frontend |
| `ALLOWED_ORIGINS` | origin из `FRONTEND_URL` | Дополнительные разрешённые origins через запятую |
| `YANDEX_REDIRECT_URI` | API URL + `/auth/yandex/callback` | OAuth callback, должен точно совпадать с настройкой приложения Яндекса |
| `API_BASE_URL` | URL текущего контейнера | Публичный адрес API |
| `SESSION_SECRET` | `YANDEX_CLIENT_SECRET` | Отдельный случайный секрет подписи сессий, рекомендуется 32+ символа |
| `PORT` | `8080` | Порт контейнера |

**Секреты нельзя коммитить в Git или отправлять в чаты.** JSON-ключ сервисного аккаунта и OAuth Client Secret должны храниться только в защищённых переменных окружения активной ревизии контейнера.

## Авторизация: Яндекс ID

1. Frontend открывает `GET /auth/yandex/start`.
2. Backend генерирует случайные `state` и PKCE verifier, вычисляет SHA-256 challenge (S256), подписывает временное состояние и сохраняет его в Secure, HttpOnly cookie на 10 минут.
3. Backend перенаправляет пользователя на `https://oauth.yandex.ru/authorize` с `response_type=code`, `client_id`, callback URI, scope `login:info login:email`, `state` и PKCE challenge.
4. На `GET /auth/yandex/callback` backend проверяет OAuth cookie, срок её действия и совпадение `state`. Затем обменивает authorization code на токен Яндекса с PKCE verifier и получает профиль через `https://login.yandex.ru/info?format=json`.
5. Backend проверяет профиль и соответствие OAuth client ID, затем делает UPSERT пользователя в таблицу `users`. Внутренний ID пользователя: `yandex:<profile.id>`.
6. Backend формирует собственную HMAC-SHA256 подписанную сессию со сроком 7 дней, устанавливает Secure, HttpOnly cookie `cashbackus_session` (SameSite=None) и передаёт session в URL hash при возврате на frontend.
7. Frontend сохраняет app session на устройстве и отправляет её для проверки через `POST /auth/session`. Backend принимает Bearer session, sessionToken из тела запроса или session cookie и проверяет подпись/expiry. OAuth access token Яндекса остаётся на backend и не является токеном сессии приложения.

OAuth state-cookie действует 10 минут. Сессионная cookie и подписанная сессия приложения действуют 7 дней. Выход очищает серверную cookie и локальную сессию на устройстве.

## Синхронизация состояния

- Frontend хранит быстрый локальный кэш в `localStorage` через `js/storage.js`.
- После запуска, если пользователь выбрал Яндекс ID, frontend подтверждает сессию через `POST /auth/session`.
- Затем выполняется `POST /api/state/read`. Данные облака загружаются в состояние приложения и локальный кэш.
- Если облачной записи ещё нет, локальные данные текущего устройства переносятся в облако.
- Записи включаются только после успешного чтения или начальной миграции. Изменения сначала сохраняются локально, затем отправляются в облако с debounce примерно 500 мс.
- При ошибке начального чтения облачные записи остаются выключенными; приложение сохраняет локальные данные и повторяет инициализацию при событии online или pageshow.
- Сохраняется полный снимок состояния пользователя, а не отдельные поля/операции. Одновременные изменения на устройствах не сливаются автоматически; последняя успешная запись заменяет предыдущее состояние.

Сохраняемые поля: `offers`, `history`, `reminderSettings`, `bankUpdatedPeriods`. Токен сессии исключается из сохраняемого состояния.

## Схема YDB

Backend автоматически создаёт таблицы при первом подключении:

### `users`

- `user_id Utf8` — внутренний ID `yandex:<profile.id>`, primary key.
- `auth_provider Utf8` — `yandex`.
- `provider_subject Utf8` — ID профиля Яндекса.
- `display_name Utf8`, `email Utf8`.
- `created_at Timestamp`, `updated_at Timestamp`.

### `user_settings_v2`

- `user_id Utf8` — ID пользователя, primary key.
- `settings_json Utf8` — сериализованный JSON состояния приложения.
- `updated_at Timestamp`.

Состояние хранится как JSON-текст в `Utf8`, а не как YDB `JsonDocument`: это исключает ошибку типизации параметра, ранее возникавшую при записи состояния. Старая таблица `user_settings` не удаляется и не используется текущим кодом для чтения/записи.

Для подключения используется авторизованный ключ сервисного аккаунта. У аккаунта должны быть права подключения и записи/чтения в целевой базе YDB.

## API endpoints

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/health` | Проверка процесса, без проверки YDB |
| GET | `/ready` | Проверка подключения и готовности YDB |
| GET | `/auth/yandex/start` | Начало OAuth |
| GET | `/auth/yandex/callback` | OAuth callback и создание app session |
| POST | `/auth/session` | Проверка текущей app session |
| POST | `/auth/logout` | Очистка сессионной cookie |
| POST | `/api/state/read` | Чтение состояния текущего пользователя |
| POST | `/api/state` | Сохранение состояния текущего пользователя |

Запросы состояния и сессии требуют разрешённый Origin и действительную сессию. CORS разрешает credentials только для настроенных origins.

## OAuth configuration

В настройках OAuth-приложения Яндекса должен быть зарегистрирован callback:

```text
https://bbagobeclastjo861ctv.containers.yandexcloud.net/auth/yandex/callback
```

Разрешения: `login:info` и `login:email`.

## Проверка после деплоя

- `GET https://bbagobeclastjo861ctv.containers.yandexcloud.net/health` должен вернуть HTTP 200 и `{"ok":true,"service":"cashbackus-api"}`.
- `GET https://bbagobeclastjo861ctv.containers.yandexcloud.net/ready` должен вернуть HTTP 200 и `{"ok":true,"database":"connected"}`.
- В Yandex Cloud проверьте, что активна именно новая ревизия контейнера и в ней заданы все необходимые переменные окружения.

## Сборка и публикация

Workflow `.github/workflows/build-backend.yml` собирает Docker image и отправляет два тега в Yandex Container Registry: `latest` и полный Git commit SHA. Workflow не переключает активную ревизию Serverless Container автоматически. После успешной сборки выберите image с новым SHA в Yandex Cloud и создайте/активируйте новую ревизию.

## Локальная проверка

```bash
cd backend
npm install
npm run check
npm start
```
