# CustVault — Order Request Portal

CustVault is a role-isolated full-stack Order Request Portal built with Node.js, Express, MongoDB Atlas (Mongoose), and a self-contained vanilla HTML/CSS/JavaScript dashboard served directly from the same Express server. It requires no separate frontend build step and can be demonstrated directly in a browser without Postman.

### Problem Statement

Small and mid-sized businesses that track incoming order requests across chat threads or shared spreadsheets commonly run into four operational issues:

- **Duplicate or inconsistent order IDs:** Manually typed IDs collide or diverge in format across team members. CustVault assigns unique, uppercase, sequential `ORD-XXX` identifiers automatically when left blank and rejects duplicate manual IDs with `409 Conflict`.
- **Unsafe password storage:** Shared sheets or ad-hoc trackers leave credentials exposed. CustVault stores user passwords only as 12-round `bcryptjs` hashes with `select: false` on the Mongoose schema.
- **Unauthorized access across customers:** Flat lists let one buyer view or edit another buyer's orders. CustVault scopes queries, reads, and updates to the authenticated owner (`createdBy`), returns `403 Forbidden` for cross-account access, and restricts permanent deletion and status updates to the single `admin` account.
- **Weak order status tracking:** Free-form messages make it hard to tell what is new, confirmed, or paused. CustVault stores structured order details inside `notes`, tracks status across `Pending`, `Confirmed` (`Active`), and `On Hold` (`Suspended`), and exposes role-scoped KPI summary counts, search, filters, and pagination.

## Key Features

- **Two separated portal views in one app:** Customer Portal (`/`) for self-service orders and a dedicated Store Admin Portal (`/admin`) for workspace-wide review and management, backed by browser history routing (`pushState` / `replaceState` / `popstate`).
- **Sequential `ORD-XXX` Order IDs:** Leaving the Order ID blank on creation auto-generates the next code (`ORD-101`, `ORD-102`, ...) with retry handling on concurrent `11000` collisions; manually supplied codes are validated, uppercased, immutable on edit, and duplicate-checked (`409`).
- **Repeat orders per buyer email:** `Customer.email` is non-unique so the same buyer email can place multiple orders, while login `User.email` remains strictly `unique: true`.
- **Structured order details:** The Create/Edit drawer collects `Product Name`, `Quantity`, `Size / Variant`, `Delivery Address`, and `Extra Note`, packs them into the canonical `notes` string (`Product: ... | Qty: ... | Size: ... | Address: ... | Note: ...`, max 500 characters), and parses them back on view/edit/table display with plain-text fallback for legacy records.
- **Role-scoped editing and deletion:** Customers can view and edit whitelisted fields (`fullName`, `email`, `phone`, `company`, `notes`) on their own orders while being blocked from changing `accountStatus`, `customerCode`, `createdBy`, or deleting records. The admin can view/edit any order, update status (`Pending`, `Confirmed`, `On Hold`) in the Edit Order drawer, and permanently delete orders through an in-app confirmation modal.
- **KPI summary, search, filtering, and pagination:** Server-computed role-scoped status counts (`total`, `active`, `pending`, `suspended`), 300ms debounced search across `customerCode`, `fullName`, `email`, `phone`, `company`, and `notes`, status filtering, and pagination capped at 50 records per page.

## Tech Stack

| Layer | Technology | Version (`package.json`) |
| --- | --- | --- |
| Backend Runtime | Node.js (CommonJS) | LTS recommended |
| Framework | Express | `~4.19.2` |
| Database / ODM | MongoDB Atlas / Mongoose | `^8.8.0` |
| Authentication & Hashing | `jsonwebtoken` (HS256) / `bcryptjs` | `^9.0.2` / `^2.4.3` |
| Security Headers & Config | `helmet` / `cors` / `dotenv` | `^7.1.0` / `^2.8.5` / `^16.4.5` |
| Frontend | Vanilla HTML5, CSS3, ES6 JavaScript (no CDN/build step) | Built into `public/` |
| Dev Tooling | `nodemon` | `^3.1.7` |

## Project Structure

