-- Additive outbox: enqueue only secure submissions in the same transaction.
create table if not exists videh_private.enquiry_outbox (
  enquiry_id uuid primary key references public.enquiries(id) on delete cascade,
  state text not null default 'pending' check(state in ('pending','sending','sent','dead')),
  attempts integer not null default 0,
  next_attempt timestamptz not null default now(),
  lease_until timestamptz,
  lease_id uuid,
  created_at timestamptz not null default now()
);
revoke all on videh_private.enquiry_outbox from public, anon, authenticated;
create index if not exists enquiry_outbox_pending_idx on videh_private.enquiry_outbox(state,next_attempt);
create or replace function videh_private.enqueue_enquiry() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.idempotency_key is not null then
    insert into videh_private.enquiry_outbox(enquiry_id) values(new.id) on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function videh_private.enqueue_enquiry() from public,anon,authenticated;
drop trigger if exists videh_secure_enquiry_outbox on public.enquiries;
create trigger videh_secure_enquiry_outbox after insert on public.enquiries
for each row execute function videh_private.enqueue_enquiry();

-- Restrict writes to the legacy columns until the new API is promoted.
revoke insert on public.enquiries from anon,authenticated;
grant insert(name,phone,email,city,wedding_date,date_flexible,guests,ceremonies,budget,message,venue_id,venue_name,source,page_url)
on public.enquiries to anon,authenticated;

create or replace function public.claim_enquiry_notification(p_secret text,p_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item uuid; lease uuid:=gen_random_uuid(); payload jsonb;
begin
  if p_secret is null or length(p_secret)<>64 or not exists
    (select 1 from videh_private.enquiry_config where singleton and token_hash=sha256(convert_to(p_secret,'UTF8'))) then
    raise exception 'Unauthorized' using errcode='42501';
  end if;
  update videh_private.enquiry_outbox set state='dead',lease_until=null,lease_id=null
  where attempts>=5 and (state='pending' or (state='sending' and lease_until<now()));
  select o.enquiry_id into item
  from videh_private.enquiry_outbox o join public.enquiries e on e.id=o.enquiry_id
  where (p_id is null or e.idempotency_key=p_id) and o.attempts<5
    and ((o.state='pending' and o.next_attempt<=now()) or (o.state='sending' and o.lease_until<now()))
  order by o.next_attempt,o.enquiry_id limit 1 for update of o skip locked;
  if item is null then return null; end if;
  update videh_private.enquiry_outbox set state='sending',attempts=attempts+1,lease_until=now()+interval '5 minutes',lease_id=lease where enquiry_id=item;
  select jsonb_build_object('name',e.name,'phone',e.phone,'email',e.email,'city',e.city,'wedding_date',e.wedding_date,'date_flexible',e.date_flexible,'guests',e.guests,'ceremonies',e.ceremonies,'budget',e.budget,'message',e.message,'venue_name',e.venue_name,'source',e.source) into payload from public.enquiries e where e.id=item;
  return jsonb_build_object('id',item,'lease',lease,'lead',payload);
end $$;
revoke all on function public.claim_enquiry_notification(text,uuid) from public,anon,authenticated;
grant execute on function public.claim_enquiry_notification(text,uuid) to anon;
create or replace function public.finish_enquiry_notification(p_secret text,p_id uuid,p_lease uuid,p_ok boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_secret is null or length(p_secret)<>64 or not exists
    (select 1 from videh_private.enquiry_config where singleton and token_hash=sha256(convert_to(p_secret,'UTF8'))) then
    raise exception 'Unauthorized' using errcode='42501';
  end if;
  update videh_private.enquiry_outbox set state=case when p_ok then 'sent' when attempts>=5 then 'dead' else 'pending' end,
    next_attempt=now()+make_interval(mins=>least(60,2^attempts::integer)::integer),lease_until=null,lease_id=null
  where enquiry_id=p_id and state='sending' and lease_id=p_lease;
  return found;
end $$;
revoke all on function public.finish_enquiry_notification(text,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.finish_enquiry_notification(text,uuid,uuid,boolean) to anon;
