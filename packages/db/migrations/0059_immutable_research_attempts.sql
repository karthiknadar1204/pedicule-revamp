UPDATE public.content_intelligence i SET research = jsonb_set(i.research,'{attempts}',coalesce((select jsonb_agg(jsonb_build_object(
        'briefId',b.id,'title',b.data#>>'{topic,title}',
        'pending',coalesce(i.research->>'phase'='evidence' and i.research->>'evidenceBrief'=b.id::text and i.research->>'evidenceFinished'='false',false),
        'facts',coalesce(jsonb_array_length(r.sheet->'facts'),0),
        'sources',(select count(distinct f->>'url') from jsonb_array_elements(r.sheet->'facts') f),
        'reason',r.sheet#>>'{reasons,0}') order by t.n)
        from jsonb_array_elements_text(i.research->'triedBriefs') with ordinality t(id,n)
        join content_briefs b on b.id=t.id::uuid and b.grant_id=i.grant_id
          and b.workspace_id=i.workspace_id and b.project_id=i.project_id
        left join brief_research r on r.brief_id=b.id), '[]'::jsonb))
WHERE i.research ? 'triedBriefs' AND NOT i.research ? 'attempts';