```text
custvault-backend/
├── config/
│   └── db.js                   # MongoDB Atlas connection pool, stale email index cleanup, optional env admin seed
├── controllers/
│   ├── authController.js       # Register (forces customer), login (email or dev 'admin' alias), getMe
│   └── customerController.js   # Auto ORD-XXX IDs, paginated list, safe regex search, KPI counts, RBAC CRUD
├── middleware/
│   ├── authMiddleware.js       # verifyToken (HS256 JWT + live DB check) and authorizeRoles guard
│   └── errorMiddleware.js      # Centralized JSON formatter for CastError, 11000, ValidationError, 400/413/500
├── models/
│   ├── User.js                 # User schema (unique email, select: false hash, single-admin partial unique index)
│   └── Customer.js             # Order schema (unique customerCode, non-unique email, compound owner/status index)
├── public/
│   ├── index.html              # Semantic HTML shell for Customer (/), Admin (/admin), drawers, and modals
│   ├── style.css               # Light-mode CSS design system (no external fonts, gradients, or blur)
│   └── app.js                  # Hidden-JWT API client, structured notes packer/parser, XSS-safe DOM renderer
├── routes/
│   ├── authRoutes.js           # POST /register, POST /login, GET /me
│   └── customerRoutes.js       # Protected /api/customers CRUD (authorizeRoles('admin') on DELETE /:id)
├── scripts/
│   └── seedAdmin.js            # CLI tool for --status, --reset-default [--yes], index repair, and admin seeding
├── .env                        # Local environment file (git-ignored, not committed)
├── .env.example                # Template documenting all supported environment variables
├── .gitignore                  # Ignores node_modules/ and .env
├── package.json                # Dependencies and npm scripts (start, dev, seed:admin)
├── package-lock.json           # Locked dependency tree
├── README.md                   # Project documentation
└── server.js                   # Express bootstrap, Helmet CSP, CORS, no-store /api, static serving, SPA fallback
```

## Roles, Portals & Permissions

| Capability | `customer` (`/` — My Orders) | `admin` (`/admin` — All Orders) |
| --- | --- | --- |
| Login route | `/` | `/admin` (blocks non-admins with `403`) |
| Self sign-up | Available at `/` (no role selector) | Not available in UI or API |
| Records visible | Only orders where `createdBy === req.user._id` | All orders across all users (shows `Created By` column) |
| Initial status on create | Always forced to `Pending` | Selectable (`Pending`, `Active`, `Suspended`; defaults to `Pending`) |
| Edit rules | Own orders only; whitelist excludes `accountStatus`, `customerCode`, `createdBy`, `_id` | Any order; whitelist includes `accountStatus` |
| Status changes | Not permitted (read-only badge in UI; ignored by API) | Editable in Edit Order drawer (`Pending`, `Confirmed`, `On Hold`) |
| Delete access | Denied (`403 Forbidden`; button omitted in UI) | Allowed via `DELETE /api/customers/:id` with confirmation modal |

### Single-Admin Enforcement (3 Layers)

1. **UI layer:** The Create Account form at `/` contains no role dropdown and explicitly displays `New sign-ups create a Customer account.` The `/admin` screen provides Sign In only.
2. **API layer:** `POST /api/auth/register` ignores any `role` field in `req.body` and always persists `role: 'customer'`.
3. **Database layer:** `models/User.js` enforces a MongoDB partial unique index on `{ role: 1 }` with `{ unique: true, partialFilterExpression: { role: 'admin' } }`, allowing at most one `admin` document while permitting unlimited `customer` accounts.

## Database Schema & Indexes

### `users` Collection (`models/User.js`)

| Field | Type | Rules & Defaults |
| --- | --- | --- |
| `fullName` | `String` | Required, trim, 2–80 chars |
| `email` | `String` | Required, unique, lowercase, trim, regex `/^\S+@\S+\.\S+$/` |
| `passwordHash` | `String` | Required, `select: false` (excluded unless explicitly selected) |
| `role` | `String` | Enum `['customer', 'admin']`, default `'customer'` |
| `createdAt` / `updatedAt` | `Date` | Managed by `{ timestamps: true }` |

**Indexes:**
- Unique index on `email`
- Partial unique index on `{ role: 1 }` where `{ role: 'admin' }`

### `customers` Collection (`models/Customer.js`)

| DB Field | Order Request Portal Meaning | Validation & Default |
| --- | --- | --- |
| `customerCode` | Order ID (e.g., `ORD-101`) | Required, unique, uppercase, trim, 3–24 chars, regex `/^[A-Z0-9-]+$/`, immutable on edit |
| `fullName` | Buyer Full Name | Required, trim, 2–100 chars |
| `email` | Buyer Email | Required, lowercase, trim, regex `/^\S+@\S+\.\S+$/`, **non-unique** |
| `phone` | Buyer Phone | Required, trim, regex `/^[0-9+\-\s]{10,15}$/` |
| `company` | Shop / Business Name | Trim, max 100 chars, default `'Individual'` |
| `accountStatus` | Order Status | Enum `['Pending', 'Active', 'Suspended']`, default `'Pending'` |
| `notes` | Order Details & Delivery Address | Trim, max 500 chars, default `''` |
| `createdBy` | Account Owner (`User` ref) | Required `ObjectId` set from `req.user._id` on create |
| `createdAt` / `updatedAt` | Timestamps | Managed by `{ timestamps: true }` |

