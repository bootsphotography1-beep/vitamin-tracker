# Mike — Superwall Launch & Dashboard Runbook

Everything needed to launch and operate Mike's Superwall integration: dashboard setup, App Store Connect products, entitlements, audience rules, and testing.

---

## 1. Overview & App Configuration

| Item | Value |
|---|---|
| Superwall iOS App ID | `61835` |
| SDK | Native `SuperwallKit` via SPM — **Up to Next Major from `4.19.2`** (`github.com/superwall/Superwall-iOS`) |
| Capacitor bridge | `MikeSuperwallPlugin` (web layer calls the native SDK through this plugin) |
| Purchase path | **Default Superwall StoreKit** — no RevenueCat, no custom `PurchaseController`. Superwall manages purchases, restores, and subscription status automatically. |
| API key | Public API key set via the `Info.plist` key **`SuperwallAPIKey`** and read at launch |
| Initialization | `Superwall.configure(...)` runs **exactly once**, in `AppDelegate.didFinishLaunchingWithOptions` (earliest, single entry point — even with a `SceneDelegate` present) |
| Custom URL scheme | **`mike`** (already declared in `Info.plist` under `CFBundleURLSchemes`, URL name `com.bootsphotography.Mike.deeplink`); incoming URLs are forwarded to Superwall in `SceneDelegate` for in-app paywall previews |

> The `SuperwallAPIKey` is a **public** key (`pk_…`). Never place a secret/server key in the app.

### Founding-member deadline

- `PREMIUM_OFFER_DEADLINE` = **`2026-12-20T23:59:59-08:00`** (Dec 20, 2026, end of day PT).
- **Feature gating only activates AFTER this deadline.** Before Dec 20, 2026, placements fire but no paywall gate blocks usage.
- Users who signed up as founding members have the user attribute **`foundingMember = true`**. They keep Premium **forever** and **never see paywalls** (enforced both in-app and via the dashboard audience rule in §4, Step 5).

---

## 2. Placements & Free Daily Allowances

Two placements exist in the app, both gated on a **per-local-day** free allowance that only applies **after Dec 20, 2026**:

| Placement | Free allowance (per local day) | What stays free & unlimited |
|---|---|---|
| `ask_mike` | **5** successful Ask Mike AI replies | Logging food by text |
| `ai_food_scan` | **3** successful AI food photo scans | Barcode scanning and manual food picking |

Only **successful** AI interactions count against the allowance. Hitting the allowance triggers the placement, which presents the paywall (for non-founding members, post-deadline).

### Web fallback (no native SDK)

On the web (no native Superwall SDK), after the free allowance is exhausted the app shows an in-app notice directing the user to Premium in the iOS app. No paywall is rendered on the web.

---

## 3. Entitlement & App Store Connect Products

- **Entitlement ID:** `pro` (Superwall created it with the app; the code only checks for any active entitlement)
- **Subscription Group (App Store Connect):** `Mike Premium`

Products to create in App Store Connect (both Auto-Renewable Subscriptions in the `Mike Premium` group):

| Product ID | Price | Period | Intro offer |
|---|---|---|---|
| `mike_premium_monthly` | **$4.99/mo** | 1 month | — |
| `mike_premium_yearly` | **$29.99/yr** | 1 year | **7-day free trial** |

Both products grant the `pro` entitlement.

> Note: the in-app founding-member paywall copy (`PREMIUM_PRICES`) rounds these to "$5/mo" / "$30/yr"; the actual store prices are **$4.99** and **$29.99**.

---

## 4. Superwall Dashboard Setup Steps

Do these in order. All under **App `61835`**.

### Step 1 — Products

Add `mike_premium_monthly` ($4.99/mo) and `mike_premium_yearly` ($29.99/yr, 7-day free trial) under App `61835`, or sync/import them from App Store Connect. Product identifiers **must match the App Store Connect IDs exactly** or the SDK can't resolve them on device.

### Step 2 — Entitlement

Entitlement **`pro`** exists, with **both** `mike_premium_monthly` and `mike_premium_yearly` attached (done 2026-12-07 via the CLI).

### Step 3 — Paywall

Create and configure the paywall:

- Present **both** products.
- **Highlight the annual plan** with its 7-day free trial as the primary CTA.
- **Feature Gating = Gated** in paywall settings — so users who decline the paywall do **not** bypass the feature gate and continue using the gated feature.

### Step 4 — Campaign

Create a campaign containing **both** placements: `ask_mike` and `ai_food_scan` (a campaign can carry several related placements — one "Feature gates" campaign is correct here).

### Step 5 — Audience Rules

Add an audience rule **excluding founding members**:

- `user.foundingMember is false` (i.e. `foundingMember` not equal to `true`)

so founding members are **never shown a paywall**, even if they invoke a placement.

Other available user attributes: `signedIn`, `diet`, `onboardingFinished`.

**Privacy guarantee:** Superwall receives **no email, no name, and no health data** in user attributes or event properties. Users are identified by UUID only (see §5).

### Step 6 — Settings → General → Apple custom URL scheme

Set the Apple custom URL scheme to **`mike`**. This enables the dashboard's QR-code **in-app paywall previews**: scanning the QR code with a phone opens the paywall via the `mike://` deep link (forwarded to Superwall in `SceneDelegate`).

