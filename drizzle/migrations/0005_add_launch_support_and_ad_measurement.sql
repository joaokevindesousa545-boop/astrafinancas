create table if not exists public.support_messages (
  id uuid primary key,
  name text not null,
  email text not null,
  message text not null,
  created_at timestamptz not null default now()
);

create index if not exists support_messages_created_at_idx on public.support_messages (created_at desc);

create table if not exists public.finance_ad_conversions (
  session_id text primary key,
  user_id uuid not null,
  environment text not null,
  event_time bigint not null,
  consent_choice text not null check (consent_choice in ('granted', 'denied', 'not_required', 'unanswered')),
  consent_at timestamptz,
  notice text not null,
  source_url text not null,
  user_agent text not null,
  claimed_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists finance_ad_conversions_user_id_idx on public.finance_ad_conversions (user_id);

alter table public.support_messages enable row level security;
alter table public.finance_ad_conversions enable row level security;

revoke all on table public.support_messages from anon, authenticated;
revoke all on table public.finance_ad_conversions from anon, authenticated;
grant all on table public.support_messages to service_role;
grant all on table public.finance_ad_conversions to service_role;