**Order Status (`accountStatus`) UI Mapping:**

| DB Value | UI Label | Meaning |
| --- | --- | --- |
| `Pending` | `Pending` | New Order |
| `Active` | `Confirmed` | Active / Processing |
| `Suspended` | `On Hold` | On Hold / Cancelled |

**Indexes:**
- Unique index on `customerCode`
- Non-unique index on `{ email: 1 }`
- Compound index on `{ createdBy: 1, accountStatus: 1 }`

On startup (`config/db.js`) and in `scripts/seedAdmin.js`, any stale single-field unique `email` index left over on `customers` from earlier schema revisions is dropped automatically.

## Security Architecture

- **Password hashing:** `bcryptjs` hashes passwords using `parseInt(process.env.BCRYPT_SALT_ROUNDS, 10) || 12` rounds (12 rounds in `scripts/seedAdmin.js`), and `passwordHash` has `select: false`.
- **Stateless HS256 JWT ("Hidden JWT"):** Tokens are signed with `{ userId, role }` and verified with `algorithms: ['HS256']`. The frontend stores the token silently in `localStorage` (`custvault_token`), attaches `Authorization: Bearer <token>` on API calls, never displays raw tokens in the UI, and validates stored sessions against the live database on load via `GET /api/auth/me`.
- **Generic auth failures & portal check:** `POST /api/auth/login` returns `401` `Invalid credentials.` for both missing users and password mismatches to reduce account enumeration. Passing `portal: 'admin'` with a non-admin account returns `403` without issuing a token.
- **IDOR protection & mass-assignment prevention:** Single-order reads (`GET /api/customers/:id`) and updates (`PUT /api/customers/:id`) verify ownership (`403` for non-owners). Server-side field allowlists prevent modifying `createdBy`, `_id`, or `customerCode`, and prevent customers from modifying `accountStatus`. `DELETE /api/customers/:id` is protected by `authorizeRoles('admin')`.
- **Helmet & strict CSP:** `helmet()` sets `default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self' data:`, `connect-src 'self'`, `font-src 'self' data:`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'self'`, and `script-src-attr 'none'`. `upgradeInsecureRequests` is set to `null` so Safari on local HTTP (`http://localhost:5001`) loads assets and calls `/api` without forced HTTPS upgrades.
- **XSS-safe UI:** `public/index.html` contains zero inline `<script>` tags, `<style>` tags, inline `style=` attributes, or inline event handlers. `public/app.js` renders all dynamic content using `document.createElement()` and `textContent` rather than `innerHTML`, and uses in-app modals instead of `alert()`, `confirm()`, or `prompt()`.
- **Request hardening & error handling:** Configures CORS via `ALLOWED_ORIGIN` (default `'*'`), caps JSON bodies at `10kb`, sets `Cache-Control: no-store` on all `/api` responses, validates primitive string inputs, escapes regex metacharacters in `?search=`, and formats `CastError` (`400`), duplicate key `11000` (`409`), `ValidationError` (`400`), `entity.parse.failed` (`400`), and `entity.too.large` (`413`) cleanly while hiding internal stack traces on `500` errors when `NODE_ENV === 'production'`.

## API Endpoints Reference

All `/api` responses include `Cache-Control: no-store`. Unknown `/api` routes return `404` `{ "success": false, "message": "Route not found." }`. Non-API `GET` requests serve `public/index.html`.

