import { useMemo, useState } from 'react';
import type { DailyCoverageCell, DayStatus, EngineEmployee } from '../../../shared/types';
import type { HydratedRoster } from '../api/rosterApi';

export type RosterViewMode = 'COMPANY' | 'POD' | 'BRAND' | 'PROCESS' | 'EMPLOYEE';

interface Props {
  roster: HydratedRoster;
  viewMode: RosterViewMode;
  onUpdateDayStatus: (employeeId: string, date: string, status: DayStatus) => Promise<void>;
  onSelectGap: (date: string, brandProcessId: string) => void;
}

const STATUS_STYLE: Record<DayStatus, { short: string; cls: string }> = {
  WORKING: { short: 'W', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100' },
  WEEKLY_OFF: { short: 'WO', cls: 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200' },
  PUBLIC_HOLIDAY: { short: 'PH', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100' },
  PLANNED_LEAVE: { short: 'PL', cls: 'bg-amber-100 text-amber-800 border-amber-300 hover:bg-amber-200' },
  COMP_OFF: { short: 'CO', cls: 'bg-purple-100 text-purple-800 border-purple-300 hover:bg-purple-200' },
};

const ALL_STATUSES: DayStatus[] = [
  'WORKING',
  'WEEKLY_OFF',
  'PLANNED_LEAVE',
  'COMP_OFF',
  'PUBLIC_HOLIDAY',
];

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const getDow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

export function RosterGrid({ roster, viewMode, onUpdateDayStatus, onSelectGap }: Props) {
  const [selectedPodId, setSelectedPodId] = useState<string>(roster.pods[0]?.id ?? '');
  const [selectedProcessCode, setSelectedProcessCode] = useState<string>('ALL');
  const [selectedEmpId, setSelectedEmpId] = useState<string>(roster.employees[0]?.id ?? '');
  const [editingCell, setEditingCell] = useState<{ empId: string; date: string } | null>(null);
  const [savingCell, setSavingCell] = useState(false);

  const empMap = useMemo(
    () => new Map(roster.employees.map((e) => [e.id, e])),
    [roster.employees]
  );
  const podMap = useMemo(
    () => new Map(roster.pods.map((p) => [p.id, p])),
    [roster.pods]
  );
  const holidayMap = useMemo(
    () => new Map(roster.publicHolidays.map((h) => [h.date, h.name])),
    [roster.publicHolidays]
  );
  const dayEntryMap = useMemo(
    () => new Map(roster.dayEntries.map((d) => [`${d.employeeId}:${d.date}`, d])),
    [roster.dayEntries]
  );
  const coverageMap = useMemo(() => {
    const m = new Map<string, DailyCoverageCell>();
    for (const c of roster.validation?.coverageMatrix ?? []) {
      m.set(`${c.brandProcessId}:${c.date}`, c);
    }
    return m;
  }, [roster.validation]);

  const backupOverrideSet = useMemo(() => {
    const s = new Set<string>();
    for (const ov of roster.overrides) {
      if (ov.type === 'BACKUP_ASSIGNED') s.add(`${ov.brandProcessId}:${ov.date}`);
    }
    return s;
  }, [roster.overrides]);

  const processCodes = useMemo(
    () => Array.from(new Set(roster.brandProcesses.map((bp) => bp.processCode))).sort(),
    [roster.brandProcesses]
  );

  const handleStatusChange = async (empId: string, date: string, status: DayStatus) => {
    setSavingCell(true);
    try {
      await onUpdateDayStatus(empId, date, status);
    } finally {
      setSavingCell(false);
      setEditingCell(null);
    }
  };

  // --- EMPLOYEE-WISE DETAIL VIEW ---
  if (viewMode === 'EMPLOYEE') {
    const emp = empMap.get(selectedEmpId) ?? roster.employees[0];
    if (!emp) return null;

    const assignedBps = roster.assignments
      .filter((a) => a.employeeId === emp.id)
      .map((a) => roster.brandProcesses.find((bp) => bp.id === a.brandProcessId))
      .filter(Boolean);

    const empEntries = roster.dates.map((date) => ({
      date,
      entry: dayEntryMap.get(`${emp.id}:${date}`),
    }));

    const counts = empEntries.reduce(
      (acc, { entry }) => {
        if (entry) acc[entry.status] = (acc[entry.status] ?? 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200">
          <div className="flex items-center gap-3">
            <label className="text-sm font-medium text-slate-600">Employee:</label>
            <select
              value={emp.id}
              onChange={(e) => setSelectedEmpId(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm font-medium"
            >
              {roster.employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name} ({e.role}) — {podMap.get(e.podId)?.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
              Working: {counts.WORKING ?? 0}d
            </span>
            <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-semibold">
              Weekly Off: {counts.WEEKLY_OFF ?? 0}d
            </span>
            <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 font-semibold">
              Leave/Comp: {(counts.PLANNED_LEAVE ?? 0) + (counts.COMP_OFF ?? 0)}d
            </span>
            <span className="px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 font-semibold">
              Holidays: {counts.PUBLIC_HOLIDAY ?? 0}d
            </span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
            Assigned Brands & Processes (Max Daily Brands: {emp.maxDailyBrands})
          </div>
          {assignedBps.length === 0 ? (
            <p className="text-sm text-slate-500">
              No fixed primary brand assignments ({emp.role === 'FLOATER' ? 'Available as Pod Backup Floater' : 'Pod Lead'}).
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {assignedBps.map((bp) => (
                <span
                  key={bp!.id}
                  className="text-xs px-2.5 py-1 rounded-md bg-slate-100 text-slate-800 border border-slate-200"
                >
                  <strong>{bp!.brandName}</strong> · {bp!.processCode} ({bp!.calendarRule})
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
          {empEntries.map(({ date, entry }) => {
            const st = entry?.status ?? 'WORKING';
            const dow = getDow(date);
            const holiday = holidayMap.get(date);
            return (
              <div
                key={date}
                className={`p-2.5 rounded-lg border text-xs ${STATUS_STYLE[st].cls}`}
              >
                <div className="flex justify-between font-semibold mb-1">
                  <span>{date.slice(8)} {WEEKDAYS[dow]}</span>
                  {entry?.isManualOverride && <span title="Manual Edit">✎</span>}
                </div>
                {holiday && <div className="text-[10px] truncate opacity-80 mb-1">{holiday}</div>}
                <select
                  value={st}
                  disabled={savingCell}
                  onChange={(e) => handleStatusChange(emp.id, date, e.target.value as DayStatus)}
                  className="w-full bg-white/80 border border-slate-300 rounded px-1 py-0.5 text-[11px] text-slate-800"
                >
                  {ALL_STATUSES.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // --- BRAND-WISE & PROCESS-WISE COVERAGE MATRIX ---
  if (viewMode === 'BRAND' || viewMode === 'PROCESS') {
    const filteredBps =
      viewMode === 'PROCESS' && selectedProcessCode !== 'ALL'
        ? roster.brandProcesses.filter((bp) => bp.processCode === selectedProcessCode)
        : roster.brandProcesses;

    const sortedBps =
      viewMode === 'PROCESS'
        ? [...filteredBps].sort((a, b) => a.processCode.localeCompare(b.processCode) || a.brandName.localeCompare(b.brandName))
        : filteredBps;

    return (
      <div className="space-y-3">
        {viewMode === 'PROCESS' && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-600">Filter Process:</span>
            {['ALL', ...processCodes].map((code) => (
              <button
                key={code}
                onClick={() => setSelectedProcessCode(code)}
                className={`px-3 py-1 rounded-full text-xs font-medium border ${
                  selectedProcessCode === code
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {code}
              </button>
            ))}
          </div>
        )}

        <div className="overflow-x-auto bg-white rounded-xl border border-slate-200 shadow-xs">
          <table className="min-w-full border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="sticky left-0 z-10 bg-slate-50 text-left px-3 py-2 min-w-[230px] border-r border-slate-200 font-semibold text-slate-700">
                  {viewMode === 'BRAND' ? 'Brand / Process (Rule)' : 'Process / Brand (Rule)'}
                </th>
                {roster.dates.map((d) => {
                  const isSun = getDow(d) === 0;
                  const isHol = holidayMap.has(d);
                  return (
                    <th
                      key={d}
                      title={holidayMap.get(d)}
                      className={`px-1 py-1.5 text-center min-w-[36px] font-medium ${
                        isHol ? 'bg-indigo-100 text-indigo-800' : isSun ? 'bg-slate-100 text-slate-600' : 'text-slate-600'
                      }`}
                    >
                      <div>{d.slice(8)}</div>
                      <div className="text-[10px] opacity-70">{WEEKDAYS[getDow(d)]}</div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {sortedBps.map((bp) => {
                const ruleTag =
                  bp.calendarRule === 'DAYS_365'
                    ? '365d'
                    : bp.calendarRule === 'NO_PUBLIC_HOLIDAYS'
                    ? 'No-PH'
                    : 'No-Sun/PH';
                return (
                  <tr key={bp.id} className="border-b border-slate-100 hover:bg-slate-50/60">
                    <td className="sticky left-0 z-10 bg-white px-3 py-1.5 border-r border-slate-200">
                      <div className="font-semibold text-slate-800 truncate max-w-[215px]">
                        {viewMode === 'BRAND' ? `${bp.brandName} · ${bp.processCode}` : `${bp.processCode} · ${bp.brandName}`}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {ruleTag} · Min {bp.minStaffDefault}
                      </div>
                    </td>
                    {roster.dates.map((d) => {
                      const cell = coverageMap.get(`${bp.id}:${d}`);
                      if (!cell || cell.status === 'NOT_OPERATING') {
                        return (
                          <td key={d} className="text-center p-0.5 text-slate-300 bg-slate-50/50">
                            —
                          </td>
                        );
                      }

                      const names = cell.assignedEmployeeIds
                        .map((id) => empMap.get(id)?.name ?? id)
                        .join(', ');
                      const hasBackup = backupOverrideSet.has(`${bp.id}:${d}`);
                      const isGap = cell.status === 'UNCOVERED' || cell.status === 'UNDERSTAFFED';

                      const cellCls =
                        cell.status === 'UNCOVERED'
                          ? 'bg-rose-600 text-white font-bold cursor-pointer hover:bg-rose-700'
                          : cell.status === 'UNDERSTAFFED'
                          ? 'bg-amber-400 text-slate-900 font-bold cursor-pointer hover:bg-amber-500'
                          : hasBackup
                          ? 'bg-sky-100 text-sky-900 font-semibold border border-sky-300'
                          : 'bg-emerald-50 text-emerald-700';

                      return (
                        <td key={d} className="p-0.5 text-center">
                          <button
                            type="button"
                            onClick={() => isGap && onSelectGap(d, bp.id)}
                            title={`${bp.brandName} (${bp.processCode}) on ${d}\nStaff: ${names || 'NONE'}\nRequired: ${cell.requiredStaff}${isGap ? '\nClick to assign backup' : ''}`}
                            className={`w-full py-1 rounded text-[10px] ${cellCls}`}
                          >
                            {cell.assignedEmployeeIds.length}/{cell.requiredStaff}
                            {hasBackup ? '*' : ''}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // --- COMPANY-WIDE & POD-WISE EMPLOYEE MATRIX ---
  const visibleEmployees: EngineEmployee[] =
    viewMode === 'POD'
      ? roster.employees.filter((e) => e.podId === selectedPodId)
      : roster.employees;

  const activePod = podMap.get(selectedPodId);
  const podLeadName = activePod?.leadId ? empMap.get(activePod.leadId)?.name : 'Unassigned';

  return (
    <div className="space-y-3">
      {viewMode === 'POD' && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200">
          <div className="flex flex-wrap gap-2">
            {roster.pods.map((p) => (
              <button
                key={p.id}
                onClick={() => setSelectedPodId(p.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  selectedPodId === p.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>
          <div className="text-xs text-slate-600">
            Pod Lead: <strong className="text-slate-900">{podLeadName}</strong> · Members: <strong>{visibleEmployees.length}</strong>
          </div>
        </div>
      )}

      <div className="overflow-x-auto bg-white rounded-xl border border-slate-200 shadow-xs">
        <table className="min-w-full border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className="sticky left-0 z-10 bg-slate-50 text-left px-3 py-2 min-w-[210px] border-r border-slate-200 font-semibold text-slate-700">
                Employee ({visibleEmployees.length}) — Click cell to edit
              </th>
              {roster.dates.map((d) => {
                const isSun = getDow(d) === 0;
                const isHol = holidayMap.has(d);
                return (
                  <th
                    key={d}
                    title={holidayMap.get(d)}
                    className={`px-1 py-1.5 text-center min-w-[34px] font-medium ${
                      isHol ? 'bg-indigo-100 text-indigo-800' : isSun ? 'bg-slate-100 text-slate-600' : 'text-slate-600'
                    }`}
                  >
                    <div>{d.slice(8)}</div>
                    <div className="text-[10px] opacity-70">{WEEKDAYS[getDow(d)]}</div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibleEmployees.map((emp) => (
              <tr key={emp.id} className="border-b border-slate-100 hover:bg-slate-50/50">
                <td className="sticky left-0 z-10 bg-white px-3 py-1.5 border-r border-slate-200">
                  <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <span className="truncate max-w-[145px]">{emp.name}</span>
                    {emp.role !== 'AGENT' && (
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${
                          emp.role === 'FLOATER'
                            ? 'bg-sky-100 text-sky-800'
                            : 'bg-violet-100 text-violet-800'
                        }`}
                      >
                        {emp.role === 'FLOATER' ? 'FLT' : 'LEAD'}
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate max-w-[195px]">
                    {podMap.get(emp.podId)?.name}
                  </div>
                </td>
                {roster.dates.map((d) => {
                  const entry = dayEntryMap.get(`${emp.id}:${d}`);
                  const st = entry?.status ?? 'WORKING';
                  const isEditing = editingCell?.empId === emp.id && editingCell?.date === d;

                  return (
                    <td key={d} className="p-0.5 text-center relative">
                      {isEditing ? (
                        <select
                          autoFocus
                          value={st}
                          disabled={savingCell}
                          onBlur={() => setEditingCell(null)}
                          onChange={(e) =>
                            handleStatusChange(emp.id, d, e.target.value as DayStatus)
                          }
                          className="w-14 text-[10px] border border-slate-900 rounded bg-white py-0.5"
                        >
                          {ALL_STATUSES.map((opt) => (
                            <option key={opt} value={opt}>
                              {STATUS_STYLE[opt].short} ({opt})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setEditingCell({ empId: emp.id, date: d })}
                          title={`${emp.name} on ${d}: ${st}${entry?.isManualOverride ? ' (Manual Edit)' : ''}`}
                          className={`w-full py-1 rounded border text-[10px] font-semibold ${STATUS_STYLE[st].cls}`}
                        >
                          {STATUS_STYLE[st].short}
                          {entry?.isManualOverride ? '•' : ''}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}