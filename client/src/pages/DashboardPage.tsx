// client/src/pages/DashboardPage.tsx
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { DayStatus } from '../../../shared/types';
import { type HydratedRoster, rosterApi } from '../api/rosterApi';
import { ChangeSimulator } from '../components/ChangeSimulator';
import { ConflictPanel } from '../components/ConflictPanel';
import { RosterGrid, type RosterViewMode } from '../components/RosterGrid';

const VIEWS: { id: RosterViewMode; label: string }[] = [
  { id: 'BRAND', label: 'Brand View (Coverage)' },
  { id: 'COMPANY', label: 'Company-Wide' },
  { id: 'POD', label: 'Pod-Wise' },
  { id: 'PROCESS', label: 'Process-Wise' },
  { id: 'EMPLOYEE', label: 'Employee-Wise' },
];

export function DashboardPage() {
  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(12);
  const [roster, setRoster] = useState<HydratedRoster | null>(null);
  const [viewMode, setViewMode] = useState<RosterViewMode>('BRAND');
  const [autoFloaters, setAutoFloaters] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'error' | 'ok'; text: string } | null>(null);
  const [focusedGap, setFocusedGap] = useState<{ date: string; brandProcessId: string } | null>(null);
  const [showLeaveModal, setShowLeaveModal] = useState(false);

  const fetchRoster = useCallback(async (y: number, m: number) => {
    setLoading(true);
    setBanner(null);
    try {
      const data = await rosterApi.getRoster(y, m);
      setRoster(data);
    } catch (e) {
      setBanner({ type: 'error', text: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRoster(year, month);
  }, [year, month, fetchRoster]);

  const handleGenerate = async () => {
    setBusyAction('generate');
    setBanner(null);
    try {
      const data = await rosterApi.generateRoster(year, month, autoFloaters);
      setRoster(data);
      setBanner({
        type: 'ok',
        text: `Generated ${year}-${String(month).padStart(2, '0')} roster (${data.validation?.hardViolationCount ?? 0} hard, ${data.validation?.softViolationCount ?? 0} soft conflicts).`,
      });
    } catch (e) {
      setBanner({ type: 'error', text: (e as Error).message });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePublish = async () => {
    setBusyAction('publish');
    setBanner(null);
    try {
      const data = await rosterApi.publishRoster(year, month);
      setRoster(data);
      setBanner({ type: 'ok', text: 'Roster published with zero unresolved HARD conflicts.' });
    } catch (e) {
      setBanner({ type: 'error', text: (e as Error).message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateDayStatus = async (employeeId: string, date: string, status: DayStatus) => {
    setBanner(null);
    try {
      const updated = await rosterApi.updateDayStatus(year, month, { employeeId, date, status });
      setRoster(updated);
    } catch (e) {
      setBanner({ type: 'error', text: (e as Error).message });
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-white border-b border-slate-200 px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-extrabold tracking-tight text-slate-900">
            Smart Roster Engine
          </h1>
          <p className="text-xs text-slate-500">
            Multi-Brand D2C Coverage Planner &amp; Constraint Validator
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <select
            value={`${year}-${month}`}
            onChange={(e) => {
              const [y, m] = e.target.value.split('-').map(Number);
              setYear(y);
              setMonth(m);
            }}
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-semibold bg-white"
          >
            <option value="2026-12">December 2026</option>
            <option value="2027-1">January 2027</option>
            <option value="2027-2">February 2027</option>
          </select>

          <label className="flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-100 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={autoFloaters}
              onChange={(e) => setAutoFloaters(e.target.checked)}
            />
            <span className="font-medium">Auto-Assign Floaters</span>
          </label>

          <button
            onClick={handleGenerate}
            disabled={busyAction !== null}
            className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 disabled:opacity-50"
          >
            {busyAction === 'generate' ? 'Generating...' : 'Generate Roster'}
          </button>

          {roster?.status !== 'UNCREATED' && (
            <>
              <button
                onClick={() => setShowLeaveModal(true)}
                className="px-3 py-1.5 rounded-lg bg-amber-500 text-white font-semibold hover:bg-amber-600"
              >
                + Mid-Month Leave
              </button>
              <button
                onClick={handlePublish}
                disabled={busyAction !== null}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50"
              >
                Publish
              </button>
            </>
          )}

          <Link
            to="/config"
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold hover:bg-slate-100"
          >
            Manage Entities &amp; Rules
          </Link>
        </div>
      </header>

      <main className="max-w-[1600px] mx-auto p-6 space-y-5">
        {banner && (
          <div
            className={`px-4 py-2.5 rounded-lg text-xs font-semibold border ${
              banner.type === 'error'
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {banner.text}
          </div>
        )}

        {loading ? (
          <div className="p-12 text-center text-sm text-slate-500 bg-white rounded-xl border border-slate-200">
            Loading roster state from PostgreSQL...
          </div>
        ) : !roster || roster.status === 'UNCREATED' ? (
          <div className="p-12 text-center bg-white rounded-xl border border-slate-200 space-y-3">
            <h2 className="text-base font-bold text-slate-800">
              No roster generated for {year}-{String(month).padStart(2, '0')} yet
            </h2>
            <p className="text-xs text-slate-500">
              Click <strong>Generate Roster</strong> above to compute schedules across {roster?.employees.length ?? 0} employees and {roster?.brandProcesses.length ?? 0} brand-processes.
            </p>
          </div>
        ) : (
          <>
            {/* KPI Summary Strip */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="bg-white p-3.5 rounded-xl border border-slate-200">
                <div className="text-[11px] text-slate-500 font-medium">Roster Status</div>
                <div className="text-lg font-extrabold text-slate-900">{roster.status}</div>
              </div>
              <div className="bg-white p-3.5 rounded-xl border border-slate-200">
                <div className="text-[11px] text-slate-500 font-medium">Team / Demand Units</div>
                <div className="text-lg font-extrabold text-slate-900">
                  {roster.employees.length} / {roster.brandProcesses.length}
                </div>
              </div>
              <div className="bg-white p-3.5 rounded-xl border border-slate-200">
                <div className="text-[11px] text-slate-500 font-medium">HARD Conflicts</div>
                <div
                  className={`text-lg font-extrabold ${
                    (roster.validation?.hardViolationCount ?? 0) > 0
                      ? 'text-rose-600'
                      : 'text-emerald-600'
                  }`}
                >
                  {roster.validation?.hardViolationCount ?? 0}
                </div>
              </div>
              <div className="bg-white p-3.5 rounded-xl border border-slate-200">
                <div className="text-[11px] text-slate-500 font-medium">SOFT Warnings</div>
                <div className="text-lg font-extrabold text-amber-600">
                  {roster.validation?.softViolationCount ?? 0}
                </div>
              </div>
              <div className="bg-white p-3.5 rounded-xl border border-slate-200">
                <div className="text-[11px] text-slate-500 font-medium">Backup Overrides</div>
                <div className="text-lg font-extrabold text-sky-600">
                  {roster.overrides.length}
                </div>
              </div>
            </div>

            {/* 5-View Switcher */}
            <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
              {VIEWS.map((v) => (
                <button
                  key={v.id}
                  onClick={() => setViewMode(v.id)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                    viewMode === v.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>

            <RosterGrid
              roster={roster}
              viewMode={viewMode}
              onUpdateDayStatus={handleUpdateDayStatus}
              onSelectGap={(date, brandProcessId) => setFocusedGap({ date, brandProcessId })}
            />

            <ConflictPanel
              roster={roster}
              focusedGap={focusedGap}
              onClearFocus={() => setFocusedGap(null)}
              onRosterUpdated={setRoster}
            />
          </>
        )}
      </main>

      {showLeaveModal && roster && (
        <ChangeSimulator
          roster={roster}
          onClose={() => setShowLeaveModal(false)}
          onRosterUpdated={setRoster}
        />
      )}
    </div>
  );
}