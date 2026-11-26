type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'border-slate-700 bg-slate-800/70 text-slate-300',
  info: 'border-sky-500/30 bg-sky-500/15 text-sky-300',
  success: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
  warning: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
  danger: 'border-rose-500/30 bg-rose-500/15 text-rose-300',
};

const STATUS_TONE_MAP: Record<string, BadgeTone> = {
  active: 'success',
  inactive: 'neutral',
  draft: 'warning',
  running: 'info',
  paused: 'neutral',
  done: 'success',
  queued: 'warning',
  completed: 'success',
  dead: 'danger',
};

export function StatusBadge({
  label,
  tone,
}: {
  label: string;
  tone?: BadgeTone;
}) {
  const resolvedTone = tone ?? STATUS_TONE_MAP[label.toLowerCase()] ?? 'neutral';
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium capitalize ${TONE_CLASSES[resolvedTone]}`}
    >
      {label}
    </span>
  );
}
