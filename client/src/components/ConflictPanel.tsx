import { useEffect, useMemo, useState } from 'react';
import type { EngineCoverageOverride, Violation } from '../../../shared/types';
import { type BackupCandidate, type HydratedRoster, rosterApi } from '../api/rosterApi';

interface Props {
  roster: HydratedRoster;
  focusedGap: { date: string; brandProcessId: string } | null;
  onClearFocus: () => void;
  onRosterUpdated: (next: HydratedRoster) => void;
}

export function ConflictPanel({ roster, focusedGap, onClearFocus, onRosterUpdated }: Props) {
  const [tab, setTab] = useState<'HARD' | 'SOFT' | 'OVERRIDES'>('HARD');
  const [activeGap, setActiveGap] = useState<{
    date: string;
    brandProcessId: string;
    label: string;
  } | null>(null);
  const [candidates, setCandidates] = useState<BackupCandidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const empMap = useMemo(
    () => new Map(roster.employees.map((e) => [e.id, e])),
    [roster.employees]
  );
  const bpMap = useMemo(
    () => new Map(roster.brandProcesses.map((bp) => [bp.id, bp])),
    [roster.brandProcesses]
  );

  const violations = roster.validation?.violations ?? [];
  const hardViolations = violations.filter((v) => v.severity === 'HARD');
  const softViolations = violations.filter((v) => v.severity === 'SOFT');

  const activeOverrides = useMemo(
    () =>
      roster.overrides
        .filter((ov) => ov.type === 'BACKUP_ASSIGNED')
        .sort((a, b) => a.date.localeCompare(b.date)),
    [roster.overrides]
  );

  const loadCandidates = async (date: string, brandProcessId: string) => {
    const bp = bpMap.get(brandProcessId);
    setActiveGap({
      date,
      brandProcessId,
      label: bp ? `${bp.brandName} (${bp.processCode}) on ${date}` : date,
    });
    setLoadingCandidates(true);
    setErrorMsg(null);
    try {
      const res = await rosterApi.getBackups(roster.year, roster.month, date, brandProcessId);
      setCandidates(res.candidates);
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setLoadingCandidates(false);
    }
  };

  useEffect(() => {
    if (focusedGap) {
      loadCandidates(focusedGap.date, focusedGap.brandProcessId);
    }
  }, [focusedGap]);

  const handleAssignBackup = async (employeeId: string) => {
    if (!activeGap) return;
    setAssigningId(employeeId);
    setErrorMsg(null);
    try {
      const updated = await rosterApi.assignBackup(roster.year, roster.month, {
        date: activeGap.date,
        brandProcessId: activeGap.brandProcessId,
        employeeId,
      });
      onRosterUpdated(updated);
      setActiveGap(null);
      onClearFocus();
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setAssigningId(null);
    }
  };

  const handleRemoveBackup = async (ov: EngineCoverageOverride) => {
    const key = `${ov.date}:${ov.brandProcessId}:${ov.employeeId}`;
    setRemovingKey(key);
    setErrorMsg(null);
    try {
      const updated = await rosterApi.removeBackup(roster.year, roster.month, {
        date: ov.date,
        brandProcessId: ov.brandProcessId,
        employeeId: ov.employeeId,
      });
      onRosterUpdated(updated);
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setRemovingKey(null);
    }
  };

  const isGapViolation = (v: Violation) =>
    (v.code === 'CRITICAL_COVERAGE_GAP' || v.code === 'UNDERSTAFFED_PROCESS') &&
    Boolean(v.brandProcessId);

  const shownViolations = tab === 'HARD' ? hardViolations : softViolations;

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-900">Conflict &amp; Validation Engine</h2>
        <div className="flex gap-1.5">
          <button
            onClick={() => setTab('HARD')}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
              tab === 'HARD' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700'
            }`}
          >
            HARD ({hardViolations.length})
          </button>
          <button
            onClick={() => setTab('SOFT')}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
              tab === 'SOFT' ? 'bg-amber-500 text-white' : 'bg-amber-50 text-amber-800'
            }`}
          >
            SOFT ({softViolations.length})
          </button>
          <button
            onClick={() => setTab('OVERRIDES')}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
              tab === 'OVERRIDES' ? 'bg-sky-600 text-white' : 'bg-sky-50 text-sky-800'
            }`}
          >
            Overrides ({activeOverrides.length})
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="text-xs p-2.5 rounded-lg bg-rose-100 text-rose-800 font-medium border border-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Backup Resolution Drawer */}
      {activeGap && (
        <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold text-sky-950">
              Ranked WORKING Backups for {activeGap.label}
            </div>
            <button
              onClick={() => {
                setActiveGap(null);
                onClearFocus();
              }}
              className="text-xs text-sky-700 hover:underline"
            >
              Close
            </button>
          </div>
          {loadingCandidates ? (
            <div className="text-xs text-slate-600">Scoring eligible WORKING employees...</div>
          ) : candidates.length === 0 ? (
            <div className="text-xs text-rose-700">
              No eligible WORKING employees available (weekly-off and leave employees are strictly excluded).
            </div>
          ) : (
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {candidates.slice(0, 6).map((c) => (
                <div
                  key={c.employeeId}
                  className="flex items-center justify-between gap-2 bg-white p-2 rounded border border-sky-100 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      {c.name}{' '}
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                        {c.role} · Score {c.score}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">{c.reasons.join(' · ')}</div>
                  </div>
                  <button
                    disabled={assigningId === c.employeeId}
                    onClick={() => handleAssignBackup(c.employeeId)}
                    className="shrink-0 px-2.5 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold hover:bg-slate-800 disabled:opacity-50"
                  >
                    {assigningId === c.employeeId ? 'Assigning...' : 'Assign Backup'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Active Backup Overrides Tab */}
      {tab === 'OVERRIDES' ? (
        activeOverrides.length === 0 ? (
          <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 p-3 rounded-lg">
            No manual or floater backup overrides assigned for {roster.year}-
            {String(roster.month).padStart(2, '0')}.
          </div>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {activeOverrides.map((ov) => {
              const key = `${ov.date}:${ov.brandProcessId}:${ov.employeeId}`;
              const emp = empMap.get(ov.employeeId);
              const bp = bpMap.get(ov.brandProcessId);
              return (
                <div
                  key={key}
                  className="p-2.5 rounded-lg border border-sky-200 bg-sky-50/60 text-xs flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold text-slate-900">
                      {ov.date} · {bp ? `${bp.brandName} (${bp.processCode})` : ov.brandProcessId}
                    </div>
                    <div className="text-slate-600 mt-0.5">
                      Backup:{' '}
                      <strong className="text-slate-900">{emp?.name ?? ov.employeeId}</strong>{' '}
                      {emp && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200">
                          {emp.role}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={removingKey === key}
                    onClick={() => handleRemoveBackup(ov)}
                    className="shrink-0 px-2.5 py-1 rounded bg-white border border-rose-300 text-rose-700 text-[11px] font-semibold hover:bg-rose-50 disabled:opacity-50"
                  >
                    {removingKey === key ? 'Removing...' : 'Remove'}
                  </button>
                </div>
              );
            })}
          </div>
        )
      ) : shownViolations.length === 0 ? (
        <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 p-3 rounded-lg font-medium">
          Zero {tab} conflicts detected for {roster.year}-{String(roster.month).padStart(2, '0')}.
        </div>
      ) : (
        <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
          {shownViolations.map((v) => (
            <div
              key={v.id}
              className={`p-2.5 rounded-lg border text-xs flex items-start justify-between gap-2 ${
                v.severity === 'HARD'
                  ? 'bg-rose-50/70 border-rose-200 text-rose-950'
                  : 'bg-amber-50/70 border-amber-200 text-amber-950'
              }`}
            >
              <div>
                <div className="font-bold text-[11px] flex items-center gap-1.5">
                  <span>{v.date}</span>
                  <span className="px-1.5 py-0.2 rounded bg-white/80 border text-[10px]">
                    {v.code}
                  </span>
                </div>
                <p className="mt-0.5 text-slate-700">{v.message}</p>
              </div>
              {isGapViolation(v) && (
                <button
                  onClick={() => loadCandidates(v.date, v.brandProcessId!)}
                  className="shrink-0 px-2.5 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold hover:bg-rose-700"
                >
                  Find Backup
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}