| Method | Endpoint | Auth / Role | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns `{ status: 'OK', service: 'CustVault Order Request Portal API' }` |
| `POST` | `/api/auth/register` | Public | Creates a `customer` account (ignores any `role` in body), returns `201` with `token` and `user` |
| `POST` | `/api/auth/login` | Public | Accepts `{ email, password }` or `{ identifier, password }` plus optional `portal: 'admin'`; maps `'admin'` alias only when `NODE_ENV !== 'production'` |
| `GET` | `/api/auth/me` | Bearer JWT (`customer` or `admin`) | Verifies token against live DB and returns current sanitized `user` profile |
| `POST` | `/api/customers` | Bearer JWT (`customer` or `admin`) | Creates an order; auto-generates `ORD-XXX` if `customerCode` is blank, forces `Pending` for `customer` |
| `GET` | `/api/customers` | Bearer JWT (`customer` or `admin`) | Returns role-scoped paginated orders plus `summary` (`total`, `active`, `pending`, `suspended`) |
| `GET` | `/api/customers/:id` | Bearer JWT (owner or `admin`) | Returns a single populated order (`403` for non-owner customer, `404` if missing) |
| `PUT` | `/api/customers/:id` | Bearer JWT (owner or `admin`) | Updates allowlisted fields (`accountStatus` writable by `admin` only; blank `company` resets to `'Individual'`) |
| `DELETE` | `/api/customers/:id` | Bearer JWT (`admin` only) | Permanently deletes an order (`403` for `customer`, `404` if missing) |

**Query parameters for `GET /api/customers`:**
- `page` — 1-indexed page number (default `1`)
- `limit` — records per page, clamped to `1`–`50` (default `10`)
- `status` — optional filter: `Pending`, `Active`, or `Suspended`
- `search` — optional case-insensitive regex-escaped match (max 80 chars) across `customerCode`, `fullName`, `email`, `phone`, `company`, and `notes`

## Local Setup & Quick Start

### Prerequisites

- Node.js (LTS recommended) and npm
- A MongoDB Atlas cluster (or reachable MongoDB connection string)

### Install

```bash
git clone https://github.com/dhanushmadugundu-code/custvault-backend.git
cd custvault-backend
npm install
```

### Environment Configuration

Copy `.env.example` to `.env` and fill in your local values (do not commit `.env`):

```bash
cp .env.example .env
```

| Variable | Required | Example Placeholder | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `5000` | Server port (falls back to `5000` if unset; local setups commonly use `5001`) |
| `NODE_ENV` | No | `development` | Controls production behavior (`admin` login alias disabled and `500` details hidden in `production`) |
| `MONGO_URI` | Yes | `mongodb+srv://<username>:<password>@<cluster-url>/custvault?retryWrites=true&w=majority` | MongoDB Atlas connection string |
| `JWT_SECRET` | Yes | `replace_with_a_strong_random_secret_key` | Secret key used to sign and verify HS256 JWTs |
| `JWT_EXPIRES_IN` | No | `1d` | JWT expiry duration passed to `jsonwebtoken` |
| `BCRYPT_SALT_ROUNDS` | No | `12` | Salt rounds used by `bcryptjs` (defaults to `12`) |
| `ALLOWED_ORIGIN` | No | `http://localhost:5000` | CORS allowed origin (defaults to `'*'`) |
| `ADMIN_FULL_NAME` | No | *(empty)* | Optional name used for one-time admin seeding (in `seedAdmin.js`, `ADMIN_NAME` is checked first; falls back to `'Store Admin'` in the CLI script and `'Portal Admin'` in `config/db.js`) |
| `ADMIN_EMAIL` | No | *(empty)* | Optional email used for one-time admin seeding |
| `ADMIN_PASSWORD` | No | *(empty)* | Optional password (min 8 chars) used for one-time admin seeding |

### Database Indexes & Single-Admin Setup

Inspect user/order counts, existing admin accounts, and index status (read-only):

```bash
npm run seed:admin -- --status
```

Repair legacy indexes and create the single admin account (if none exists):

```bash
npm run seed:admin
```

If more than one legacy `admin` account exists, replace all `role: 'admin'` accounts with the single default admin without touching customer accounts or orders (prompts to type `RESET`, or pass `--yes` to skip confirmation):

```bash
npm run seed:admin -- --reset-default
```

### Run the Server

```bash
# Development (auto-reloads via nodemon)
npm run dev

# Standard start
npm start
```

With `PORT=5001` in `.env` (or `http://localhost:5000` if `PORT` is unset):
- **Customer Portal:** `http://localhost:5001`
- **Store Admin Portal:** `http://localhost:5001/admin`

### Local Demo Admin Credentials

*For local college demo use only — remove the demo hint box and change the password before any public deployment.*

When `NODE_ENV !== 'production'`, `POST /api/auth/login` maps username `admin` to `DEFAULT_ADMIN_EMAIL` (default `admin@custvault.com`). After running `npm run seed:admin -- --reset-default` (without a custom `ADMIN_PASSWORD`):

