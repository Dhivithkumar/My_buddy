# My Buddy AI — Complete User Guide

**Welcome to My Buddy AI**, a local-first Windows desktop application designed to help you **find real local businesses, inspect their websites, extract verified contact details, identify concrete improvement opportunities, and organize high-quality leads** — all stored privately on your own computer.

You do **not** need any programming, database, or AI background to use this guide. Every instruction uses the exact menus, buttons, tabs, and filters visible inside the application.

> [!NOTE]
> **Screenshots & Live Windows Verification Notice**
> Screenshots in this manual are marked as **`[Screenshot Placeholder]`** with exact control descriptions so you can identify everything on screen immediately. Where external services (such as live OpenStreetMap searches, Google PageSpeed Insights, Gmail OAuth, Groq/Gemini/Ollama, hidden Chromium screenshots/PDFs, or Windows Task Scheduler) have passed automated offline tests but not yet been live-verified on a desktop Windows run, this guide clearly labels them.
> See [FEATURE_AVAILABILITY.md](file:///C:/Users/dhivi/Desktop/My%20Buddy/docs/FEATURE_AVAILABILITY.md) for the full feature-by-feature status matrix, or [QUICK_START.md](file:///C:/Users/dhivi/Desktop/My%20Buddy/docs/QUICK_START.md) if you want a 10-minute walkthrough first.

---

## Table of Contents

1. [Chapter 1 — What My Buddy AI Is & How Lead Generation Works](#chapter-1--what-my-buddy-ai-is--how-lead-generation-works)
2. [Chapter 2 — Understanding Every Screen and Menu](#chapter-2--understanding-every-screen-and-menu)
3. [Chapter 3 — First-Time Setup Before Finding Leads](#chapter-3--first-time-setup-before-finding-leads)
4. [Chapter 4 — Creating Campaigns & Discovering Businesses (Tiruppur Example)](#chapter-4--creating-campaigns--discovering-businesses-tiruppur-example)
5. [Chapter 5 — Browsing Discovered Businesses & Cleaning Duplicates](#chapter-5--browsing-discovered-businesses--cleaning-duplicates)
6. [Chapter 6 — Researching Business Websites, Contacts & Evidence](#chapter-6--researching-business-websites-contacts--evidence)
7. [Chapter 7 — Qualifying Leads, Opportunities & Lead Scores](#chapter-7--qualifying-leads-opportunities--lead-scores)
8. [Chapter 8 — Managing Qualified Leads in the CRM](#chapter-8--managing-qualified-leads-in-the-crm)
9. [Chapter 9 — Setting Up AI Providers (Gemini, Groq, Optional Ollama & Templates)](#chapter-9--setting-up-ai-providers-gemini-groq-optional-ollama--templates)
10. [Chapter 10 — Preparing Mini-Audits, Previews & Safe Outreach](#chapter-10--preparing-mini-audits-previews--safe-outreach)
11. [Chapter 11 — Daily Lead Drop (Automated Daily Discovery)](#chapter-11--daily-lead-drop-automated-daily-discovery)
12. [Chapter 12 — Measuring Results & Exporting Leads (`Insights` & CSV/Excel)](#chapter-12--measuring-results--exporting-leads-insights--csvexcel)
13. [Chapter 13 — Backups, Privacy Cleanup & System Diagnostics](#chapter-13--backups-privacy-cleanup--system-diagnostics)
14. [Chapter 14 — Common Mistakes, Troubleshooting & Live Verification Checklist](#chapter-14--common-mistakes-troubleshooting--live-verification-checklist)

---

## Chapter 1 — What My Buddy AI Is & How Lead Generation Works

### 1.1 Primary Purpose: Evidence-Based Lead Generation

If you offer web design, digital marketing, booking systems, e-commerce setup, or business consulting, your hardest job is finding **real local businesses that actually need help** and verifying how to reach them without wasting hours on bad phone numbers or dead websites.

**My Buddy AI** solves this in six clear stages:

1. **Discover Businesses** — Pull real businesses for a target city and industry from OpenStreetMap (or import your own CSV list or registered Parquet extracts), automatically merging duplicates.
2. **Research Websites Safely** — Visit each candidate website to check whether it actually works, verify ownership signals, detect outdated technical issues, inspect what CMS/booking/store tools they already use, and optionally check mobile speed or capture a screenshot.
3. **Extract & Verify Contacts** — Pull published emails, phone numbers, and social links directly from websites and listings. **My Buddy AI never guesses email addresses** (for example, it never fabricates `info@domain.com` if that address was never seen).
4. **Match Opportunities** — Compare each business's observed website facts against your industry Playbook rules to pinpoint specific gaps (for example, *no website found*, *no direct booking flow*, or *outdated mobile layout*).
5. **Score & Qualify Leads (0–100)** — Rank every lead transparently across 6 weighted dimensions so the most relevant, reachable businesses float to the top.
6. **Organize, Export & Reach Out Safely** — Move qualified leads through your CRM, export clean Excel/CSV lists, create 1-page Mini-Audit PDFs or WhatsApp/call scripts, or send human-approved emails through Gmail.

### 1.2 Core Honesty & Safety Principles

You will notice three rules built into every screen:
- **Unknown stays unknown:** If a website times out once or an email isn't published, the app marks it honestly instead of guessing.
- **Facts stay separate from AI:** Your Business Detail screen stores raw **Evidence**, **Facts**, and AI-written copy separately. AI never creates verified facts.
- **Nothing sends without you:** Even with Gmail connected, you must verify factual claims, approve the draft, and pass a second confirmation screen before a single email leaves your account.

---

## Chapter 2 — Understanding Every Screen and Menu

When **My Buddy AI** opens, the screen is organized into **five beginner-friendly sections** on the left sidebar, plus two persistent safety & status bars:
- **Sticky Top Safeguard Bar:** Shows current daily limits (`Max 20 emails/day · Human approval required`) and an instant **Pause All Sending / Resume Sending** emergency button.
- **Left Sidebar Navigation (5 Main Sections):** **Home**, **Find Clients**, **Leads**, **Outreach**, **Settings**
- **Bottom Status Bar:** Displays friendly plain-language activity (`Ready`, `Working in background`, or `Paused to save computer memory`) and a quick link to System Settings.

> **[Screenshot Placeholder — Main Window & 5-Section Sidebar]**
> *How to capture on Windows:* Open My Buddy AI, maximize the window, press `Win + Shift + S`, capture the whole window, and save as `docs/screenshots/01-main-shell.png`.

### Quick Screen Directory

| Sidebar Section | Sub-Tabs / Panels | What You Use It For |
|---|---|---|
| **Home** | **Overview & Daily Focus** | Complete **Quick 2-Minute Setup** on first launch, jump with 4 quick action buttons, clear **Follow-Ups Due Now**, or click **Resume Search** on **Continue Previous Search** if an earlier search paused. |
| **Find Clients** | **Natural Search**, **Paste Website URLs**, **Upload CSV**, **Live Monitor**, **Past Searches**, **Saved Presets** | Describe who you want in plain English (`"Find 50 furniture stores in Tiruppur that do not have a website"`), add custom niches automatically, import URL lists or CSV spreadsheets, and watch qualified-goal progress. |
| **Leads** | **Card / Table View**, **Quick Filters**, **Potential Duplicates** *(plus **Lead Detail** 8-tab inspector)* | Browse discovered & qualified leads, filter with 1-click chips (**No Website**, **Outdated Website**, **Verified Email**, etc.), export CSV/Excel, review duplicate merges, and inspect individual research evidence & contacts. |
| **Outreach** | **Emails & Approval Queue**, **Sending Modes & Automation Rules**, **Do Not Contact List**, **Replies & Funnel Results** | Review AI/template email drafts, approve cited claims, send or queue emails, configure opt-in **Mode 3 Auto-Send** & **Follow-Up Sequences**, manage suppression rules, and inspect conversion funnel insights. |
| **Settings** | **My Business & Services**, **Search Sources**, **AI Providers**, **Gmail Connection**, **Sending Rules**, **Privacy & Data**, **Backup & Restore**, **Advanced Diagnostics** | Manage your business footer, quick-add starter services, configure OpenStreetMap contact email & source health, enter DPAPI-encrypted Gemini/Groq keys or local Ollama, connect Gmail (`gmail.send`), set Daily Lead Drop, run backups, and inspect system telemetry. |

---

## Chapter 3 — First-Time Setup Before Finding Leads

Before running your first search, spend 3 minutes in **Settings** and **Catalog** so your discovery jobs and outreach guardrails work smoothly.

> [!IMPORTANT]
> **Two Mandatory Prerequisites Before Discovery Works**
> 1. You must enter a real **Contact Email for User-Agent** in **Settings → Profile & Discovery** before OpenStreetMap Nominatim/Overpass lookups are allowed to run.
> 2. You must create at least **1 Active Service** in **Catalog → Services** before **Campaign Builder** lets you save a campaign.

### 3.1 Open the App on Windows

- **Installed app:** Open **My Buddy AI** from your Start Menu or Desktop shortcut (installed via `My Buddy AI Setup 0.1.0.exe`).
- **Developer mode (from source folder):** Open a terminal inside the project folder and run `npm run dev`.
- Confirm the bottom bar displays **`Worker: running`**.

### 3.2 Configure Your Business Profile & Discovery Limits

Go to **Settings → Profile & Discovery** in the left sidebar.

> **[Screenshot Placeholder — Settings: Business Profile & Rate Governor]**
> *How to capture on Windows:* Open **Settings → Profile & Discovery**, capture the top half showing **Business Profile & Signature**, **Signature & Footer Preview**, and **Discovery Rate Governor & Nominatim User-Agent**, and save as `docs/screenshots/02-settings-profile.png`.

1. **Business Profile & Signature**:
   - **Your Name \***: Enter your full name.
   - **Business Name \***: Enter your company or agency name.
   - **Physical Business Address \***: Enter your real mailing address (required so outreach emails include a compliant physical footer).
   - **Phone Number (optional)** & **Reply Contact Email (optional)**: Recommended so prospects know how to reply and Gmail displays your sender address.
   - **Email Signature**: Optional sign-off lines shown in the **Signature & Footer Preview** box on the right.
   - **AI Outreach Tone**: Pick `Consultative` (recommended default), `Direct`, or `Warm`.
   - **Default Outreach Language**: Default is `en`.
   - **Writing Style Examples**: Optional example opener sentences (one per line) used as compact tone guidance if AI drafting is enabled.
   - Click **Save Profile**.

2. **Discovery Rate Governor & Nominatim User-Agent**:
   - **Contact Email for User-Agent \***: Enter a real email you control (e.g., `owner@youragency.com`). OpenStreetMap requires a valid contact address in HTTP User-Agent headers. Without this email, area lookup and live Overpass queries stop with a configuration error.
   - **Nominatim Spacing (ms, min 1000)** and **Overpass Spacing (ms, min 5000)**: Keep the safe defaults (`1000` ms and `5000` ms) unless instructed otherwise.
   - **Overpass Primary Endpoint** / **Fallback Endpoint**: Leave default (`https://overpass-api.de/api/interpreter`).
   - Click **Save Governor Settings**.

3. **Outreach Country Allowlist & Sending Guardrails** *(further down the same page)*:
   - **Daily Send Cap (max 20)**: Defaults to `20` (cannot exceed 20/day).
   - **Minimum Spacing Between Sends (seconds, min 120)**: Defaults to `120` seconds (2 minutes).
   - **Allowed ISO Country Codes**: Enter 2-letter uppercase country codes separated by commas (for example, `IN` for India, or `IN, US, GB, AU`). Any prospect outside this list — or with an unknown country — is blocked from email sending.
   - Click **Save Outreach Guardrails**.

*(AI providers, Gmail OAuth, PageSpeed Insights, Daily Lead Drop, and Backups are on this same page too — you can skip them while focusing on lead discovery first and return in Chapters 9–13.)*

### 3.3 Create Your Services (`Catalog → Services`)

1. Click **Catalog → Services** in the left sidebar.
2. Notice the table starts empty (**0 services shipped by default**). Click **Add Service**.
3. Fill out the **Add Service** dialog:
   - **Service Code \***: Short lowercase identifier with no spaces (e.g., `website_redesign` or `business_website`).
   - **Service Name \***: Human-friendly name (e.g., `Local Business Website Setup`).
   - **Description \***: Clear summary of what you deliver and who it helps.
   - **Starting Price (optional)**: Leave blank or enter a number (0 or higher).
   - **Portfolio URLs (optional)**: One `http://` or `https://` link per line.
   - **Active (available for campaigns)**: Keep checked.
4. Click **Save Service**.

### 3.4 Review Playbooks (`Catalog → Playbooks`)

Click **Catalog → Playbooks** in the left sidebar to see the **5 built-in industry categories** and their opportunity matching rules. You do **not** have to edit anything here before running your first campaign — the default rules work out of the box. You can always customize problem summaries or add rules using **Form Editor** or **JSON View**, or click **Reset Default** to restore the original shipped file.

---

## Chapter 4 — Creating Campaigns & Discovering Businesses (Tiruppur Example)

**My Buddy AI** supports four ways to bring businesses into your database:
1. **Live Map Discovery** via **Campaign Builder** + **Discovery Monitor** (OpenStreetMap Nominatim + Overpass)
2. **CSV Spreadsheet Import** (**CSV Import** wizard)
3. **Single Manual Entry** (**Discovered Businesses → Add Manual Business**)
4. **Local Parquet Bulk Extracts** (Overture Maps / Foursquare OS via DuckDB — only if you download and register `.parquet` files manually)

### 4.1 Custom Niches & Natural-Language Search ("Furniture Stores in Tiruppur")

**My Buddy AI** ships with **5 built-in categories** (`dental`, `restaurant`, `real-estate`, `auto-workshop`, `textile-manufacturing`) **and** now creates custom niches automatically right from your search bar or **Find Clients**:

> [!TIP]
> **Finding Custom Niches Like "Furniture Stores in Tiruppur"**
> In **Find Clients → Describe Who You Want to Find**, type `"Find 50 furniture stores in Tiruppur that do not have a website"` and click **Fill Search Details**.
> - **My Buddy AI** automatically resolves `furniture-stores`, attaches OpenStreetMap tags (`shop=furniture`, `shop=interior_decoration`), configures Overture/Foursquare/Wikidata terms, seeds default opportunity matching rules, and runs in **`full_pipeline`** mode — checking batches until **50 matching no-website businesses** are verified (never silently filling quota with `INSUFFICIENT_EVIDENCE` sites).
> - You can also import your own spreadsheets via **Upload CSV** or paste URLs via **Paste Website URLs**.

### 4.2 Step-by-Step: Creating a Tiruppur Campaign in Campaign Builder

1. In the left sidebar under **Campaigns**, click **Campaign Builder** (or go to **All Campaigns** and click **New Campaign**).
   *(Note: If you have saved a template before, you can click **From Template** in **All Campaigns** or go to **Campaigns → Templates → Create Campaign**.)*

> **[Screenshot Placeholder — Campaign Builder (4-Step Wizard)]**
> *How to capture on Windows:* Open **Campaigns → Campaign Builder**, fill Step 1 with `IN` / `Tamil Nadu` / `Tiruppur`, capture, and save as `docs/screenshots/03-campaign-builder.png`.

2. **Step 1 · Where: Locations**:
   - **Campaign Name**: e.g., `Tiruppur Textiles & Manufacturing Q4` (or `Tiruppur Local Businesses`).
   - **Country**: `IN`
   - **State**: `Tamil Nadu`
   - **City**: `Tiruppur`
   - **MVP Limit Notice:** The current MVP allows **1 city/location per campaign** (`+ Add Location` hides automatically once 1 city is entered, and the discovery worker enforces a 1-location cap).
   - Click **Next →**.

3. **Step 2 · Who: Categories & Filters**:
   - Select **1 to 3 categories** from the built-in checkboxes (for Tiruppur, check **Textile/manufacturing**, and optionally **Restaurant** or **Real estate**). Trying to select a 4th category is blocked by the MVP 3-category limit.
   - **Target Count**: Enter `1` to `200` (default `50`). Start with `25` or `50` for your first test so it finishes quickly.
   - **Website Filter**:
     - **All** — Keep all businesses (best when starting out so you don't filter leads out before website research finishes).
     - **No website found** / **Exists** / **Inaccessible** / **Possibly outdated** / **No booking** — Focus filters used later when evaluating/qualifying campaign matches.
   - **Contact Requirement**:
     - **Any** (default) — Keep leads even before email/phone extraction.
     - **Email** or **Phone** — Require that contact type.
   - Click **Next →**.

4. **Step 3 · What: Services & Score**:
   - Tick one or more **Active Services** you created in Chapter 3.
   - **Minimum Score (0–100)**: Keep `0` on a new campaign so freshly discovered leads aren't hidden before scoring runs.
   - Click **Next →**.

5. **Step 4 · Review: Summary & Save**:
   - Verify your campaign name, city, categories, target count, and selected service(s).
   - Click **Save & Open Discovery Monitor** (or **Save Campaign** when editing a `draft`).

> [!NOTE]
> **Harmless Subtitle Text on All Campaigns Page**
> On **Campaigns → All Campaigns**, the page subtitle still says *"Business discovery execution will be enabled in Phase 2."* You can ignore that leftover Phase 1 note — discovery works completely today when you click **Discover / Monitor** on any campaign row.

### 4.3 Running & Controlling Discovery (`Campaigns → Discovery Monitor`)

After saving, you land on **Campaign Discovery Monitor** (also reachable anytime via **Campaigns → Discovery Monitor** or clicking **Discover / Monitor** in **All Campaigns**).

> **[Screenshot Placeholder — Campaign Discovery Monitor]**
> *How to capture on Windows:* Open **Campaigns → Discovery Monitor** for your Tiruppur campaign after clicking **Start Discovery**, capture the stage bar, counters, Phase 3/4/5 cards, and Recent Activity Log, and save as `docs/screenshots/04-discovery-monitor.png`.

1. Click **Start Discovery**.
2. Watch the progress stages at the top move through:
   - `validate` → Checks campaign bounds (1 city, 1–3 categories, 1–200 target).
   - `resolve_area` → Converts `Tiruppur, Tamil Nadu, IN` into map coordinates/bounding box using OpenStreetMap Nominatim (and caches it locally for reuse).
   - `overture_query` → Queries a local Overture Maps Parquet file if you manually registered one (otherwise cleanly records *"No local Overture Parquet extract cached; skipping Overture stage"*).
   - `fsq_query` → Queries a local Foursquare OS Parquet file if registered (otherwise cleanly skips).
   - `osm_topup` → Runs polite, rate-limited queries against OpenStreetMap Overpass for each selected category up to your Target Count.
   - `completed` → Finishes and unlocks **View Campaign Businesses**.
3. **Live Counters** update in real time:
   - **Retrieved** (total raw results fetched)
   - **Created** (new unique businesses saved)
   - **Duplicates** (exact/high-confidence matches automatically merged with existing businesses)
   - **Merge Review** (uncertain near-matches queued for your decision in Chapter 5)
   - **Skipped** / **Failed Calls**
4. **Controls When Something Happens:**
   - **Pause / Resume**: Safely pauses between batches and resumes from the last checkpoint without starting over.
   - **Retry Failed**: Retries after fixing a temporary internet outage or missing Settings email.
   - **Cancel**: Stops the active run cleanly.
   - **Manual Area BBox**: If Nominatim says an area name is *ambiguous* (multiple regions share a name) or returns *no matching area*, click **Manual Area BBox** and enter the minimum/maximum longitude and latitude box for your target area.
5. **Recent Activity Log** at the bottom displays the last 50 timestamped events so you always know why a stage succeeded, skipped, or failed.

### 4.4 Importing Your Own Lead List via CSV (`Campaigns → CSV Import`)

Use **CSV Import** whenever you already have a spreadsheet of businesses — including **Furniture stores in Tiruppur**, trade association lists, chamber of commerce directories, or local Google/marketplace exports you legally own.

1. Click **Campaigns → CSV Import** (or click **Import CSV** on **Discovered Businesses** / **Import CSV into Campaign** on **Discovery Monitor**).
2. Click **Select CSV File** and pick any UTF-8 `.csv` file.
3. Choose:
   - **Default Category**: Used for any row that doesn't have a mapped Category value (pick one of the 5 active categories; if your CSV has a custom `Category` column value like `furniture-stores`, that value is stored on the imported record).
   - **Default Country (ISO-2)**: e.g., `IN` (fallback when a row has no 2-letter Country column).
   - **Attach to Campaign**: Pick your target campaign (e.g., your Tiruppur campaign) so these leads appear alongside your campaign.
   - **Source / Attribution**: Short label describing where the spreadsheet came from (saved on **Source Provenance**).
4. **Map Your Columns** (14 supported fields):
   - **Required:** `Business Name *`
   - **Optional:** `Category`, `Address`, `City`, `State`, `Country`, `Latitude`, `Longitude`, `Website`, `Phone`, `Email`, `Source URL`, `External Source ID`, `Notes`.
   - *(Tip: If you provide coordinates, both `Latitude` and `Longitude` must be filled with valid numbers.)*
5. Click **Validate Mapping** to preview any row errors (e.g., blank business names or bad coordinates) before confirming the import.

### 4.5 Adding One Business Manually

From **Businesses → Discovered Businesses**, click **Add Manual Business**, enter **Business Name \***, pick **Category \***, optionally fill City, State, Country (`IN`), Address, Phone (`+91 ...`), Website URL, and Notes, and click **Save Business**.

### 4.6 Optional Local Parquet Extracts (For Power Users)

**My Buddy AI** does **not** download massive multi-gigabyte Overture or Foursquare datasets on its own. If you have downloaded regional `.parquet` extracts for India or another country:
1. Go to **Settings → Profile & Discovery → Local Parquet Dataset Extracts**.
2. Choose **Overture Maps Places** or **Foursquare OS Places**, fill in Release, Region (e.g., `IN`), and Licence, then click **Register Local Parquet File**.
3. During discovery, DuckDB queries your local extract super-fast in read-only mode (unless your laptop is on battery power or has less than 3 GB free RAM, in which case My Buddy AI automatically skips bulk Parquet to keep your PC responsive).

---

## Chapter 5 — Browsing Discovered Businesses & Cleaning Duplicates

### 5.1 The Prospects & Intelligence Table (`Businesses → Discovered Businesses`)

Click **Businesses → Discovered Businesses** in the left sidebar (or **View Campaign Businesses** in Discovery Monitor).

> **[Screenshot Placeholder — Discovered Businesses Table]**
> *How to capture on Windows:* Open **Businesses → Discovered Businesses**, apply a Campaign filter after running discovery & scoring, and save as `docs/screenshots/05-businesses-table.png`.

Each row shows:
- **Checkbox** (to select rows on the page for Excel/CSV export)
- **Business** (Display name + last updated date; optional `merged` pill if `Include merged` is checked)
- **Category**
- **Area** (City, Country code)
- **Website** (Color-coded badge, or `Unchecked` if research hasn't run yet)
- **Best Contact** (Highest-priority email, phone, WhatsApp, or social handle + verification badge, or `None usable`)
- **Top Opportunity** (Best matched opportunity + `high`/`med`/`low` confidence + `Possible need` pill if category-inferred)
- **Score (0–100)** (Click the blue score button e.g. `72/100 (v1)` to expand a quick summary reason right inside the table, or `Not scored` if unscored)
- **Stage** (Current CRM stage e.g. `Discovered`, `Qualified`, `Sent`)
- **Details → Inspect** (Opens full **Business Detail**)

Use **Previous** and **Next** at the bottom to step through pages.

### 5.2 Cleaning Near-Duplicate Businesses (`Businesses → Merge Review`)

During discovery or CSV import, **My Buddy AI** automatically links obvious duplicates (same external ID, exact domain + phone, or strong name + address match). When two listings are *probably* the same business — for example, `"Sri Murugan Textiles"` and `"Murugan Textile Mills"` located 35 meters apart — they are held safely in **Merge Review** so nothing is accidentally overwritten.

1. Click **Businesses → Merge Review** in the left sidebar.
2. Inspect each pair side by side: **Existing Business** vs. **Candidate Duplicate**, along with **Similarity** score and **Distance (m)**.
3. Choose one action:
   - **Keep Separate**: Keeps both businesses as independent leads.
   - **Confirm Merge**: Merges the candidate into the existing business, combining its source provenance.
4. **Changed your mind later?** Open the surviving business → scroll to **Merged Child Records** → click **Reverse Merge** to split it back out cleanly.

---

## Chapter 6 — Researching Business Websites, Contacts & Evidence

Great lead generation depends on knowing what is *actually* true about a business's online presence.

### 6.1 Running Website Research

You can research websites either:
- **For an entire campaign:** Go to **Campaigns → Discovery Monitor**, scroll to **Website Research**, and click **Run Website Research**.
- **For one business at a time:** Open **Business Detail** (via **Inspect**) and click **Run Website Check** in the top research bar.

**Optional Checkboxes Explained (Beginner Recommendations):**
- **Recheck due (6h)/stale (>30d) only** *(Discovery Monitor)*: Leave **checked** when updating an existing campaign so you don't waste time re-checking sites checked an hour ago. Uncheck if you want to force checking every lead.
- **Probe candidate domains (.in/.com)** *(optional)*: Only enable when a business has **no listed website URL** and you want the app to cautiously test likely `.in`/`.com` guesses based on its business name.
- **Query crt.sh CT logs** *(optional)*: Queries public SSL Certificate Transparency logs (`crt.sh`) to look for domains associated with the name. Adds a polite 5-second spacing per lookup, so leave unchecked for fast initial scans.
- **Probe URL Only / Confirm Official Website**: On **Business Detail**, paste any URL you found yourself (e.g., from a Google search or visiting card) into `Enter verified official website URL (https://...)` and click **Probe URL Only** to scan it automatically, or **Confirm Official Website** to confirm ownership directly.
- **Mark No Website**: Confirm manually that the business has no official website.

### 6.2 Understanding the 6 Website Classifications

On **Discovered Businesses** and the **Evidence** tab, every researched site receives one of **6 honest classifications**:

| Label Shown in App | What It Actually Means for Lead Generation |
|---|---|
| **Confirmed Official Website** | Live reachable website with strong ownership signals (`>= 60` ownership score) matching the business name, city, phone, or official listing. |
| **Confirmed (Possibly Outdated)** | Confirmed official website showing **2 or more outdated cues** (missing HTTPS, missing mobile viewport tag, stale copyright year, or outdated structure). **Strong redesign lead!** |
| **Found (Unverified Ownership)** | Website loaded with partial ownership signals (`25–59` score). Review the **Evidence** tab to confirm it belongs to this business rather than a directory or similarly named company. |
| **Website Inaccessible (>=2 attempts)** | A previously listed candidate website failed or timed out across **at least 2 attempts at least 6 hours apart**. Strong repair/rebuild opportunity! |
| **No website found in checked sources.** | Checked directories and signals found no official website (third-party directories, Facebook/Instagram pages, Justdial, Maps links, etc. on the denylist do **not** count as an owned company website). **Top website-creation lead!** |
| **Insufficient Evidence** | First check failed/timed out or evidence is inconclusive (`< 2` attempts `< 6h` apart). **My Buddy AI refuses to guess** `"No website found"` on one bad network timeout — wait 6 hours and re-run **Run Website Research** (or verify manually). |

### 6.3 Inspecting Technical Evidence (`Business Detail → Evidence` Tab)

Click **Inspect** on any business to open **Business Detail**. The first tab is **Evidence**.

> **[Screenshot Placeholder — Business Detail: Evidence & Tech Detectors]**
> *How to capture on Windows:* Open any researched business (`Inspect`), view the **Evidence** tab showing Ownership Score breakdown, PageSpeed card, and Tech Detectors, and save as `docs/screenshots/06-business-evidence.png`.

What you can see and do on the **Evidence** tab:
1. **Checked Websites & Ownership Score (`0–100`)**: Expand **View Ownership Score Signals** to see every point added or subtracted (e.g., matching phone on homepage, city name, business name in title/heading, or directory domain penalty).
2. **PageSpeed Insights (Mobile Speed — Observational Only)**:
   - Click **Run Mobile PSI** (top right of Checked Websites, or **Refresh PSI** later).
   - Displays **Performance (0–100)**, **FCP**, **LCP**, **CLS**, and **TBT**, cached locally for **30 days**.
   - **Important:** PageSpeed is **observational only** — it gives you concrete proof for your client audit or conversation, and **never** changes website classification or your Phase 4 Lead Score.
   - *(Note: Live Google PSI API calls have not been live-verified inside the sandbox — test this button once on Windows. Works without an API key under shared Google quotas, or add your own PSI key in **Settings**.)*
3. **Technology & Stack Detectors**:
   - Inspects headers, scripts, iframes, and forms automatically to show detected **CMS / Builder** (WordPress, Shopify, Wix, etc.), **Online Booking** tools, **E-Commerce** platforms, and **Payment Providers**.
4. **Sandboxed JS Render & Screenshots (`Run JS Render + Screenshot`)**:
   - If a modern JavaScript website looked blank during normal HTML fetching, click **Run JS Render + Screenshot**.
   - Opens an invisible, domain-locked browser window, waits for the page to render, captures a viewport screenshot, and re-runs HTML detectors on the rendered page.
   - To remove an image later, click **Delete Screenshot File** — the file is deleted from disk and the deletion is recorded cleanly in the audit log (`Screenshot deleted (metadata preserved)`).
   - *(Note: Requires live verification on your Windows PC.)*
5. **Add Manual Evidence Note**:
   - Record anything you directly verified by phone or browser (e.g., *"Called reception; confirmed they have no website and take orders on WhatsApp"*).
6. **Observation Timeline**:
   - Filter every recorded evidence item by type (`http_check`, `html_signal`, `detector`, `psi_mobile`, `js_render`, `screenshot`, `dns_mx`, `ct_lookup`, `osm_tag`, `manual_note`) and inspect the raw evidence JSON.

### 6.4 Contacts Tab (`Verified` vs. `Unpublished` Contacts)

Switch to the **Contacts** tab to see all emails, phone numbers, WhatsApp contacts, and social profiles found for the business.

Every contact shows a verification badge explaining how much you can trust it:

| Badge Label | Can It Receive Email? | What It Means |
|---|---|---|
| **Verified (Human Confirmed)** | **Yes** | You manually clicked **Confirm** on this contact. |
| **Verified (Published on Official Site)** | **Yes** | Found directly published on the business's confirmed official site (or verified source evidence). |
| **MX Present (Unpublished)** | **No** (not until published/confirmed) | Domain can receive mail, but this exact email wasn't confirmed on the official site. |
| **Domain Exists Only** | **No** | Domain resolves, email unverified. |
| **Syntax Valid (Unverified)** | **No** | Imported raw string only — verify before using. |
| **Invalid / Blocked** | **No** | Marked invalid or matches suppression rules. |

Actions on each contact:
- **Confirm**: Marks a valid contact as **Human Confirmed** (for emails you verified yourself).
- **Set Primary**: Chooses the default recipient used when drafting outreach.
- **Mark Invalid**: Hides bad/bounced numbers or emails so they stop counting toward lead score or drafts.

### 6.5 Facts Tab & Source Provenance Tab

- **Facts tab (`Stored Facts`)**: Shows every structured fact (`has_booking_widget`, `has_https`, `official_website_url`, etc.), highlights **conflicting facts** in an alert banner, flags **facts older than 30 days** for recheck, and lets you **Verify** or **Reject** any fact.
- **Source Provenance tab**: Shows raw OpenStreetMap, CSV, or Parquet records, licence tags (`ODbL`, `user_provided`, etc.), and attribution strings.

---

## Chapter 7 — Qualifying Leads, Opportunities & Lead Scores

Once discovery and website research finish, run **Opportunities & Scoring** so **My Buddy AI** turns raw evidence into actionable leads.

- **For an entire campaign:** On **Campaigns → Discovery Monitor**, click **Run Opportunities & Scoring**.
- **For one business:** Open **Business Detail** and click **Recalculate Opportunities & Score**.

### 7.1 Reading Matched Opportunities (`Business Detail → Opportunities` Tab)

Each card on the **Opportunities** tab explains *why* you should reach out to this business:
- **Evidence-Backed** (green badge) vs. **Inferred (Possible Need)** (amber badge):
  - *Evidence-Backed* means real observed facts triggered the rule (e.g., confirmed site lacks HTTPS or direct booking/RFQ form).
  - *Inferred (Possible Need)* means the lead looks promising based on category defaults (e.g., *No official website found*), though manual confirmation is recommended.
- **Confidence (`high` / `med` / `low`)** + **Confidence Basis**: Plain-English explanation of what evidence backed the match.
- **Supporting Facts / Evidence links**: Clickable links jumping straight to the exact **Facts** or **Evidence** records.
- **Missing Information to Confirm or Upgrade**: Specific gaps that, once confirmed, make your pitch stronger (e.g., *Direct restaurant phone or email missing*).

### 7.2 Understanding the 0–100 Lead Ranking Score (`Score` Tab)

On the **Score** tab, **My Buddy AI** computes a transparent ranking score (`weights v1`, summing to **100 points**) across **6 dimensions**:

| Score Dimension | Max Weight | How Points Are Earned |
|---|---:|---|
| **1. Service Fit** | **25** | Matches your active services via playbook rules: High confidence (`25`), Medium (`15`), Low (`5`), None (`0`). |
| **2. Website Opportunity** | **20** | `No website found` (`20`), `Possibly outdated` (`18`), `Website inaccessible` (`14`), `Found unverified` (`8`), `Confirmed modern website` (`4`), `Insufficient evidence / unchecked` (`0`). |
| **3. Contact Quality** | **20** | Sendable verified email (`20`), Usable phone/WhatsApp (`12`), Social profile only (`6`), None usable (`0`). |
| **4. Research Completeness** | **15** | `3.75` points for each of the 4 known pillars: website classification, usable contact, active category, valid address. |
| **5. Legitimacy** | **10** | Full `10` points when address, non-suppressed phone, active category, and primary source (`OSM`/`Overture`/`Foursquare`/`manual`) are all corroborated; otherwise `0`. |
| **6. Geographic Fit** | **10** | Coordinates inside campaign city box (`10`), within 25 km neighboring zone (`5`), outside or unknown (`0`). |

*(Note: Unscored businesses show **Not scored** — never fake `0`. Previous score recalculations are preserved under **Score Version & Recalculation History**.)*

### 7.3 Practical Filter Recipes for Finding Your Best Leads

Go to **Businesses → Discovered Businesses** and try these ready-to-use filter combinations:

1. **Ready-to-Email High-Priority Leads:**
   - **Campaign:** Your target campaign (e.g., Tiruppur)
   - **Contact Tier:** `Sendable Verified Email`
   - **Min score:** `60`
   - **Sort:** `Sort: Highest Score First`

2. **Businesses Needing Their First Website (Call / WhatsApp Pitch):**
   - **Website State:** `No website found in checked sources.`
   - **Contact Tier:** `Phone / WhatsApp Only`
   - **Sort:** `Sort: Highest Score First`

3. **Businesses With Broken or Outdated Websites:**
   - **Website State:** `Confirmed (Possibly Outdated)` *(or check `Website Inaccessible (>=2 attempts)` separately)*
   - **Min score:** `50`
   - **Sort:** `Sort: Best Opportunity Confidence`

---

## Chapter 8 — Managing Qualified Leads in the CRM

**My Buddy AI** includes a built-in lightweight CRM inside **Business Detail → CRM & Activity** and **Daily Work → Today**.

> **[Screenshot Placeholder — Business Detail: CRM & Activity Tab]**
> *How to capture on Windows:* Open a qualified prospect, click the **CRM & Activity** tab, and save as `docs/screenshots/07-crm-activity.png`.

### 8.1 Moving Leads Through the 8 CRM Stages

Every business starts at **`Discovered`**. From **CRM & Activity → CRM Stage**, click the available stage buttons to move a lead forward cleanly:

```
Discovered → Qualified → Drafted → Sent → Replied → Meeting → Won
                                                             ↘ Lost (with required reason; can Reopen later)
```

- When you find a good fit during lead qualification, click **`Move → Qualified`**.
- Clicking **Mark Lost** asks for a clear reason (for example, *Already has an in-house agency* or *Permanently closed*), which helps your **Insights** analytics later. Lost leads can always be reopened later via **Reopen → ...**.

### 8.2 Adding CRM Notes & Scheduling Follow-Up Reminders

Inside **CRM & Activity**:
- **Add CRM Note**: Type call summaries, owner names, reception hours, or next steps and click **Add Note**.
- **Schedule Follow-Up Reminder**: Pick **Due Date & Time (Local)** and an optional **Reminder Note**, then click **Add Reminder**. You can mark reminders **Done** or **Cancel** directly from this list.

### 8.3 Working Your Daily Follow-Up Queue (`Daily Work → Today`)

Click **Daily Work → Today** in the left sidebar at the start of your day:
- The amber badge on **Today** shows how many reminders are due right now (`Overdue` + `Due Today`).
- Reminders are grouped into **Overdue Reminders**, **Due Today**, and **Upcoming Reminders**.
- On any card, click **Open Prospect** to jump straight to that business, **Mark Complete** when finished, or **Reschedule** (one-click **`+1 Day (10:00)`**, **`+3 Days (10:00)`**, **`+1 Week (10:00)`**, or custom date/time + reason).

### 8.4 Logging Prospect Replies Manually (`Manual Reply Log`)

Because **My Buddy AI** uses `gmail.send` permission **only** and **never reads your Gmail inbox**, you log prospect replies manually when someone responds to an email you sent from the app:

1. Open the business → **CRM & Activity** → scroll to **Manual Reply Log**.
2. Pick the **Original Sent Email** from the dropdown.
3. Choose **Reply Outcome**:
   - `Interested`
   - `Not interested`
   - `Meeting requested`
   - `Asked for more information`
   - `Not now`
   - `Unsubscribe / Opt-out`
   - `Other`
4. Confirm **Reply Date**, add optional **Notes**, and click **Record Reply**.
5. Made a mistake? Click **Correct Reply** on the logged entry, provide a **Reason for Correction**, and save — the previous record stays preserved as `superseded` for full auditability.

---

## Chapter 9 — Setting Up AI Providers (Gemini, Groq, Optional Ollama & Templates)

> [!TIP]
> **Do You Need AI to Generate Leads?**
> **No.** Business discovery, website checking, contact extraction, CMS/booking detection, opportunity matching, lead scoring, CSV/Excel exports, and deterministic message templates all work **without** configuring Gemini, Groq, or Ollama. AI is strictly an optional writing assistant for email outreach copy.

### 9.1 How AI Providers Work & Priority Order

When generating email outreach drafts, **My Buddy AI** follows an automatic fallback chain:

1. **Google Gemini** — Primary cloud provider (default model: `gemini-2.5-flash-lite`)
2. **Groq Cloud AI** — Secondary cloud fallback if Gemini hits quota, rate limits, timeouts, or temporary errors (default model: `llama-3.3-70b-versatile`)
3. **Local Ollama** — Optional private local AI (default model: `qwen3:1.7b`), used **only** if you install Ollama separately and opt in
4. **Deterministic Template Fallback** — Always available offline with zero external keys

**Safety Guarantee:** AI **only** fills short message slots using stored, verified database facts. Every draft still goes through strict validation (`Outreach Lint Check`) and human approval before sending.

### 9.2 Configuring Gemini, Groq, or Ollama (`Settings → Profile & Discovery`)

Scroll down **Settings → Profile & Discovery** to the integration cards:

1. **Selecting Primary Drafting Mode (`AI Outreach Drafting` card):**
   - Pick your preferred **Drafting Mode**:
     - `Google Gemini Primary (+ Groq / Ollama Fallback)` *(default)*
     - `Groq Cloud (OpenAI-Compatible)`
     - `Local Ollama Qwen3 (Opt-In)`
     - `Deterministic Template Only`
   - To use **Gemini**: paste your Gemini API key (`AIza...`), click **Save AI Settings** (keys are encrypted in Windows DPAPI via Electron `safeStorage` — never stored in plain text), then click **Test AI Connection**.

2. **Setting Up Groq Cloud AI (Secondary Fallback or Primary):**
   - Check **Enable Groq as secondary cloud fallback provider**.
   - Select one of the supported models (`llama-3.3-70b-versatile`, `llama-3.1-8b-instant`, `meta-llama/llama-4-scout-17b-16e-instruct`, `qwen/qwen3-32b`) or enter a **Custom Model ID**.
   - Paste your Groq API key (`gsk_...`), click **Save Groq Settings** (badge updates to `Configured (Encrypted ✓)`), then click **Test Groq Connection**.

3. **Setting Up Optional Local Ollama:**
   - **Never required.** Do not install unless you specifically want offline local AI drafting.
   - Install Ollama separately from `ollama.com`, run `ollama pull qwen3:1.7b`, and set `OLLAMA_NUM_PARALLEL=1`.
   - Enable the opt-in checkbox (`127.0.0.1:11434` loopback only). **My Buddy AI** automatically verifies at least **3,072 MB free RAM** before running Ollama and pauses Ollama if RAM drops or heavy rendering/DuckDB tasks run.
   - Click **Save Ollama Settings** → **Test Ollama Server**.

*(Note: Gemini, Groq, and Ollama have passed automated offline/mocked tests, but live API connections still require testing once on your Windows machine.)*

---

## Chapter 10 — Preparing Mini-Audits, Previews & Safe Outreach

Open any business and click **Outreach Drafts** (or open **Outreach & CRM → Outbox & Drafts** in the sidebar).

### 10.1 Generating Client Deliverables (`Outreach Drafts` Tab)

1. **1-Page Mini-Audit PDF (`Export 1-Page Mini-Audit PDF`)**:
   - Generates a clean 1-page printable audit report strictly from verified/observed facts and optional PSI metrics, then opens a Windows Save dialog. *(Needs live PDF visual check on Windows.)*
2. **Concept Preview Mockup PNG (`Generate Concept Preview PNG`)**:
   - Available **only** when a business is classified as **`NO_WEBSITE_FOUND`**.
   - Renders an offline, clearly labelled concept preview image using strictly sourced business metadata. Click **Mark Reviewed** after inspecting it.
3. **WhatsApp & Phone Call Scripts (Local Copy Only)**:
   - Enter an optional **follow-up cue** and click **Generate WhatsApp Draft** or **Generate Call Script**.
   - Edit the script inline (`Save Edits`), click **Copy Text** to paste into WhatsApp Desktop or your phone dialer, or click **Open wa.me Link** (available when a valid E.164 phone number exists) to pre-fill a chat in WhatsApp. **My Buddy AI never sends WhatsApp messages automatically.**

### 10.2 Reviewing, Approving & Sending Email Drafts (`Outbox & Drafts`)

Generate an email draft either for **one business** (**Outreach Drafts → Generate Email Draft**) or for the **top 10 leads** in a campaign (**Discovery Monitor → Generate Batch Drafts (Top 10)**).

Then go to **Outreach & CRM → Outbox & Drafts**:

> **[Screenshot Placeholder — Outbox & Claim Review Modal]**
> *How to capture on Windows:* Open **Outreach & CRM → Outbox & Drafts**, click **Review & Edit** on a draft, and save as `docs/screenshots/08-outbox-review.png`.

1. Use the 7 tabs along the top: **Awaiting Review**, **Approved Ready**, **Scheduled / Review**, **Sent**, **Failed**, **Suppressed**, **All Drafts**.
2. Click **Review & Edit** on any draft. Inside the review modal, **every email must clear 4 safety gates**:
   - **Gate 1 — Factual Claims Linked to Evidence:** Review each factual sentence. Click **Confirm Claim** on each valid claim (or **Remove** any claim you don't want). Stale (>30 days) or rejected/superseded claims show `Blocked / Stale` and cannot be confirmed.
   - **Gate 2 — Outreach Lint Check:** Automatically blocks invented revenue claims (e.g., *"₹50,000 monthly revenue"*), banned exaggerated claims (e.g., *"your website is broken"*, *"you are losing customers"*), and checks for your required physical business address & opt-out line in the footer.
   - **Gate 3 — Explicit Draft Approval:** Click **Approve Draft** (if you edit the Subject or Body and click **Save Changes**, previous approval is automatically cleared so you re-review your edits).
   - **Gate 4 — Final Explicit Send Confirmation:** Click **Review & Send via Gmail**, inspect the recipient, subject, remaining daily sends (`x/20`), and any **90-day recent contact warning**, then choose:
     - **Confirm & Send Now**: Sends immediately via Gmail.
     - **Queue for 09:30–11:30 Recipient Window**: Holds the email to send only during **09:30–11:30 local morning hours** in the prospect's coordinate timezone. *(Automatically holds for **Manual Review** if coordinate timezone confidence is low, country tier requires manual review, or a UK business lacks a human-verified corporate entity proof note.)*

### 10.3 Outreach Sending Modes (Mode 1, Mode 2, Mode 3 Auto-Send) & Follow-Up Sequences

Open **Outreach → Sending Modes & Automation Rules** to choose your exact comfort level:
- **Mode 1 (`draft_only`) & Mode 2 (`review_and_send`):** You manually review, approve claims, approve drafts, and send now or queue for `09:30–11:30` local morning delivery.
- **Mode 3 (`authorized_auto_send` — Strict Opt-In):** After reviewing and approving **at least 3 test-batch emails**, you may authorize automatic sending for a specific campaign. Mode 3 hashes your business footer profile, allowed countries, and send limits into a locked SHA-256 **policy snapshot** (`auto_send_authorization`). Editing those policies later automatically **suspends Mode 3** and pops a desktop alert until you review & re-authorize. All evaluations write an immutable trace in `auto_send_execution_log`, capped strictly at `<= 20/day` and `>= 120s` apart.
- **Follow-Up Sequences:** Pre-approve a polite 1–2 step follow-up sequence per campaign. Any prospect reply, Suppression List entry, Do-Not-Contact mark, or clicking the sticky top-bar **Pause All Sending** button halts follow-ups immediately.

### 10.4 Connecting Gmail & Suppression List

- **Connecting Gmail:** In **Settings → Gmail Connection**, enter your **Google OAuth Desktop Client ID** (and Secret if configured), then click **Connect Gmail**. Your browser opens a local `127.0.0.1` sign-in requesting **`gmail.send` ONLY** by default. *(An optional, off-by-default checkbox lets you also include **`gmail.readonly`** reply-check consent if desired.)*
- **Suppression List (`Outreach → Do Not Contact List`):** Add any **Email**, **Domain**, or **Phone** (`Manual DNC`, `Opt-Out (STOP)`, `Bounce`, `Complaint`) to guarantee that business/contact can never receive outreach across any campaign.

---

## Chapter 11 — Daily Lead Drop (Automated Daily Discovery)

**Daily Lead Drop** lets **My Buddy AI** automatically discover and prepare a fresh daily batch of leads (targeting up to **~30 fresh qualified leads** and **10–20 drafts awaiting review**) from a prioritized list of markets.

1. Open **Settings → Profile & Discovery** and scroll to **Daily Lead Drop & Windows Task Scheduler**.
2. Under **Market Rotation Configuration**, add **(Country, City, Category)** cells — for example: `IN`, `Tiruppur`, `Tamil Nadu`, `textile-manufacturing` (use **Up** / **Down** to set priority order, or **Enable/Disable** and **Remove**).
3. Under **Country Compliance Tiers (Audited)**, verify which countries are **Allow by Default (`IN, US, GB, AU`)**, **Manual Approval per Lead (`AE, SG, NZ, ZA`)**, or **Excluded**, tick the acknowledgment box, and save if updated.
4. Click **Enable Daily Lead Drop**:
   - In the installed Windows app, this registers a scheduled task (`MyBuddyAI-DailyLeadDrop` passing `--daily-lead-drop`) to run at Windows login. Use **Verify / Repair Scheduler** if you move the app or inspect **OS Task Status**. *(Note: Live `schtasks.exe` execution needs verification on your Windows PC; in `npm run dev` mode, use **Run Daily Cycle Now** / **Run Daily Cycle** on the **Today** page instead.)*
5. **Power & RAM Protection:** If your laptop is running on **battery**, has **< 3 GB free RAM**, or hits API quota limits, Daily Lead Drop skips heavy discovery cleanly and shows an exact explanation on **Today → Daily Lead Drop Summary**.

---

## Chapter 12 — Measuring Results & Exporting Leads (`Insights` & CSV/Excel)

### 12.1 Analytics & Reply Learning (`Outreach & CRM → Insights`)

Click **Outreach & CRM → Insights** in the left sidebar (filter by **All Campaigns** or a specific campaign):

> **[Screenshot Placeholder — Insights & Funnel Analytics]**
> *How to capture on Windows:* Open **Outreach & CRM → Insights** and save as `docs/screenshots/09-insights-analytics.png`.

- **Top KPI Cards:** Distinct Prospects, Overall Win Rate (`Won / Discovered`), Replied Avg Score vs. Non-Replied Avg Score, and Marked Lost count.
- **Outreach Funnel:** Shows distinct prospects reaching each CRM stage and step conversion rates (failed email sends are excluded from `Sent`).
- **Reply Rate by Category & Outreach Angle:** Shows which industries and pitches actually generate replies.
- **Top Recorded Lost Reasons:** Summarizes why deals were lost.
- **Explainable Reply Learning & Weight Suggestions:** Shows active scoring weights (`v1`) and waits until at least **100 confirmed sent emails** exist before proposing small (`<= 5` point) weight adjustments. Suggestions **never apply automatically** — you must inspect the sample size, uncertainty note, and click **Accept** or **Reject**.

### 12.2 Exporting Leads to Excel (`.xlsx`) or CSV (`Businesses → Discovered Businesses`)

1. Apply any filters you want on **Businesses → Discovered Businesses** (or tick checkboxes beside specific leads).
2. Click **Export CSV / XLSX**.
3. Choose **Scope** (`All matching current filters` or `Selected rows on this page`).
4. Choose **Format**:
   - **Excel Workbook (.xlsx — 4 tabs)**: Creates four formatted sheets — `Prospects`, `Contacts`, `Score Breakdown`, and `Notes & Activity` — with source attribution and spreadsheet formula-injection protection.
   - **CSV (UTF-8 BOM)**: Clean single-sheet CSV compatible with Microsoft Excel and Google Sheets.
5. Click **Choose Save Location...** and save the file.

---

## Chapter 13 — Backups, Privacy Cleanup & System Diagnostics

### 13.1 Creating & Restoring Database Backups

In **Settings → Profile & Discovery → SQLite Database Backup & Verified Restore**:
- Click **Create Backup Now** to create a live snapshot (`VACUUM INTO`) verified with `PRAGMA quick_check` while keeping the app running.
- To restore: click **Choose & Validate Backup to Restore...**, pick a backup file, inspect the integrity/business count check, type **`RESTORE`** in all caps, and click **Confirm & Restore Database**. **My Buddy AI** always saves a pre-restore safety backup first.

### 13.2 Data Retention & Single-Prospect Privacy Deletion

- **12-Month Retention Sweep** (**Settings → Data Retention**): Finds `Lost` or never-qualified `Discovered` prospects `>= 12 months` old, previews the count, and after ticking **Confirm irreversible PII removal** + clicking **Run Confirmed Retention Cleanup**, scrubs names, contacts, and screenshots/PDF artifacts while keeping suppression entries (so opted-out contacts stay blocked) and anonymized audit logs.
- **Single-Prospect Removal** (**Business Detail → CRM & Activity → Delete Personal Data**): Scrubs one prospect's personal data on request using the same safe rule.

### 13.3 Diagnostics & Auto-Updates (`System → Worker & Diagnostics`)

Click **System → Worker & Diagnostics** to inspect:
- Security badges: **`Node Isolated`**, **`Typed Preload OK`**, **`Auto-Updates: Disabled`**, and backup freshness.
- **Durable Background Job Queue**: Inspect recent jobs, retry counts, errors, and results.
- **Footer Memory Guard**: If free Windows RAM gets low, `Memory Guard: PAUSED` pauses heavy discovery/render jobs cleanly until RAM recovers.

---

## Chapter 14 — Common Mistakes, Troubleshooting & Live Verification Checklist

### 14.1 Common Beginner Issues & Exact Fixes

| Symptom / Message | Likely Cause | Exact Fix |
|---|---|---|
| **Cannot create a campaign yet** | No active service created yet (app ships with `0` services). | On **Home → Quick Setup** or **Find Clients**, click **Quick-Add Starter Services**, or open **Settings → My Business & Services → Add Service**. |
| **"Contact email is required for Nominatim/Overpass User-Agent..."** or Overpass skipped | Missing contact email in Search Sources settings. | Complete **Quick 2-Minute Setup** on **Home**, or go to **Settings → Search Sources**, enter a real email, and click **Save Governor Settings**. |
| **Searching a custom industry like "Furniture stores"** | Works automatically via **Find Clients** NL Search! | Type `"Find 50 furniture stores in Tiruppur that do not have a website"` in **Find Clients → Describe Who You Want to Find** and click **Fill Search Details** — My Buddy AI creates the custom niche & rules automatically, or lets you paste URLs / upload CSV. |
| **"Nominatim returned multiple ambiguous matches..."** | City/region name matched multiple places worldwide. | Always fill **Country** (`IN`) and **State** (`Tamil Nadu`), or click **Manual Area BBox** on **Discovery Monitor** to enter coordinates directly. |
| **Overture & Foursquare stages say skipped** | Normal! Local `.parquet` extracts are optional and not auto-downloaded. | OpenStreetMap Overpass still runs cleanly in the next stage, or register local extracts under **Settings → Local Parquet Dataset Extracts**. |
| **Site shows `Insufficient Evidence` instead of `No website found`** | Site failed/timed out once; rule requires `>= 2` checks `>= 6h` apart. | Wait at least 6 hours and click **Run Website Research** again (or verify manually via **Confirm Official Website** / **Mark No Website**). |
| **`Approve Draft` button disabled in Outbox** | Missing verified email, unconfirmed claim(s), Lint blocker (missing physical footer address or banned phrase), or suppressed recipient. | Confirm all claims in the modal, fix any red Lint blocker, verify your Physical Address in **Settings → Profile**, and ensure recipient email is `Verified`. |
| **Local Ollama pauses or refuses to run** | Less than `3,072 MB` free Windows RAM, or Ollama isn't running locally with `qwen3:1.7b`. | Close heavy apps, make sure Ollama is running on `127.0.0.1:11434`, or switch **Drafting Mode** to Gemini/Groq/Template. |
| **Daily Lead Drop scheduler says "Dev mode (manual runs only)"** | Running `npm run dev` instead of installed Windows build. | Install via `release\My Buddy AI Setup 0.1.0.exe` for Windows login scheduling, or click **Run Daily Cycle Now** manually. |

### 14.2 Remaining Live Checks on Windows

Automated tests verify the local database, scoring, exports, security boundaries, and simulated API calls. Before relying on live integrations in production, verify these items directly inside the installed Windows app using a **test inbox** and **safe test leads**:

1. Launch **My Buddy AI** from the installer (`My Buddy AI Setup 0.1.0.exe`), confirm **System → Worker & Diagnostics** shows **`Node Isolated`** and **`Typed Preload OK`**, and test one **CSV Import** + one **Campaign Discovery** run.
2. Open a researched website → test **Run JS Render + Screenshot** → check screenshot preview → **Delete Screenshot File**.
3. Open **Outreach Drafts → Export 1-Page Mini-Audit PDF** and open the saved PDF on Windows to check layout.
4. Test **Run Mobile PSI** on one reachable business website.
5. *(If using AI)* Enter your Gemini / Groq key (or local Ollama) and click **Test AI Connection** / **Test Groq Connection** / **Test Ollama Server**.
6. *(If sending email via Gmail)* Connect your test Google OAuth Desktop Client ID (`gmail.send` only), approve and send **one safe test email to your own test inbox**, and verify duplicate-send blocking.
7. Toggle **Daily Lead Drop** on/off in **Settings** to confirm Windows Task Scheduler (`MyBuddyAI-DailyLeadDrop`) registers without privilege errors, and test **Create Backup Now** + **Choose & Validate Backup to Restore...**.
