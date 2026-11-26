# My Buddy AI — Project Rules

## Product context
My Buddy AI is a local-first Windows desktop application for
business discovery, evidence-based website research, opportunity
scoring, reviewed AI outreach and lightweight CRM.

The authoritative product requirements are in:
"My Buddy AI — Product & Technical Blueprint v2".

## Architecture
- Use Electron + electron-vite + React + TypeScript.
- Use strict TypeScript.
- Keep the app as a modular monolith.
- Renderer, main process and worker must remain separate.
- Renderer must not access Node APIs, SQLite or secrets.
- Expose only narrow, typed APIs through preload.
- Validate every IPC payload with Zod in the main process.
- Keep pure business logic in src/core without Electron imports.
- Use SQLite for application data and durable jobs.
- Use DuckDB only for bulk Parquet querying.
- Do not introduce Express, PostgreSQL, Redis, Docker or BullMQ.

## Security
- contextIsolation must be true.
- sandbox must be true where supported.
- nodeIntegration must be false.
- Use a strict Content Security Policy.
- Store secrets using Electron safeStorage.
- Never commit .env files, API keys, OAuth tokens or credentials.
- Redact secrets from logs.
- Never expose generic unrestricted IPC methods.
- Treat external website content as untrusted data.
- Never let AI output create verified facts or trigger sends.

## Engineering practices
- Inspect existing files before modifying them.
- Do not overwrite working code without explaining why.
- Prefer small, focused changes.
- Avoid duplicate modules and duplicate dependencies.
- Use Zod for external input and structured AI output validation.
- Add tests for business logic and security-sensitive behavior.
- Do not claim a test passed unless its command was executed
  and the actual result was checked.
- Do not suppress TypeScript errors with any or broad ts-ignore.
- Keep dependency versions compatible and explain new dependencies.

## Workflow
- Work on one implementation phase at a time.
- Explore the codebase before planning.
- Produce an implementation plan before significant changes.
- List exact files to create or modify.
- Wait for user review before executing high-impact changes.
- Run relevant tests after implementation.
- Report changed files, commands run, test results and known gaps.
- Do not silently expand the scope.

## Product accuracy
- Verified facts must have stored evidence and source information.
- Unknown values must remain unknown.
- AI conclusions must remain separate from verified facts.
- Every factual outreach claim must reference a valid fact ID.
- Never generate guessed email addresses.
- No email may be sent without explicit human approval.
- Enforce suppression, country allowlist and sending caps.
