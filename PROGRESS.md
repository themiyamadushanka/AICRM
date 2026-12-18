# Implementation plan
1. Establish PostgreSQL persistence, authentication, tenant membership and administration.
2. Build seller analytics and catalogue with inventory and images.
3. Implement customer, cart and transactional order operations.
4. Route the playground and customer requests through one graph and provider.
5. Connect Telegram webhooks, callbacks and media.
6. Add document ingestion and retrieval.
7. Connect inbox, handoff and accounting.
8. Verify local workflows, document deployment and record outstanding checks.

## Implemented and exercised locally

- Seller and owner roles, temporary passwords, suspension, token adjustments and private sessions. Local tests use PGlite and scrypt. Hosted integration uses Supabase Auth, PostgreSQL and Storage.
- Responsive dashboard, date filters, CSV export, light and dark themes, catalogue, variants, image gallery, stock history, customers, orders, AI preferences, inbox and usage.
- Shared LangGraph routing, Zod validation, LangChain business tool definitions, bounded history and PostgreSQL conversation, cart, checkout and job state. The playground cannot confirm live orders.
- Exact variant image resolution, cart edits, inventory deduction, explicit confirmation, order tracking, payment and cancellation management. Tests cover repeated deliveries and clicks, expired callbacks, stock, price changes, cancellation and cross-tenant access.
- Telegram private-chat webhook, keyboards, galleries, secret verification, AES-GCM token storage and handoff. Tests intercept Bot API requests.
- Real local MiniLM vectors, pgvector retrieval, full-text fallback and indexing on product and document edits. Local inference uses no Azure embeddings.
- A live synthetic playground request to the supplied Azure GPT-5 mini deployment returned usage of 322 tokens. The demo balance fell from 1,000,000 to 999,678. Automated tests use a stub for repeatability.
- Production frontend build, API entry point and hosting configuration prepared. No deployment or remote repository created.

## Open verification and limitations

- No live BotFather bot, public webhook URL, Supabase project or Vercel project was supplied. Verify the hosted session, migration permissions, pooler, storage, PDF extraction, native runtime packaging, production latency and webhook behavior before accepting real orders.
- The graph uses persisted application state and event checkpoints. It has no general LangGraph checkpoint replay service. The server dispatches validated actions directly. The model selects search intents and policy passages, with no autonomous write access. Multilingual support covers selected fixed prompts and query interpretation. Free-form replies, Singlish and complex references need more review.
- Telegram file-ID caching, message text editing, a PayHere payment adapter, independent retry workers and full audit retention policies remain open. Payment methods are cash on delivery and manual marking by the seller. Cancellation requests require seller review.
- The server loads the tenant aggregate for a request, then writes changed rows only. This is intended for small stores. The catalog stores custom attributes as text. Replaced media references are removed from the catalog. Unreferenced private objects need lifecycle cleanup.
- Pricing and exchange rates start from editable example values. Verify them against the account. The reservation ledger releases quota on a failed response with no usage. A terminated request may need manual reconciliation. Verify session expiry, rate limits and timeout behavior under production traffic.
- The overview counts paid, non-cancelled orders by order creation date. It uses new conversation customers who placed an order in the same period for conversion. Demo analytics are fictional development fixtures.

## Last verification

The production build passed with a frontend bundle size warning. Eleven Vitest checks passed with TEST_MODEL=1, including the local semantic search checks. Three Playwright scenarios passed in Chromium. The tests include a numeric callback ID regression, mobile page widths and owner provisioning.
