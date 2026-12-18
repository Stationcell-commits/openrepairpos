# OpenRepairPOS — product truth

The single source of truth for what OpenRepairPOS is and does. The website, guides, FAQ, social posts and anything an AI says about the product must agree with this file. If a feature isn't listed under "What it does today", don't claim it.

- **Version described:** 0.5.0
- **Last checked against the code:** 2026-11-03
- **Website:** https://openrepairpos.com
- **Source code:** https://github.com/turkert/openrepairpos
- **License:** MIT (free to use, change and share, including commercially)
- **Made by:** OpenRepairPOS, an independent open-source project (MIT), maintained by its contributors. The app includes a built-in Parts4Cells reorder integration that cannot be switched off (owner decision 2026-11-03); the maintainers have a working relationship with Parts4Cells, which is disclosed on the website's disclosure page.

---

## In one sentence

OpenRepairPOS is free, open-source software for running a repair shop (tickets, point of sale, inventory, invoices and reports), which each shop runs in its own free Cloudflare account and can control from Claude or ChatGPT.

## Who it's for

- **Main audience:** independent phone, tablet and computer repair shops, from one technician to a small team.
- **Also fits:** other repair shops that check in an item, fix it and invoice for it (watches, cameras, consoles, small electronics). Shops can add their own ticket fields, such as VIN or mileage.
- **Not built for:** multi-location chains, franchise management, mail-in repair depots or warranty centers. Those features don't exist yet.

## What it costs

