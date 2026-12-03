-- ─── AIVEREE COMMUNITY (Phase 2) ──────────────────────────────────────────────
-- Run once in the Supabase SQL editor. The community.js function (service role)
-- reads/writes these; ownership and visibility are enforced in that function.
-- Author names are denormalised onto posts/replies/connections so we never need
-- to expose other members' profile rows to render a feed.

create table if not exists community_profiles (
  user_id         uuid primary key references auth.users(id) on delete cascade,
  name            text,
  focus           text,                 -- Starting something | New directions | Creative projects | ...
  working_towards text,
  need            text,
  offer           text,
  visibility      text default 'members',  -- members | private
  created_at      timestamptz default now(),
  updated_at      timestamptz default now()
);

create table if not exists community_posts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users(id) on delete cascade,
  author_name text,
  author_focus text,
  type        text not null,            -- story | ask
  category    text,
  title       text not null,
  body        text not null,
  lesson      text,
  next_step   text,
  need        text,
  status      text default 'visible',   -- visible | removed
  created_at  timestamptz default now()
);
create index if not exists community_posts_type_idx on community_posts (type, created_at desc);
create index if not exists community_posts_user_idx on community_posts (user_id, created_at desc);

create table if not exists community_replies (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid references community_posts(id) on delete cascade,
  user_id     uuid references auth.users(id) on delete cascade,
  author_name text,
  body        text not null,
  created_at  timestamptz default now()
);
create index if not exists community_replies_post_idx on community_replies (post_id, created_at);

create table if not exists community_connections (
  id         uuid primary key default gen_random_uuid(),
  from_user  uuid references auth.users(id) on delete cascade,
  from_name  text,
  to_user    uuid references auth.users(id) on delete cascade,
  message    text,
  format     text,
  status     text default 'requested',  -- requested | accepted | declined
  created_at timestamptz default now()
);
create index if not exists community_connections_to_idx on community_connections (to_user, created_at desc);
create index if not exists community_connections_from_idx on community_connections (from_user, created_at desc);

create table if not exists community_saves (
  user_id    uuid references auth.users(id) on delete cascade,
  item_id    text not null,
  kind       text default 'post',       -- post | session
  created_at timestamptz default now(),
  primary key (user_id, item_id)
);

create table if not exists community_reports (
  id         uuid primary key default gen_random_uuid(),
  reporter   uuid references auth.users(id) on delete cascade,
  post_id    uuid,
  reason     text,
  detail     text,
  status     text default 'open',       -- open | reviewed
  created_at timestamptz default now()
);
