do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname='blipmood-wrapped-annual-generation' limit 1;
  if v_job_id is not null then perform cron.unschedule(v_job_id); end if;
  perform cron.schedule(
    'blipmood-wrapped-annual-generation',
    '0 23 14 12 *',
    $job$select private.generate_blipmood_wrapped(extract(year from now() at time zone 'Africa/Lagos')::integer - 1);$job$
  );
end;
$$;
