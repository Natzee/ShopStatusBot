# `Shop_status_test` (`@ShopStatusTestbot`)

A **\$0/month, zero-location** Telegram Bot backed by **Cloudflare Workers + KV**.
The server stores **only one boolean** (`available: true | false`) plus an `updatedAt` timestamp — no location coordinates or user data are ever stored.

## What Users See

| User | `/` Command Menu | What It Does |
|---|---|---|
| **Customers** | `/is_open` only | Replies `🟢 Shop_status_test is AVAILABLE` or `🔴 Shop_status_test is NOT AVAILABLE` (+ relative updated time) |
| **Admin / Barber** (`ADMIN_CHAT_IDS`) | `/is_open`, `/open`, `/close` | `/is_open` also shows **`✅ Available`** / **`⛔ Not Available`** inline buttons; `/open` and `/close` toggle status directly |

Non-admins who manually type `/open` or `/close` (or try to trigger buttons) are blocked on the server.

---

## Local Development & Tests

```bash
npm install
npm run typecheck
npm test
npm run build:check
```

---

## Free Deployment (Cloudflare Workers + KV)

### 1. Log in to Cloudflare (free account, no credit card needed)
```bash
npx wrangler login
```

### 2. Create the KV namespace
```bash
npx wrangler kv namespace create SALON_KV
```
Copy the returned `id` and paste it into `wrangler.toml`:
```toml
[[kv_namespaces]]
binding = "SALON_KV"
id = "your-real-kv-namespace-id"
```

### 3. Set your 3 secrets (never commit these!)
```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
# Paste your @BotFather token when prompted

npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
# Paste any long random string (e.g., generated via: openssl rand -hex 24)

npx wrangler secret put ADMIN_CHAT_IDS
# Paste comma-separated numeric Telegram user IDs, e.g.:
# 123456789
# To add the barber later: 123456789,987654321
```

### 4. Deploy
```bash
npm run deploy
```
Note your deployed URL: `https://shop-status-bot.<your-subdomain>.workers.dev`

---

## Connect Telegram (`@ShopStatusTestbot`)

Replace `<YOUR_TOKEN>`, `<YOUR_WEBHOOK_SECRET>`, `<YOUR_WORKER_URL>`, and `<ADMIN_ID>` (e.g., `123456789`).

### 1. Register the webhook
```bash
curl -X POST "https://api.telegram.org/bot<YOUR_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "<YOUR_WORKER_URL>/api/webhook/telegram",
    "secret_token": "<YOUR_WEBHOOK_SECRET>"
  }'
```

### 2. Set the hidden admin command menu
```bash
# Default menu — all customers see ONLY /is_open
curl -X POST "https://api.telegram.org/bot<YOUR_TOKEN>/setMyCommands" \
  -H "Content-Type: application/json" \
  -d '{
    "commands": [
      { "command": "is_open", "description": "Check if shop is open" }
    ]
  }'

# Admin menu — only this user ID sees /open and /close too
curl -X POST "https://api.telegram.org/bot<YOUR_TOKEN>/setMyCommands" \
  -H "Content-Type: application/json" \
  -d '{
    "scope": { "type": "chat", "chat_id": 123456789 },
    "commands": [
      { "command": "is_open", "description": "Check if shop is open" },
      { "command": "open", "description": "Mark shop as AVAILABLE" },
      { "command": "close", "description": "Mark shop as NOT AVAILABLE" }
    ]
  }'
```

*(When you add the barber later, run `npx wrangler secret put ADMIN_CHAT_IDS` with both IDs separated by a comma, and run the second `setMyCommands` curl call with the barber's `chat_id`.)*

---

## Optional Quick Checks

- Health check: `GET <YOUR_WORKER_URL>/api/health` → `{ "ok": true }`
- Current JSON status: `GET <YOUR_WORKER_URL>/api/status` → `{ "shopName": "Shop_status_test", "available": false, "updatedAt": null }`
