CREATE TABLE IF NOT EXISTS sync_outbox (
  event_id BIGSERIAL PRIMARY KEY,
  source_txid BIGINT NOT NULL,
  table_name TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('INSERT','UPDATE','DELETE')),
  pk_data JSONB NOT NULL,
  old_pk_data JSONB,
  row_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  processed_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS sync_outbox_pending
  ON sync_outbox(event_id) WHERE processed_at IS NULL;

CREATE TABLE IF NOT EXISTS sync_applied_events (
  event_id BIGINT PRIMARY KEY,
  table_name TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS sync_replication_state (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  baseline_event_id BIGINT NOT NULL DEFAULT 0,
  baseline_complete BOOLEAN NOT NULL DEFAULT FALSE,
  baseline_completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO sync_replication_state(singleton) VALUES(TRUE)
ON CONFLICT(singleton) DO NOTHING;

CREATE OR REPLACE FUNCTION vito_lock_sync_writes() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('vito.sync_capture', TRUE) = 'off' THEN
    RETURN NULL;
  END IF;

  -- Acquire the transaction lock before row locks are taken.
  PERFORM pg_advisory_xact_lock(861428);
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION vito_capture_sync_event() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  current_row JSONB;
  current_pk JSONB;
  previous_pk JSONB;
  pk_columns TEXT[];
BEGIN
  IF current_setting('vito.sync_capture', TRUE) = 'off' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    current_row := to_jsonb(OLD);
  ELSE
    current_row := to_jsonb(NEW);
  END IF;

  SELECT array_agg(a.attname ORDER BY k.ord)
    INTO pk_columns
  FROM pg_index i
  CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
  JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
  WHERE i.indrelid = TG_RELID
    AND i.indisprimary
    AND k.ord <= i.indnkeyatts;

  IF COALESCE(array_length(pk_columns, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Sync requires a primary key on table %', TG_TABLE_NAME;
  END IF;

  SELECT jsonb_object_agg(key, value) INTO current_pk
  FROM jsonb_each(current_row)
  WHERE key = ANY(pk_columns);

  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(key, value) INTO previous_pk
    FROM jsonb_each(to_jsonb(OLD))
    WHERE key = ANY(pk_columns);
  END IF;

  INSERT INTO sync_outbox(source_txid, table_name, operation, pk_data, old_pk_data, row_data)
  VALUES (
    txid_current(),
    TG_TABLE_NAME,
    TG_OP,
    COALESCE(current_pk, '{}'::jsonb),
    previous_pk,
    current_row
  );

  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

DO $$
DECLARE table_to_watch TEXT;
BEGIN
  FOREACH table_to_watch IN ARRAY ARRAY[
    'releases',
    'download_settings',
    'download_domain_history',
    'support_issues',
    'audit_events',
    'admin_security',
    'newsletter_subscribers',
    'newsletter_releases',
    'newsletter_deliveries',
    'shows',
    'show_seasons',
    'show_episodes',
    'episode_encodes'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS vito_sync_capture_lock ON %I', table_to_watch);
    EXECUTE format(
      'CREATE TRIGGER vito_sync_capture_lock BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION vito_lock_sync_writes()',
      table_to_watch
    );

    EXECUTE format('DROP TRIGGER IF EXISTS vito_sync_capture ON %I', table_to_watch);
    EXECUTE format(
      'CREATE TRIGGER vito_sync_capture AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION vito_capture_sync_event()',
      table_to_watch
    );
  END LOOP;
END;
$$;
