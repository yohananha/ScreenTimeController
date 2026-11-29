import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from './Modal';
import { SproutPrimaryButton } from './SproutButton';
import { useTvUpdateHint } from '../hooks/useTvUpdateHint';
import * as repo from '../firebase/firestoreRepository';
import { colors } from '../theme/colors';
import { typography } from '../theme/typography';

export const TV_UPDATE_HELP_URL =
  'https://github.com/yohananha/ScreenTimeController#updating-the-tv-app';

/**
 * One-time "update your TV too" notice when a deploy ships a newer TV build.
 * Only for families with a paired TV.
 */
export function TvUpdateModal({ familyId }: { familyId: string }) {
  const { t } = useTranslation();
  const { version, dismiss } = useTvUpdateHint();
  const [hasTv, setHasTv] = useState(false);

  useEffect(() => {
    if (!version) return;
    return repo.subscribePairedDevices(familyId, (devices) => setHasTv(devices.length > 0));
  }, [familyId, version]);

  if (!version || !hasTv) return null;

  const steps = [t('tvUpdate.step1', { app: t('tvUpdate.app') }), t('tvUpdate.step2'), t('tvUpdate.step3')];
  return (
    <Modal onClose={dismiss}>
      <h2 style={{ ...typography.title, color: colors.ink, margin: '0 0 12px' }}>{t('tvUpdate.title', { version })}</h2>
      <p style={{ ...typography.body, color: colors.ink, margin: 0 }}>{t('tvUpdate.intro')}</p>
      <ol style={{ ...typography.body, color: colors.ink, margin: '8px 0 0', paddingInlineStart: 22 }}>
        {steps.map((s) => (
          <li key={s} style={{ marginTop: 4 }}>
            {s}
          </li>
        ))}
      </ol>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', marginTop: 20 }}>
        <a href={TV_UPDATE_HELP_URL} target="_blank" rel="noreferrer" style={{ ...typography.bodyStrong, color: colors.ink }}>
          {t('tvUpdate.help')}
        </a>
        <SproutPrimaryButton onClick={dismiss}>{t('tvUpdate.done')}</SproutPrimaryButton>
      </div>
    </Modal>
  );
}
