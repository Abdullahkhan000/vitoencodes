import {database} from './store.ts';
import {
  defaultDonationSettings,
  normalizeDonationSettings,
  toDonationProgress,
  type DonationProgress,
  type DonationSettings,
} from './donation-config.ts';

export * from './donation-config.ts';

const SETTING_KEY = 'donations';

export async function readDonationSettings(): Promise<DonationSettings> {
  const db = await database();
  try {
    if (!db.postgres) {
      await db.exec(
        'CREATE TABLE IF NOT EXISTS download_settings(setting_key TEXT PRIMARY KEY,value TEXT NOT NULL)',
      );
    }
    const row = (await db
      .prepare('SELECT value FROM download_settings WHERE setting_key=?')
      .get(SETTING_KEY)) as {value: string} | undefined;
    if (!row) return defaultDonationSettings();
    return normalizeDonationSettings(JSON.parse(row.value) as Partial<DonationSettings>);
  } catch {
    return defaultDonationSettings();
  } finally {
    await db.close();
  }
}

export async function saveDonationSettings(
  input: Partial<DonationSettings>,
): Promise<DonationProgress> {
  const current = await readDonationSettings();
  const next = normalizeDonationSettings({
    ...current,
    ...input,
    updatedAt: new Date().toISOString(),
  });
  const db = await database();
  try {
    if (!db.postgres) {
      await db.exec(
        'CREATE TABLE IF NOT EXISTS download_settings(setting_key TEXT PRIMARY KEY,value TEXT NOT NULL)',
      );
    }
    await db
      .prepare(
        'INSERT INTO download_settings(setting_key,value) VALUES(?,?) ON CONFLICT(setting_key) DO UPDATE SET value=excluded.value',
      )
      .run(SETTING_KEY, JSON.stringify(next));
    return toDonationProgress(next);
  } finally {
    await db.close();
  }
}
