import { useTranslation } from 'react-i18next';
import i18n from '../../i18n/i18n';
import { colors } from '../../theme/colors';
import { radius } from '../../theme/radius';
import { typography } from '../../theme/typography';
import { peachPlumColor, peachPlumShadow, peachPlumSpacing } from '../../theme/tokens';
import { BackChevron } from '../../components/Chevron';
import { RedesignLayout } from '../redesign/RedesignLayout';
import { EmptyState } from '../../components/EmptyState';
import { ProgressBar } from '../../components/ProgressBar';
import { useHistory } from '../../hooks/useHistory';
import { totalMillis, type UsageSnapshot } from '../../models/UsageSnapshot';
import { isoDateDaysBefore } from '../../models/localDate';
import { useFamilyToday } from '../../hooks/useFamilyToday';

function totalMinutes(snapshot: UsageSnapshot): number {
  return Math.floor(totalMillis(snapshot) / 60_000);
}

function statusColorFor(minutes: number): string {
  if (minutes > 240) return colors.overDisplay;
  if (minutes > 180) return colors.warningDisplay;
  return colors.positiveDisplay;
}

function appLabelFor(pkg: string): string {
  const last = pkg.split('.').pop() ?? pkg;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

/** Card surface matching the redesign's white cards (Rules/Family). */
const cardSurface = { background: peachPlumColor.surface, boxShadow: peachPlumShadow.card } as const;

/**
 * 7-day usage, reached from Today's "History" link. Lives inside the
 * redesign chrome (NavPill / SideRail) like Today/Rules/Family, so a parent
 * is never stranded on a screen without the main nav.
 */
export function HistoryScreen({ familyId, onBack }: { familyId: string; onBack: () => void }) {
  const { t } = useTranslation();
  const snapshots = useHistory(familyId);
  // "Today"/"Yesterday" labels follow the TV's day (family zone), like the data.
  const todayIso = useFamilyToday(familyId);
  const nonEmpty = snapshots.filter((s) => Object.keys(s.perAppMillis).length > 0);

  return (
    <RedesignLayout active="today" familyId={familyId}>
      {({ isWide }) => (
        <div
          style={{
            position: 'relative',
            flexGrow: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            width: '100%',
            maxWidth: 600,
            margin: '0 auto',
            padding: isWide
              ? `36px ${peachPlumSpacing.webGutter}px`
              : `${peachPlumSpacing.phoneTopInset}px ${peachPlumSpacing.phoneGutter}px 120px`,
            boxSizing: 'border-box',
          }}
        >
          <button
            onClick={onBack}
            style={{
              alignSelf: 'flex-start',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: 0,
              border: 0,
              background: 'transparent',
              color: peachPlumColor.ink,
              fontSize: 14,
              fontWeight: 600,
              fontFamily: 'inherit',
              cursor: 'pointer',
            }}
          >
            <BackChevron />
            {t('today.navToday')}
          </button>
          <div style={{ paddingTop: 4, paddingBottom: 6 }}>
            <h1 style={{ fontSize: 34, fontWeight: 600, lineHeight: 1, letterSpacing: '-0.03em', color: peachPlumColor.ink, margin: 0 }}>
              {t('history.title')}
            </h1>
            <p style={{ fontSize: 14, fontWeight: 500, color: peachPlumColor.muted, margin: '6px 0 0' }}>{t('history.last7Days')}</p>
          </div>

          {nonEmpty.length === 0 ? (
            <EmptyState
              icon={<span style={{ fontSize: 36, color: colors.positiveText }}>✓</span>}
              iconBg={colors.positiveContainer}
              title={t('history.noUsageTitle')}
              subtitle={t('history.noUsageSubtitle')}
            />
          ) : (
            <>
              <WeeklyBarChartCard snapshots={snapshots} todayIso={todayIso} />
              {nonEmpty.map((snapshot) => (
                <DayCard key={snapshot.date} snapshot={snapshot} todayIso={todayIso} />
              ))}
            </>
          )}
        </div>
      )}
    </RedesignLayout>
  );
}

function WeeklyBarChartCard({ snapshots, todayIso }: { snapshots: UsageSnapshot[]; todayIso: string }) {
  const { t } = useTranslation();
  const maxMinutes = Math.max(1, ...snapshots.map(totalMinutes));

  return (
    <div style={{ ...cardSurface, borderRadius: radius.input, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 6 }}>
        {[...snapshots].reverse().map((snapshot) => {
          const isToday = snapshot.date === todayIso;
          const mins = totalMinutes(snapshot);
          const fraction = Math.min(1, Math.max(0.05, mins / maxMinutes));
          const color = statusColorFor(mins);
          const dayLabel = new Date(`${snapshot.date}T00:00:00`).toLocaleDateString(i18n.language, { weekday: 'narrow' });
          return (
            <div key={snapshot.date} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <div style={{ width: '100%', height: 94, display: 'flex', alignItems: 'flex-end' }}>
                <div style={{ width: '100%', height: `${fraction * 100}%`, borderRadius: '8px 8px 3px 3px', background: color }} />
              </div>
              <span style={{ ...typography.label, color: isToday ? colors.ink : colors.inkFaint, marginTop: 6 }}>
                {dayLabel}
              </span>
            </div>
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: 14 }}>
        <LegendDot color={colors.positiveDisplay} label={t('history.onTrack')} />
        <LegendDot color={colors.warningDisplay} label={t('history.almostUp')} />
        <LegendDot color={colors.overDisplay} label={t('history.overLimit')} />
      </div>
    </div>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: color, display: 'inline-block' }} />
      <span style={{ ...typography.caption, color: colors.inkMuted }}>{label}</span>
    </div>
  );
}

function DayCard({ snapshot, todayIso }: { snapshot: UsageSnapshot; todayIso: string }) {
  const { t } = useTranslation();
  const date = new Date(`${snapshot.date}T00:00:00`);
  const isToday = snapshot.date === todayIso;
  const isYesterday = snapshot.date === isoDateDaysBefore(todayIso, 1);
  const dayLabel = isToday ? t('history.today') : isYesterday ? t('history.yesterday') : date.toLocaleDateString(i18n.language, { weekday: 'long' });
  const dateLabel = date.toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' });
  const total = totalMinutes(snapshot);
  const totalSum = Math.max(1, Object.values(snapshot.perAppMillis).reduce((s, v) => s + v, 0));
  const topApps = Object.entries(snapshot.perAppMillis)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5);

  return (
    <div style={{ ...cardSurface, borderRadius: radius.card, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ ...typography.headline, color: colors.ink }}>{dayLabel}</div>
          <div style={{ ...typography.caption, color: colors.inkMuted }}>{dateLabel}</div>
        </div>
        <span style={{ ...typography.headline, color: colors.ink }}>{total}m</span>
      </div>
      {topApps.map(([pkg, millis]) => (
        <div key={pkg} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ ...typography.body, color: colors.ink }}>{appLabelFor(pkg)}</span>
            <span style={{ ...typography.bodyStrong, color: colors.inkMuted }}>{Math.floor(millis / 60_000)}m</span>
          </div>
          <ProgressBar progress={millis / totalSum} fill={colors.primary} track={colors.outline} height={6} />
        </div>
      ))}
    </div>
  );
}
