import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Trash2,
  XCircle,
} from 'lucide-react';

interface StatusTextProps {
  status: string;
}

export function StatusText({ status }: StatusTextProps) {
  const normalized = status.toLowerCase();

  if (normalized === 'ready' || normalized === 'completed' || normalized === 'published' || normalized === 'active' || normalized === 'healthy') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="capitalize">{status}</span>
      </span>
    );
  }

  if (
    normalized === 'queued' ||
    normalized === 'provisioning' ||
    normalized === 'installing' ||
    normalized === 'configuring' ||
    normalized === 'running' ||
    normalized === 'publishing' ||
    normalized === 'pending'
  ) {
    const isSpinning =
      normalized === 'provisioning' ||
      normalized === 'installing' ||
      normalized === 'configuring' ||
      normalized === 'running' ||
      normalized === 'publishing';
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
        {isSpinning ? (
          <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />
        ) : (
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className="capitalize">{status}</span>
      </span>
    );
  }

  if (normalized === 'deleting' || normalized === 'removing') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
        <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="capitalize">{status}</span>
      </span>
    );
  }

  if (normalized === 'failed' || normalized === 'degraded') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="capitalize">{status}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span className="capitalize">{status}</span>
    </span>
  );
}
