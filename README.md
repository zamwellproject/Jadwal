# Jadwal

A mobile-first schedule planner for web, installable PWA, and later native Android/iOS shells.

## Current implementation status

- [x] Google Apps Script API foundation and Google Sheets schema.
- [x] React + TypeScript interface with daily, weekly, and monthly navigation.
- [x] Schedule CRUD, completion, and account login.
- [x] Primary-admin bootstrap and admin-managed user accounts (merged into `main`).
- [ ] End-to-end verification against the deployed Apps Script API.
- [ ] Recurrence occurrence expansion and per-occurrence completion.
- [ ] PWA manifest/service worker.
- [ ] Capacitor packaging, native notifications, and home-screen widgets.

The account-security changes are merged into `main`. The Apps Script source has been updated and `setupDatabase()` has been run; the Web App deployment still needs to be updated and end-to-end tested.

## Architecture

- `frontend/`: Vite + React + TypeScript client.
- `backend/apps-script/Code.gs`: Google Apps Script JSON API.
- `docs/ARCHITECTURE.md`: data model and design decisions.

The browser client talks only to the Apps Script API. It never reads or writes Google Sheets directly.

## Database setup

1. Create/open the private Google Spreadsheet configured by `CONFIG.SPREADSHEET_ID` in `Code.gs`.
2. Paste the reviewed `Code.gs` into the Apps Script project.
3. Run `setupDatabase()` once and authorize access. It creates/updates the `Users` and `Schedules` headers and the session-signing secret.
4. Do not use `password_temp`; it is a legacy column and is not used for account provisioning.

## Account policy (security branch)

- Exactly one primary admin is provisioned through a dedicated `Users` row with `role=admin` and `status=pending_setup`.
- The primary admin is activated once through `auth.bootstrapAdmin` using a one-time `ADMIN_BOOTSTRAP_CODE` Script Property and a password set in the activation screen.
- Normal user accounts are created only from the authenticated admin panel.
- There is no public registration or public password-recovery endpoint.
- Users can change their own password after login. Password resets are performed by the admin and require a password change at next login.
- Never place a plaintext password or activation code in the spreadsheet or repository.

See [Apps Script deployment and account setup](backend/apps-script/README.md).

## Frontend configuration

Create `frontend/.env.local` locally (never commit it):

```env
VITE_API_URL=https://YOUR_DEPLOYMENT_ID/exec
```

Use the current Apps Script Web App URL. Deploy the web app to execute as its owner; choose an access audience appropriate for the app while keeping the spreadsheet itself private.

## Security limitations

Passwords currently use salted SHA-256 because Apps Script does not provide Argon2id/scrypt natively. This is a bootstrap implementation, not ideal for a high-risk public service. Use a managed identity provider or backend with a deliberately slow password KDF before broad production use. Google Sheets is suitable only for low-volume use.
