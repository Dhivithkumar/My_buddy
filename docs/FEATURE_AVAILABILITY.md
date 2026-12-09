# My Buddy AI — Feature Availability Matrix

This document shows what is built in **My Buddy AI** right now, where to find each feature inside the 5-section desktop interface (**Home**, **Find Clients**, **Leads**, **Outreach**, **Settings**), what setup is required, and which live external checks must be verified on your Windows PC.

> [!IMPORTANT]
> **How Status Is Reported Here**
> Automated unit and integration tests verify all local logic, SQLite migrations (`001`–`014`), scoring, claim linting, Mode 3 SHA-256 snapshot locking, crash recovery, exports, and mocked HTTP/Gmail flows. Live internet APIs, hidden Chromium rendering/PDF output, Gmail OAuth login in Chrome, Task Scheduler commands, and NSIS installer installation on Windows require verification in the running desktop app.

---

## Status Legend

| Status | Meaning |
|---|---|
| **Ready to Use (Local)** | Works offline on your PC once prerequisite fields/data are saved. |
| **Needs Configuration** | Built into the app, requiring your own email, API key, Google OAuth Client ID, or local file. |
| **Needs Windows Live Verification** | Verified in automated offline/mocked tests; verify against live services or Windows OS dialogs. |
| **Optional / Opt-In** | Disabled by default; app works cleanly without enabling it. |
| **Deferred / Excluded (By Design)** | Deliberately omitted to keep the app free of paid APIs, risky scraping, or unsafe automation. |

---

## 1. Home, Onboarding & Business Setup

| Feature | Status | Where to Find It | Setup Needed / Notes |
|---|---|---|---|
| **5-Section Beginner Workspace & Top Safety Bar** | Ready to Use (Local) | Left sidebar (**Home**, **Find Clients**, **Leads**, **Outreach**, **Settings**) + Sticky Top Bar | Top bar always displays daily cap safeguard status and an emergency **Pause All Sending / Resume Sending** toggle. |
| **Home Dashboard & Quick 2-Minute Setup** | Ready to Use (Local) | **Home** | Shows onboarding setup card until complete, **4 action buttons**, KPI cards, Follow-Ups Due Now, and **Continue Previous Search** banner with one-click **Resume Search** after crashes/pauses. |
| **Business Profile & Mandatory Footer** | Ready to Use (Local) | **Home → Quick Setup** or **Settings → My Business & Services** | **Your Name**, **Business Name**, and **Physical Business Address** are required before outreach drafts pass compliance checks. |
| **Services Catalog & Quick-Add Starter Presets** | Ready to Use (Local) | **Settings → My Business & Services** / **Find Clients** | Ships with 0 active services; one-click **Quick-Add Starter Services** or **Add Service** creates services across 7 presets (`business_website`, `website_redesign`, `booking_system`, `ecommerce_setup`, `lead_gen_enquiries`, `web_application`, `automation_ai`) plus custom portfolio URLs. |

---

## 2. Finding Businesses & Discovery Sources

