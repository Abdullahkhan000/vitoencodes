
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Pool } from 'pg';

const TABLES = [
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
];

const SEQUENCE_COLUMNS = [
  ['releases', 'sort_order'],
  ['support_issues', 'sort_order'],
];

const MIGRATION_NAME = '005_sync_outbox.sql';

const MIGRATION_CHECKSUM =
  '53ac65dddaae8d308d3c5171e325d9bb149ab4d55574d9655aa8d06bc164fe2b';

const CAPTURE_TRIGGERS = [
  'vito_sync_capture',
  'vito_sync_capture_lock',
];

const q = (name) => '"' + name.replace(/"/g, '""') + '"';

function getUrls() {
  const source = (
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.DATABASE_URL ||
    ''
  ).trim();

  const target = (
    process.env.PRISMA_DATABASE_URL_DIRECT ||
    process.env.PRISMA_DATABASE_URL ||
    ''
  ).trim();

  if (!source || !target) {
    throw new Error(
      'Configure Neon and Prisma database URLs in .env.local.'
    );
  }

  function validateUrl(value, label) {
    let url;

    try {
      url = new URL(value);
    } catch {
      throw new Error(`${label} database URL is invalid.`);
    }

    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname ||
      !url.username ||
      !url.pathname.slice(1)
    ) {
      throw new Error(`${label} database URL is incomplete.`);
    }

    if (url.hostname.includes('-pooler.')) {
      throw new Error(
        `${label} must use a direct database connection, not a pooler.`
      );
    }

    return value;
  }

  validateUrl(source, 'Neon');
  validateUrl(target, 'Prisma');

  const sourceHost = new URL(source).hostname;
  const targetHost = new URL(target).hostname;

  if (sourceHost === targetHost) {
    throw new Error(
      'Neon and Prisma appear to use the same host. Refusing to continue.'
    );
  }

  return { source, target };
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: 'inherit',
      windowsHide: true,
    });

    child.once('error', reject);

    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `${command} failed (exit code: ${code}, signal: ${signal ?? 'none'}).`
          )
        );
      }
    });
  });
}

async function counts(pool) {
  const result = {};

  for (const table of TABLES) {
    const row = await pool.query(
      'SELECT count(*)::text AS count FROM public.' + q(table)
    );

    result[table] = row.rows[0].count;
  }

  return result;
}

async function verifyMigration(pool, label) {
  const result = await pool.query(
    `SELECT checksum
     FROM vito_schema_migrations
     WHERE name = $1`,
    [MIGRATION_NAME]
  );

  if (result.rowCount !== 1) {
    throw new Error(
      `${label}: migration 005 is missing or duplicated.`
    );
  }

  if (result.rows[0].checksum !== MIGRATION_CHECKSUM) {
    throw new Error(
      `${label}: migration 005 checksum does not match the local file.`
    );
  }

  console.log(`${label}: migration 005 verified.`);
}

async function verifyCaptureTriggers(pool, label) {
  const result = await pool.query(`
    SELECT
      count(*)::int AS total,
      count(*) FILTER (
        WHERE t.tgenabled <> 'D'
      )::int AS enabled,
      count(DISTINCT c.relname)::int AS watched_tables
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND t.tgname = ANY($1::text[])
      AND NOT t.tgisinternal
  `, [CAPTURE_TRIGGERS]);

  const row = result.rows[0];

  if (
    row.total !== TABLES.length * CAPTURE_TRIGGERS.length ||
    row.enabled !== TABLES.length * CAPTURE_TRIGGERS.length ||
    row.watched_tables !== TABLES.length
  ) {
    throw new Error(
      `${label}: expected 26 enabled capture triggers across 13 tables; ` +
      `found total=${row.total}, enabled=${row.enabled}, ` +
      `tables=${row.watched_tables}.`
    );
  }

  console.log(`${label}: all 26 capture triggers enabled.`);
}

async function verifyBaselineState(pool, label) {
  const result = await pool.query(`
    SELECT baseline_complete
    FROM sync_replication_state
    WHERE singleton = TRUE
  `);

  if (result.rowCount !== 1) {
    throw new Error(
      `${label}: expected exactly one replication state row.`
    );
  }

  if (result.rows[0].baseline_complete) {
    throw new Error(
      `${label}: baseline is already marked complete.`
    );
  }
}

async function validateEmptyTarget(prisma) {
  const targetCounts = await counts(prisma);

  const occupied = Object.entries(targetCounts).filter(
    ([, count]) => count !== '0'
  );

  if (occupied.length) {
    throw new Error(
      'Prisma contains application data. Refusing to overwrite: ' +
      occupied.map(([name, count]) => `${name}=${count}`).join(', ')
    );
  }

  await verifyBaselineState(prisma, 'Prisma');

  const outbox = await prisma.query(
    'SELECT count(*)::int AS count FROM sync_outbox'
  );

  if (outbox.rows[0].count !== 0) {
    throw new Error('Prisma sync_outbox is not empty.');
  }

  const applied = await prisma.query(
    'SELECT count(*)::int AS count FROM sync_applied_events'
  );

  if (applied.rows[0].count !== 0) {
    throw new Error(
      'Prisma sync_applied_events is not empty.'
    );
  }

  return targetCounts;
}

