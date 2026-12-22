-- Apply after 016. Images can be reused across boards and draft versions.
begin;
create or replace function public.rfm_delete_board(p_room uuid,p_id uuid,p_version integer)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform public.rfm_inventory_admin(p_room);
 delete from public.rfm_boards
 where room_id=p_room and id=p_id and version=p_version;
 if not found then
  raise exception 'Board changed or was removed. Refresh before deleting.';
 end if;
 return true;
end $$;
revoke all on function public.rfm_delete_board(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.rfm_delete_board(uuid,uuid,integer) to authenticated;
notify pgrst,'reload schema';
commit;
