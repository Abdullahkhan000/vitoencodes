'use client';

import {useCallback, useEffect, useState} from 'react';
import QRCode from 'qrcode';
import {AlertTriangle, Check, Copy, Heart} from 'lucide-react';
import {
  DONATION_WALLETS,
  defaultDonationSettings,
  toDonationProgress,
  type DonationProgress,
} from '../../lib/donation-config';

export default function DonationSection({compact = false}: {compact?: boolean}) {
  const [progress, setProgress] = useState<DonationProgress>(() =>
    toDonationProgress(defaultDonationSettings()),
  );
  const [qrMap, setQrMap] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadProgress = useCallback(async () => {
    try {
      const response = await fetch('/api/donations', {cache: 'no-store'});
      if (!response.ok) return;
      const data = (await response.json()) as DonationProgress;
      if (typeof data?.goalUsd === 'number' && typeof data?.raisedUsd === 'number') {
        setProgress(data);
      }
    } catch {
      // Keep last known progress if offline.
    }
  }, []);

  useEffect(() => {
    void loadProgress();
    const onFocus = () => void loadProgress();
    const onUpdated = () => void loadProgress();
    window.addEventListener('focus', onFocus);
    window.addEventListener('vito:donations-updated', onUpdated);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('vito:donations-updated', onUpdated);
    };
  }, [loadProgress]);

  useEffect(() => {
    let active = true;
    Promise.all(
      DONATION_WALLETS.map(async wallet => {
        const url = await QRCode.toDataURL(wallet.address, {
          width: 196,
          margin: 1,
          color: {dark: '#0f1114', light: '#ffffff'},
        });
        return [wallet.id, url] as const;
      }),
    )
      .then(entries => {
        if (active) setQrMap(Object.fromEntries(entries));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function copyAddress(id: string, address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId(current => (current === id ? null : current));
      }, 2000);
    } catch {
      setCopiedId(null);
    }
  }

  return (
    <section className="donation-section" id="support" aria-labelledby="donation-section-title">
      {!compact && (
        <div className="cinema-section-heading">
          <div>
            <span className="cinema-eyebrow">
              <i aria-hidden="true" />
              SUPPORT THE ARCHIVE
            </span>
            <h2 id="donation-section-title">
              Keep VITOENCODES running<span>.</span>
            </h2>
          </div>
          <span className="donation-section-sub">
            <Heart size={14} /> Direct crypto support — zero middleman fees
          </span>
        </div>
      )}

      <div className="donation-goal-panel">
        <div className="donation-goal-top">
          <div>
            <span className="donation-goal-month">{progress.monthLabel} Server Goal</span>
            <p>{progress.note}</p>
          </div>
          <div className="donation-goal-numbers">
            <strong>
              ${progress.raisedUsd} <span>/ ${progress.goalUsd} USD</span>
            </strong>
            <b>{progress.percent}% funded</b>
          </div>
        </div>

        <div className="donation-goal-track" aria-hidden="true">
          <i style={{width: `${progress.percent}%`}} />
        </div>

        <div className="donation-goal-foot">
          <span>
            {progress.remainingUsd > 0
              ? `$${progress.remainingUsd} USD remaining for this month's target`
              : 'Monthly target reached — thank you for keeping the archive online!'}
          </span>
        </div>
      </div>

      <div className="donation-wallet-grid">
        {DONATION_WALLETS.map(wallet => {
          const isCopied = copiedId === wallet.id;
          return (
            <article className="donation-wallet-card" key={wallet.id}>
              <div className="donation-wallet-card-head">
                <div>
                  <h3>{wallet.symbol}</h3>
                  <span>{wallet.network}</span>
                </div>
                <b className="donation-network-badge">{wallet.badge}</b>
              </div>

              <div className="donation-wallet-qr">
                {qrMap[wallet.id] ? (
                  <img
                    src={qrMap[wallet.id]}
                    alt={`${wallet.symbol} (${wallet.network}) QR code`}
                    width={148}
                    height={148}
                  />
                ) : (
                  <span>QR</span>
                )}
              </div>

              <code className="donation-address">{wallet.address}</code>

              <button
                type="button"
                className="donation-copy-btn"
                onClick={() => copyAddress(wallet.id, wallet.address)}
              >
                {isCopied ? <Check size={15} /> : <Copy size={15} />}
                <span>{isCopied ? 'Address copied' : 'Copy address'}</span>
              </button>

              <p className="donation-warning">
                <AlertTriangle size={14} />
                <span>{wallet.hint}</span>
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
}