---

## 5. Analytics & Privacy

### User identification

- **UUID only.** `identify` is called on sign-in with the user's UUID; `reset` on sign-out. No email, no name, no device identifiers as user IDs.
- Zero health data, email, or name in any event properties or user attributes.

### Forwarded events (8)

| Event | Meaning |
|---|---|
| `superwall_paywall_open` | Paywall presented |
| `superwall_paywall_close` | Paywall dismissed |
| `superwall_transaction_start` | Purchase flow started |
| `superwall_transaction_complete` | Purchase completed |
| `superwall_transaction_abandon` | Purchase flow abandoned |
| `superwall_subscription_start` | Subscription began |
| `superwall_free_trial_start` | 7-day free trial started |
| `superwall_restore_complete` | Restore purchases completed |

---

## 6. Testing Guide

### 6a. Local StoreKit testing in Xcode Simulator

Test the full purchase flow with **no App Store Connect / sandbox account needed**:

1. **Create the StoreKit Configuration File:** in Xcode, File ▸ New ▸ File… ▸ **StoreKit Configuration File**, name it `Products`, save at the project root. **Do not add it to any target.**
2. **Add the products** in `Products.storekit`:
   - Subscription group: **`Mike Premium`**
   - `mike_premium_monthly` — $4.99, 1 month, auto-renewable
   - `mike_premium_yearly` — $29.99, 1 year, auto-renewable, with a **7-day free trial** introductory offer
3. **Select it in the scheme:** Product ▸ Scheme ▸ Edit Scheme… ▸ **Run** ▸ **Options** ▸ **StoreKit Configuration** ▸ select `Products.storekit`.
4. Product IDs in the file must **match** the paywall's products exactly.
5. **Reset/clear purchases:** Debug ▸ **StoreKit** ▸ **Manage Transactions** (delete transactions to re-test purchase, trial start, and restore flows).

### 6b. Apple Sandbox & TestFlight testing

1. **Sandbox tester:** in App Store Connect → Users and Access → **Sandbox Testers**, create a test account (or reuse one). On a device signed out of a production Apple ID, purchases prompt for the sandbox account.
2. **Test purchases:** trigger the paywall (see the gating override below), buy `mike_premium_monthly` and `mike_premium_yearly`, confirm the entitlement `pro` activates and the gated features unlock.
3. **7-day trial:** buy `mike_premium_yearly` and confirm `superwall_free_trial_start` fires and the trial is honored (sandbox accelerates subscription timelines).
4. **Restore Purchases:** use the Restore Purchases row in Settings/Preferences and confirm `superwall_restore_complete` and entitlement restoration (e.g. after reinstall).
5. **Founding-member bypass:** set the user attribute `foundingMember = true`, invoke the placements, and confirm **no paywall** is ever presented.
6. **Post-deadline gating behavior:** the gates only apply after **Dec 20, 2026**. Verify by setting the device clock past the deadline, or in unit tests via `gatePremiumFeature`'s `now` option / `PremiumProvider`'s `nowOverride`. Confirm: before the deadline, usage is unlimited; after it, allowances of 5 (`ask_mike`) / 3 (`ai_food_scan`) apply and the paywall presents on the 6th / 4th successful use.
7. **TestFlight:** same flows work in TestFlight builds using sandbox accounts.

### 6c. In-app paywall previews (dashboard QR code)

In the Superwall dashboard, open the paywall preview and **scan the QR code with the phone camera** — it opens the app via the **`mike://` deep link** (forwarded to Superwall in `SceneDelegate`) and presents the paywall in-app. Requires the custom URL scheme `mike` set in Settings → General (§4, Step 6).

---

## Quick checklist

- [ ] App Store Connect: subscription group `Mike Premium`, products `mike_premium_monthly` ($4.99/mo) + `mike_premium_yearly` ($29.99/yr, 7-day trial)
- [ ] Dashboard: products added under App `61835`
- [x] Entitlement `pro` attached to both products
- [ ] Paywall shows both products, highlights annual 7-day trial, **Feature Gating = Gated**
- [ ] Campaign carries both placements `ask_mike` + `ai_food_scan`
- [ ] Audience rule excludes `foundingMember = true`
- [ ] Settings → General → Apple custom URL scheme = `mike`
- [ ] StoreKit config file + sandbox tests pass (purchase, trial, restore, founding-member bypass, post-deadline gating)

## Status (2026-12-07, set up via the Superwall CLI with owner approval)

- App Store Connect (app 6836115165): subscription group **Mike Premium** (22676754); `mike_premium_yearly` (6844308337, $29.99/yr, 7-day free trial in all 175 territories, level 1) and `mike_premium_monthly` (6844308490, $4.99/mo, level 2). Both are `MISSING_METADATA` until an **App Review screenshot** is uploaded to each, then they are submitted with the next app version.
- Superwall (app 61835): products 697854 (yearly, 7-day trial) and 697855 (monthly) on entitlement `pro` (66327); URL scheme `mike` set for on-device paywall previews.
- **Important:** a placement that matches no campaign, or a paywall whose feature gating is **Non Gated**, runs the feature (the plugin returns `unlocked`). Set the Mike paywall to **Gated** in its campaign, or free users keep unlimited access after their allowance.
