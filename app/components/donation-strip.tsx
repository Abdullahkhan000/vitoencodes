'use client';

import {useCallback, useEffect, useState} from 'react';
import {Heart} from 'lucide-react';
import {
  defaultDonationSettings,
  toDonationProgress,
  type DonationProgress,
} from '../../lib/donation-config';
import DonationModal from './donation-modal';

export default function DonationStrip() {
  const [progress, setProgress] = useState<DonationProgress>(() =>
    toDonationProgress(defaultDonationSettings()),
  );
  const [open, setOpen] = useState(false);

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
    const onFocus = () => {
      void loadProgress();
    };
    const onOpen = () => setOpen(true);
    const onUpdated = () => {
      void loadProgress();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('vito:open-donate', onOpen);
    window.addEventListener('vito:donations-updated', onUpdated);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('vito:open-donate', onOpen);
      window.removeEventListener('vito:donations-updated', onUpdated);
    };
  }, [loadProgress]);

  return (
    <>
      <div className="donation-strip" role="region" aria-label="Monthly donation goal">
        <div className="donation-strip-inner">
          <div className="donation-strip-copy">
            <span className="donation-strip-dot" aria-hidden="true" />
            <span className="donation-strip-label">{progress.monthLabel} Goal</span>
            <span className="donation-strip-note">{progress.note}</span>
          </div>

          <div className="donation-strip-meter">
            <div className="donation-strip-bar" aria-hidden="true">
              <i style={{width: `${progress.percent}%`}} />
            </div>
            <span className="donation-strip-numbers">
              <strong>${progress.raisedUsd}</strong> / ${progress.goalUsd}
              <b>{progress.percent}%</b>
            </span>
          </div>

          <button
            type="button"
            className="donation-strip-cta"
            onClick={() => setOpen(true)}
          >
            <Heart size={13} />
            <span>Donate</span>
          </button>
        </div>
      </div>

      <DonationModal open={open} onClose={() => setOpen(false)} progress={progress} />
    </>
  );
}