| Feature | Status | Where to Find It | Setup Needed / Notes |
|---|---|---|---|
| **Natural-Language Client Search & Quick Presets** | Ready to Use (Local) | **Find Clients → Describe Who You Want to Find** | Parses prompts like `"Find 50 furniture stores in Tiruppur that do not have a website"`, auto-resolves custom niches, and creates a `full_pipeline` matching-goal search. Supports saving reusable **Search Presets**. |
| **Built-In + Dynamic Custom Industry Niches** | Ready to Use (Local) | **Find Clients** & **Settings → Search Sources** | Ships with 5 built-in categories (`Dental`, `Restaurant`, `Real estate`, `Auto workshop`, `Textile/manufacturing`) **plus** automatic custom niche creation (e.g. *Furniture Stores*, *Coaching Centers*, *Jewelry Shops*) mapped to OSM tags, Overture/Foursquare keywords, Wikidata labels, and default playbooks. |
| **OpenStreetMap (`Nominatim` + `Overpass`)** | **Needs Configuration & Live Verification** | **Find Clients → Campaign Monitor** (Settings: **Search Sources**) | Free (`ODbL-1.0`). Requires real **Contact Email for User-Agent** in Settings before running. |
| **Wikidata SPARQL Public Adapter** | **Needs Live Verification** | Automatic source alongside OSM in **Find Clients** | Free (`CC0-1.0`). Queries `query.wikidata.org` politely (`<= 1 req / 2s`) for companies with official websites (`P856`), degrading gracefully if rate-limited. |
| **Local Overture Maps & Foursquare OS Parquet** | **Optional / Manual Local Extract** | **Settings → Search Sources → Local Parquet Dataset Extracts** | Queries registered local `.parquet` files via DuckDB (`<= 1 GB`). **Does NOT download remote Overture files automatically.** Skips cleanly on battery or `< 3 GB` free RAM. |
| **Direct URL List Intake** | Ready to Use (Local) | **Find Clients → Paste Website URLs** | Paste `https://domain.in` or `Name | https://domain.in | +91 ...` lines for immediate ingestion and website/contact research. |
| **CSV Spreadsheet Import & Duplicate Merge Review** | Ready to Use (Local) | **Find Clients → Upload CSV** & **Leads → Potential Duplicates** | Supports 14 mapped CSV columns, row error previews, fuzzy deduplication, and reversible **Merge Review**. |

---

## 3. Website Research, Owner Attribution & Lead Qualification

| Feature | Status | Where to Find It | Setup Needed / Notes |
|---|---|---|---|
| **6-State Website Check & Ownership Scoring** | **Needs Live Verification** | **Find Clients → Monitor** or **Lead Detail → Run Website Check** | Inspects HTTP/HTTPS, redirects, ownership score (`0–100`), viewport/HTTPS/stale signals, and never marks `NO_WEBSITE_FOUND` after a single timeout (`INSUFFICIENT_EVIDENCE` stays distinct until re-checked >= 6h apart). |
| **High-Value Subpage Scan & Owner/Role Attribution** | **Needs Live Verification** | **Lead Detail → Contacts** | Scans `/contact`, `/about`, `/team`, `/leadership`, `/founders` (up to 3 subpages) + JSON-LD to attach person names & titles (`Founder`, `Director`, etc.) alongside published emails/phones/WhatsApp. **Never guesses unprinted emails.** |
| **Technology Detectors (CMS, Booking, E-Commerce)** | **Needs Live Verification** | **Lead Detail → Evidence** | Detects WordPress, Shopify, Wix, booking widgets, payment gateways, and contact forms locally. |
| **PageSpeed Insights (Mobile) & Hidden RenderWindow** | **Optional / Needs Windows Verification** | **Lead Detail → Evidence** | Optional PSI speed check (30d cache, observational only) and sandboxed hidden Chromium **JS Render + Screenshot** (auto-blocked when free RAM `< 2 GB` or a heavy search/research job is running). |
| **Service-Agnostic Opportunity Matrix & Lead Score** | Ready to Use (Local) | **Leads** & **Lead Detail → Opportunities / Score** | Matches evidence signals against 9 cross-industry templates + category playbooks for *every* custom niche, producing transparent `0–100` scores with data-completeness penalties. |
| **11 Plain-English Quick Filters & Card/Table Views** | Ready to Use (Local) | **Leads** | Instant SQL quick filter chips (`Best Opportunities`, `No Website`, `Outdated Website`, `Verified Email`, `Follow-Up Due`, etc.) + Card/Table toggle. |

---

## 4. Outreach, Modes 1/2/3 & Compliance

