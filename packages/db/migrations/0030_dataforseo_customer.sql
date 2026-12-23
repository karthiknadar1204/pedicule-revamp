UPDATE provider_capabilities
SET version=version+1, permission_at=now(),
    settings=jsonb_set(settings,'{capabilities,text}','true') ||
      '{"customerOnly":true,"login":"unknown","markets":["United States"]}'::jsonb,
    reason='Connect and verify a DataForSEO account for US English checks.'
WHERE id IN ('app','gemini-app','google-overview')
  AND settings->>'supplier'='dataforseo' AND settings->>'channel'='app'
  AND permission_at IS NULL AND verified_at IS NULL;
