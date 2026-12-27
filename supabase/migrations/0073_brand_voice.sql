-- 0073: brand voice (Phase 6, task 9; decision D3). One row for each workspace that has saved its settings: whether its ads
-- use em-dashes, the words they never use, and the tone for a brief that names none. A workspace without a row has the
-- defaults: no em-dashes, no words, no tone.
--
-- Nothing existing changes: no column, function or row. The one addition to an existing table is a trigger on
-- public.workspaces, which erases the settings when the workspace's data is deleted. The deletion itself
-- (process_workspace_deletion, 0071) stays as it is.
--
-- Apply this before the application that reads the table is deployed. The application before it does not know the table.

create table public.workspace_brand_voice (
  workspace_id      uuid primary key references public.workspaces (id),
  em_dashes_allowed boolean not null default false,
  avoided_words     text[] not null default '{}' check (cardinality(avoided_words) <= 50 and array_position(avoided_words, null) is null),
  default_tone      text check (default_tone in ('Bold & Direct', 'Warm & Conversational', 'Minimal & Editorial', 'Premium & Aspirational')),
  updated_at        timestamptz not null default now()
);

alter table public.workspace_brand_voice enable row level security;
revoke all on table public.workspace_brand_voice from public, anon, authenticated, service_role;
-- Read for every brief and by the settings page. Written only by save_brand_voice.
grant select on table public.workspace_brand_voice to service_role;

comment on table public.workspace_brand_voice is
  'How a workspace wants its ads to sound (Phase 6, task 9). Erased when the workspace is deleted.';

-- Saves the settings of the actor's own active workspace. The workspace row is held FOR SHARE, as every other write does
-- it, so a save and a deletion wait for each other and no settings are left behind.
create function public.save_brand_voice(
  p_workspace uuid, p_actor text, p_em_dashes_allowed boolean, p_avoided_words text[], p_default_tone text
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform 1 from public.workspaces where id = p_workspace and owner_clerk_user_id = p_actor and status = 'active' for share;
  if not found then
    raise exception 'workspace_access_denied';
  end if;
  if exists (select 1 from unnest(p_avoided_words) as w(word) where word is null or word <> btrim(word) or char_length(word) not between 1 and 40) then
    raise exception 'brand_voice_invalid';
  end if;
  insert into public.workspace_brand_voice as v (workspace_id, em_dashes_allowed, avoided_words, default_tone)
  values (p_workspace, p_em_dashes_allowed, p_avoided_words, p_default_tone)
  on conflict (workspace_id) do update set
    em_dashes_allowed = excluded.em_dashes_allowed, avoided_words = excluded.avoided_words,
    default_tone = excluded.default_tone, updated_at = now();
end;
$$;
revoke all on function public.save_brand_voice(uuid, text, boolean, text[], text) from public, anon, authenticated, service_role;
grant execute on function public.save_brand_voice(uuid, text, boolean, text[], text) to service_role;

create function public.erase_brand_voice()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.workspace_brand_voice where workspace_id = new.id;
  return null;
end;
$$;
revoke all on function public.erase_brand_voice() from public, anon, authenticated, service_role;

create trigger workspaces_erase_brand_voice
  after update of status on public.workspaces
  for each row when (new.status = 'deleted' and old.status is distinct from 'deleted')
  execute function public.erase_brand_voice();
