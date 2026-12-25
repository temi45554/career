create extension if not exists pgcrypto;
grant usage on schema public to service_role;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email text not null unique,
  payment_approved boolean not null default false,
  payment_approved_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  email text not null,
  phone text not null,
  job_title text not null,
  qualification text not null,
  message text not null,
  cv_object_path text,
  status text not null default 'pending_review'
    check (status in ('pending_review', 'accepted', 'rejected')),
  registration_email_status text not null default 'not_sent'
    check (registration_email_status in ('not_sent', 'sent', 'failed')),
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.registration_invites (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  email text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  stripe_checkout_session_id text unique,
  stripe_payment_intent_id text,
  paystack_reference text,
  paystack_authorization_url text,
  paystack_transaction_id bigint,
  wire_reference text,
  wire_submitted_at timestamptz,
  amount_cents integer,
  amount_minor integer,
  currency text not null default 'usd',
  status text not null default 'checkout_pending'
    check (status in ('checkout_pending', 'pending_review', 'approved', 'rejected', 'failed')),
  paid_at timestamptz,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.payments add column if not exists paystack_reference text;
alter table public.payments add column if not exists paystack_authorization_url text;
alter table public.payments add column if not exists paystack_transaction_id bigint;
alter table public.payments add column if not exists amount_minor integer;
alter table public.payments add column if not exists wire_reference text;
alter table public.payments add column if not exists wire_submitted_at timestamptz;
update public.payments set amount_minor = amount_cents where amount_minor is null;
alter table public.payments alter column amount_minor set not null;
alter table public.payments alter column amount_cents drop not null;
alter table public.payments drop constraint if exists payments_amount_cents_check;
alter table public.payments drop constraint if exists payments_currency_check;
alter table public.payments
  add constraint payments_currency_check check (currency in ('usd', 'ngn'));

create index if not exists applications_email_status_idx on public.applications (lower(email), status);
create index if not exists applications_user_created_idx on public.applications (user_id, created_at desc);
create index if not exists payments_user_created_idx on public.payments (user_id, created_at desc);
create unique index if not exists payments_paystack_reference_idx
  on public.payments (paystack_reference)
  where paystack_reference is not null;
create unique index if not exists payments_one_active_paystack_per_user_idx
  on public.payments (user_id)
  where paystack_reference is not null and status in ('checkout_pending', 'pending_review');
create unique index if not exists payments_wire_reference_idx
  on public.payments (wire_reference)
  where wire_reference is not null;
create unique index if not exists payments_one_active_wire_per_user_idx
  on public.payments (user_id)
  where wire_reference is not null and status in ('checkout_pending', 'pending_review');
create index if not exists invites_email_expiry_idx on public.registration_invites (lower(email), expires_at);
create unique index if not exists registration_invites_one_active_per_application_idx
  on public.registration_invites (application_id)
  where used_at is null and revoked_at is null;

alter table public.profiles enable row level security;
alter table public.applications enable row level security;
alter table public.registration_invites enable row level security;
alter table public.payments enable row level security;

revoke all on public.profiles, public.applications, public.registration_invites, public.payments
  from anon, authenticated;
grant all on public.profiles, public.applications, public.registration_invites, public.payments
  to service_role;

create or replace function public.create_careerpath_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    lower(new.email)
  )
  on conflict (id) do update
    set full_name = excluded.full_name, email = excluded.email;
  return new;
end;
$$;

drop trigger if exists careerpath_profile_after_signup on auth.users;
create trigger careerpath_profile_after_signup
  after insert on auth.users
  for each row execute procedure public.create_careerpath_profile();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'careerpath-cvs',
  'careerpath-cvs',
  false,
  5242880,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
