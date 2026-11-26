import type { ReactNode } from 'react';

export function ErrorBanner({
  title = 'Something went wrong',
  message,
  onDismiss,
}: {
  title?: string;
  message: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
    >
      <div>
        <p className="font-medium text-rose-100">{title}</p>
        <p className="mt-0.5 text-xs text-rose-200/90">{message}</p>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="rounded px-2 py-1 text-xs text-rose-200 hover:bg-rose-500/20"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function SuccessBanner({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200"
    >
      <span>{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="rounded px-2 py-1 text-xs text-emerald-200 hover:bg-emerald-500/20"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function LoadingState({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/40 px-6 py-10 text-center text-sm text-slate-400">
      {label}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-dashed border-slate-800 bg-slate-900/30 px-6 py-10 text-center">
      <h3 className="text-sm font-medium text-slate-200">{title}</h3>
      <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