- **Username:** `admin` *(or `admin@custvault.com`)*
- **Password:** `admin123` *(stored hashed with 12-round `bcryptjs` in MongoDB)*

## Quick Verification Checklist (3-Minute Test Flow)

1. **Generic auth error:** Try signing in with an existing email and a wrong password. Confirm the UI displays `Invalid credentials.` (`401`).
2. **Customer-only sign-up:** Open `/`, switch to **Create account**, confirm there is no role dropdown and that `New sign-ups create a Customer account.` is shown, and register `customer1@example.com`.
3. **Repeat orders with same buyer email:** Click **+ New Order**, leave **Order ID** blank, enter buyer details and structured order details, and submit twice using the same buyer email. Confirm `ORD-101` and `ORD-102` are generated with status `Pending` and both succeed.
4. **Customer isolation:** Sign out, register `customer2@example.com`, and verify `customer1`'s orders are not visible and cannot be accessed directly (`403 Forbidden`).
5. **Admin review & delete:** Navigate to `/admin`, sign in with `admin` / `admin123`, confirm all orders appear with the **Created By** column, open **Edit** on `ORD-101` to switch status to **Confirmed** (`Active`), verify the updated KPI counts, and delete a test order via the confirmation modal.
6. **MongoDB Atlas inspection:** Check `users` (confirm passwords are stored as `$2a$12$...` `bcryptjs` hashes and only one `role: 'admin'` document exists) and `customers` (confirm `createdBy` holds `User` `ObjectId` references and structured `notes` strings).

## Team Contributions (6 Members)

| Member | Assigned Files | Responsibility |
| --- | --- | --- |
| **Madugundu Dhanush** | `server.js`, `config/db.js` | Express boot, static `/` and `/admin` serving, Helmet CSP/CORS/10KB limit, API `no-store`, stale email index migration, optional env admin seed, and fail-fast MongoDB Atlas pooling. |
| **Member 2** | `models/User.js`, `models/Customer.js`, `scripts/seedAdmin.js` | Mongoose schemas, validation, non-unique order email, partial unique single-admin index, and seed/migration CLI script (`--status`, `--reset-default`, `--yes`). |
| **Member 3** | `controllers/authController.js`, `routes/authRoutes.js` | Register, login, and `/api/auth/me` with 12-round `bcryptjs`, HS256 JWT, hardcoded `customer` role on sign-up, dev-only `admin` alias, and portal guard. |
| **Member 4** | `middleware/authMiddleware.js`, `middleware/errorMiddleware.js`, `routes/customerRoutes.js` | `verifyToken`, `authorizeRoles('admin')` on `DELETE`, and centralized error mapping (`CastError`, `11000`, `ValidationError`, parse/size limits). |
| **Member 5** | `controllers/customerController.js` | Sequential `ORD-XXX` ID generation with collision retry, paginated list with escaped regex search and KPI summary counts, IDOR ownership checks, role-based field whitelisting, and admin deletion. |
| **Member 6** | `public/index.html`, `public/style.css`, `public/app.js` | Customer (`/`) and Admin (`/admin`) portals, hidden JWT fetch wrapper, XSS-safe DOM rendering, structured order notes packing/parsing, KPI filters, drawer forms, detail view, and delete confirmation modal. |

*Shared setup (MongoDB Atlas cluster and local `.env`) was configured once as team prep.*

## Current Scope & Before Public Deployment

**Outside current MVP scope:**
- Product catalog, shopping cart, and pricing/tax calculation
- Payment gateway integration
- Email, SMS, or WhatsApp notifications
- Password reset / account recovery flow
- Server-side `Pending`-only lock on customer order edits (customers are currently restricted by field allowlist so they cannot change `accountStatus`, `customerCode`, `createdBy`, or delete orders, and can edit allowed fields on their own records in any status)

**Hardening checklist before public hosting:**
- Remove the Local Demo Credentials box and **Fill defaults** button from `public/index.html` and `public/app.js`.
- Set `NODE_ENV=production` (disables the `admin` username shorthand and hides `500` error details) and use a strong unique `ADMIN_PASSWORD` and `JWT_SECRET`.
- Serve behind HTTPS with HSTS enabled (and re-enable `upgradeInsecureRequests` in Helmet CSP).
- Add login rate limiting and account lockout protection against brute-force attempts.
- Restrict `ALLOWED_ORIGIN` to the deployed domain(s) instead of `'*'`.
- Configure automated MongoDB Atlas backups and monitoring.
