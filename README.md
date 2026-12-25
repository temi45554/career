# CareerPath

CareerPath is a Node.js job application site. Applicants submit a job title and
CV. An administrator reviews applications and emails an invitation to accepted
applicants. Invitees register with their name, email, and password, arrange a
$100 USD international bank wire, and wait for an administrator to verify that
the funds arrived. Only applicants with an approved payment can open their
dashboard, where accepted applications appear in their Workspace.

## Local setup

Requirements: Node.js 22 or newer, a Supabase project, a USD bank account that
accepts incoming SWIFT transfers, and a Brevo account with a verified sender.

1. In Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql).
   Re-run it after updating this project so existing payment tables get the
   wire-transfer fields and indexes.
2. Copy `.env.example` to `.env` and set the variables described below. Keep
   `.env` private; never commit or share provider secrets or bank details.
3. Install and start:

   ```powershell
   npm install
   npm start
   ```

4. Open `http://127.0.0.1:3000`.

The admin account is configured using `ADMIN_EMAIL` and `ADMIN_PASSWORD`. Choose
a strong password. Admin credentials are not stored in the repository or
created through public registration.

## Required environment variables

- `SUPABASE_URL`: project URL.
- `SUPABASE_ANON_KEY`: Supabase public/anon key, used for password sign-in.
- `SUPABASE_SERVICE_ROLE_KEY`: server-only service role key. Never expose this to
  browser code.
- `BREVO_API_KEY`: server-only transactional email API key.
- `BREVO_SENDER_EMAIL`: sender address verified in Brevo.
- `ADMIN_EMAIL` and `ADMIN_PASSWORD`: administrator login.
- `SESSION_SECRET`: long, random secret for signing secure session cookies.
- `APP_BASE_URL`: public site origin, with no trailing slash; for example
  `https://your-service.onrender.com`.
- `WIRE_BANK_NAME`, `WIRE_ACCOUNT_NAME`, `WIRE_ACCOUNT_NUMBER`,
  `WIRE_SWIFT_BIC`, and `WIRE_BANK_ADDRESS`: receiving bank instructions. Keep
  these values in local environment settings or Render, not in source files.
- `WIRE_ACCOUNT_CURRENCY`: must be `USD`; the membership price is fixed at
  $100 USD.

`WIRE_INTERMEDIARY_BANK` is optional and should only be set if your receiving
bank requires an intermediary bank. `BREVO_SENDER_NAME` is optional and defaults
to `CareerPath`. `PORT` is supplied by Render in deployment and defaults to
`3000` locally.

The old Stripe checkout/webhook can still process existing Stripe payments if
`STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are configured. They are not
required for the current manual wire flow.

## Provider configuration

### Supabase

The schema creates profiles, applications, invitation tokens, payment records,
and a private `careerpath-cvs` Storage bucket. All database tables have RLS
enabled. The service-role key is used only by the server; do not add it to
frontend JavaScript. Keep the bucket private.

### International bank wires

Use a USD account that your bank confirms can receive international SWIFT
transfers. Confirm the beneficiary details, incoming-wire requirements, fees,
and any intermediary-bank instructions directly with your bank before adding
them to the server environment.

Each user gets a unique payment reference to include with the $100 USD transfer.
The user can mark a transfer as sent, but that only creates a pending review; it
does not prove payment. An administrator must confirm the full amount arrived in
the receiving account before approving access. Bank fees can reduce the received
amount, so tell senders to cover fees separately.

This flow does not automatically monitor your bank account or verify transfer
receipts. Do not approve based only on a screenshot or a user's statement.

### Brevo

Verify the sender address/domain in Brevo, then set `BREVO_SENDER_EMAIL` and
`BREVO_API_KEY`. When an administrator accepts an application, CareerPath sends
a time-limited, email-bound registration link. If delivery fails, the admin
panel shows the failure and offers a resend action.

## Render deployment

1. Push this project to GitHub and create a Render Blueprint from the repository
   containing `render.yaml`.
2. Add the Supabase, Brevo, admin, and receiving-bank environment variables in
   Render. Do not put bank details in GitHub or browser code.
3. Run `supabase/schema.sql` in the production Supabase project before accepting
   real applications or payments.
4. Confirm Render's `APP_BASE_URL` uses the deployed HTTPS service URL.

Render's health check is `/health`. CVs live in Supabase Storage, so they do not
depend on an ephemeral Render filesystem. GitHub Pages cannot run the Node API;
the application, payment review, and admin features require the Render service.
The `data/` directory is legacy local demo data and is not used by the
Supabase-backed server.

## Checks

```powershell
npm run check
```