async function disableCaptureTriggers(prisma) {
  const client = await prisma.connect();

  try {
    await client.query('BEGIN');

    for (const table of TABLES) {
      for (const trigger of CAPTURE_TRIGGERS) {
        await client.query(
          'ALTER TABLE public.' +
          q(table) +
          ' DISABLE TRIGGER ' +
          q(trigger)
        );
      }
    }

    await client.query('COMMIT');

    return [...TABLES];
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function enableCaptureTriggers(prisma, tables) {
  if (!tables.length) return;

  const client = await prisma.connect();

  try {
    await client.query('BEGIN');

    for (const table of tables) {
      for (const trigger of CAPTURE_TRIGGERS) {
        await client.query(
          'ALTER TABLE public.' +
          q(table) +
          ' ENABLE TRIGGER ' +
          q(trigger)
        );
      }
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function synchronizeSequences(prisma) {
  for (const [table, column] of SEQUENCE_COLUMNS) {
    const sequence = await prisma.query(
      'SELECT pg_get_serial_sequence($1, $2) AS name',
      ['public.' + table, column]
    );

    const sequenceName = sequence.rows[0].name;

    if (!sequenceName) {
      throw new Error(
        `Could not find the sequence for ${table}.${column}.`
      );
    }

    const result = await prisma.query(
      'SELECT setval($1::regclass, ' +
      'GREATEST(COALESCE(MAX(' + q(column) + '), 1), 1), ' +
      'COUNT(*) > 0) AS sequence_value ' +
      'FROM public.' + q(table),
      [sequenceName]
    );

    console.log(
      `${table}.${column} sequence synchronized:`,
      result.rows[0].sequence_value
    );
  }
}

async function validateSnapshot(sourceClient, prisma) {
  const sourceCounts = {};

  for (const table of TABLES) {
    const result = await sourceClient.query(
      'SELECT count(*)::text AS count FROM public.' + q(table)
    );

    sourceCounts[table] = result.rows[0].count;
  }

  const targetCounts = await counts(prisma);

  const mismatches = TABLES.filter(
    (table) => sourceCounts[table] !== targetCounts[table]
  );

  if (mismatches.length) {
    throw new Error(
      'Snapshot row-count validation failed: ' +
      mismatches.map(
        (table) =>
          `${table}: Neon=${sourceCounts[table]}, ` +
          `Prisma=${targetCounts[table]}`
      ).join('; ')
    );
  }

  return targetCounts;
}

export async function initializePrismaSync() {
  if (!process.argv.includes('--confirm-empty-prisma')) {
    throw new Error(
      'Safety stop: use --confirm-empty-prisma only after confirming Prisma is empty.'
    );
  }

  const { source, target } = getUrls();

  const neon = new Pool({
    connectionString: source,
    max: 2,
    connectionTimeoutMillis: 10000,
  });

  const prisma = new Pool({
    connectionString: target,
    max: 2,
    connectionTimeoutMillis: 10000,
  });

  const directory = await mkdtemp(
    join(tmpdir(), 'vito-prisma-baseline-')
  );

  const dump = join(directory, 'neon-baseline.dump');

  let sourceClient;
  let sourceLockHeld = false;
  let sourceTransactionOpen = false;
  let disabledTables = [];
  let restoreCompleted = false;
  let baselineMarked = false;
  let success = false;

  try {
    // 1. Verify both migration records and trigger installations.
    await verifyMigration(neon, 'Neon');
    await verifyMigration(prisma, 'Prisma');

    await verifyCaptureTriggers(neon, 'Neon');
    await verifyCaptureTriggers(prisma, 'Prisma');

    // 2. Verify source and target baseline states.
    await verifyBaselineState(neon, 'Neon');

    const initialTargetCounts = await validateEmptyTarget(prisma);

    console.log('Prisma is empty and ready for baseline import.');

    // 3. Acquire the source write lock.
    sourceClient = await neon.connect();

    await sourceClient.query(
      'SELECT pg_advisory_lock(861428)'
    );

    sourceLockHeld = true;

    // 4. Establish one consistent, read-only source snapshot.
    await sourceClient.query(
      'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'
    );

    sourceTransactionOpen = true;

    const watermarkResult = await sourceClient.query(`
      SELECT COALESCE(MAX(event_id), 0)::text AS watermark
      FROM sync_outbox
    `);

    const watermark = String(
      watermarkResult.rows[0].watermark
    );

    const snapshotResult = await sourceClient.query(
      'SELECT pg_export_snapshot() AS snapshot'
    );

    const snapshot = String(
      snapshotResult.rows[0].snapshot
    );

    // The exported snapshot remains valid while its transaction stays open.
    // Release the write lock so normal Neon writes can continue.
    const unlockResult = await sourceClient.query(
      'SELECT pg_advisory_unlock(861428) AS unlocked'
    );

    if (!unlockResult.rows[0].unlocked) {
      throw new Error('Could not release the Neon baseline write lock.');
    }

    sourceLockHeld = false;

    console.log('Neon snapshot established.');
    console.log('Baseline event watermark:', watermark);

    // 5. Disable only the replication capture triggers on Prisma.
    disabledTables = await disableCaptureTriggers(prisma);

    console.log('Prisma capture triggers disabled.');

    // 6. Export only the approved application tables.
    const dumpArgs = [
      '--format=custom',
      '--data-only',
      '--no-owner',
      '--no-privileges',
      '--snapshot=' + snapshot,
      ...TABLES.map((table) => '--table=public.' + table),
      '--exclude-table=public.sync_outbox',
      '--exclude-table=public.sync_applied_events',
      '--exclude-table=public.sync_replication_state',
      '--exclude-table=public.vito_schema_migrations',
      '--file=' + dump,
      source,
    ];

    console.log('Exporting Neon baseline...');

    await run('pg_dump', dumpArgs);

    // 7. Restore everything in one target transaction.
    console.log('Importing baseline into Prisma...');

    await run('pg_restore', [
      '--data-only',
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      '--single-transaction',
      '--dbname=' + target,
      dump,
    ]);

    restoreCompleted = true;

    console.log('Prisma data import completed.');

    // 8. Synchronize BIGSERIAL sequence positions.
    await synchronizeSequences(prisma);

    // 9. Compare every approved table against the same Neon snapshot.
    const finalCounts = await validateSnapshot(
      sourceClient,
      prisma
    );

    console.log('Snapshot row-count validation passed.');

    // 10. Restore and verify Prisma capture triggers.
    await enableCaptureTriggers(prisma, disabledTables);
    disabledTables = [];

    await verifyCaptureTriggers(prisma, 'Prisma');

    console.log('Prisma capture triggers restored.');

    // 11. Mark the source baseline complete only after validation.
    const stateUpdate = await neon.query(
      `UPDATE sync_replication_state
       SET baseline_event_id = $1,
           baseline_complete = TRUE,
           baseline_completed_at = clock_timestamp(),
           updated_at = clock_timestamp()
       WHERE singleton = TRUE
         AND baseline_complete = FALSE`,
      [watermark]
    );

    if (stateUpdate.rowCount !== 1) {
      throw new Error(
        'Could not mark the Neon baseline complete. ' +
        'The replication state may have changed concurrently.'
      );
    }

    baselineMarked = true;

    console.log('Neon baseline marked complete.');

    // 12. Close the exported snapshot transaction.
    await sourceClient.query('COMMIT');
    sourceTransactionOpen = false;

    success = true;

    return {
      ok: true,
      baselineEventId: watermark,
      tableCount: TABLES.length,
      initialTargetCounts,
      counts: finalCounts,
    };
  } catch (error) {
    console.error(
      'Baseline initialization failed:',
      error instanceof Error ? error.message : String(error)
    );

    if (restoreCompleted && !baselineMarked) {
      console.error(
        '\nIMPORTANT: Prisma data import completed, but a later step failed.'
      );
      console.error(
        'Prisma may now contain the imported baseline.'
      );
      console.error(
        'DO NOT run this initializer again until the target is inspected.'
      );
    }

    if (baselineMarked) {
      console.error(
        '\nNeon baseline was already marked complete.'
      );
      console.error(
        'Inspect both database states before attempting any recovery.'
      );
    }

    throw error;
  } finally {
    // Release the Neon advisory lock if still held.
    if (sourceClient && sourceLockHeld) {
      await sourceClient
        .query('SELECT pg_advisory_unlock(861428)')
        .catch((error) => {
          console.error(
            'Could not release Neon advisory lock:',
            error.message
          );
        });

      sourceLockHeld = false;
    }

    // Close the exported snapshot transaction if still open.
    if (sourceClient && sourceTransactionOpen) {
      await sourceClient
        .query('ROLLBACK')
        .catch((error) => {
          console.error(
            'Could not close Neon snapshot transaction:',
            error.message
          );
        });

      sourceTransactionOpen = false;
    }

    sourceClient?.release();

    // Never leave Prisma capture triggers disabled.
    if (disabledTables.length) {
      try {
        await enableCaptureTriggers(prisma, disabledTables);

        disabledTables = [];

        await verifyCaptureTriggers(prisma, 'Prisma cleanup');

        console.log(
          'Prisma capture triggers restored during cleanup.'
        );
      } catch (error) {
        console.error(
          'CRITICAL: Could not restore Prisma capture triggers:',
          error instanceof Error ? error.message : String(error)
        );
      }
    }

    await Promise.all([
      neon.end(),
      prisma.end(),
    ]);

    if (success) {
      await rm(directory, {
        recursive: true,
        force: true,
      });

      console.log('Temporary baseline dump removed after success.');
    } else {
      console.error(
        '\nBaseline temporary files preserved at: ' + directory
      );
    }
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) ===
    fileURLToPath(pathToFileURL(process.argv[1]))
) {
  try {
    const result = await initializePrismaSync();

    console.log(
      JSON.stringify(result, null, 2)
    );
  } catch (error) {
    console.error(
      'Initial Prisma sync failed:',
      error instanceof Error ? error.message : String(error)
    );

    process.exitCode = 1;
  }
}