| Feature | Status | Where to Find It | Setup Needed / Notes |
|---|---|---|---|
| **AI Drafting (Gemini → Groq → Ollama → Template)** | **Needs Configuration & Live Verification** | **Settings → AI Providers** & **Outreach** | DPAPI-encrypted Gemini & Groq keys; optional opt-in local Ollama (`>= 3,072 MB` RAM, serial lock); built-in **Deterministic Template Fallback** works completely offline. |
| **1-Page Mini-Audit PDF & Concept Preview PNG** | **Needs Windows Live Verification** | **Lead Detail → Outreach Drafts** | Offline Chromium `printToPDF` audit sheet and watermarked homepage mockup preview (`NO_WEBSITE_FOUND` only). |
| **WhatsApp & Phone Call Scripts (`wa.me` Safety Guard)** | Ready to Use (Local) | **Lead Detail → Outreach Drafts** | Copyable fact-grounded scripts + validated `https://wa.me/` opener (strictly human-clicked, never auto-sent). |
| **Gmail OAuth (`gmail.send` Default + Optional Readonly Opt-In)** | **Needs Configuration & Live Verification** | **Settings → Gmail Connection** | Default requests strictly **`gmail.send`**. Optional off-by-default toggle adds **`gmail.readonly`** reply-check consent when explicitly opted in by the user. |
| **Mode 1 & Mode 2 Human-Reviewed Sending** | **Needs Live Verification** | **Outreach → Emails & Approval Queue** | Claim confirmation + Lint guard + explicit draft approval + Send Now or queued **09:30–11:30** morning recipient window. |
| **Mode 3 Authorized Automatic Sending & Sequences** | Ready to Use (Local) / **Needs Live Send Verification** | **Outreach → Sending Modes & Automation Rules** | Opt-in only; requires `>= 3` reviewed test-batch emails; freezes SHA-256 **policy snapshot** (auto-suspends with notification if caps/footer/countries change); hard cap `<= 20/day`, `>= 120s` spacing; immutable `auto_send_execution_log`; pre-approved **Follow-Up Sequences** that stop immediately on reply, DNC, or **Pause All Sending**. |

---

## 5. Daily Automation, Recovery, Hardware Governance & Maintenance

| Feature | Status | Where to Find It | Setup Needed / Notes |
|---|---|---|---|
| **Daily Lead Drop & Windows Desktop Notifications** | **Optional / Needs Windows Scheduler Verification** | **Settings → Sending Rules** & **Home** | Automates Discover → Website Research → Contacts → Scoring → Draft Prep (never auto-sends unless Mode 3 campaign authorization active) and triggers Windows native Notification when leads/drafts are ready or Mode 3 pauses. |
| **Startup Crash Recovery & One-Click Home Resume** | Ready to Use (Local) | **Home → Continue Previous Search** | Reconciles interrupted jobs/runs on startup and lets you resume paused searches in 1 click without duplicate records. |
| **Ryzen 5 5500U / 16 GB Resource Governance** | Ready to Use (Local) | Automatic across Main + Worker | Serializes heavy tasks (`<= 1` DuckDB / RenderWindow / Ollama at once), drops DuckDB to `512MB–768MB` & `1–2` threads under battery or `< 6 GB` free RAM, and pauses background claims below `2048 MB` free RAM. |
| **CSV & 4-Sheet Excel `.xlsx` Export, SQLite Backup & Privacy Scrub** | Ready to Use (Local) / **Needs Windows Verification** | **Leads → Export** & **Settings → Backup & Restore / Privacy** | Formula-safe exports, hot `VACUUM INTO` backups with `PRAGMA quick_check`, and 12-month PII scrubbing keeping suppression/audit records intact. |

---

## 6. Deliberately Excluded From Scope

| Feature | Status | Reason |
|---|---|---|
| **Google Places / Paid Scraping APIs** | **Excluded (By Design)** | Zero ongoing API billing; relies strictly on open data (`OSM`, `Wikidata`, local Parquet, user URLs/CSVs). |
| **Automatic Remote Overture Parquet Downloads** | **Excluded (By Design)** | Bandwidth/reliability constraints on consumer laptops; only local registered `.parquet` files are queried. |
| **Hacker News / Reddit Intent Scraping** | **Excluded (By Design)** | Not part of local SMB client discovery workflow. |
| **Unreviewed / > 20/Day Mass Email Blasts** | **Excluded (By Design)** | Enforces `<= 20/day` cap, `>= 120s` interval, claim verification, opt-out compliance, and Emergency Pause. |
