import InfoShell from '../components/info-shell';
import DonationSection from '../components/donation-section';

export const metadata = {
  title: 'Support & Donate | VITOENCODES',
  description:
    'Support VITOENCODES monthly server and archive hosting costs via USDT (BEP20, TRC20) or Litecoin (LTC).',
};

export default function SupportPage() {
  return (
    <InfoShell
      label="VITOENCODES / SUPPORT THE ARCHIVE"
      title="Keep the archive online."
      intro="Every contribution goes directly toward server, storage and domain upkeep. Choose any supported crypto network below to send a one-time donation."
    >
      <DonationSection compact />
    </InfoShell>
  );
}
