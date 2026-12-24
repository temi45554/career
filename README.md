# CareerPath

CareerPath is a Node.js job application site. Applicants submit a job title and
CV. An administrator reviews applications and emails an invitation to accepted
applicants. Invitees register with their name, email, and password, pay $100 USD
through Stripe Checkout, and wait for an administrator to approve the payment.
Only applicants with an approved payment can open their dashboard, where accepted
applications appear in their Workspace.

## Local setup

Requirements: Node.js 22 or newer, a Supabase project, Stripe account, and a
Brevo account with a verified sender.

1. In Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql).
2. Copy `.env.example` to `.env` and set the variables described below. Keep
   `.env` private; never commit or share provider secrets.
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
- `SUPABASE_ANON_KEY`: project public/anon key, used for Supabase password sign-in.
- `SUPABASE_SERVICE_ROLE_KEY`: server-only service role key. Never expose this to
  browser code.
- `STRIPE_SECRET_KEY`: server-only Stripe secret key.
- `STRIPE_WEBHOOK_SECRET`: signing secret for the Stripe webhook below.
- `BREVO_API_KEY`: server-only transactional email API key.
- `BREVO_SENDER_EMAIL`: sender address verified in Brevo.
- `ADMIN_EMAIL` and `ADMIN_PASSWORD`: administrator login.
- `SESSION_SECRET`: long, random secret for signing secure session cookies.
- `APP_BASE_URL`: public site origin, with no trailing slash; for example
  `https://your-service.onrender.com`.

`BREVO_SENDER_NAME` is optional and defaults to `CareerPath`. `PORT` is supplied
by Render in deployment and defaults to `3000` locally.

## Provider configuration

### Supabase

The schema creates profiles, applications, invitation tokens, payment records,
and a private `careerpath-cvs` Storage bucket. All database tables have RLS
enabled. The service-role key is used only by the server; do not add it to
frontend JavaScript. Keep the bucket private.

### Stripe

The server creates a one-time $100 USD Checkout Session and does not trust the
browser's success redirect as proof of payment. In Stripe Dashboard, add a
webhook endpoint:

`https://YOUR_RENDER_HOST/api/stripe/webhook`

Subscribe it to:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.expired`

After Stripe confirms the amount and currency, the payment appears as
`pending_review` in the admin panel. An administrator must approve it before the
profile's dashboard access is enabled. Stripe availability and payment methods
depend on the merchant account's country and configuration.

### Brevo

Verify the sender address/domain in Brevo, then set `BREVO_SENDER_EMAIL` and
`BREVO_API_KEY`. When an administrator accepts an application, CareerPath sends
a time-limited, email-bound registration link. If delivery fails, the admin
panel shows the failure and offers a resend action.

## Render deployment

1. Push this project to a private GitHub repository.
2. Create a Render Blueprint from the repository containing `render.yaml`.
3. Add the required provider credentials and admin credentials as Render
   environment variables. Set `APP_BASE_URL` to the HTTPS Render service URL.
4. Configure the Stripe webhook after the service is deployed, then add its
   `whsec_...` signing secret as `STRIPE_WEBHOOK_SECRET`.
5. Run `supabase/schema.sql` in the production Supabase project before accepting
   real applications or payments.

Render's health check is `/health`. CVs live in Supabase Storage, so they do not
depend on an ephemeral Render filesystem. The `data/` directory is legacy local
demo data and is not used by the Supabase-backed server.

## Checks

```powershell
npm run check
```