| | Cost |
|---|---|
| The software | Free. No subscription, no per-user or per-ticket fees. |
| Hosting on Cloudflare | Free on the Cloudflare Workers Free plan for a typical shop. Cloudflare's limits apply, e.g. 100,000 requests a day. |
| Optional extras the shop pays for directly | SMS (Twilio), email (Resend or the shop's own email server), its own domain name. |
| Claude or ChatGPT | The shop's own plan. See "AI assistants" for which plans work. |

The project doesn't host shops, store their data or charge for anything.

---

## How a shop gets it

### Option 1: One-click on Cloudflare (recommended)
1. Click **Deploy to Cloudflare** on openrepairpos.com or the GitHub page.
2. Sign in to (or create) a free **Cloudflare** account and a free **GitHub** account. Both are required: Cloudflare copies the code into the shop's GitHub, then builds and runs it.
3. Click **Deploy**. Cloudflare creates the app and its database. It takes about two minutes.
4. Open the new address (e.g. `openrepairpos.<name>.workers.dev`) and create the owner account. Tick "Add sample data" to try it with sample data first.
5. Optional: connect the shop's own domain in Cloudflare (e.g. `repairs.myshop.com`).

**Important:** whoever opens a fresh install first becomes its owner, so the shop should create its account right after deploying. Shops that want extra safety can add a `SETUP_CODE` variable in Cloudflare before opening the address.

### Option 2: Run it on your own computer or server
Docker (`docker compose up -d`) or Node.js 22.5+ (`npm start`). Data is a single SQLite file in the `data/` folder. Claude and ChatGPT can only reach it if the shop also puts it online over HTTPS. This option is for technical users.

### Updates
A Cloudflare install is a copy in the shop's GitHub account. It does **not** update automatically when a new version is released. *(An update notice and one-click update are planned.)*

---

## What it does today

### Repair tickets
- Check in a device: customer, device type, brand, model, IMEI/serial, passcode, problem, priority, due date.
- Repair type (editable list) and up to 30 shop-defined extra fields (e.g. VIN, mileage, color).
- Quick pick from the shop's repair price list, which fills in device, price and warranty, and reserves the linked part. The list narrows live to the brand and model typed in the ticket form, so a shop with hundreds of prices does not scroll the whole list to find one model; with no brand or model typed it shows every price.
- Pre-repair and post-repair checklists (editable list).
- Custom statuses in the shop's own order. Default: New → Diagnosing → Waiting for approval → Waiting for parts → In repair → Ready for pickup → Completed / Cancelled.
- List view and drag-and-drop board view. Overdue tickets are highlighted. Filter by status, technician and text.
- Assign a technician. Internal notes (staff only) and diagnostic notes (shown to the customer).
- Parts and labor lines. Parts come out of stock when added and go back when removed.
- **Deposits** taken at check-in or later. They're applied to the invoice automatically. Any excess becomes store credit.
- **Job timer:** start/stop per technician, plus manual time entries.
- Warranty days per ticket. A lifetime warranty (e.g. premium screens) is stored as 36500 days and displayed as "lifetime" on the ticket and invoice instead of a day count.
- Customer signature on the shop's terms, collected on screen by mouse, finger or pen.
- Printable bench label and drop-off receipt.
- Once a ticket is invoiced, its parts and labor are locked. Voiding the invoice unlocks them.

### Customer updates
- Each ticket has a private tracking link. It shows status, progress, estimate, due date and technician updates, with no login. Internal notes and passcodes are never shown.
- Automatic email and/or SMS when a ticket reaches chosen statuses. Default: Waiting for approval, Waiting for parts, Ready for pickup. Email needs Resend or SMTP; SMS needs Twilio. Either can also go to a webhook. Notification messages are bilingual (French first, then English), and customer phone numbers are normalized to E.164 before sending.

### Point of sale and invoices
- Product tiles, search and barcode scanning (any USB/Bluetooth scanner that types). Section buttons filter products by category (editable list in Settings → Store); matching ignores case and accents. The point of sale loads the full item catalog (up to 5000 items) so the search box finds any item, even in a shop with hundreds of priced repairs; the tile grid shows the first 60 matches. The inventory list loads the full catalog the same way.
- Edit quantity and price, discount, sales taxes (two shop-wide rates, e.g. TPS + TVQ, with per-item taxable/non-taxable).
- **Taxes incluses (per sale):** a "Taxes incluses" checkbox in Point of Sale, off by default. When on for a sale, the line prices already include both taxes: the taxes are extracted from the price (base = price ÷ (1 + rate 1 + rate 2)), the total is exactly the sum of the prices, and the invoice/receipt shows "dont TPS … incluse" / "dont TVQ … incluse". The choice is stored on the invoice, so reprints and reports keep it; older invoices stay taxes-added.
- **Phone model on a sale line:** in Point of Sale, the description of each cart line is editable — type the phone model (e.g. "Tempered glass écran — iPhone 18 Pro Max") and it appears on the invoice and receipt. Adding the same product again starts a new line when the first line's description was changed, so two models can be sold in one sale.
- **Manual item in Point of Sale:** a "Article manuel" box in the sale panel (description + price, Enter adds it) sells a product that is not in the inventory yet — for example while the catalog is still being entered. The line has no inventory item, so it never touches stock; it is taxed like any other retail line and shows on the invoice and receipt like a normal line.
- Payment methods: cash (with change calculation), card, bank transfer, store credit, other.
- **Card payments by design:** cards run on the shop's own terminal, so the shop keeps its processor and rates, and card numbers never enter OpenRepairPOS (no card data to protect, no processor lock-in). The payment is then recorded here. Public wording: present this as a benefit, not as a missing feature (owner decision 2026-11-04).
- Partial payments and unpaid invoices. One-click invoice from a ticket.
- **Add items to an invoice:** on any invoice that is not void, "Add item" adds a retail item from inventory (search by name, with price and stock shown) or a custom line with a description and price — for example a tempered glass the customer takes when picking up a repair. Stock is deducted like a POS sale, and the subtotal, taxes and balance are recomputed; a paid invoice reopens with a balance to collect.
- **Send invoice by email or text:** on an invoice, "Envoyer par courriel" and "Envoyer par SMS" open the shop's own mail or messaging app with a bilingual (French first, then English) invoice summary pre-filled — lines, subtotal, TPS/TVQ, total, paid/balance, warranty, shop address and phone, and the Google review link — addressed to the customer's email or phone on file (phone normalized to +1) when there is one, with the recipient left blank to fill in otherwise. No server email or SMS account is needed for this; it is separate from the automatic Twilio/Resend ticket notifications.
- Print or save as PDF through the browser.
- **POS receipt printing:** on an invoice, "Print 80mm receipt" prints a compact thermal receipt for an 80mm roll (80mm wide, monospace, 16px body with 1.5 line height, roomy section spacing, 21px receipt title, 20px total, shop logo at the top with the shop tagline under it, lines with phone models, taxes, total, payments, full store terms in 14px) instead of the A4 invoice; the same button is on a ticket page and prints a repair receipt. At the bottom of the invoice receipt, five stars and a QR code open the shop's official Google review form directly (the g.page review link from the Business Profile), so customers can leave a star rating by scanning it. At the bottom of the ticket receipt, a QR code links to the repair tracking page for that ticket, so customers can follow their repair by scanning it; the tracking URL is not printed as text, only the QR code. The logo and the QR codes are embedded in the app so the receipt prints them without loading a separate file (the review QR is a stored image, the tracking QR is generated in the app from the ticket's tracking link). The print page size is set to the roll automatically, so the printer does not shrink a full page onto the roll. In the browser print dialog use the 80mm paper size, 100% scale, minimal margins and no headers/footers.
- Void an invoice: retail stock returns, store credit is refunded, deposits go back to the ticket. Cash/card refunds are flagged for the shop to handle.

