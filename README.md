# Jadwal

A mobile-first schedule planner designed for the web (PWA) and native Android/iOS shells (Capacitor).

## Project status

- [x] Phase 1 foundation: architecture, Google Apps Script API, closed authentication, and Sheets schema.
- [x] Phase 2 foundation: responsive React UI, progress rings, schedule editor, and recurrence UX.\n- [ ] Phase 2 verification: install dependencies, build, and connect a deployed Apps Script URL.
- [ ] Phase 3: PWA, Capacitor, local/push notifications, and native home-screen widgets.

## Architecture

```text
Jadwal/
├── frontend/                 # Vite + React + TypeScript client (Phase 2)
├── backend/
│   └── apps-script/
│       ├── Code.gs           # Google Apps Script JSON API + auth + CRUD
│       └── README.md         # Deployment and admin instructions
├── docs/
│   └── ARCHITECTURE.md       # Data model, API contract, security decisions
├── .gitignore
└── README.md
```

The browser/mobile client talks only to the Apps Script API. It never reads or writes Google Sheets directly.

## Phase 1 quick start

1. Create a Google Spreadsheet for this application.
2. Open **Extensions → Apps Script** and paste `backend/apps-script/Code.gs` into the project.
3. The spreadsheet ID is configured in `CONFIG.SPREADSHEET_ID` in `Code.gs`; no `SPREADSHEET_ID` Script Property is needed. Run `setupDatabase()` once and authorize spreadsheet access.
5. Add each account in `Users`: fill `username`, `display_name`, `status` (`active`), and `password_temp` (minimum 12 characters). The edit trigger hashes the temporary password and clears that cell. Restrict spreadsheet editor access to the primary admin. There is no public registration or forgot-password endpoint.
6. Deploy as a **Web app**, executing as the deployment owner. Restrict access according to your deployment policy; the API itself still requires application login for all user data.
7. Copy the deployment URL into the future frontend environment as `VITE_API_URL`.

See [backend deployment instructions](backend/apps-script/README.md) and [architecture/API contract](docs/ARCHITECTURE.md).

## Security notes

- Passwords are stored as salted SHA-256 hashes, never plaintext. For higher-risk production deployments, move authentication to a managed identity/backend using a deliberately slow password KDF (e.g. Argon2id/scrypt); Apps Script does not provide a native Argon2 implementation.
- Session tokens are HMAC-signed, expire, and are validated on every protected request. The signing secret is stored in Script Properties.
- Every schedule operation is scoped to the authenticated `user_id`.
- Never commit spreadsheet IDs, deployment URLs, API secrets, or user credentials.
