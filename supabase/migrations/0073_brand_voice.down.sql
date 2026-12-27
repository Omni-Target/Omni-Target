-- Reverts 0073_brand_voice.sql: every workspace goes back to the defaults, and saved settings are lost. Revert the
-- application first: it reads the table for every brief.

drop trigger workspaces_erase_brand_voice on public.workspaces;
drop function public.erase_brand_voice();
drop function public.save_brand_voice(uuid, text, boolean, text[], text);
drop table public.workspace_brand_voice;
