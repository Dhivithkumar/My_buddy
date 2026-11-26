# My Buddy AI --- Antigravity Setup & Development Guide

**Purpose:** Set up Google Antigravity IDE and prepare a safe,
repeatable development workflow for the My Buddy AI desktop application.

**Project blueprint:** *My Buddy AI --- Product & Technical Blueprint v2
(Nov 26, 2026)*\
**Target environment:** Windows 10/11, 64-bit\
**Development approach:** Plan → review → implement → test → verify, one
phase at a time.

------------------------------------------------------------------------

## 1. What is Google Antigravity?

Google Antigravity is an agentic development environment. Instead of
only providing code completion, its coding agent can inspect a project,
understand files, propose an implementation plan, edit multiple files,
run terminal commands, execute tests, and show the changes for review.

Think of it as three connected tools:

  -----------------------------------------------------------------------
  Part                    What it does            How we will use it
  ----------------------- ----------------------- -----------------------
  Editor                  Browse and edit source  Inspect code, review
                          files                   changes, make manual
                                                  corrections

  Agent panel             Give instructions to    Plan and implement one
                          the coding agent        My Buddy feature at a
                                                  time

  Terminal                Run project commands    Install dependencies,
                                                  start app, run tests
                                                  and builds
  -----------------------------------------------------------------------

Antigravity can perform multi-step work, but it is not a substitute for
engineering review. It can misunderstand requirements, choose an
unsuitable package, make a technically valid but architecturally wrong
change, or report a test as successful without sufficient evidence. We
will inspect its plans, diffs, command output, and test results.

### Important terms

-   **Workspace / Project:** The folder or Git repository the agent is
    allowed to work in.
-   **Agent conversation:** A task-specific discussion with the agent.
    Keep each conversation focused on one phase or feature.
-   **Implementation Plan / Artifact:** A structured plan listing files,
    changes, dependencies and verification steps.
-   **Diff:** The exact lines changed by the agent. Review it before
    accepting important changes.
-   **Rules (`GEMINI.md` / `AGENTS.md`):** Persistent project
    instructions that guide future agent work.
-   **Terminal execution policy:** Controls whether the agent can run
    commands automatically or must ask first.
-   **Worktree:** An isolated Git working directory. Useful for parallel
    work, but not necessary for the first setup.

