export const authMigration = `
CREATE TABLE ap_auth_user (
  id text PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL DEFAULT false, image text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ap_auth_session (
  id text PRIMARY KEY, expires_at timestamptz NOT NULL, token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  ip_address text, user_agent text, user_id text NOT NULL REFERENCES ap_auth_user ON DELETE CASCADE
);
CREATE INDEX ap_auth_session_user ON ap_auth_session(user_id);
CREATE TABLE ap_auth_account (
  id text PRIMARY KEY, account_id text NOT NULL, provider_id text NOT NULL,
  user_id text NOT NULL REFERENCES ap_auth_user ON DELETE CASCADE,
  access_token text, refresh_token text, id_token text,
  access_token_expires_at timestamptz, refresh_token_expires_at timestamptz,
  scope text, password text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ap_auth_account_user ON ap_auth_account(user_id);
CREATE TABLE ap_auth_verification (
  id text PRIMARY KEY, identifier text NOT NULL, value text NOT NULL, expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ap_auth_verification_identifier ON ap_auth_verification(identifier);
CREATE TABLE ap_principals (
  user_id text PRIMARY KEY REFERENCES ap_auth_user, role text NOT NULL,
  tenant_id uuid REFERENCES ap_tenants, active boolean NOT NULL DEFAULT true,
  CONSTRAINT ap_principal_role_scope CHECK (
    (role = 'tenant' AND tenant_id IS NOT NULL) OR (role = 'platform-admin' AND tenant_id IS NULL)
  )
);
`;
