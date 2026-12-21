CREATE TABLE IF NOT EXISTS users (
  user_id Utf8 NOT NULL,
  auth_provider Utf8 NOT NULL,
  provider_subject Utf8 NOT NULL,
  display_name Utf8,
  email Utf8,
  created_at Timestamp NOT NULL,
  updated_at Timestamp NOT NULL,
  PRIMARY KEY (user_id),
  INDEX idx_users_provider GLOBAL ON (auth_provider, provider_subject)
);

CREATE TABLE IF NOT EXISTS cashback_offers (
  user_id Utf8 NOT NULL,
  offer_id Utf8 NOT NULL,
  bank Utf8 NOT NULL,
  category Utf8 NOT NULL,
  rate Double NOT NULL,
  conditions Utf8,
  source Utf8,
  created_at Timestamp NOT NULL,
  updated_at Timestamp NOT NULL,
  PRIMARY KEY (user_id, offer_id)
);

CREATE TABLE IF NOT EXISTS cashback_history (
  user_id Utf8 NOT NULL,
  history_id Utf8 NOT NULL,
  label Utf8 NOT NULL,
  payload JsonDocument,
  created_at Timestamp NOT NULL,
  PRIMARY KEY (user_id, history_id)
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id Utf8 NOT NULL,
  settings_json JsonDocument NOT NULL,
  updated_at Timestamp NOT NULL,
  PRIMARY KEY (user_id)
);
