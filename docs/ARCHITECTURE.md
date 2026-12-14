# Jadwal — Architecture

## System boundaries

```text
React web client / future PWA
          |
       HTTPS JSON
          |
 Google Apps Script Web App
 - login and token verification
 - admin-only account management
 - validation and ownership checks
 - schedule CRUD
          |
    Private Google Sheets
      - Users
      - Schedules
```

The client never receives spreadsheet credentials and never calls the Sheets API directly. Apps Script runs as the deployment owner and is the only component with spreadsheet access.

## Repository layout

- `frontend/`: Vite + React + TypeScript client.
- `backend/apps-script/Code.gs`: deployable API source.
- `docs/`: architecture and operational notes.
- Capacitor configuration/native projects remain future work.

## Account and authentication policy

1. Exactly one primary admin is bootstrapped through a dedicated row in `Users`: `role=admin`, `status=pending_setup`, unique username, and display name.
2. The admin is activated once through `auth.bootstrapAdmin`, protected by a one-time `ADMIN_BOOTSTRAP_CODE` stored in Apps Script Script Properties. The admin password is entered in the activation screen, never in Sheets.
3. Ordinary user accounts are created and managed only through the authenticated admin panel.
4. There is no public signup or public password-recovery route. Password recovery is handled by the admin through a reset that forces a password change on next login.
5. Users can change their own password after login.
6. Passwords are stored as a per-user random salt and SHA-256 digest. This is a bootstrap compromise; migrate to managed identity or Argon2id/scrypt before high-risk production use.
7. Login returns a signed HMAC-SHA256 token with a 14-day expiry. Each protected request validates signature, expiry, account status, and session version.
8. Every schedule operation is scoped to the authenticated `user_id`; user ID supplied by the client is never trusted.

The HMAC signing key is generated once and kept in Apps Script Script Properties. Rotating it invalidates all existing sessions. Incrementing a user's `session_version` revokes that user's prior tokens.

## Data model

### Users

`user_id, username, password_hash, display_name, status, password_temp, role, created_at, updated_at, must_change_password, session_version`

`password_temp` is a legacy compatibility column and must not be used.

### Schedules

`schedule_id, user_id, title, label, date, start_time, duration_min, is_completed, repeat_rule, reminder_offset`

Repeat values: `once | daily | weekly | monthly`.

Reminder values (minutes before): `0 | 5 | 15 | none`.

The schedule row represents a recurring rule anchored to its initial date. The current UI stores the recurrence rule but does not yet expand occurrences. Completion is currently stored on the master row. Before implementing per-occurrence completion, add a separate occurrence/completion store or versioned data model.

## API contract

All requests are POST JSON to Apps Script `/exec`; responses follow:

```json
{ "ok": true, "data": {} }
{ "ok": false, "error": { "code": "VALIDATION_ERROR", "message": "..." } }
```

Public:
- `auth.login`
- `auth.bootstrapAdmin` (one-time activation code)

Authenticated:
- `auth.me`, `auth.logout`, `auth.changePassword`
- `admin.users.list/create/setStatus/resetPassword` (primary admin only)
- `schedules.list/create/update/complete/delete`

## Roadmap

### Phase 1 — backend foundation
- Apps Script Sheets setup
- One-time primary-admin bootstrap
- Admin-managed user lifecycle
- Self-service password change and admin password reset
- Signed sessions and ownership-scoped schedule CRUD
- Deployment and end-to-end API verification (still pending)

### Phase 2 — web application
- Mobile-first 360–430px interface, responsive to tablet and desktop
- Daily / weekly / monthly navigation
- Progress summaries, schedule editor, and templates
- Build and API integration verification (still pending)

### Phase 3 — installability and native capabilities
- PWA manifest and service worker
- Capacitor Android/iOS shells
- Local notifications and action handling
- Push notification registration/delivery
- Native home-screen widget bridge and synchronization

## Known limitations and follow-up risks

- Salted SHA-256 is not a memory-hard password KDF.
- Google Sheets is suitable for a small personal/team app, not high write concurrency or large datasets.
- Recurrence needs occurrence projection, timezone semantics, and per-occurrence completion before it is considered complete.
- Capacitor alone does not create native home-screen widgets; platform-specific extensions/modules are required.
- Push notifications need a trusted delivery service and event source; a spreadsheet edit is not a generic push feed.
