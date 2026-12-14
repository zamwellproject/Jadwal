# Google Apps Script API

## 1. Prepare the private spreadsheet

The spreadsheet ID is configured in `CONFIG.SPREADSHEET_ID` near the top of `Code.gs`. Keep the spreadsheet private; do not share it with ordinary users.

Paste the reviewed `Code.gs` into the Apps Script project. Run `setupDatabase()` once and grant spreadsheet access. It creates/updates the `Users` and `Schedules` tabs and generates `SESSION_SIGNING_SECRET` in Script Properties.

### Users columns

`user_id, username, password_hash, display_name, status, password_temp, role, created_at, updated_at, must_change_password, session_version`

- `password_temp` is retained only for compatibility with an older schema. Do not use it.
- `role` is `admin` or `user`.
- `status` is `pending_setup`, `active`, or `inactive`.
- `must_change_password` forces a password change before normal app actions are allowed.
- `session_version` revokes existing signed sessions when incremented.

### Schedules columns

`schedule_id, user_id, title, label, date, start_time, duration_min, is_completed, repeat_rule, reminder_offset`

Allowed values:
- `repeat_rule`: `once`, `daily`, `weekly`, `monthly`
- `reminder_offset`: `0`, `5`, `15`, `none`

Dates use `YYYY-MM-DD`; times use 24-hour `HH:mm`.

## 2. Provision the one primary admin

Do this only after the current `main` backend code has been copied into Apps Script and verified.

1. In Apps Script **Project Settings → Script Properties**, create `ADMIN_BOOTSTRAP_CODE` with a random secret of at least 24 characters (use 32 or more). Do not share or commit it.
2. In the `Users` tab, create exactly one row with values entered under the matching headers:
   - `username`: unique lowercase username (3–40 characters; letters, numbers, dot, underscore, hyphen).
   - `display_name`: admin display name.
   - `status`: `pending_setup`.
   - `role`: `admin`.
   - Leave other cells blank. Never enter a password or activation code in Sheets.
3. Open the app's first-admin activation screen. Enter the exact activation code and choose an admin password of at least 12 characters.
4. On success, the API stores a salted password hash, activates the row, and deletes `ADMIN_BOOTSTRAP_CODE`. The username remains the one entered in the row.
5. Sign in with that username and the password just created.

Bootstrap is intended to run once. Do not create multiple admin rows. If activation reports an error, stop and inspect the exact error before changing the sheet or script properties.

## 3. Manage ordinary users

Only the authenticated primary admin can use the app's **Manajemen pengguna** panel to create, activate/deactivate, and reset ordinary user accounts. Do not add user rows manually in Sheets.

- Use a unique username and a temporary password of at least 12 characters. New accounts must change this temporary password at first login.
- Password reset increments the user's session version and sets `must_change_password=true`; the user must change it at next login.
- Users can also change their own password after login.
- There is no public signup or public forgot-password endpoint.

## 4. Deploy

1. Select **Deploy → New deployment → Web app** (or update the existing deployment after review).
2. Execute as: **Me** (the spreadsheet owner).
3. Choose the access audience appropriate to your organization. The spreadsheet itself must remain private.
4. Copy the URL ending in `/exec` into the local frontend `VITE_API_URL` setting.
5. Do not deploy an unreviewed draft branch.

Apps Script has platform quotas and request/concurrency limits. For a larger production workload, migrate to a managed backend and database.

## 5. API request format

POST JSON to the Web App URL. The client uses `Content-Type: text/plain;charset=utf-8` to avoid an unnecessary CORS preflight. The payload is still JSON.

Public actions:
- `auth.login`
- `auth.bootstrapAdmin` (one-time code protected)

Authenticated actions:
- `auth.me`, `auth.logout`, `auth.changePassword`
- `admin.users.list`, `admin.users.create`, `admin.users.setStatus`, `admin.users.resetPassword` (admin only)
- `schedules.list`, `schedules.create`, `schedules.update`, `schedules.complete`, `schedules.delete`

## 6. Important security and platform limitations

- Schedule reads and writes are scoped to the authenticated `user_id`.
- Tokens are HMAC-SHA256 signed, expire after 14 days, and are checked against the account's `session_version`. Logout/status changes/password changes revoke earlier tokens.
- Passwords currently use per-user salted SHA-256. This is not memory-hard; use a managed identity provider or a backend with Argon2id/scrypt before broad production use.
- Apps Script ContentService does not expose arbitrary response-header control. Test the deployed endpoint in target browsers. If CORS behavior is unsuitable, use a conventional backend/proxy.
- Never enable public access to the spreadsheet. Only the script owner should have direct access.
