# LARA self-maintenance

LARA uses a guarded maintenance model. The deployed app may inspect its own health, run browser-side diagnostics, and read a public release manifest. GitHub Actions runs syntax and integrity checks on pushes, pull requests, weekly, and on manual dispatch.

## Current capabilities

- `GET /api/health` reports the app version, deployment environment, commit identifier, and whether required server environment variables are present. It never returns secret values.
- The in-app maintenance center checks browser capabilities, Supabase client initialization, the health endpoint, and the public release manifest.
- `scripts/maintenance-check.mjs` validates the browser module and server functions, checks duplicate/missing DOM IDs, and verifies key safety invariants.
- `.github/workflows/lara-maintenance.yml` runs the checks with read-only repository permissions.

## Update safety

The browser never receives a GitHub write token, Vercel token, Supabase service-role key, or OpenAI API key. The app does not download and execute remote JavaScript, rewrite its own source, or silently promote a deployment.

A future improvement can be proposed by LARA, committed to a feature branch, tested by CI, and previewed on Vercel. Production release remains a separately reviewed action. This prevents a prompt, compromised dependency, or malformed model output from taking over the production app.

## Release manifest

After this branch is reviewed and merged, `lara-update.json` on `main` becomes the public release manifest. Update checks compare the manifest version with the version baked into the deployed client. A newer manifest is reported; it is not installed automatically.
