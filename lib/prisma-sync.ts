import {Pool, type PoolClient} from 'pg';

const TABLES = new Set([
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
  'episode_encodes',
]);

type EventRow = {
  event_id: string;
  source_txid: string;
  table_name: string;
  operation: 'INSERT' | 'UPDATE' | 'DELETE';
  pk_data: Record<string, unknown>;
  old_pk_data: Record<string, unknown> | null;
  row_data: Record<string, unknown>;
  next_attempt_at: Date | string;
};

const ident = (value: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) {
    throw new Error('Unsafe database identifier.');
  }

  return `"${value}"`;
};

function connectionUrls() {
  const neon =
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.DATABASE_URL;

  const prisma =
    process.env.PRISMA_DATABASE_URL_DIRECT ||
    process.env.PRISMA_DATABASE_URL;

  if (!neon || !prisma) {
    throw new Error(
      'Both Neon and Prisma direct database URLs are required.',
    );
  }

  const neonUrl = new URL(neon);
  const prismaUrl = new URL(prisma);

  const neonHost = neonUrl.hostname.toLowerCase();
  const prismaHost = prismaUrl.hostname.toLowerCase();

  const isPooler = (host: string) =>
    host.includes('pooler') || host.includes('pgbouncer');

  if (isPooler(neonHost)) {
    throw new Error('Neon must use its direct, non-pooler connection.');
  }

  if (isPooler(prismaHost)) {
    throw new Error('Prisma must use its direct, non-pooler connection.');
  }

  if (neonHost === prismaHost) {
    throw new Error('Neon and Prisma must use different database hosts.');
  }

  return {neon, prisma};
}

async function applyEvent(client: PoolClient, event: EventRow) {
  if (!TABLES.has(event.table_name)) {
    throw new Error(
      'Outbox contains an unapproved table: ' + event.table_name,
    );
  }

  if (!['INSERT', 'UPDATE', 'DELETE'].includes(event.operation)) {
    throw new Error('Outbox contains an unsupported operation.');
  }

  const table = ident(event.table_name);

  const marker = await client.query(
    `INSERT INTO sync_applied_events(event_id, table_name)
     VALUES($1, $2)
     ON CONFLICT(event_id) DO NOTHING
     RETURNING event_id`,
    [event.event_id, event.table_name],
  );

  // A previous attempt already committed this event to Prisma.
  if (!marker.rowCount) return;

  const pkColumns = Object.keys(event.pk_data || {});

  if (!pkColumns.length) {
    throw new Error('Outbox event has no primary key.');
  }

  for (const key of pkColumns) ident(key);

  const deleteByKey = async (pk: Record<string, unknown>) => {
    const keys = Object.keys(pk);

    if (!keys.length) {
      throw new Error('Cannot apply an empty primary key.');
    }

    const where = keys
      .map(
        (key) =>
          'target.' +
          ident(key) +
          ' IS NOT DISTINCT FROM ' +
          '(jsonb_populate_record(NULL::public.' +
          table +
          ', $1::jsonb)).' +
          ident(key),
      )
      .join(' AND ');

    await client.query(
      `DELETE FROM public.${table} AS target WHERE ${where}`,
      [JSON.stringify(pk)],
    );
  };

  if (event.operation === 'DELETE') {
    await deleteByKey(event.pk_data);
    return;
  }

  if (
    event.operation === 'UPDATE' &&
    event.old_pk_data &&
    JSON.stringify(event.old_pk_data) !== JSON.stringify(event.pk_data)
  ) {
    await deleteByKey(event.old_pk_data);
  }

  const columns = Object.keys(event.row_data || {});

  if (!columns.length) {
    throw new Error('Outbox event contains an empty row.');
  }

  for (const key of columns) ident(key);

  const columnSql = columns.map(ident).join(',');
  const conflictSql = pkColumns.map(ident).join(',');
  const updates = columns.filter((key) => !pkColumns.includes(key));

  const conflictAction = updates.length
    ? 'DO UPDATE SET ' +
      updates.map((key) => `${ident(key)}=EXCLUDED.${ident(key)}`).join(',')
    : 'DO NOTHING';

  await client.query(
    `INSERT INTO public.${table} (${columnSql})
     SELECT ${columnSql}
     FROM jsonb_populate_record(NULL::public.${table}, $1::jsonb) AS incoming
     ON CONFLICT (${conflictSql}) ${conflictAction}`,
    [JSON.stringify(event.row_data)],
  );
}

async function refreshSequences(
  client: PoolClient,
  tables: string[],
) {
  const refresh: Record<string, string> = {
    releases: 'sort_order',
    support_issues: 'sort_order',
  };

  for (const table of new Set(tables)) {
    const column = refresh[table];

    if (!column) continue;

    const result = await client.query(
      `SELECT
         pg_get_serial_sequence($1, $2) AS sequence,
         COALESCE(MAX(${ident(column)}), 1) AS maximum,
         COUNT(*) > 0 AS has_rows
       FROM public.${ident(table)}`,
      ['public.' + table, column],
    );

    const row = result.rows[0];

    if (row?.sequence) {
      await client.query(
        'SELECT setval($1::regclass, $2, $3)',
        [row.sequence, row.maximum, row.has_rows],
      );
    }
  }
}

