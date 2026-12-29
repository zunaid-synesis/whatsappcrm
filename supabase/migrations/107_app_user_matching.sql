-- App users ↔ leads matching: which fields to match on (per account) and how each link was made.

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS app_user_match JSONB NOT NULL DEFAULT '{}'::jsonb
  CONSTRAINT accounts_app_user_match_size CHECK (pg_column_size(app_user_match) <= 8000);

-- 'app_id' | 'phone' | 'email' | 'name' | 'rule:<property>' | 'manual'. Old links count as automatic by email/phone/id.
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS link_method TEXT
  CONSTRAINT app_users_link_method_len CHECK (link_method IS NULL OR char_length(link_method) <= 120);
UPDATE app_users SET link_method = 'email' WHERE lead_id IS NOT NULL AND link_method IS NULL;
