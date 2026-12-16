'use client';

import {useEffect, useState} from 'react';
import QRCode from 'qrcode';
import {AlertTriangle, Check, Copy, Heart, X} from 'lucide-react';
import {DONATION_WALLETS, type DonationProgress} from '../../lib/donation-config';

interface DonationModalProps {
  open: boolean;
  onClose: () => void;
  progress: DonationProgress;
}

export default function DonationModal({open, onClose, progress}: DonationModalProps) {
  const [selectedId, setSelectedId] = useState(DONATION_WALLETS[0].id);
  const [qrUrl, setQrUrl] = useState('');
  const [copied, setCopied] = useState(false);

  const wallet = DONATION_WALLETS.find(item => item.id === selectedId) ?? DONATION_WALLETS[0];

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    QRCode.toDataURL(wallet.address, {
      width: 220,
      margin: 1,
      color: {dark: '#0f1114', light: '#ffffff'},
    })
      .then(url => {
        if (active) setQrUrl(url);
      })
      .catch(() => {
        if (active) setQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [open, wallet.address]);

  useEffect(() => {
    setCopied(false);
  }, [selectedId, open]);

  if (!open) return null;

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      className="backdrop cinema-search-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="donation-modal-title"
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="donation-dialog">
        <button
          type="button"
          className="close"
          onClick={onClose}
          aria-label="Close donation dialog"
        >
          <X size={18} />
        </button>

        <div className="donation-dialog-head">
          <span className="cinema-eyebrow">
            <i aria-hidden="true" />
            SUPPORT THE ARCHIVE
          </span>
          <h2 id="donation-modal-title">Keep VITOENCODES running.</h2>
          <p>{progress.note}</p>
        </div>

        <div className="donation-progress-card">
          <div className="donation-progress-top">
            <span>{progress.monthLabel}</span>
            <strong>
              ${progress.raisedUsd} / ${progress.goalUsd} USD <em>({progress.percent}%)</em>
            </strong>
          </div>
          <div className="donation-progress-track" aria-hidden="true">
            <i style={{width: `${progress.percent}%`}} />
          </div>
          <small>
            {progress.remainingUsd > 0
              ? `$${progress.remainingUsd} remaining to reach this month's target.`
              : 'Monthly target reached — thank you for keeping the servers online!'}
          </small>
        </div>

        <div className="donation-tabs" role="tablist" aria-label="Select cryptocurrency">
          {DONATION_WALLETS.map(item => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.id === wallet.id}
              className={item.id === wallet.id ? 'active' : undefined}
              onClick={() => setSelectedId(item.id)}
            >
              <span>{item.symbol}</span>
              <small>{item.badge}</small>
            </button>
          ))}
        </div>

        <div className="donation-wallet-panel">
          <div className="donation-qr-box">
            {qrUrl ? (
              <img src={qrUrl} alt={`${wallet.symbol} (${wallet.network}) QR code`} />
            ) : (
              <span>QR</span>
            )}
          </div>

          <div className="donation-wallet-info">
            <span className="donation-network-label">{wallet.network}</span>
            <code className="donation-address">{wallet.address}</code>
            <div className="donation-wallet-actions">
              <button type="button" className="cinema-primary" onClick={copyAddress}>
                {copied ? <Check size={16} /> : <Copy size={16} />}
                <span>{copied ? 'Address copied' : 'Copy address'}</span>
              </button>
            </div>
            <p className="donation-warning">
              <AlertTriangle size={15} />
              <span>{wallet.hint}</span>
            </p>
          </div>
        </div>

        <div className="donation-dialog-foot">
          <Heart size={14} />
          <span>Every contribution goes directly toward hosting &amp; archive upkeep.</span>
        </div>
      </div>
    </div>
  );
}
