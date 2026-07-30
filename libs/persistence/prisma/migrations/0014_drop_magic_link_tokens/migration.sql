-- Migration 0014: drop the retired general-purpose magic-link token table
-- (feature 037). Magic-link's "sign in to your account" job is replaced by
-- native email+password (POST /auth/register, /auth/login); its
-- "email a single-use link" mechanism lives on via the new incident-scoped
-- invite ticket (IncidentShareService, no table of its own — JWT-based) and
-- the new password_reset_tokens table (0013), so this table has no
-- remaining reader or writer.
DROP TABLE "magic_link_tokens";
