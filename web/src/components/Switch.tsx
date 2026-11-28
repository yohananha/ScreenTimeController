import { useTranslation } from 'react-i18next';
import { peachPlumColor } from '../theme/tokens';

/**
 * A labelled on/off switch (ARIA `role="switch"`): the whole row is the
 * control, so the label is clickable too. The knob slides toward the
 * trailing edge when on, in LTR and RTL alike.
 */
export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  const { i18n } = useTranslation();
  const rtl = i18n.dir() === 'rtl';
  const travel = checked ? 18 : 0;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        width: '100%',
        padding: 0,
        border: 0,
        background: 'transparent',
        color: peachPlumColor.ink,
        textAlign: 'start',
        fontFamily: 'inherit',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, flexGrow: 1 }}>
        <span style={{ fontSize: 15, fontWeight: 600 }}>{label}</span>
        {description && <span style={{ fontSize: 13, fontWeight: 500, color: peachPlumColor.muted }}>{description}</span>}
      </span>
      <span
        aria-hidden="true"
        style={{
          position: 'relative',
          width: 44,
          height: 26,
          borderRadius: 999,
          background: checked ? peachPlumColor.ink : peachPlumColor.hairline,
          transition: 'background 150ms ease',
          flexShrink: 0,
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 3,
            insetInlineStart: 3,
            width: 20,
            height: 20,
            borderRadius: '50%',
            background: peachPlumColor.surface,
            transform: `translateX(${rtl ? -travel : travel}px)`,
            transition: 'transform 150ms ease',
          }}
        />
      </span>
    </button>
  );
}