Official documentation: - [Antigravity
download](https://antigravity.google/download) - [Getting
started](https://antigravity.google/docs/getting-started) - [Antigravity
IDE overview](https://antigravity.google/docs/ide/overview/) - [Settings
and permissions](https://antigravity.google/docs/settings?tab=ide) -
[Implementation
plans](https://antigravity.google/docs/ide/implementation-plan) -
[Rules](https://antigravity.google/docs/rules-workflows/) - [Best
practices](https://antigravity.google/docs/cli-best-practices)

------------------------------------------------------------------------

## 2. Install and configure Antigravity on Windows

### Step 1 --- Install the IDE

1.  Open <https://antigravity.google/download>.
2.  Download the **Windows x64** installer for a standard Intel/AMD
    Windows laptop. Choose ARM64 only if the PC has an ARM processor.
3.  Run the installer and complete setup.
4.  Launch Antigravity and sign in with your Google account.
5.  Choose the **Software Engineering** interface/layout if asked.
6.  Complete the initial setup.

Windows 10 (64-bit) or later is listed as the minimum desktop-app
requirement. The installer page is the source of truth for current
supported versions and downloads.

### Step 2 --- Choose safe agent permissions

For this project, start with a review-driven configuration:

-   Prefer **Request Review / Default** rather than unrestricted
    execution.
-   Keep terminal sandboxing enabled when available.
-   Keep workspace boundaries enabled. Do not grant broad access to
    unrelated folders.
-   Review commands that install packages, delete files, change security
    settings, access credentials, or perform network operations.
-   Keep artifact/implementation-plan review enabled.
-   Do not select an unrestricted "always proceed" policy for this
    project.

The exact names and availability of permission controls can vary by
Antigravity version and account type. Check the current Settings screen
and official documentation.

### Step 3 --- Install basic developer tools

Install these before creating the project:

  -----------------------------------------------------------------------
  Tool                    Why it is needed        Check command
  ----------------------- ----------------------- -----------------------
  Node.js LTS             JavaScript/TypeScript   `node --version`
                          runtime                 

  npm                     Package manager         `npm --version`
                          (bundled with Node.js)  

  Git for Windows         Version control and     `git --version`
                          safe checkpoints        

  Antigravity IDE         Agentic editor and      Launch the app
                          development workflow    
  -----------------------------------------------------------------------

Download: - Node.js: <https://nodejs.org/> - Git:
<https://git-scm.com/downloads>

Use a currently supported Node.js LTS release compatible with the
Electron/Vite versions selected during Phase 0. Do not install random
global packages unless a project requirement calls for them.

Open PowerShell and run:

``` powershell
node --version
npm --version
git --version
```

If any command is not recognised, close and reopen the terminal after
installation. If it still fails, correct the PATH configuration before
continuing.

------------------------------------------------------------------------

## 3. Create the My Buddy project folder

Keep the project in a short, easy-to-find path. Avoid OneDrive-synced
folders, Windows system folders, and deeply nested paths for the initial
setup.

Recommended location:

``` text
C:\Projects\my-buddy
```

Create it in PowerShell:

``` powershell
New-Item -ItemType Directory -Force C:\Projects\my-buddy
Set-Location C:\Projects\my-buddy
git init
```

Open Antigravity:

1.  Choose **New Project** or **Open Folder** (the wording may differ by
    version).
2.  Select `C:\Projects\my-buddy`.
3.  Confirm workspace trust only after checking that the selected folder
    is the intended project.
4.  Open the integrated terminal.
5.  Confirm the terminal is located in `C:\Projects\my-buddy`.

Do not create the full application structure manually yet. First ask the
agent to inspect the empty workspace and propose the Phase 0 scaffold.

------------------------------------------------------------------------

## 4. Understand the My Buddy architecture before asking the agent to code

The uploaded blueprint specifies a **local-first Electron modular
monolith**, not a web SaaS with a separate backend server.

### Three main processes

``` text
┌──────────────────────────────────────────────┐
│              React + Vite Renderer           │
│ Dashboard · Campaigns · Prospects · Outbox   │
│ Settings · Catalog · Insights                │
│ No direct Node.js, SQLite or secret access   │
└──────────────────────┬───────────────────────┘
                       │ Typed, validated IPC
┌──────────────────────▼───────────────────────┐
│              Electron Main Process           │
│ App lifecycle · IPC · Security · Secrets     │
│ Gmail OAuth/send · Hidden render window      │
└──────────────────────┬───────────────────────┘
                       │ Controlled worker startup
┌──────────────────────▼───────────────────────┐
│            Electron Utility Worker           │
│ Job queue · Discovery · Web research         │
│ Contacts · Scoring · AI · Outreach jobs      │
└──────────────┬──────────────────┬────────────┘
               │                  │
        ┌──────▼──────┐    ┌──────▼──────┐
        │   SQLite    │    │   DuckDB    │
        │ App records │    │ Parquet data│
        │ Jobs, CRM   │    │ Bulk queries│
        └─────────────┘    └─────────────┘
```

### Non-negotiable architecture rules

1.  The renderer must not import Electron main-process modules, Node
    APIs, database clients, or secret values.
2.  Use a narrow, typed `window.buddy` preload API. Do not expose a
    generic unrestricted `ipcRenderer.invoke` function.
3.  Validate every IPC input in the main process with Zod.
4.  Keep secrets in Electron `safeStorage`; never put API keys or
    refresh tokens in renderer code, source control, or logs.
5.  Keep pure business logic in `src/core` without Electron imports.
6.  Use SQLite for operational data and the durable job queue.
7.  Use DuckDB for querying downloaded Parquet extracts; do not use it
    as a replacement for the operational SQLite database.
8.  Use one background worker and enforce resource limits.
9.  No Docker, Redis, PostgreSQL, or separate backend server for this
    desktop MVP.
10. No autonomous agent orchestration in the product. Use a
    deterministic pipeline with narrow AI tasks and explicit validation.

------------------------------------------------------------------------

## 5. Technology stack to use

Keep the stack aligned with the product blueprint. Let the Phase 0 agent
verify current package compatibility before installing exact versions.

  Area                    Selected technology
  ----------------------- -----------------------------------
  Desktop shell           Electron
  Build tooling           electron-vite
  Frontend                React + Vite
  Language                TypeScript, strict mode
  UI styling              Tailwind CSS
  UI primitives           Radix UI
  Data tables             TanStack Table + TanStack Virtual
  UI server/cache state   TanStack Query
  Operational database    SQLite via `better-sqlite3`
  Database access         Drizzle ORM or plain SQL + Zod
  Bulk data queries       DuckDB Node API
  Validation              Zod
  HTTP                    Node `fetch` / Undici
  HTML parsing            Cheerio
  Phone normalization     libphonenumber-js
  Logging                 Pino
  Unit tests              Vitest
  UI end-to-end tests     Playwright test runner
  Windows packaging       electron-builder
  Optional local AI       Ollama (HTTP interface only)

### Do not add these without an approved reason

-   Express or a separate backend server
-   PostgreSQL or Supabase
-   Redis or BullMQ
-   LangChain or an agent framework
-   A second bundled browser through Playwright for normal website
    fetching
-   Large local AI models running continuously

These are deliberately excluded from the blueprint's desktop MVP.

------------------------------------------------------------------------

## 6. Initial repository structure

The Phase 0 scaffold should establish the process boundaries and core
folders. The full structure can be created gradually as each phase is
implemented.

``` text
my-buddy/
├── package.json
├── package-lock.json
├── tsconfig.json
├── electron.vite.config.ts
├── vitest.config.ts
├── GEMINI.md
├── .gitignore
├── .env.example
│
├── src/
│   ├── main/
│   │   ├── index.ts
│   │   ├── ipc.ts
│   │   ├── security.ts
│   │   ├── secrets.ts
│   │   └── render-window.ts
│   │
│   ├── preload/
│   │   └── index.ts
│   │
│   ├── worker/
│   │   ├── index.ts
│   │   ├── queue.ts
│   │   ├── governor.ts
│   │   └── memory-guard.ts
│   │
│   ├── core/
│   │   └── index.ts
│   │
│   ├── db/
│   │   ├── schema.sql
│   │   ├── migrations/
│   │   ├── repo/
│   │   └── client.ts
│   │
│   ├── shared/
│   │   ├── types.ts
│   │   ├── schemas.ts
│   │   └── ipc-contract.ts
│   │
│   └── renderer/
│       ├── main.tsx
│       ├── routes/
│       ├── components/
│       ├── hooks/
│       └── styles/
│
├── data/
│   ├── playbooks/
│   ├── categories.json
│   └── denylist-domains.txt
│
└── tests/
    ├── unit/
    ├── fixtures/
    └── e2e/
```

This is a target structure, not an instruction to create every future
module during Phase 0. Add discovery, AI, CRM and outreach modules in
their corresponding phases.

------------------------------------------------------------------------

## 7. Create persistent project rules

Create a root-level file named `GEMINI.md` in `C:\Projects\my-buddy`.

Antigravity supports workspace rule files such as `GEMINI.md` and
`AGENTS.md`. These rules give the agent persistent project-specific
instructions.

Paste the following:

``` markdown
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
```

After saving, ask Antigravity to confirm that it has read and will
follow the workspace rules.

------------------------------------------------------------------------

## 8. Git setup and safe checkpoints

Git is essential because an agent can modify many files quickly.

Run:

``` powershell
git config --global user.name "Your Name"
git config --global user.email "your-email@example.com"

git status
git add .
git commit -m "chore: initialize My Buddy AI workspace"
```

Replace the name and email with your own Git identity.

Before each phase:

1.  Check `git status`.
2.  Commit the last verified working state.
3.  Ask the agent to implement only the next approved task.
4.  Review the diff.
5.  Run tests.
6.  Commit only after verification.

Do not commit API keys, `.env` files, OAuth credentials, tokens,
database files containing real prospect data, or private exports. Add
suitable entries to `.gitignore`.

------------------------------------------------------------------------

## 9. First Antigravity task --- inspect and plan only

Once the project folder is open and `GEMINI.md` exists, paste this
prompt into the Antigravity Agent panel.

**Do not ask it to implement the entire product.**

``` text
We are starting My Buddy AI, a Windows desktop application.

Read GEMINI.md carefully. Treat it as persistent project rules.

The authoritative product and architecture requirements are in
"My Buddy AI — Product & Technical Blueprint v2". If that file is
not present in this workspace, do not pretend you have read it.
Ask me to add it, or use the requirements I provide in this prompt.

TASK: PHASE 0 — EXPLORATION AND IMPLEMENTATION PLAN ONLY.

Do not create, modify, delete or install anything yet.

First inspect:
1. Current workspace files and Git status.
2. Node.js, npm and Git versions available in the terminal.
3. Windows environment and project path.
4. Whether any existing source code or package files exist.
5. Current compatibility considerations for Electron, electron-vite,
   React, TypeScript and better-sqlite3.

Then prepare a Phase 0 implementation plan.

Phase 0 scope:
- Electron + electron-vite + React + TypeScript strict setup.
- Secure BrowserWindow configuration.
- contextIsolation: true.
- sandbox: true where supported.
- nodeIntegration: false.
- Narrow typed preload API.
- Zod-validated IPC.
- SQLite initialization and initial migration.
- Electron utilityProcess background worker.
- SQLite-backed job queue with lease and retry behavior.
- Pino logging with secret redaction.
- Basic memory guard.
- Minimal application status bar.

Architecture constraints:
- No Express or separate backend server.
- No PostgreSQL, Supabase, Redis, BullMQ or Docker.
- No generic unrestricted IPC.
- No secrets in renderer or source control.
- Keep pure business logic independent of Electron.

Your plan must include:
1. Exact files to create.
2. Exact dependencies and why each is needed.
3. Proposed process communication design.
4. Database initialization and migration strategy.
5. Security configuration and threat considerations.
6. Worker lifecycle and job queue design.
7. Test cases and exact test commands.
8. Windows native dependency/build risks.
9. Expected RAM impact and resource limits.
10. Phase 0 acceptance criteria.

Do not begin implementation until I review and approve the plan.
```

Review the plan carefully. Correct architectural mistakes before
clicking **Proceed**.

------------------------------------------------------------------------

## 10. Second Antigravity task --- implement Phase 0

After approving the plan, use a new focused instruction or continue the
same conversation:

``` text
Implement the approved My Buddy AI Phase 0 plan only.

Requirements:
- Follow GEMINI.md.
- Follow the approved implementation plan.
- Do not add Phase 1 or later functionality.
- Use compatible, pinned dependencies.
- Explain any necessary deviation before making it.
- Create a minimal runnable desktop app.
- Implement secure main/preload/renderer boundaries.
- Implement and test SQLite initialization.
- Implement the worker and durable job queue.
- Add a dummy job that survives an application restart.
- Add Pino logging with redaction.
- Add a basic RAM/worker status indicator.

After implementation:
1. Run TypeScript checks.
2. Run unit tests.
3. Run the application in development mode.
4. Verify the renderer cannot access Node APIs.
5. Verify IPC rejects invalid input.
6. Verify a queued dummy job survives an app restart.
7. Report actual command outputs and failures.
8. List all files created or modified.
9. Do not claim success for any unexecuted test.
10. Do not proceed to Phase 1.
```

------------------------------------------------------------------------

## 11. Phase 0 definition of done

Do not start Catalog and Campaigns until all of these are verified.

-   [ ] Electron application launches successfully.
-   [ ] Application starts within the target of 3 seconds on the
    development machine, measured rather than assumed.
-   [ ] React renderer loads correctly.
-   [ ] Renderer has no direct Node.js access.
-   [ ] `contextIsolation` is enabled.
-   [ ] `nodeIntegration` is disabled.
-   [ ] Preload exposes only the approved typed API.
-   [ ] Invalid IPC payloads are rejected.
-   [ ] SQLite initializes and migrations work.
-   [ ] Worker starts and shuts down safely.
-   [ ] Dummy background job can be queued and processed.
-   [ ] A queued job survives application restart.
-   [ ] Retry and lease behavior have unit tests.
-   [ ] Pino logs do not expose secrets.
-   [ ] RAM usage is measured and visible.
-   [ ] Git working tree contains only intended changes.

------------------------------------------------------------------------

## 12. How to work with Antigravity effectively

### Use this cycle for every feature

``` text
1. EXPLORE
   Ask the agent to inspect the relevant code and explain it.

2. PLAN
   Use /plan for significant or multi-file work.

3. REVIEW
   Check architecture, exact files, dependencies and edge cases.

4. APPROVE
   Approve only the plan you actually want implemented.

5. IMPLEMENT
   Ask the agent to execute the approved scope.

6. VERIFY
   Run tests, inspect terminal output and review diffs.

7. CHECKPOINT
   Commit the verified changes to Git.
```

### Good task versus bad task

**Avoid:**

"Build the entire My Buddy AI application with all features."

That is too broad. It encourages uncontrolled changes, makes debugging
difficult and weakens phase boundaries.

**Prefer:**

"Implement Phase 2 business normalization and deduplication. Inspect
existing code first, identify the exact files involved, create an
implementation plan, preserve the existing database schema unless a
migration is approved, add unit tests for matching thresholds, and
report actual test results."

### Practical rules

-   Give the agent one well-defined objective per task.
-   Mention the relevant phase and acceptance criteria.
-   Refer to exact files using `@` path suggestions when available.
-   Attach screenshots when diagnosing UI problems.
-   Never accept a diff without inspecting it.
-   Never trust a successful-looking response instead of running tests.
-   Ask the agent to explain unexpected dependencies.
-   Avoid running multiple agents on the same files simultaneously.
-   Use a new conversation when switching to a substantially different
    phase, while keeping the workspace rules and project documentation
    available.

------------------------------------------------------------------------

## 13. My Buddy AI development order

The project blueprint defines these stages. The first six are the MVP.

  -----------------------------------------------------------------------
  Phase                   Work                    Expected outcome
  ----------------------- ----------------------- -----------------------
  0                       Desktop foundation      Secure, runnable
                                                  Electron app

  1                       Catalog and campaigns   Create and save
                                                  campaigns

  2                       Discovery and entity    Import and deduplicate
                          matching                businesses

  3                       Website intelligence    Evidence-backed website
                          and contacts            and contact research

  4                       Opportunities and       Explainable prospect
                          scoring                 scores

  5                       AI drafts and Gmail     Reviewed email outreach
                          approval                

  6                       CRM and exports         Manage prospects and
                                                  outcomes

  7                       Evidence depth          PSI, screenshots,
                                                  mini-audits and
                                                  additional channels

  8                       Learning and hardening  Feedback loop, backups
                                                  and Windows packaging
  -----------------------------------------------------------------------

The blueprint estimates approximately 6--8 weeks part-time for Phases
0--5. Treat this as an estimate, not a delivery guarantee.

------------------------------------------------------------------------

## 14. Resource-conscious development settings

The product blueprint targets a laptop environment with limited
available RAM.

Use these engineering constraints:

-   One Electron worker process.
-   One hidden website-render window at a time, introduced in the
    appropriate later phase.
-   No local AI model loaded by default.
-   Keep SQLite page cache capped at approximately 64 MB as specified in
    the blueprint.
-   DuckDB memory limit: 1 GB during bulk data operations.
-   DuckDB threads: 4, subject to actual machine performance.
-   Pause heavy jobs when free RAM drops below 2 GB.
-   Resume only after free RAM rises above 2.5 GB.
-   Run heavy dataset refresh and mockup jobs only when on AC power and
    sufficient memory is available.
-   Do not keep multiple local models loaded simultaneously.

Measure real usage on the laptop. These values are starting constraints,
not proof of actual memory consumption.

------------------------------------------------------------------------

## 15. Immediate checklist

Complete these in order:

-   [ ] Download and install Antigravity IDE.
-   [ ] Sign in and select Software Engineering layout.
-   [ ] Configure review-driven permissions.
-   [ ] Install Node.js LTS.
-   [ ] Install Git for Windows.
-   [ ] Verify `node`, `npm` and `git` commands.
-   [ ] Create `C:\Projects\my-buddy`.
-   [ ] Initialize Git.
-   [ ] Open the folder as an Antigravity project.
-   [ ] Add the original My Buddy AI blueprint to the workspace.
-   [ ] Create the root `GEMINI.md` rules file.
-   [ ] Paste the Phase 0 exploration-only prompt.
-   [ ] Review and approve the implementation plan.
-   [ ] Implement and verify Phase 0.
-   [ ] Commit the verified Phase 0 result.

**Stop after Phase 0.** Do not begin business discovery until the
desktop foundation, process boundaries, database and background worker
are working.

------------------------------------------------------------------------

## References

### Project source

-   My Buddy AI --- Product & Technical Blueprint v2, uploaded project
    specification.

### Official Antigravity documentation

-   [Download Antigravity](https://antigravity.google/download)
-   [Getting started](https://antigravity.google/docs/getting-started)
-   [IDE overview](https://antigravity.google/docs/ide/overview/)
-   [Settings and
    permissions](https://antigravity.google/docs/settings?tab=ide)
-   [Implementation
    plans](https://antigravity.google/docs/ide/implementation-plan)
-   [Rules and
    workflows](https://antigravity.google/docs/rules-workflows/)
-   [Best practices](https://antigravity.google/docs/cli-best-practices)

### Development tools

-   [Node.js](https://nodejs.org/)
-   [Git](https://git-scm.com/)
-   [Electron](https://www.electronjs.org/docs/latest/)
-   [electron-vite](https://electron-vite.org/)
-   [React](https://react.dev/)
-   [TypeScript](https://www.typescriptlang.org/)
-   [SQLite](https://www.sqlite.org/docs.html)
-   [DuckDB](https://duckdb.org/docs/)
-   [Zod](https://zod.dev/)
-   [Vitest](https://vitest.dev/)
-   [Playwright](https://playwright.dev/)
