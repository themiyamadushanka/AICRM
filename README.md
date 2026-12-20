# Relay

A single-repository conversational commerce prototype. The React seller and platform consoles use the Hono API. The playground and Telegram share one LangGraph workflow. See PROGRESS.md for limitations and test coverage.

## Run locally

Use Node 24.5+ and npm. From the extracted project directory run these commands in a POSIX shell.

```sh
ONNXRUNTIME_NODE_INSTALL=skip npm ci
npm run setup
npm run model
npm run dev
```

Open http://127.0.0.1:3000. The install flag skips optional accelerator binaries. CPU inference uses the bundled runtime. Setup generates a new server secret and password and refuses to overwrite an existing .env. On Windows PowerShell set `$env:ONNXRUNTIME_NODE_INSTALL="skip"` before running npm ci.

With DEMO=1 and no DATABASE_URL the first launch seeds a fictional Studio Supply store in .data. The first visit automatically opens the seller dashboard. Use Account → Sign out to sign in as **owner** (admin) or **demo** (seller). Both initially use DEMO_PASSWORD from .env. Editing this variable later will not reset existing logins. Local mode uses PGlite PostgreSQL, scrypt and private image bytes in PostgreSQL. Use one local server per data directory. Keep demo mode on loopback. Never share .env, .data or the uploaded credential file.

1. Open AI Playground. Try “Hi”, “Show me the white tee”, “Add this one” and “Checkout”. The simulator keeps a separate cart and cannot create orders. Live model calls still consume quota.
2. In Products create a product with separate variant SKUs, stock counts and images. Store prices use integer minor units. The UI accepts major units. Set the three-letter store currency before adding products.
3. In Business Settings enter the delivery fee, free delivery threshold and pickup option. Add policies in Knowledge Base. PDFs require selectable text, up to 40 pages and 32,000 extracted characters. Scanned documents need OCR elsewhere.
4. In the owner console use Create Seller. The user must change the temporary password at first sign-in. Token Management adds credits and sets the monthly cap.

## Free embeddings and language model

`npm run model` downloads about 23 MB from Xenova/all-MiniLM-L6-v2 on Hugging Face, verifies pinned SHA-256 digests and saves the model in .model. Model license is Apache-2.0. Embeddings use local CPU inference, mean pooling and normalization with 384 dimensions. No Azure embedding endpoint or hosted embedding subscription is used. Hosting CPU and bandwidth limits still apply. The model is optimized for English.

Set EMBEDDINGS=local. If the files or runtime are unavailable, lexical and structured search still work. Save documents and products again after enabling embeddings to index older content. The Knowledge Base shows Indexed or Text only. Local inference has no billed provider tokens.

Set AZURE_OPENAI_BASE_URL to the complete HTTPS Azure OpenAI v1 URL ending in /openai/v1. Add AZURE_OPENAI_API_KEY and AZURE_OPENAI_DEPLOYMENT=gpt-5-mini to the server environment. No secret belongs in a VITE_ variable. The SDK uses the Responses API with store disabled, a bounded output, a timeout and one attempt. AI_REASONING_EFFORT=off omits the reasoning field. Without credentials the deterministic shopping workflow still operates. The model receives recent conversation excerpts, the current query, store instructions and relevant knowledge. Review privacy and regional processing requirements before serving customers.

The model classifies free-text requests and extracts query terms and passage choices. Actual prices, stock, images, order actions and policy excerpts are resolved on the server. A store lock protects reservations and settlement. Balance must cover a conservative input byte bound plus maximum output and overhead. Reasoning is included in output. Model Configuration prices are editable estimates per million tokens. Verify those values and the LKR exchange rate before relying on cost estimates.

## Hosted PostgreSQL, auth and storage

Use a dedicated Supabase project. Disable new user signups and anonymous sign-ins in Authentication. Apply supabase/migrations/001.sql then 002.sql with the SQL editor as the database owner. If vector is installed in extensions, ensure that schema is on the search path of the migration and runtime roles. The tables and security-invoker view are in public. RLS defaults to deny for direct client access. The private relay-private bucket permits server-mediated uploads. No browser Supabase key is required.

Set DATABASE_URL to the SSL Postgres connection or Supabase transaction pooler URL with a URL-encoded password. Use a trusted database role with RLS bypass. The Node API owns authorization and derives the store from the server-side session or verified bot connection. Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DEMO=0 and a fresh APP_SECRET of at least 32 random bytes. Keep the encryption secret stable. Losing it requires reconnecting bots. Production never starts the local database on Vercel.

Set ADMIN_USERNAME, ADMIN_EMAIL and ADMIN_PASSWORD temporarily in a private server environment. Run `npm run bootstrap` once from a trusted shell connected to that database. Remove bootstrap credentials from the environment. Sign in over HTTPS, change the password, then provision sellers. Hosted cookies are Secure, HttpOnly and SameSite Strict. Use local demo mode for HTTP development.

## Vercel and Telegram

Use commerce as the project root, Vite as the framework, Node 24, npm ci as the install step and npm run build for the build. Set ONNXRUNTIME_NODE_INSTALL=skip in the build environment. Set server variables above and PUBLIC_URL to the stable public HTTPS origin without a trailing slash. Do not set DEMO_PASSWORD, LOCAL_DEV or ADMIN_PASSWORD. The build fetches MiniLM on Vercel when enabled. Verify the package size and bundled Linux runtime on the selected plan. The Vercel function uses api/index.ts. vercel.json requests 60 seconds, subject to plan limits.

