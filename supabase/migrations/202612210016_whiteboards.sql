-- Apply after 015. No seed boards or changes to inventory.
begin;
create table public.rfm_boards (
 id uuid primary key default gen_random_uuid(), room_id uuid not null,
 draft jsonb not null, published jsonb, version integer not null default 1,
 published_version integer, editor uuid not null, updated_at timestamptz default now()
);
create table public.rfm_board_images (
 id uuid primary key default gen_random_uuid(), room_id uuid not null, payload text not null
);
alter table public.rfm_boards enable row level security;
alter table public.rfm_board_images enable row level security;
revoke all on public.rfm_boards,public.rfm_board_images from public,anon,authenticated;

create function public.rfm_get_boards(p_room uuid,p_id uuid default null,p_revision text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare admin_view boolean; result jsonb; rev text;
begin
 perform public.rfm_actor_name(p_room);
 admin_view:=coalesce(public.rfm_is_admin(p_room),false);
 if p_id is null then
  select coalesce(jsonb_agg(jsonb_build_object('id',id,
   'title',(case when admin_view then draft else published end)->>'title',
   'version',case when admin_view then version else published_version end,
   'published',published_version) order by id),'[]'::jsonb) into result
   from public.rfm_boards where room_id=p_room and (admin_view or published is not null);
  rev:=md5(result::text);
 else
  select case when admin_view then draft else published end,
   (case when admin_view then version else published_version end)::text into result,rev
   from public.rfm_boards where room_id=p_room and id=p_id;
  if result is null then raise exception 'Board unavailable'; end if;
 end if;
 return jsonb_build_object('revision',rev,'data',case when rev is distinct from p_revision then result end);
end $$;

create function public.rfm_save_board(p_room uuid,p_id uuid,p_version integer,p_doc jsonb,p_publish boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.rfm_boards;
begin
 perform public.rfm_inventory_admin(p_room);
 if p_doc is null or jsonb_typeof(p_doc) <> 'object' or
  length(trim(coalesce(p_doc->>'title',''))) not between 1 and 80 or
  jsonb_typeof(p_doc->'items') is distinct from 'array' or octet_length(p_doc::text)>200000
 then raise exception 'Invalid board or board exceeds 200 KB'; end if;
 if p_id is null then
  perform pg_advisory_xact_lock(hashtext(p_room::text));
  if (select count(*) from public.rfm_boards where room_id=p_room)>=30 then raise exception 'Board limit reached'; end if;
  insert into public.rfm_boards(room_id,draft,editor) values(p_room,p_doc,auth.uid()) returning * into b;
 else
  update public.rfm_boards set draft=p_doc,version=version+1,editor=auth.uid(),updated_at=now(),
   published=case when p_publish then p_doc else published end,
   published_version=case when p_publish then version+1 else published_version end
   where room_id=p_room and id=p_id and version=p_version returning * into b;
  if not found then raise exception 'Board changed elsewhere. Reload or save a copy.'; end if;
 end if;
 return jsonb_build_object('id',b.id,'version',b.version,'published',b.published_version);
end $$;

create function public.rfm_add_board_image(p_room uuid,p_payload text)
returns uuid language plpgsql security definer set search_path='' as $$
declare image_id uuid;
begin
 perform public.rfm_inventory_admin(p_room);
 if p_payload is null or length(p_payload)>240000 or p_payload !~ '^data:image/webp;base64,UklGR[A-Za-z0-9+/]+=*$'
 then raise exception 'Invalid or oversized WebP'; end if;
 perform pg_advisory_xact_lock(hashtext(p_room::text));
 if (select coalesce(sum(octet_length(payload)),0) from public.rfm_board_images where room_id=p_room)
  +octet_length(p_payload)>10000000 then raise exception 'Board image budget reached'; end if;
 insert into public.rfm_board_images(room_id,payload) values(p_room,p_payload) returning id into image_id;
 return image_id;
end $$;

create function public.rfm_get_board_image(p_room uuid,p_image uuid)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 perform public.rfm_actor_name(p_room);
 if not coalesce(public.rfm_is_admin(p_room),false) and not exists(
  select 1 from public.rfm_boards where room_id=p_room and
  published->'items' @> jsonb_build_array(jsonb_build_object('image',p_image)))
 then raise exception 'Image unavailable'; end if;
 select payload into result from public.rfm_board_images where id=p_image and room_id=p_room;
 return result;
end $$;
revoke all on function public.rfm_get_boards(uuid,uuid,text),public.rfm_save_board(uuid,uuid,integer,jsonb,boolean),public.rfm_add_board_image(uuid,text),public.rfm_get_board_image(uuid,uuid) from public,anon,authenticated;
grant execute on function public.rfm_get_boards(uuid,uuid,text),public.rfm_save_board(uuid,uuid,integer,jsonb,boolean),public.rfm_add_board_image(uuid,text),public.rfm_get_board_image(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
