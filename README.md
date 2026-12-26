# CareerPath

CareerPath is a Node.js job application site. Applicants submit a job title,
department, and CV. An administrator reviews applications and emails an
invitation to accepted applicants. Invitees register with their name, email, and
password, pay the configured membership fee by card through Paystack, and wait
for an administrator to approve the confirmed payment. Only applicants with an
approved payment can open their dashboard, where accepted applications and
assigned work appear. Admins assign tasks to eligible workers by department;
workers post progress, submit project links or files, and admins review those
updates in Work Management.

## Local setup

Requirements: Node.js 22 or newer, a Supabase project, a Paystack business
account, and a Brevo account with a verified sender.

1. In Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql).
   Re-run it after updating this project so existing tables get the latest
   fields, work-management tables, and private storage buckets. Use the
   dedicated CareerPath Supabase project for this schema.
2. Copy `.env.example` to `.env` and set the variables described below. Keep
   `.env` private; never commit or share provider secrets.
3. Use your Paystack **test secret key** locally while testing, then install and
   start:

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
- `PAYSTACK_SECRET_KEY`: server-only Paystack secret key. Use a test key while
  testing and a live key only after Paystack approves your account and
  international card payments are enabled. Never put this key in browser code.
- `PAYSTACK_AMOUNT_NGN`: whole naira amount per member. The current configured
  amount is `150000`.
- `BREVO_API_KEY`: server-only transactional email API key.
- `BREVO_SENDER_EMAIL`: sender address verified in Brevo.
- `ADMIN_EMAIL` and `ADMIN_PASSWORD`: administrator login.
- `SESSION_SECRET`: long, random secret for signing secure session cookies.
- `APP_BASE_URL`: public frontend origin, with no trailing slash; for example
  `https://your-site.netlify.app`. Registration and work emails link to this
  origin.

`BREVO_SENDER_NAME` is optional and defaults to `CareerPath`. `PORT` is supplied
by Render in deployment and defaults to `3000` locally. The old Stripe webhook
can still process any earlier Stripe payments if its optional environment
variables are configured.

## Provider configuration

### Supabase

The schema creates profiles, departments, applications, invitation tokens,
payment records, work tasks, worker progress updates, and private
`careerpath-cvs` and `careerpath-work` Storage buckets. All database tables
have RLS enabled. The service-role key is used only by the server; do not add it
to frontend JavaScript. Keep both buckets private. Work assignment is limited to
accepted applicants who have registered and have approved dashboard access.
Work links must use HTTPS. Attachments are limited to 5 MB and are shared using
short-lived signed links.

### Paystack

The server creates a hosted card checkout for the configured NGN amount. Foreign
cards are available only if Paystack enables international card payments for
your merchant account; the cardholder's bank may convert the charge and apply
its own fees. This checkout does not accept international bank wires.

Set the Paystack webhook URL to:

`https://YOUR_RENDER_HOST/api/paystack/webhook`

The server validates Paystack's webhook signature and verifies the transaction
reference, status, amount, and currency before it records a payment. Confirmed
payments appear as `pending_review`; an administrator must approve them before
the user's dashboard is unlocked.

Keep Paystack in test mode while testing. The server-side environment variable
must contain the secret key (`sk_test_...`), not the public key (`pk_test_...`).
After Paystack approves the merchant and enables international cards, replace
the test secret with the live secret in Render and configure the live webhook
URL in Paystack.

### Brevo

Verify the sender address/domain in Brevo, then set `BREVO_SENDER_EMAIL` and
`BREVO_API_KEY`. When an administrator accepts an application, CareerPath sends
a time-limited, email-bound registration link. If delivery fails, the admin
panel shows the failure and offers a resend action.

## Render deployment

1. Push this project to GitHub and create a Render Blueprint from the repository
   containing `render.yaml`.
2. Add the Supabase, Paystack, Brevo, and admin environment variables in Render.
   Keep secret keys private.
3. Set `APP_BASE_URL` to the HTTPS frontend origin (for example, your Netlify
   site URL), then configure the Paystack webhook URL shown above.
4. Run `supabase/schema.sql` in the production Supabase project before accepting
   real applications or payments.

Render's health check is `/health`. CVs live in Supabase Storage, so they do not
depend on an ephemeral Render filesystem. GitHub Pages cannot run the Node API;
the application, payment review, and admin features require the Render service.
The `data/` directory is legacy local demo data and is not used by the
Supabase-backed server.

## Checks

```powershell
npm run check
```