After deployment, create a bot with BotFather. In Integrations paste its token and connect. The backend checks getMe, encrypts the token with AES-GCM and sets a secret-verified webhook. Use Test, then open a private Telegram chat and send /start. Use a separate staging bot and database before production. Disconnect before removing a store. Other messaging channels are future work.

Messages use Telegram photos, media groups and keyboards. Opaque button IDs expire after 30 minutes. The webhook persists an event and job, processes synchronously and records delivery progress. A retry of the same update can resume after a lease expires. Delivery after a network interruption can repeat a message. Order creation remains protected by a transaction and a unique confirmation reference.

## Verification and migration

```sh
npm run build
TEST_MODEL=1 npm test
npx playwright install chromium
npm run e2e
```

The integration suite uses isolated in-memory PostgreSQL with mocked Telegram and Azure responses. Run npm run model first for the two semantic checks. Set CHROMIUM_PATH if using an existing Chromium installation. Playwright starts a separate demo process on port 3099. It supplies its own password and disables hosted database and LLM credentials.

For VPS use, serve dist with an SPA fallback and reverse-proxy /api to `npm start` on PORT behind HTTPS. Retain server variables and the database. Before scaling, replace whole-store reads with indexed queries, cursor pagination and incremental aggregates. Add durable job polling, a delivery outbox, alerting for stalled reservations, distributed rate limiting at ingress, automated backups, load tests, retention rules and an independent isolation review. Never publish development data or credentials.

Demo thumbnails are remote Unsplash photos downloaded for the development fixture. Source photo IDs are 1521572163474-6864f9cf17ab, 1542291026-7eec264c27ff, 1524805444758-089113d48a6d, 1553062407-98eeb64c6a62 and 1556821840-3a63f95609a7. Real stores upload their own images.

### Telegram latency

Production functions use bom1 near the Mumbai database. Revisit the region if the database moves. GPT-5 mini defaults to minimal reasoning unless AI_REASONING_EFFORT overrides it. The SDK makes one attempt. A full catalog that fits in eight variants needs no vector shortlist. Document search is skipped for stores with no knowledge chunks.

Filter Vercel runtime logs for relay.latency. Durations are milliseconds. cold marks the first webhook in a module instance and init measures application imports through handler setup, excluding platform provisioning. delivered ends at the final Telegram send acknowledgement. total includes job cleanup. For ordinary messages, messageToAckApprox uses Telegram's whole-second send timestamp and may overstate elapsed time by up to one second plus clock skew. No metric measures handset rendering. dbCalls include transaction setup and commit, sqlCalls measure individual application queries. Nested or concurrent timings overlap. route, nodeModel, nodeRespond, embedding, rag, productSearch, azureCalls, reasoning (tokens), typing, images and telegramCalls describe individual stages when applicable. The job snapshot precedes final commit. Use the runtime log for complete totals.

### Telegram interaction lifecycle

The webhook acknowledges callbacks immediately. The graph commits the action and its reply before Telegram delivery starts. Buttons are scoped to a chat, conversation revision and originating message. A retried update resumes from the saved delivery step.

- UPDATE_IN_PLACE edits a cart or results page and replaces its controls. A rejected quantity shows the stock warning with the current quantities.
- TRANSITION resolves the original prompt, then delivers the next view. A single product photo carries its caption and controls when it fits Telegram's caption limit. Albums keep a separate text message for controls.
- FINALIZE replaces an order confirmation, cancellation or handoff prompt with the outcome. An order receipt keeps a tracking action. Telegram's native contact and location keyboards require separate messages.

For more than three matches, tap a row on the paginated price list to open the full product and photos. Previous and Next update the list in place. The seller transcript retains the shopping events even when Telegram shows only the latest view.

### WhatsApp test worker

Run one private Railway service per seller from /whatsapp with Node 22+, npm ci, node index.mjs and a Railway volume mounted at exactly /data. Keep this volume attached across deploys: Baileys credentials are stored in /data/<STORE_ID>/<bot-number>, restored automatically on restart and must not be deleted during deployment. No public port is needed. Use Integrations → WhatsApp to configure the bot number, permitted numbers and delay range (0–30 seconds). Generate a worker key once and set STORE_ID and WORKER_KEY as private worker variables. Never publish these or the pairing QR. Select New QR & link for first pairing or to replace a saved session, then use WhatsApp → Linked devices on the specified phone. Revoke session immediately blocks replies and tells the worker to log out and clear credentials on its next poll. If the worker is offline, remove the device from Linked devices on the phone as well.

The worker uses unofficial Baileys. It ignores group chats and unknown senders. A block overrides an allow, and an empty list permits no one. Delay jitter is for reply pacing only. Quick replies are used for up to three choices and native lists for larger menus, with numbered text as a client-compatible fallback. Native rendering depends on the client. This test connector does not provide manual seller replies, outbound campaigns or delivery guarantees. The worker calls the AICRM production domain in index.mjs. Run `npm test` from /whatsapp to verify credentials survive reopening the same session directory.