### Customers
- Search by name, phone, email or company. Each customer shows their tickets and invoices.
- Store credit balance (managers can adjust it).
- **Digital loyalty card:** the **Fidélité** menu page lists only the customers who created a card (name, phone/email, points, redeemable discount, whether their 10% welcome discount is still available, richest balance first, searchable by name/phone/email, with header totals: number of cards, points in circulation, total redeemable discount, welcome discounts still available; clicking a row opens the customer file). Identify the customer by phone at the POS (or on their ticket/invoice) and the till shows "Fidélité : X points". **Welcome offer:** a card created after the welcome-offer migration (website signup, or staff creating the card in the till — the POS offers "Créer la carte fidélité (+10 % bienvenue)" for a customer without a card) gets **10% off the first purchase, up to $20, once, with no expiry for now**; cards that already existed when the migration ran do not receive it. "Appliquer 10 % bienvenue" at the POS (or on an unpaid invoice) takes 10% off the pre-tax amount left after any ordinary discount, capped at $20 (a $300 purchase gets $20 off, not $30), taxes are computed on what remains, points are earned on the pre-tax amount actually paid, and it never stacks with a points redemption on the same invoice (the POS makes staff pick one; the server refuses both). The offer is consumed in the same transaction as the invoice and handed back if that invoice is voided. Points model: **$1 spent before taxes = 1 point** (repairs included, earned when an invoice becomes fully paid; taxes never earn points, and neither does the part covered by a loyalty discount), **100 points = $10 off**, redeemed in whole $10 tranches (several at once when the balance allows, capped by the pre-tax amount). At redemption, the tranches come off the **pre-tax amount** like an ordinary discount and taxes are computed on what remains — e.g. a $10 item paid with 100 points costs $0 total, and $100 − $10 loyalty leaves $90 taxable. "Appliquer le rabais fidélité" applies it on the sale or on an unpaid invoice (e.g. from a ticket), the points are deducted in the same transaction so they can never be spent twice, and voiding an invoice returns the points it spent and takes back the points it earned (voiding is blocked if those earned points were already spent). Balances from the previous stamp model were converted by migration ($20 credit = 200 points; the old purchase counter is ignored). The customer page shows a QR code and link to a public balance page (first name and points only, no phone or purchase history) the customer can keep on their phone. That page and the customer page also show a Code 128 barcode of the loyalty code: at the POS, scanning it with a barcode scanner (in the "Scanner la carte de fidélité du client…" field, or in the product search box) attaches the customer to the sale with their points, no phone number to type. If the shop configures its own Google Wallet issuer credentials in the environment (`GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_WALLET_PRIVATE_KEY`), that page also shows an "Ajouter à Google Wallet" button: the signed link carries the loyalty class (issuer StationCell, short program name "Fidélité", square icon logo `public/wallet-logo.png` — Google circle-crops it, so no wide wordmark — and hero banner `public/wallet-hero.png` "1 $ = 1 point · 100 points = 10 $"; overridable via `GOOGLE_WALLET_LOGO_URL`/`GOOGLE_WALLET_HERO_URL`) and the customer's pass (points balance, redeemable dollars, a "Rabais de bienvenue" note while the 10% welcome discount is still available, Code 128 barcode), and later balance changes are pushed to saved passes through the Google Wallet API in the background. Without those variables nothing is sent to Google and no button appears; Apple Wallet is not supported. Customers can also sign up themselves from the shop website (`POST /api/loyalty/register`, same allowed origins and 5/hour/IP cap as public booking): name plus phone or email returns their card link (`/loyalty/<code>`, Google Wallet link when configured); an existing customer matched by phone/email with a matching first name gets their existing card back, and no stored phone/email/history is ever returned.

