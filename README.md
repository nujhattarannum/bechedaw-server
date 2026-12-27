### Backend `README.md` (Bechedaw.com Server)

```markdown
# Bechedaw.com — Server (Backend API)

Express.js and TypeScript REST API backed by **MongoDB** (native driver) for **Bechedaw.com**, featuring JWT/session RBAC, Stripe checkout + webhook verification, MongoDB aggregation analytics, moderation workflows, and Gemini-powered shopping assistance.

## Purpose
Enforces server-side pricing, authorization, order/payment state transitions, review eligibility, and 8-collection data integrity (`users`, `categories`, `listings`, `orders`, `payments`, `reviews`, `sellerApplications`, and `wishlist`/user wishlist tracking).

## Live URL
- API Base URL: `https://your-api-domain.example.com`
- Stripe Webhook Endpoint: `https://your-api-domain.example.com/api/payments/webhook`

## Key Features
- **Auth & RBAC:** Authenticated middleware and role/approval guards (`admin`, `user`, approved `seller`).
- **Catalog & Search:** Backend filtering (search, `categoryId`, min/max price, condition, location), sorting (price asc/desc, newest, views), and pagination.
- **Payments & Orders:** Server-priced Stripe Checkout (`POST /api/payments/checkout`), callback verification (`GET /api/payments/callback`), raw-body webhook handler (`POST /api/payments/webhook`), and role-scoped history (`GET /api/payments/history`).
- **Reviews & Moderation:** Buyer review creation restricted to `delivered` orders with unique `orderId` indexing, public listing/seller review lookups, and admin deletion.
- **Analytics:** MongoDB aggregation pipelines (`$match`, `$group`, `$project`, `$lookup`, `$sort`) for dashboards.
- **Bechedaw Assistant:** Backend-routed AI endpoint grounded on safe platform listing data.

## Test Credentials (Replace Before Final Submission)
| Role | Email | Password | Notes |
| --- | --- | --- | --- |
| Admin | `admin@bechedaw.com` | `ChangeMe123!` | Full platform moderation & analytics |
| Seller | `seller@bechedaw.com` | `ChangeMe123!` | `role: "seller"`, `sellerStatus: "approved"` |
| User (Buyer) | `buyer@bechedaw.com` | `ChangeMe123!` | `role: "user"` |

## Environment Variables (`.env`)
```env
PORT=5000
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/<db>
MONGODB_DB_NAME=bechedaw
FRONTEND_URL=http://localhost:3000
BACKEND_URL=http://localhost:5000
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
GEMINI_API_KEY=...
JWT_SECRET=replace-with-strong-secret