import { useState } from 'react';
import type { Violation } from '../../../shared/types';
import { type BackupCandidate, type HydratedRoster, rosterApi } from '../api/rosterApi';

interface Props {
  roster: HydratedRoster;
  onClose: () => void;
  onRosterUpdated: (next: HydratedRoster) => void;
}

export function ChangeSimulator({ roster, onClose, onRosterUpdated }: Props) {
  const [employeeId, setEmployeeId] = useState(roster.employees[0]?.id ?? '');
  const [startDate, setStartDate] = useState(roster.dates[10] ?? roster.dates[0]);
  const [endDate, setEndDate] = useState(roster.dates[10] ?? roster.dates[0]);
  const [type, setType] = useState<'PLANNED_LEAVE' | 'COMP_OFF' | 'SICK_LEAVE'>('SICK_LEAVE');
  const [reason, setReason] = useState('Unplanned mid-month absence');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [impact, setImpact] = useState<{
    newViolations: Violation[];
    suggestedBackups: Record<string, BackupCandidate[]>;
  } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await rosterApi.applyLeave(roster.year, roster.month, {
        employeeId,
        startDate,
        endDate,
        type,
        reason,
      });
      onRosterUpdated(res.roster);
      setImpact({
        newViolations: res.newViolations,
        suggestedBackups: res.suggestedBackups,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickAssign = async (date: string, brandProcessId: string, backupEmpId: string) => {
    try {
      const updated = await rosterApi.assignBackup(roster.year, roster.month, {
        date,
        brandProcessId,
        employeeId: backupEmpId,
      });
      onRosterUpdated(updated);
      setImpact((prev) =>
        prev
          ? {
              ...prev,
              newViolations: prev.newViolations.filter(
                (v) => !(v.date === date && v.brandProcessId === brandProcessId)
              ),
            }
          : null
      );
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-xl w-full p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Apply Mid-Month Leave (Surgical Change)
            </h3>
            <p className="text-xs text-slate-500">
              Updates only the affected employee&apos;s dates, preserves all other schedules, and computes exact brand blast radius.
            </p>
          </div>
          <button onClick={onClose} className="text-sm text-slate-500 hover:text-slate-900">
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Employee</label>
            <select
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2"
            >
              {roster.employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name} ({e.role})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Start Date</label>
              <input
                type="date"
                value={startDate}
                min={roster.dates[0]}
                max={roster.dates[roster.dates.length - 1]}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  if (e.target.value > endDate) setEndDate(e.target.value);
                }}
                className="w-full border border-slate-300 rounded-lg px-2 py-1.5"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">End Date</label>
              <input
                type="date"
                value={endDate}
                min={startDate}
                max={roster.dates[roster.dates.length - 1]}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-2 py-1.5"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Type</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as typeof type)}
                className="w-full border border-slate-300 rounded-lg px-2 py-1.5"
              >
                <option value="SICK_LEAVE">Sick Leave</option>
                <option value="PLANNED_LEAVE">Planned Leave</option>
                <option value="COMP_OFF">Comp-Off</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Reason</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-1.5"
            />
          </div>

          {error && <div className="p-2 rounded bg-rose-100 text-rose-800">{error}</div>}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 disabled:opacity-50"
          >
            {submitting ? 'Applying & Analyzing Impact...' : 'Apply Leave & Compute Impact Diff'}
          </button>
        </form>

        {impact && (
          <div className="border-t border-slate-200 pt-3 space-y-2.5 text-xs">
            <div className="font-bold text-slate-900">
              Impact Blast Radius: {impact.newViolations.length} Newly Triggered Conflict(s)
            </div>
            {impact.newViolations.length === 0 ? (
              <div className="p-2.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                Remaining team members maintain full required coverage—no new conflicts created.
              </div>
            ) : (
              impact.newViolations.map((v) => {
                const key = v.brandProcessId ? `${v.date}:${v.brandProcessId}` : '';
                const topBackup = key ? impact.suggestedBackups[key]?.[0] : undefined;
                return (
                  <div
                    key={v.id}
                    className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 space-y-1.5"
                  >
                    <div className="font-semibold text-rose-900">{v.message}</div>
                    {topBackup && v.brandProcessId && (
                      <div className="flex items-center justify-between bg-white p-2 rounded border border-rose-100">
                        <div>
                          <span className="font-semibold text-slate-800">
                            Top Backup: {topBackup.name} ({topBackup.role})
                          </span>
                          <div className="text-[10px] text-slate-500">
                            {topBackup.reasons.join(' · ')}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleQuickAssign(v.date, v.brandProcessId!, topBackup.employeeId)}
                          className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                        >
                          1-Click Fix
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}