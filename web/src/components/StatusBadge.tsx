interface StatusBadgeProps {
  label: string;
  tone?: 'neutral' | 'good' | 'warn' | 'danger' | 'accent';
}

const TONE_STYLES: Record<NonNullable<StatusBadgeProps['tone']>, string> = {
  neutral: 'border-[#3d342b] bg-[#322b24] text-[#c4b6a6]',
  good: 'border-[#2f7b50] bg-[#1d3326] text-[#8fe2b0]',
  warn: 'border-[#96521f] bg-[#382313] text-[#f5b47c]',
  danger: 'border-[#9d433a] bg-[#381d1b] text-[#f49f96]',
  accent: 'border-[#2b6be0] bg-[#1b2944] text-[#a7c6ff]',
};

export function StatusBadge({ label, tone = 'neutral' }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 font-mono-tabular text-[11px] font-medium leading-4 ${TONE_STYLES[tone]}`}
    >
      {label}
    </span>
  );
}