export async function runPrismaSync(maxTransactions = 25) {
  if (
    !Number.isInteger(maxTransactions) ||
    maxTransactions < 1 ||
    maxTransactions > 100
  ) {
    throw new Error('maxTransactions must be an integer from 1 to 100.');
  }

  const {neon, prisma} = connectionUrls();

  const source = new Pool({
    connectionString: neon,
    max: 1,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 10000,
  });

  const target = new Pool({
    connectionString: prisma,
    max: 1,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 10000,
  });

  let sourceClient: PoolClient | undefined;
  let targetClient: PoolClient | undefined;
  let locked = false;

  let processed = 0;
  let transactions = 0;

  try {
    sourceClient = await source.connect();

    const lock = await sourceClient.query(
      'SELECT pg_try_advisory_lock(861429) AS locked',
    );

    locked = Boolean(lock.rows[0]?.locked);

    if (!locked) {
      return {
        ok: true,
        skipped: true,
        reason: 'Another sync worker is already running.',
        processed: 0,
      };
    }

    const sourceState = await sourceClient.query(`
      SELECT baseline_event_id, baseline_complete
      FROM sync_replication_state
      WHERE singleton = TRUE
    `);

    if (
      sourceState.rowCount !== 1 ||
      !sourceState.rows[0].baseline_complete
    ) {
      return {
        ok: false,
        ready: false,
        processed: 0,
        reason: 'Neon baseline is not complete.',
      };
    }

    const baseline = String(sourceState.rows[0].baseline_event_id);

    targetClient = await target.connect();

    const targetState = await targetClient.query(`
      SELECT baseline_event_id, baseline_complete
      FROM sync_replication_state
      WHERE singleton = TRUE
    `);

    if (
      targetState.rowCount !== 1 ||
      !targetState.rows[0].baseline_complete ||
      String(targetState.rows[0].baseline_event_id) !== baseline
    ) {
      return {
        ok: false,
        ready: false,
        processed: 0,
        reason: 'Prisma baseline is incomplete or does not match Neon.',
      };
    }

    while (transactions < maxTransactions) {
      const firstResult = await sourceClient.query(
        `SELECT
           event_id,
           source_txid,
           table_name,
           operation,
           pk_data,
           old_pk_data,
           row_data,
           next_attempt_at
         FROM sync_outbox
         WHERE processed_at IS NULL
           AND event_id > $1
         ORDER BY event_id
         LIMIT 1`,
        [baseline],
      );

      if (!firstResult.rowCount) break;

      const first = firstResult.rows[0] as EventRow;

      const retryAt =
        first.next_attempt_at instanceof Date
          ? first.next_attempt_at.getTime()
          : new Date(first.next_attempt_at).getTime();

      // Do not pass a failed transaction and break source ordering.
      if (retryAt > Date.now()) break;

      const groupResult = await sourceClient.query(
        `SELECT
           event_id,
           source_txid,
           table_name,
           operation,
           pk_data,
           old_pk_data,
           row_data,
           next_attempt_at
         FROM sync_outbox
         WHERE processed_at IS NULL
           AND event_id > $1
           AND source_txid = $2
         ORDER BY event_id`,
        [baseline, first.source_txid],
      );

      const group = groupResult.rows as EventRow[];

      try {
        await targetClient.query('BEGIN');
        await targetClient.query("SET LOCAL vito.sync_capture='off'");

        // Preserve the source transaction's event order.
        for (const event of group) {
          await applyEvent(targetClient, event);
        }

        await refreshSequences(
          targetClient,
          group.map((event) => event.table_name),
        );

        await targetClient.query('COMMIT');

        const ids = group.map((event) => event.event_id);

        await sourceClient.query(
          `UPDATE sync_outbox
           SET processed_at = clock_timestamp(),
               last_error = NULL
           WHERE event_id = ANY($1::bigint[])`,
          [ids],
        );

        processed += group.length;
        transactions++;
      } catch (error) {
        await targetClient.query('ROLLBACK').catch(() => {});

        const message = (
          error instanceof Error ? error.message : String(error)
        ).slice(0, 1500);

        await sourceClient.query(
          `UPDATE sync_outbox
           SET attempts = attempts + 1,
               next_attempt_at =
                 clock_timestamp() +
                 make_interval(
                   secs => LEAST(
                     3600,
                     15 * power(2, LEAST(attempts, 8))::integer
                   )
                 ),
               last_error = $2
           WHERE event_id = ANY($1::bigint[])`,
          [group.map((event) => event.event_id), message],
        );

        throw new Error(
          'Prisma replication stopped at outbox event ' +
          first.event_id +
          ': ' +
          message,
        );
      }
    }

    const backlog = await sourceClient.query(
      `SELECT
         count(*)::bigint AS pending,
         min(created_at) AS oldest_pending
       FROM sync_outbox
       WHERE processed_at IS NULL
         AND event_id > $1`,
      [baseline],
    );

    return {
      ok: true,
      baselineEventId: baseline,
      processed,
      transactions,
      pending: Number(backlog.rows[0].pending),
      oldestPending: backlog.rows[0].oldest_pending || null,
    };
  } finally {
    if (sourceClient && locked) {
      await sourceClient
        .query('SELECT pg_advisory_unlock(861429)')
        .catch(() => {});
    }

    sourceClient?.release();
    targetClient?.release();

    await Promise.all([source.end(), target.end()]);
  }
}
