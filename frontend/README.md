# Frontend workspace

Reserved for Phase 2 implementation.

Planned stack:
- Vite
- React
- TypeScript
- CSS variables and component-scoped styles
- API client using `VITE_API_URL`

Do not place Google credentials or spreadsheet access tokens in this directory. The frontend communicates only with the Apps Script API.

Expected local environment:

```dotenv
VITE_API_URL=https://script.google.com/macros/s/DEPLOYMENT_ID/exec
```

Never commit a real deployment URL if it is considered private in your deployment.
