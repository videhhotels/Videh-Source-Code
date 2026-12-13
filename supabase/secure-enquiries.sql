create schema if not exists videh_private;
revoke all on schema videh_private from public, anon, authenticated;
create table if not exists videh_private.enquiry_config (singleton boolean primary key default true check(singleton), token_hash bytea not null);
revoke all on videh_private.enquiry_config from public, anon, authenticated;

alter table public.enquiries add column if not exists idempotency_key uuid;
alter table public.enquiries add column if not exists request_hash text;
create unique index if not exists enquiries_idempotency_key_uidx on public.enquiries(idempotency_key);
create table if not exists videh_private.enquiry_limits (
  bucket text not null, period timestamptz not null, hits integer not null default 1,
  primary key(bucket,period)
);
revoke all on videh_private.enquiry_limits from public, anon, authenticated;

create or replace function public.submit_enquiry_secure(p_secret text,p_id uuid,p_ip_hash text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_hash text; v_old text; v_count integer; v_id uuid; v_phone text;
  v_now timestamptz := now(); v_period timestamptz := date_trunc('minute',v_now);
begin
  if p_secret is null or length(p_secret) <> 64 or not exists
    (select 1 from videh_private.enquiry_config where singleton and token_hash=sha256(convert_to(p_secret,'UTF8'))) then
    raise exception 'Unauthorized' using errcode='42501';
  end if;
  if p_id is null or p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' or p_data is null or jsonb_typeof(p_data)<>'object' or octet_length(p_data::text)>16000 then
    return jsonb_build_object('status','invalid');
  end if;
  v_phone := p_data->>'phone';
  if coalesce(v_phone,'') !~ '^[6-9][0-9]{9}$' or length(coalesce(p_data->>'name','')) not between 2 and 100 or (p_data->>'consent') is distinct from 'true' then
    return jsonb_build_object('status','invalid');
  end if;
  v_hash := encode(sha256(convert_to(p_data::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  select request_hash into v_old from public.enquiries where idempotency_key=p_id;
  if found then
    return jsonb_build_object('status',case when v_old=v_hash then 'duplicate' else 'conflict' end);
  end if;
  insert into videh_private.enquiry_limits(bucket,period) values ('ip:'||p_ip_hash,v_period)
    on conflict(bucket,period) do update set hits=videh_private.enquiry_limits.hits+1 returning hits into v_count;
  if v_count>8 then return jsonb_build_object('status','limited'); end if;
  insert into videh_private.enquiry_limits(bucket,period) values ('phone:'||encode(sha256(convert_to(p_secret||v_phone,'UTF8')),'hex'),date_trunc('hour',v_now))
    on conflict(bucket,period) do update set hits=videh_private.enquiry_limits.hits+1 returning hits into v_count;
  if v_count>5 then return jsonb_build_object('status','limited'); end if;
  insert into videh_private.enquiry_limits(bucket,period) values ('global',date_trunc('hour',v_now))
    on conflict(bucket,period) do update set hits=videh_private.enquiry_limits.hits+1 returning hits into v_count;
  if v_count>120 then return jsonb_build_object('status','limited'); end if;
  delete from videh_private.enquiry_limits where period < v_now - interval '2 days';
  insert into public.enquiries(idempotency_key,request_hash,name,phone,email,city,wedding_date,date_flexible,guests,ceremonies,budget,message,venue_id,venue_name,source,page_url)
  values(p_id,v_hash,p_data->>'name',v_phone,p_data->>'email',p_data->>'city',nullif(p_data->>'wedding_date','')::date,
    (p_data->>'date_flexible')::boolean,p_data->>'guests',array(select jsonb_array_elements_text(p_data->'ceremonies')),
    p_data->>'budget',p_data->>'message',p_data->>'venue_id',p_data->>'venue_name',p_data->>'source',p_data->>'page_url')
  returning id into v_id;
  return jsonb_build_object('status','created');
end $$;
revoke all on function public.submit_enquiry_secure(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.submit_enquiry_secure(text,uuid,text,jsonb) to anon;
revoke truncate,references,trigger on public.enquiries from anon,authenticated;
revoke truncate,references,trigger on public.posts from anon,authenticated;
