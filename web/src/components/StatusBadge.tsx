interface StatusBadgeProps {
  label: string;
  tone?: 'neutral' | 'good' | 'warn' | 'danger' | 'accent';
}

const TONE_STYLES: Record<NonNullable<StatusBadgeProps['tone']>, string> = {
  neutral: 'border-[#3f3f4d] bg-[#16161c] text-[#d4d4dc]',
  good: 'border-[#55d89a]/60 bg-[#0b2619] text-[#67f5ae]',
  warn: 'border-[#fdd633]/60 bg-[#241f08] text-[#ffe98b]',
  danger: 'border-[#ff4d5a]/60 bg-[#2a0c10] text-[#ff9aa2]',
  accent: 'border-[#4ca1fe]/60 bg-[#0d1f3a] text-[#90c7ff]',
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