### Inventory and purchasing
- Parts, retail products and services. SKU, barcode, category, cost, price, supplier, supplier SKU, supplier product link, low-stock level.
- The inventory list is grouped by category: one header per category with its item count, units in stock and cost value, POS sections first in their configured order, other categories alphabetically, uncategorized last (matching ignores case and accents). Category buttons above the list (All plus one per category present, with item counts) filter the list to a single category; search, type filter and low-stock filter combine with the selected button.
- Low-stock alerts and full stock history with reasons, including returns to supplier (RMA).
- Serial/IMEI numbers per item.
- Stock count screen. CSV import.
- Purchase orders: create, mark ordered, receive in full or in part. Receiving updates stock and cost.
- **Pièces à commander (ticket part requests):** on a repair ticket, the "Pièce à commander" button takes a part name, quantity, supplier (MobileSentrix/MTech suggested) and an optional product link, and adds it to a dedicated "Pièces à commander (tickets)" section on Purchase Orders — one open draft PO per supplier (draft = à commander, then ordered, then received), each line showing its ticket and customer. The part is created as an inventory item (category "Pièce", stock 0) if it doesn't exist yet, and a system note is added to the ticket. Stock only enters inventory when the PO is received, like any other purchase order.
- **Supplier product links (MobileSentrix / MTech):** no supplier API and no credentials. On Purchase Orders, "Trouver chez le fournisseur" opens a product search on mobilesentrix.ca (Canada) or on MTech in a new tab; the shop signs in there with its own account. Each item can store a pasteable "Lien du produit" (supplier product page URL, http/https only), shown on the item page and on purchase-order lines for one-click reordering. Supplier name suggestions include MobileSentrix and MTech.
- **Parts4Cells reorder list:** low-stock items with suggested quantities and a "Find on Parts4Cells" link each, a downloadable order list, and one click to turn them into a purchase order. It links to Parts4Cells' search; it doesn't place orders or check live prices or stock. The links carry a fixed tag (`utm_source=openrepairpos&utm_medium=referral&utm_campaign=app_parts_links`) so Parts4Cells can count visits from the app; the tag is the same for every shop and identifies no one (owner decision 2026-11-04). The app's Referrer-Policy is same-origin, so the shop's address isn't sent either.

### Appointments
- Two-week planner. Book, mark done, cancel. Bookings can also come from an AI assistant (badge "AI") or from the shop website (badge "Site web").
- **Website bookings:** the shop website sends its booking form straight to the shop: a public `POST /api/book` (no login) that takes name, phone, date/time and repair, books 30 minutes with source `web`, and shows in the planner and on the dashboard. It only accepts shop hours (10:00–18:30, today or later), at most 5 bookings per IP per hour, and only from the shop's own site (`stationcell.ca`, `stationcell.pages.dev`, localhost for testing).

### Reports
- Revenue, gross profit, tax collected, cost of goods, outstanding balances, deposits held, inventory value (total and broken down by category: items, units and cost value per category, matching the POS section names).
- Daily sales, payments by method, top devices, top sellers.
- **Profit by repair type:** jobs, revenue, parts cost, profit, profit per job, margin.
- **Technicians:** tickets closed, hours logged, revenue, profit, revenue per hour, commission.
- Any date range, in the shop's time zone. CSV export.
- **Period shortcuts:** Today, Yesterday, Last 7 days, This month and 30 days above the report — one click, no dates to type. The shortcut matching the range on screen is highlighted; "30 days" is the default view.

### Team
- Unlimited users. Roles:
  - **tech:** tickets, customers, POS, appointments.
  - **manager:** adds inventory, purchasing, reports, voids, store credit.
  - **admin:** adds settings, users, API keys, webhooks.
- Commission % per technician, based on profit or on revenue.
- Clock in / clock out.

### AI assistants (Claude and ChatGPT)
OpenRepairPOS includes an MCP server, the standard way AI assistants connect to apps. Once connected, the shop can work by chat, e.g.:
- "What's waiting for parts?"
- "Check in an iPhone 13 screen for Maria, 713-555-0142, deposit $50 cash"
- "Mark T-1004 ready for pickup"
- "Book Kevin tomorrow at 3pm"
- "What's low on stock? Make a Parts4Cells purchase order"
- "Profit by repair type this month?"

