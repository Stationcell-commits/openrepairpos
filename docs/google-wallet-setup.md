# Google Wallet loyalty pass — setup (shop owner)

The loyalty card already works by phone number and public balance page.
This adds an **"Ajouter à Google Wallet"** button (Android) on that page.
It is free: Google does not charge for loyalty passes. Apple Wallet is a
separate system and is not covered here.

Nothing is sent to Google until the three variables in step 4 are set.

## What the shop owner creates (once, ~15 minutes)

1. **Issuer account** — go to the Google Pay & Wallet console
   (pay.google.com/business/console), sign in with the shop's Google
   account, complete the business profile (business name, address, and a
   payments profile to identify the business), then open **Google Wallet
   API** and note the numeric **Issuer ID**.
2. **Service account** — in Google Cloud Console (console.cloud.google.com),
   create/select a project, enable the **Google Wallet API**, then create a
   service account and download a **JSON key** for it. Keep that file
   private: it can manage the shop's passes.
3. **Authorize it** — back in the Google Pay & Wallet console, under
   Google Wallet API → Users, add the service account's email address
   (`...@....iam.gserviceaccount.com`) with the **Developer** role.
4. **Give the till the credentials** — in Cloudflare (Workers →
   openrepairpos → Settings → Variables and Secrets), add:
   - `GOOGLE_WALLET_ISSUER_ID` = the numeric issuer ID
   - `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL` = the service account email
   - `GOOGLE_WALLET_PRIVATE_KEY` = the `private_key` value from the JSON
     file, as a **secret** (the `\n` escapes in the JSON are fine as-is)
   - Optional: `GOOGLE_WALLET_LOGO_URL` = a public https **square** logo
     (defaults to `<public_url>/wallet-logo.png`, the square icon shipped
     in `public/`; Google crops the logo into a circle, so never point it
     at a wide wordmark) and `GOOGLE_WALLET_HERO_URL` = hero banner
     (defaults to `<public_url>/wallet-hero.png`).

## Demo mode, then publishing

- A new issuer starts in **demo mode**: only accounts with Admin/Developer
  roles, or test accounts added in the console, can save the pass, and the
  pass title shows `[TEST ONLY]`. Add your own Google account as a test
  account and try the button from a customer's loyalty page first.
- Before requesting publishing access, Google requires: completed business
  profile, at least one pass class created (saving one test pass creates
  ours automatically), and pass screenshots ready.
- Then click **Request publishing access** in the Google Wallet console.
  The Google Wallet team reviews and notifies you; after approval any
  Android customer can save the pass and `[TEST ONLY]` disappears.

## How it behaves in the till

- The loyalty class (template) and each customer's object (their pass:
  points balance, redeemable dollars, Code 128 barcode) ride
  inside the signed save link, so Google creates them on first save — no
  manual class creation needed.
- After a paid purchase, a points redemption, or a void, the till pushes the
  new points balance to already-saved passes in the background. If Google is
  unreachable the sale is unaffected; the pass catches up on the next
  change, and the balance page is always exact.
- The pass is keyed by the customer's unguessable loyalty code, never by
  phone number; it shows first name, points and redeemable dollars only.
