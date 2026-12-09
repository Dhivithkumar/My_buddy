# My Buddy AI — Quick Start Guide (8-Step Beginner Tutorial)

Go from a fresh install of **My Buddy AI** on your Windows PC to researched, scored, and outreach-ready business clients in 8 simple steps using the 5-section workspace (**Home**, **Find Clients**, **Leads**, **Outreach**, **Settings**).

---

## Step 1: Launch & Complete Quick 2-Minute Setup on **Home**

1. Open **My Buddy AI** from your Start Menu or Desktop shortcut (or run `npm run dev` from the project folder).
2. Wait 1–2 seconds for the bottom-left status indicator to show **`Ready`**.
3. Right on the **Home** screen under **Quick 2-Minute Setup**:
   - Fill in **Your Name \***, **Your Business / Agency Name \***, **Your Email \*** *(used both for replies and required by OpenStreetMap public map lookups)*, and **Business Mailing Address \*** *(required in email footers)*, then save.
   - Click **Quick-Add Starter Services** (or open **Settings → My Business & Services** to add your own services and optional portfolio showcase links).

---

## Step 2: Search Naturally in **Find Clients**

1. Click **Find Clients** in the left sidebar.
2. Under **Describe Who You Want to Find** *(Natural Language Search)*, type a plain sentence or click a quick preset — for example:
   - `"Find 50 furniture stores in Tiruppur that do not have a website"`
   - `"Find 50 restaurants in Coimbatore with outdated websites and emails"`
3. Click **Fill Search Details**. **My Buddy AI** automatically sets the city, country, website filter, and adds custom industries like **Furniture Stores** automatically alongside the 5 built-in categories (`Dental`, `Restaurant`, `Real estate`, `Auto workshop`, `Textile/manufacturing`).
4. Double-check **Location**, **Target Qualified Leads** (`1–200`), and **Your Services Offered**, then click **Start Finding Clients**.

> [!TIP]
> **Have Your Own Website List or Spreadsheet?**
> In **Find Clients**, you can also use **Paste Website URLs** (`Name | https://site.in | +91 ...`) or **Upload CSV Spreadsheet** at any time.

---

## Step 3: Monitor Automatic Discovery, Research & Scoring

1. After launching a search, **Find Clients** switches to the live **Campaign Monitor**.
2. **My Buddy AI** automatically runs sources in bounded batches until your matching **qualified lead goal** is reached (or sources are exhausted):
   - Live **OpenStreetMap Overpass** (`ODbL-1.0`)
   - Public **Wikidata SPARQL** (`CC0-1.0`) for larger establishments with listed websites
   - Optional user-registered **Local Parquet** extracts (Overture Maps / Foursquare OS — *not* auto-downloaded from remote servers)
3. If the app ever closes unexpectedly mid-search, reopen it and click **Resume Search** on **Home → Continue Previous Search**.

---

## Step 4: Browse Qualified Prospects in **Leads**

1. Click **Leads** in the left sidebar (or click **View Best Leads** on **Home**).
2. Click plain-English **Quick Filter Chips** along the top:
   - **Best Opportunities**, **No Website**, **Outdated Website**, **Website Problems**, **Verified Email**, **Phone / WhatsApp**, **High Score (65+)**, **Not Contacted**, **Contacted**, **Replied**, **Follow-Up Due**.
3. Switch between **Card View** (beginner-friendly explanations) and **Table View** anytime.

---

## Step 5: Inspect Website Evidence & Decision-Maker Contacts

1. Click **Inspect** on any lead card/row to open the **Lead Detail** screen.
2. Check **Contacts**: **My Buddy AI** checks `/team`, `/leadership`, `/founders`, and `/contact` subpages to find published emails, phones, WhatsApp links, and owner/role names — **and never guesses unprinted email addresses**.
3. Check **Evidence**, **Facts**, **Opportunities**, and **Score (0–100)** to verify *why* the business needs your service.
4. *(Optional)* Run **Run JS Render + Screenshot**, **Run Mobile PSI**, or export a **1-Page Mini-Audit PDF** / **Concept Preview PNG** (for `NO_WEBSITE_FOUND` businesses).

---

## Step 6: Connect AI Providers & Gmail (Optional, Under **Settings**)

- **AI Drafting (Settings → AI Providers):** Configure **Google Gemini** (primary cloud), **Groq** (secondary cloud fallback), optional local **Ollama** (`qwen3:1.7b`), or use the zero-key **Deterministic Template Fallback** offline.
- **Gmail Sending (Settings → Gmail Connection):** Enter your Google OAuth Desktop Client ID (and Secret if configured) and click **Connect Gmail**. Requests minimal **`gmail.send`** permission by default *(optional off-by-default toggle for read-only reply detection)*, using Windows DPAPI encryption (`safeStorage`).

---

## Step 7: Review Emails, Choose a Sending Mode & Use Safety Controls

1. Open **Outreach** in the left sidebar.
2. Under **Emails & Approval Queue**, inspect generated emails (with personalized greetings like `Hi Karthik Raja,` when an owner name was extracted), confirm factual claims (`Confirm Claim`), and click **Approve Draft**.
3. Choose how you send:
   - **Mode 1 — Review & Send Now / Later:** Confirm and send individual approved emails immediately or queue for `09:30–11:30` local morning hours.
   - **Mode 2 — Scheduled Window:** Queues human-approved emails for morning delivery within daily limits (`<= 20/day`, `>= 120s` spacing).
   - **Mode 3 — Authorized Automatic Sending** *(Outreach → Sending Modes & Automation Rules)*: Strictly opt-in after manually approving **at least 3 test-batch emails**. Locks a SHA-256 **policy snapshot** (automatically pausing if you change caps, footer profile, or country rules), optionally runs pre-approved **Follow-Up Sequences** that stop automatically on reply/opt-out, and can be halted instantly via the sticky top-bar **Pause All Sending** button.

---

## Step 8: Track Replies, Follow-Ups, Daily Lead Drop & Exports

- **Replies & Follow-Ups:** Log replies in **Lead Detail → CRM & Activity** or **Outreach → Replies & Funnel Results**; overdue reminders appear directly on **Home**.
- **Daily Lead Drop** *(Settings → Sending Rules)*: Enable automated fresh daily lead discovery on login (with desktop notification when new leads/drafts are ready). Never auto-sends without your explicit authorization.
- **Export:** Click **Export CSV / XLSX** in **Leads** for clean CSV or 4-sheet Excel workbooks.
- **Backups:** Run **Settings → Backup & Restore → Create Backup Now** before major changes.

---

See [FEATURE_AVAILABILITY.md](file:///C:/Users/dhivi/Desktop/My%20Buddy/docs/FEATURE_AVAILABILITY.md) for what works offline vs. what requires live Windows verification, or [USER_GUIDE.md](file:///C:/Users/dhivi/Desktop/My%20Buddy/docs/USER_GUIDE.md) for the complete reference manual.
