# Jadwal — Architecture (Phase 1)

## System boundaries

```text
PWA / React client (Phase 2)      Capacitor shell (Phase 3)
            |                                  |
            +----------- HTTPS JSON -----------+
                              |
                    Apps Script Web App
                    - login / token verify
                    - validation / ownership
                    - schedule CRUD
                              |
                       Google Sheets
                       - Users
                       - Schedules
```

The client never receives spreadsheet credentials and never calls the Sheets API directly. Apps Script runs as the deployment owner and is the only component with spreadsheet access.

## Repository layout

- `frontend/`: Vite + React + TypeScript app. Kept separate from backend deployment.
- `backend/apps-script/Code.gs`: deployable API source.
- `docs/`: architecture, operational runbooks, and API contracts.
- Capacitor configuration and native projects will be introduced in Phase 3.

## Authentication model

1. The primary admin provisions/resets accounts in the private Users sheet using `password_temp`; an edit trigger hashes and clears it. No public signup or recovery route exists.
2. Password is stored as a per-user random salt and SHA-256 digest in `Users.password_hash`.
3. Login returns a signed HMAC-SHA256 token with a 14-day expiry.
4. Each protected request validates signature, expiry, account status, and current account existence.
5. Each schedule operation scopes access by the authenticated `user_id`; user ID supplied by the client is never trusted.

The HMAC signing key is generated once and kept in Apps Script Script Properties. Rotating it invalidates all existing sessions.

## Data model

### Users

`user_id, username, password_hash, display_name, status, password_temp`

### Schedules

`schedule_id, user_id, title, label, date, start_time, duration_min, is_completed, repeat_rule, reminder_offset`

Repeat values: `once | daily | weekly | monthly`.

Reminder values (minutes before): `0 | 5 | 15 | none`.

The schedule row represents a recurring rule anchored to its initial date. Phase 2 must define occurrence projection (calendar expansion) without duplicating the recurring master row. Completion of recurring occurrences will eventually need per-occurrence state; the current schema only stores a single completion flag. Before implementing recurring completion, add a separate occurrence/completion store or a versioned data model rather than treating the master completion flag as every future occurrence.

## API contract

All requests are POST JSON to Apps Script `/exec`; all responses follow:

```json
{ "ok": true, "data": {} }
{ "ok": false, "error": { "code": "VALIDATION_ERROR", "message": "..." } }
```

Public:
- `auth.login`\n- `auth.changePassword` (protected; requires current and new password)

Protected (include `token`):
- `auth.me`
- `auth.logout`
- `schedules.list` (optional `from`, `to`)
- `schedules.create`
- `schedules.update`
- `schedules.complete`
- `schedules.delete`

Schedule fields:
- `title`: required, max 160 chars
- `label`: optional, max 60 chars
- `date`: `YYYY-MM-DD`
- `start_time`: `HH:mm`
- `duration_min`: integer 1–1440
- `repeat_rule`: `once | daily | weekly | monthly`
- `reminder_offset`: `0 | 5 | 15 | none`

## Phase plan

### Phase 1 — foundation (implemented; deployment verification pending)
- Repository structure and architecture notes
- Apps Script Sheets setup
- Primary-admin-only account provisioning/reset via private Users sheet\n- Authenticated self-service password change
- Signed session login and ownership-scoped schedule CRUD

### Phase 2 — application UI (initial implementation committed; build and API verification pending)
- Vite + React + TypeScript
- Mobile-first 360–430px layout; tablet and desktop breakpoints
- Warm paper/charcoal monochrome visual system, 1px dividers, restrained radii
- Daily / weekly / monthly navigation
- Two side-by-side progress rings using tabular numerals
- Custom schedule editor and optional template chips

### Phase 3 — installability and native capabilities
- Web app manifest and service worker
- Capacitor Android/iOS projects
- Local notification scheduling and action handling
- Push notification registration and server delivery
- Native home-screen widget bridge and data synchronization

## Known design decisions / follow-up risks

- A SHA-256 password hash is not memory-hard. Upgrade to Argon2id/scrypt in a dedicated backend before production scale.
- Stateless session tokens cannot be individually revoked. Add a session/revocation store if required.
- Google Sheets is suitable for a small personal/team deployment, not high write concurrency or large-scale scheduling.
- Recurrence needs occurrence-level completion and timezone semantics before implementing full daily/weekly/monthly behavior.
- FCM is not a generic spreadsheet change feed. Server-side push requires an event source/trigger and a trusted delivery service.
- iOS and Android home-screen widgets have platform-specific lifecycle and interaction limits; Capacitor alone does not create a widget. Native widget extensions/modules will be required.
