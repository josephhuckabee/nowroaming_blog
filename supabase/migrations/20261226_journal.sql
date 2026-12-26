-- Apply after the June CMS migrations. Run once per project.
alter type public.post_status add value if not exists 'archived';
alter table public.posts add column if not exists city text;

create table if not exists public.field_notes (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('Hot tip', 'Hot take', 'Warning')),
  city text,
  title text not null check (length(trim(title)) between 1 and 120),
  body text not null check (length(trim(body)) between 1 and 500),
  is_public boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.field_notes enable row level security;
create policy "Readers see public notes" on public.field_notes for select using (is_public);
create policy "Admins manage notes" on public.field_notes for all to authenticated
  using (exists (select 1 from public.users where id = auth.uid() and role = 'admin'))
  with check (exists (select 1 from public.users where id = auth.uid() and role = 'admin'));
grant select on public.field_notes to anon, authenticated;
grant insert, update, delete on public.field_notes to authenticated;

-- Preserve the three notes previously embedded on the homepage.
insert into public.field_notes (kind, title, body, is_public) values
  ('Hot tip', 'Travel light, pay attention', 'The best gear disappears. The best memories get sharper when there is space to receive them.', true),
  ('Hot take', 'Eat where the smoke is', 'A line outside a tiny stall is usually better guidance than a hundred polished recommendations.', true),
  ('Hot tip', 'Leave room for silence', 'Some places do their work after the camera goes down.', true);

create table if not exists public.subscribers (
  email text primary key check (length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  subscribed_at timestamptz not null default now()
);
alter table public.subscribers enable row level security;
revoke all on public.subscribers from public, anon, authenticated;
grant select, delete on public.subscribers to authenticated;
create policy "Admins read subscribers" on public.subscribers for select to authenticated
  using (exists (select 1 from public.users where id = auth.uid() and role = 'admin'));
create policy "Admins remove subscribers" on public.subscribers for delete to authenticated
  using (exists (select 1 from public.users where id = auth.uid() and role = 'admin'));

-- A duplicate signup gives exactly the same response as a first signup.
create or replace function public.subscribe(email_address text) returns void
language sql security definer set search_path = '' as $$
  insert into public.subscribers(email) values (lower(trim(email_address))) on conflict do nothing;
$$;
revoke execute on function public.subscribe(text) from public;
grant execute on function public.subscribe(text) to anon, authenticated;

update storage.buckets set public = false, file_size_limit = 52428800,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/svg+xml',
    'application/pdf','video/mp4','video/webm','video/quicktime']
where id = 'media';

-- Keep a private upload private until a public story or check-in uses it.
create or replace function public.refresh_media_public_flags() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin') then
    raise exception 'Admin role required';
  end if;
  update public.media m set is_public =
    exists (select 1 from public.posts p
      where p.status in ('published', 'scheduled') and coalesce(p.publish_at, p.published_at) <= now()
        and (m.url in (p.featured_image_url, p.og_image_url, p.social_image_url)
          or strpos(p.body_html, m.url) > 0 or strpos(p.gallery::text, m.url) > 0
          or strpos(p.attachments::text, m.url) > 0))
    or exists (select 1 from public.check_ins c
      where c.is_public and (c.cover_image_url = m.url or strpos(c.photos::text, m.url) > 0));
end;
$$;
