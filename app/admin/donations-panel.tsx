'use client';

import {useEffect, useState} from 'react';
import {AlertCircle, CheckCircle2, Heart} from 'lucide-react';
import {readApiJson} from '../../lib/api-response';
import type {DonationProgress} from '../../lib/donation-config';

export default function DonationsAdmin({refresh}: {refresh: number}) {
  const [data, setData] = useState<DonationProgress | null>(null);
  const [raisedUsd, setRaisedUsd] = useState('0');
  const [goalUsd, setGoalUsd] = useState('80');
  const [monthLabel, setMonthLabel] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    fetch('/api/admin/donations', {cache: 'no-store', signal: controller.signal})
      .then(async response => {
        if (response.status === 401) {
          window.location.assign('/admin/login');
          throw new Error('Sign in again.');
        }
        const result = await readApiJson<DonationProgress & {error?: string}>(response);
        if (!response.ok) throw new Error(result.error || 'Could not load donation settings.');
        return result;
      })
      .then(result => {
        setData(result);
        setRaisedUsd(String(result.raisedUsd));
        setGoalUsd(String(result.goalUsd));
        setMonthLabel(result.monthLabel);
        setNote(result.note);
      })
      .catch(err => {
        if (err.name !== 'AbortError') setError(err.message);
      });
    return () => controller.abort();
  }, [refresh]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/donations', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          raisedUsd: Number(raisedUsd),
          goalUsd: Number(goalUsd),
          monthLabel,
          note,
        }),
      });
      if (response.status === 401) {
        window.location.assign('/admin/login');
        throw new Error('Sign in again.');
      }
      const result = await readApiJson<DonationProgress & {error?: string}>(response);
      if (!response.ok) throw new Error(result.error || 'Could not save donation settings.');
      setData(result);
      setNotice(`Saved: $${result.raisedUsd} / $${result.goalUsd} (${result.percent}%).`);
      window.dispatchEvent(new CustomEvent('vito:donations-updated'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save donation settings.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tools-panel">
      <h3>
        <Heart size={19} /> Monthly donation progress
      </h3>
      <p>
        Update how much has been received in Binance this month. The live strip at the top of the
        public site updates immediately.
      </p>

      {data && (
        <div className="tools-stats">
          <div>
            <span>Raised</span>
            <strong>${data.raisedUsd}</strong>
            <small>{data.monthLabel}</small>
          </div>
          <div>
            <span>Monthly target</span>
            <strong>${data.goalUsd}</strong>
            <small>${data.remainingUsd} remaining</small>
          </div>
          <div>
            <span>Progress</span>
            <strong>{data.percent}%</strong>
            <small>Shown on live top strip</small>
          </div>
        </div>
      )}

      {error && (
        <p className="tools-message error" role="alert">
          <AlertCircle size={16} />
          {error}
        </p>
      )}
      {notice && (
        <p className="tools-message" role="status">
          <CheckCircle2 size={16} />
          {notice}
        </p>
      )}

      <form onSubmit={save}>
        <div className="tools-fields">
          <label>
            Raised this month (USD)
            <input
              type="number"
              min="0"
              step="0.01"
              value={raisedUsd}
              onChange={event => setRaisedUsd(event.target.value)}
              required
            />
          </label>
          <label>
            Monthly target (USD)
            <input
              type="number"
              min="1"
              step="0.01"
              value={goalUsd}
              onChange={event => setGoalUsd(event.target.value)}
              required
            />
          </label>
          <label>
            Month label
            <input
              type="text"
              maxLength={40}
              value={monthLabel}
              onChange={event => setMonthLabel(event.target.value)}
              placeholder="December 2026"
            />
          </label>
          <label>
            Strip note
            <input
              type="text"
              maxLength={120}
              value={note}
              onChange={event => setNote(event.target.value)}
              placeholder="Monthly server & archive hosting goal"
            />
          </label>
        </div>
        <div className="tools-actions">
          <button className="studio-primary" type="submit" disabled={busy}>
            {busy ? 'Saving...' : 'Save donation progress'}
          </button>
        </div>
      </form>
    </div>
  );
}
