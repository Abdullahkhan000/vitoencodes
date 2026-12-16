export interface DonationWallet {
  id: 'usdt-bep20' | 'usdt-trc20' | 'ltc';
  symbol: string;
  network: string;
  badge: string;
  address: string;
  hint: string;
}

export const DONATION_WALLETS: DonationWallet[] = [
  {
    id: 'usdt-bep20',
    symbol: 'USDT',
    network: 'BNB Smart Chain (BEP20)',
    badge: 'BEP20',
    address: '0x23e951ddb46de0addd3bedeb214fe1c7ed4eecbb',
    hint: 'Low network fee (~$0.10–$0.30). Send only BEP20 USDT.',
  },
  {
    id: 'usdt-trc20',
    symbol: 'USDT',
    network: 'Tron (TRC20)',
    badge: 'TRC20',
    address: 'TQBaRnw3uGDwcv9fwBZ6BkHsXnj5gFgoHQ',
    hint: 'Widely supported across exchanges. Send only TRC20 USDT.',
  },
  {
    id: 'ltc',
    symbol: 'LTC',
    network: 'Litecoin',
    badge: 'Litecoin',
    address: 'LPhhytp3z9maHaB4bRGzDqaDqQMfu4fV8D',
    hint: 'Fast confirmations with near-zero fee. Send only LTC.',
  },
];

export interface DonationSettings {
  goalUsd: number;
  raisedUsd: number;
  monthLabel: string;
  note: string;
  updatedAt: string;
}

export interface DonationProgress extends DonationSettings {
  percent: number;
  remainingUsd: number;
}

function defaultMonthLabel(): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Karachi',
  }).format(new Date());
}

export function defaultDonationSettings(): DonationSettings {
  return {
    goalUsd: 80,
    raisedUsd: 0,
    monthLabel: defaultMonthLabel(),
    note: 'Monthly server & archive hosting goal',
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeDonationSettings(
  input?: Partial<DonationSettings> | null,
): DonationSettings {
  const defaults = defaultDonationSettings();
  const goalUsd =
    typeof input?.goalUsd === 'number' && Number.isFinite(input.goalUsd) && input.goalUsd > 0
      ? Math.round(input.goalUsd * 100) / 100
      : defaults.goalUsd;
  const raisedUsd =
    typeof input?.raisedUsd === 'number' && Number.isFinite(input.raisedUsd) && input.raisedUsd >= 0
      ? Math.round(input.raisedUsd * 100) / 100
      : defaults.raisedUsd;
  const monthLabel =
    typeof input?.monthLabel === 'string' && input.monthLabel.trim()
      ? input.monthLabel.trim().slice(0, 40)
      : defaults.monthLabel;
  const note =
    typeof input?.note === 'string' && input.note.trim()
      ? input.note.trim().slice(0, 120)
      : defaults.note;
  const updatedAt =
    typeof input?.updatedAt === 'string' && input.updatedAt.trim()
      ? input.updatedAt
      : defaults.updatedAt;

  return {goalUsd, raisedUsd, monthLabel, note, updatedAt};
}

export function toDonationProgress(settings: DonationSettings): DonationProgress {
  const rawPercent = settings.goalUsd > 0 ? (settings.raisedUsd / settings.goalUsd) * 100 : 0;
  const percent = Math.max(0, Math.min(100, Math.round(rawPercent * 10) / 10));
  const remainingUsd = Math.max(0, Math.round((settings.goalUsd - settings.raisedUsd) * 100) / 100);
  return {...settings, percent, remainingUsd};
}
