# ai-job-hunter-backend
NestJS-based backend for an AI-powered autonomous job hunting platform, managing authentication, professional profiles, job discovery, AI workflows, resume management, automated job applications, Gmail integration, background scheduling and application tracking using PostgreSQL.

## Development status

Phase 01 provides service health checks. Product features above remain planned.

The NestJS 11 REST service uses TypeScript 5.9, Prisma 7 and a dedicated PostgreSQL 17 cluster on port 5433. It serves 127.0.0.1:3000/api/v1 and call FastAPI on port 8000. Keep DATABASE_URL private and both live flags false. Leave the existing port 5432 database untouched.

## Start the backend

Run `npm run start` from this directory. The launcher selects the Node version in .nvmrc from nvm for this process only. Without an exported DATABASE_URL, it checks for an existing healthy backend, or starts the private PostgreSQL cluster, FastAPI and NestJS using the existing build. Angular runs separately. If DATABASE_URL is exported, the original API-only path expects all required configuration in the process environment. For builds and other npm commands, run `nvm use` first.

## Local setup

Read the sibling `ai-job-hunter-docs/PROJECT_STATUS.md` and workspace `PHASE-1.1-ENVIRONMENT.md` first. The candidate runtime is isolated Node.js 22.x (22.12.0 or newer within that major). Recheck support before installation. The installed Node 14 cannot run this stack.

[.env.example](.env.example) documents proposed settings. Keep personal values in ignored local files. Use synthetic fixtures and dry runs only.

## Local verification

Use Node 22.24.0 from nvm. Install in each code checkout with `npx --yes npm@11.21.3 ci`, then run `npm run build && npm run lint && npm run typecheck && npm test`. The backend test binds an ephemeral loopback port. Set up the sibling AI service per its README.

From the backend directory run `python3 scripts/local-stack.py --smoke` to check a separate test database and proxy on 4201. Run without the flag for development on 4200. Use Ctrl+C to stop. The launcher owns only its private PostgreSQL 17 cluster on 5433, generates local passwords under ignored local-data and deploys Prisma migrations. Leave 5432 untouched. No .env file is required. The Angular proxy uses /api and the service targets in proxy.json.

## Contributing

Read [AGENTS.md](AGENTS.md). Branch from `develop` using `feature/<short-name>`, `fix/<short-name>` or `docs/<short-name>`. Use kebab-case file names and PascalCase types. Review changes into `develop` and promote verified releases to `main`. Keep dependency lockfiles under version control once generated.

## Local sign-in and recovery

Start the development stack, open the Account and profile screen and choose Create account. Use the key from the private backend file `local-data/dev/setup`. Never share or commit that file. One account is allowed. Passwords must be at least 12 characters and at most 72 UTF-8 bytes. The browser holds a bearer token only in memory. Reloading requires sign-in. Signing in again or extending a session replaces the previous token. Sessions expire after 30 minutes.

For lost access choose Request recovery key, enter the account email and read `local-data/dev/recovery` locally. Reset with the new key and a new password within ten minutes. The next request invalidates the prior key. A successful reset revokes the session. No email is sent. Authentication attempts are limited to 12 per minute per local server process. Wait a minute after a 429.

Use synthetic profiles until security review. Save requires explicit confirmation. An outdated version returns a conflict so another edit cannot silently replace saved information. Reload before editing again. Deleting the profile keeps the sign-in account.

## Resume library

Sign in and choose up to five synthetic files. Originals are read-only files named by SHA-256 in the private local-data directory. Do not edit these files. Select source lines, assign distinct labels and confirm exact excerpts. To resolve conflicts, keep one value per field or distinguish genuinely different fields. Revising a copy creates a new version and retains its predecessors. No paid extraction or OCR occurs.

## Jobs and matches

Use Jobs to enter a vacancy manually or explicitly read the public Remotive feed. The test launcher intercepts the feed with fixtures. Normal read requests are limited to once per six hours. Never use imported contact information as authorization to send. Complete Account and profile before scoring. Review evidence on each job and document manual changes. Scoring is a heuristic, not an employer selection guarantee.

## Documents

Choose a current match, generate a resume or explicitly request a cover letter and use Preview or Download. The launcher retains local PDF versions with read-only file permissions. Changing the profile or job requires scoring again. PDFs regenerated from identical data can share bytes. Document records remain distinct. The isolated test launcher retains its generated synthetic databases under local-data/test.

## Application simulation

All routes are dry runs. Submitted requires real evidence and is never produced by the fixture adapters. A candidate needs an eligible current match, current quality-approved resume, explicit answers and authorized route. Email additionally requires verified recruiter provenance and a matching local draft. API and browser routes are limited to example.org test fixtures. The Playwright harness uses a blank in-memory page. A challenge or unknown answer must stop the operation.

The policy counts reservations across routes using Asia/Kolkata calendar days and Monday-start weeks. Unknown outcomes must be reconciled with evidence before further action. The pause switch stops new reservations. The application ledger records the chosen document and a synthetic confirmation when one exists.
