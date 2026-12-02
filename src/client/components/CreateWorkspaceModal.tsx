import { useMemo, useState } from 'react';
import { Eye, EyeOff, KeyRound, X } from 'lucide-react';
import {
  deriveSiteNaming,
  evaluatePasswordStrength,
  generateStrongPassword,
} from '../../shared/validation.js';
import { api, ApiClientError } from '../api.js';
import type { Instance } from '../../shared/types.js';

interface CreateWorkspaceModalProps {
  open: boolean;
  baseDomain: string;
  onClose: () => void;
  onCreated: (instance: Instance) => void;
}

export function CreateWorkspaceModal({
  open,
  baseDomain,
  onClose,
  onCreated,
}: CreateWorkspaceModalProps) {
  const [companyName, setCompanyName] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [confirmAdminPassword, setConfirmAdminPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const preview = useMemo(
    () => deriveSiteNaming(companyName || 'my-company', baseDomain),
    [companyName, baseDomain],
  );
  const strength = useMemo(() => evaluatePasswordStrength(adminPassword), [adminPassword]);

  if (!open) return null;

  const handleGenerate = () => {
    const pw = generateStrongPassword(20);
    setAdminPassword(pw);
    setConfirmAdminPassword(pw);
    setShowPassword(true);
    setError(null);
    setFieldErrors({});
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setSubmitting(true);
    try {
      const idempotencyKey = `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await api.createInstance(
        { companyName, adminPassword, confirmAdminPassword },
        idempotencyKey,
      );
      setCompanyName('');
      setAdminPassword('');
      setConfirmAdminPassword('');
      onCreated(res.instance);
      onClose();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
        setFieldErrors(err.fieldErrors ?? {});
      } else {
        setError('Unable to create workspace');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-workspace-title"
    >
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl">
        <div className="flex items-start sm:items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 sticky top-0 bg-white dark:bg-slate-900 z-10">
          <div className="min-w-0">
            <h2
              id="create-workspace-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Provision ERPNext Workspace
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Dedicated MariaDB database · Frappe Bench site · Encrypted credential vault
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="companyName"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Company or organization name
            </label>
            <input
              id="companyName"
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="e.g. Northstar Logistics Ltd"
              className="w-full min-h-[44px] px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            {fieldErrors.companyName && (
              <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                {fieldErrors.companyName}
              </p>
            )}
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 font-mono break-all">
              Target hostname: https://{preview.hostname}
            </p>
          </div>

          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="adminPassword"
                className="text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Administrator password
              </label>
              <button
                type="button"
                onClick={handleGenerate}
                className="min-h-[36px] inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Generate strong password
              </button>
            </div>

            <div className="relative">
              <input
                id="adminPassword"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={12}
                maxLength={128}
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Minimum 12 characters"
                className="w-full min-h-[44px] pr-12 pl-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex-1 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    strength.score >= 4
                      ? 'bg-emerald-600'
                      : strength.score >= 2
                        ? 'bg-amber-500'
                        : 'bg-red-500'
                  }`}
                  style={{ width: `${(strength.score / 5) * 100}%` }}
                />
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                {strength.label}
              </span>
            </div>

            <div>
              <label
                htmlFor="confirmAdminPassword"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Confirm administrator password
              </label>
              <input
                id="confirmAdminPassword"
                type={showPassword ? 'text' : 'password'}
                required
                value={confirmAdminPassword}
                onChange={(e) => setConfirmAdminPassword(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              {fieldErrors.confirmAdminPassword && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                  {fieldErrors.confirmAdminPassword}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto min-h-[44px] px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 sm:border-transparent hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !strength.valid}
              className="w-full sm:w-auto min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {submitting ? 'Queueing site...' : 'Launch Workspace'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