**Tools available to the AI:** search, fetch, find/get/create customer, list/get/create ticket, change status, add note, add part or labor, record deposit, log repair time, quote repair (from the price list), search inventory, adjust stock, Parts4Cells reorder list, create purchase order, create/get invoice, record payment, list/book appointments, shop report, shop info.

**How to connect:**
1. In OpenRepairPOS: Settings → AI & API → type a name for the key in the field and click Create key. Copy the MCP link.
2. **Claude:** Customize → Connectors → + Add → Add custom connector → paste the link. Works on all Claude plans; the Free plan allows one custom connector. Once added, it also works in the Claude mobile apps.
3. **ChatGPT:** turn on Developer mode, then add the link as an app. This is a beta and needs a paid plan. *Plan details vary by source; verify on OpenAI's help center before publishing a specific plan list.*

**Limits:**
- The shop must be online over HTTPS. Cloudflare installs are.
- API keys act with **manager** rights. Shops should create one key per assistant and revoke unused keys.
- Assistants ask for confirmation before making changes.
- Device passcodes are never sent to the AI assistant. Internal notes are (they're staff data, and the assistant acts as staff).

### Integrations
- **Webhooks:** send events to Zapier, Make, n8n or custom code. Events: ticket created, status changed, deposit, invoice created/paid/voided, customer created, appointment booked, stock low. Optional HMAC signature.
- **REST API:** everything the app does, with an API key.

### Security and data
- Each shop's data is in its own Cloudflare account (or on its own server). Nobody else, including the project, has access.
- Passwords are hashed (PBKDF2). Sessions end on sign-out or password/role change. Logins are rate-limited.
- Strict browser security policy, checks against requests from other sites, role checks on every action.
- Reviewed before release for business-logic, security and usability bugs, plus a final independent launch review (2026-11-03). All confirmed issues were fixed and are covered by automated tests.

### Runs on
Any modern browser on a PC, Mac, tablet or phone. There's no app to install. The layout works down to phone width. The app is in English.

---

## What we're working on (not available yet)

Don't claim these as available. Public wording: **"We're working on it."** Never give dates.
- Loyalty points and gift cards.
- Online booking widget or repair-quote widget for the shop's website.
- Self check-in kiosk or a separate customer-facing display (signatures are collected on the shop's own screen).
- Device buyback / trade-in.
- Multiple locations, stock transfers, franchise tools.
- QuickBooks / Xero sync, Shopify / WooCommerce sync.
- Email/SMS marketing campaigns, Google review requests.
- AI phone receptionist.
- Offline mode, native mobile apps.
- Automatic updates for Cloudflare installs.

## Roadmap (planned, not promised)

1. Update notice and one-click update for Cloudflare installs.
2. Online booking and repair-quote widget.
3. Loyalty points and gift cards.
4. Kiosk / self check-in.
5. Buyback / trade-in.
6. Multi-location.
7. QuickBooks / Xero export.

## Wording rules for marketing

- Say **"free forever"** and **"free and open source"** (owner decision 2026-11-06): OpenRepairPOS is MIT-licensed, has no paid version, and the copy a shop installs is theirs to use at no cost, permanently. Cloudflare's free plan hosts it in the shop's own account.
- Say **"runs in your own free Cloudflare account"**. Mention that a GitHub account is also needed.
- Say **"works with Claude and ChatGPT"** with the plan notes above. Don't claim support for other assistants unless tested.
- **Competitors:** openrepairpos.com may name competitors anywhere on the site, including the blog (owner decision 2026-11-06). Say nothing promotional about them, compare on criteria where OpenRepairPOS truly wins, take every competitor price or limit from the vendor's own page with the date checked (evidence in `operations/research/`), never state anything false or misleading, and list what OpenRepairPOS doesn't have yet plainly.
- Don't use competitors' logos, screenshots or wording.
- **Independent project:** don't present OpenRepairPOS as a Parts4Cells product or say it is sponsored by Parts4Cells. Do keep the disclosure: the app has built-in Parts4Cells reorder links (always on; buying through them is optional, any supplier can be used) and the maintainers have a working relationship with Parts4Cells.
- **Zero data collection:** the app sends no analytics, usage data, owner emails or shop data to the project or anyone else (owner decision 2026-11-03). Never add telemetry without changing this file and the website first. The fixed utm tag on Parts4Cells links is not telemetry: the app sends nothing; it only labels the link the shop chooses to click.
- Missing features: say **"We're working on it"**, never a date.
