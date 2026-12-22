CREATE OR REPLACE FUNCTION pedicule.take_window(schedule_key uuid,intended timestamptz,following timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 s public.schedules; q public.spend_quotes; w uuid; p uuid; reason_code text;
 stamp timestamptz; late boolean; request_id uuid:=gen_random_uuid(); quote_key uuid; hold_key uuid;
 billing_month text; month_end timestamptz; first_job uuid;
 zone text; next_local timestamp;
BEGIN
 SELECT workspace_id INTO w FROM public.schedules WHERE id=schedule_key AND status='active' AND next_due_at=intended;
 IF NOT FOUND OR intended>clock_timestamp() OR following<=intended OR following IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(w::text,0));
 SELECT * INTO s FROM public.schedules WHERE id=schedule_key AND status='active' AND next_due_at=intended FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 zone:=s.timing->>'timeZone';
 next_local:=((intended AT TIME ZONE zone)::date+CASE s.timing->>'cadence'
   WHEN 'daily' THEN 1 WHEN 'weekly' THEN 7
   WHEN 'custom' THEN (s.timing->>'intervalDays')::int END)
   +(s.timing->>'time')::time;
 IF next_local IS NULL OR next_local::date-(intended AT TIME ZONE zone)::date NOT BETWEEN 1 AND 90 THEN RETURN false; END IF;
 IF (following AT TIME ZONE zone)<>next_local AND following<>(next_local AT TIME ZONE zone) THEN RETURN false; END IF;
 stamp:=clock_timestamp();
 p:=s.project_id;
 late:=stamp>intended+interval '1 minute';
 PERFORM set_config('pedicule.workspace',w::text,true),set_config('pedicule.project',p::text,true),set_config('pedicule.actor',s.owner_id,true);
 SELECT * INTO STRICT q FROM public.spend_quotes WHERE id=s.quote_id AND workspace_id=w AND project_id=p AND creator_id=s.owner_id;
 UPDATE public.schedules SET next_due_at=following WHERE id=s.id;
 IF following<=stamp OR (late AND s.missed='skip') THEN
   INSERT INTO public.schedule_occurrences(workspace_id,project_id,schedule_id,due_at,status,reason)
    VALUES(w,p,s.id,intended,'missed','WINDOW_MISSED');
   RETURN true;
 END IF;
 billing_month:=to_char(stamp AT TIME ZONE 'UTC','YYYY-MM');
 month_end:=(date_trunc('month',stamp AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC';
 reason_code:=pedicule.schedule_problem(s,q.data,s.approved_at);
 IF reason_code IS NULL AND NOT pedicule.schedule_budget(s,q.data,billing_month) THEN reason_code:='BUDGET_EXCEEDED'; END IF;
 IF reason_code IS NOT NULL THEN
   UPDATE public.schedules SET status='paused',reason=reason_code,next_due_at=NULL WHERE id=s.id;
   INSERT INTO public.schedule_occurrences(workspace_id,project_id,schedule_id,due_at,status,reason)
     VALUES(w,p,s.id,intended,'blocked',reason_code);
   RETURN true;
 END IF;
 INSERT INTO public.spend_quotes(workspace_id,project_id,set_id,creator_id,data,expires_at)
   VALUES(w,p,q.set_id,s.owner_id,q.data,stamp) RETURNING id INTO quote_key;
 INSERT INTO public.spend_holds(workspace_id,project_id,quote_id,owner_id,request_key,fingerprint,period,funding,status,amount_micros,units,expires_at)
   VALUES(w,p,quote_key,s.owner_id,request_id,request_id::text,billing_month,q.data#>>'{plan,funding}','reserved',s.cap_micros,
     (q.data->>'eligible')::int,least(month_end,stamp+interval '15 minutes')) RETURNING id INTO hold_key;
 WITH batches AS (
   INSERT INTO public.provider_work(workspace_id,project_id,hold_id,target_id,market,quantity,attempt_micros)
    SELECT w,p,hold_key,t->>'targetId',t->>'market',(t->>'count')::int,(t#>>'{cost,total}')::bigint/(t->>'count')::int
    FROM jsonb_array_elements(q.data->'coverage') t RETURNING id
 )
 INSERT INTO public.provider_outbox(workspace_id,project_id,work_id) SELECT w,p,id FROM batches;
 first_job:=pedicule.expand_run(hold_key,s.template);
 INSERT INTO public.schedule_occurrences(workspace_id,project_id,schedule_id,due_at,started_at,status,check_id)
   VALUES(w,p,s.id,intended,stamp,CASE WHEN late THEN 'late' ELSE 'started' END,first_job);
 RETURN true;
END $$;
