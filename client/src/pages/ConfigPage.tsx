import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { masterApi, type MasterOverview } from '../api/rosterApi';

type Tab = 'BRANDS' | 'EMPLOYEES' | 'HOLIDAYS';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const RULES = [
  { value: 'DAYS_365', label: '365 Days (Incl. Sun & PH)' },
  { value: 'NO_PUBLIC_HOLIDAYS', label: 'Daily (Public Holidays Off)' },
  { value: 'NO_SUNDAYS_OR_HOLIDAYS', label: 'Mon–Sat (Sun & PH Off)' },
] as const;

export function ConfigPage() {
  const [data, setData] = useState<MasterOverview | null>(null);
  const [tab, setTab] = useState<Tab>('BRANDS');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add Brand form state
  const [brandName, setBrandName] = useState('');
  const [selectedProcIds, setSelectedProcIds] = useState<string[]>([]);
  const [newBrandRule, setNewBrandRule] = useState<'DAYS_365' | 'NO_PUBLIC_HOLIDAYS' | 'NO_SUNDAYS_OR_HOLIDAYS'>('NO_SUNDAYS_OR_HOLIDAYS');
  const [newBrandMinStaff, setNewBrandMinStaff] = useState(1);

  // Add Employee form state
  const [empName, setEmpName] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empRole, setEmpRole] = useState<'AGENT' | 'POD_LEAD' | 'FLOATER'>('AGENT');
  const [empPodId, setEmpPodId] = useState('');
  const [empOff, setEmpOff] = useState(0);
  const [empMaxBrands, setEmpMaxBrands] = useState(1);

  // Add Holiday form state
  const [holDate, setHolDate] = useState('2026-12-31');
  const [holName, setHolName] = useState('');

  // Quick assignment picker keyed by brandProcessId
  const [assignPick, setAssignPick] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await masterApi.getOverview();
      setData(res);
      if (!empPodId && res.pods[0]) setEmpPodId(res.pods[0].id);
      if (selectedProcIds.length === 0 && res.processes[0]) {
        setSelectedProcIds([res.processes[0].id]);
      }
    } catch (e) {
      setMsg({ type: 'err', text: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, [empPodId, selectedProcIds.length]);

  useEffect(() => {
    load();
  }, [load]);

  const runAction = async (fn: () => Promise<unknown>, successText: string) => {
    setMsg(null);
    try {
      await fn();
      setMsg({ type: 'ok', text: successText });
      await load();
    } catch (e) {
      setMsg({ type: 'err', text: (e as Error).message });
    }
  };

  const handleCreateBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brandName.trim() || selectedProcIds.length === 0) return;
    await runAction(
      () =>
        masterApi.createBrand({
          name: brandName.trim(),
          processes: selectedProcIds.map((processId) => ({
            processId,
            calendarRule: newBrandRule,
            minStaffDefault: newBrandMinStaff,
          })),
        }),
      `Created brand "${brandName.trim()}".`
    );
    setBrandName('');
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empName.trim() || !empEmail.trim() || !empPodId || !data) return;
    await runAction(
      () =>
        masterApi.createEmployee({
          name: empName.trim(),
          email: empEmail.trim(),
          role: empRole,
          podId: empPodId,
          defaultWeeklyOff: empOff,
          preferredWeeklyOff: empOff,
          maxDailyBrands: empMaxBrands,
          skillProcessIds: data.processes.map((p) => p.id),
        }),
      `Added employee "${empName.trim()}".`
    );
    setEmpName('');
    setEmpEmail('');
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holDate || !holName.trim()) return;
    await runAction(
      () => masterApi.addHoliday({ date: holDate, name: holName.trim() }),
      `Saved public holiday "${holName.trim()}" (${holDate}).`
    );
    setHolName('');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-white border-b border-slate-200 px-6 py-3 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-extrabold">Entities, Working Rules &amp; Assignments</h1>
          <p className="text-xs text-slate-500">
            Changes update PostgreSQL immediately and re-validate live on the Roster Dashboard.
          </p>
        </div>
        <Link
          to="/"
          className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
        >
          ← Back to Roster Dashboard
        </Link>
      </header>

      <main className="max-w-6xl mx-auto p-6 space-y-5">
        {msg && (
          <div
            className={`px-4 py-2.5 rounded-lg text-xs font-semibold border ${
              msg.type === 'err'
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {msg.text}
          </div>
        )}

        <div className="flex gap-2 border-b border-slate-200 pb-2">
          {(['BRANDS', 'EMPLOYEES', 'HOLIDAYS'] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-4 py-1.5 rounded-lg text-xs font-bold ${
                tab === t
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t === 'BRANDS'
                ? `Brands & Rules (${data?.brands.length ?? 0})`
                : t === 'EMPLOYEES'
                ? `Employees (${data?.employees.length ?? 0})`
                : `Public Holidays (${data?.publicHolidays.length ?? 0})`}
            </button>
          ))}
        </div>

        {loading || !data ? (
          <div className="p-8 bg-white rounded-xl border border-slate-200 text-xs text-slate-500">
            Loading configuration tables...
          </div>
        ) : tab === 'BRANDS' ? (
          <div className="space-y-5">
            {/* Add Brand Form */}
            <form
              onSubmit={handleCreateBrand}
              className="bg-white p-4 rounded-xl border border-slate-200 space-y-3 text-xs"
            >
              <div className="font-bold text-slate-900">Add New Brand</div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Brand name (e.g. HerbCraft)"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  className="border border-slate-300 rounded-lg px-3 py-1.5"
                />
                <select
                  value={newBrandRule}
                  onChange={(e) => setNewBrandRule(e.target.value as typeof newBrandRule)}
                  className="border border-slate-300 rounded-lg px-2 py-1.5"
                >
                  {RULES.map((r) => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={newBrandMinStaff}
                  onChange={(e) => setNewBrandMinStaff(Number(e.target.value))}
                  className="border border-slate-300 rounded-lg px-3 py-1.5"
                  placeholder="Min staff"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 text-white font-semibold py-1.5 hover:bg-slate-800"
                >
                  + Create Brand
                </button>
              </div>
              <div className="flex flex-wrap gap-3 items-center">
                <span className="font-semibold text-slate-600">Processes:</span>
                {data.processes.map((p) => {
                  const checked = selectedProcIds.includes(p.id);
                  return (
                    <label key={p.id} className="flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedProcIds((prev) =>
                            checked ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                          )
                        }
                      />
                      <span>{p.code} ({p.name})</span>
                    </label>
                  );
                })}
              </div>
            </form>

            {/* Brand List with Live Rule & Assignment Editing */}
            <div className="space-y-3">
              {data.brands.map((brand) => (
                <div key={brand.id} className="bg-white p-4 rounded-xl border border-slate-200 space-y-2.5">
                  <div className="font-bold text-sm text-slate-900">{brand.name}</div>
                  <div className="divide-y divide-slate-100">
                    {brand.brandProcesses.map((bp) => (
                      <div
                        key={bp.id}
                        className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-bold">
                            {bp.process.code}
                          </span>
                          <select
                            value={bp.calendarRule}
                            onChange={(e) =>
                              runAction(
                                () =>
                                  masterApi.updateBrandProcess(bp.id, {
                                    calendarRule: e.target.value as typeof bp.calendarRule,
                                  }),
                                `Updated ${brand.name} (${bp.process.code}) calendar rule.`
                              )
                            }
                            className="border border-slate-300 rounded px-2 py-1"
                          >
                            {RULES.map((r) => (
                              <option key={r.value} value={r.value}>{r.label}</option>
                            ))}
                          </select>
                          <label className="flex items-center gap-1 text-slate-600">
                            Min Staff:
                            <input
                              type="number"
                              min={1}
                              max={10}
                              defaultValue={bp.minStaffDefault}
                              onBlur={(e) => {
                                const val = Number(e.target.value);
                                if (val >= 1 && val !== bp.minStaffDefault) {
                                  runAction(
                                    () => masterApi.updateBrandProcess(bp.id, { minStaffDefault: val }),
                                    `Updated ${brand.name} (${bp.process.code}) min staff to ${val}.`
                                  );
                                }
                              }}
                              className="w-14 border border-slate-300 rounded px-1.5 py-0.5 text-slate-900"
                            />
                          </label>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {bp.assignments.map((a) => (
                            <span
                              key={a.id}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200"
                            >
                              {a.employee.name}
                              <button
                                type="button"
                                title="Remove assignment"
                                onClick={() =>
                                  runAction(
                                    () => masterApi.removeAssignment(a.id),
                                    `Removed ${a.employee.name} from ${brand.name} (${bp.process.code}).`
                                  )
                                }
                                className="text-rose-600 font-bold hover:text-rose-800 ml-0.5"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                          <select
                            value={assignPick[bp.id] ?? ''}
                            onChange={(e) =>
                              setAssignPick((prev) => ({ ...prev, [bp.id]: e.target.value }))
                            }
                            className="border border-slate-300 rounded px-1.5 py-0.5"
                          >
                            <option value="">+ Assign employee...</option>
                            {data.employees.map((emp) => (
                              <option key={emp.id} value={emp.id}>
                                {emp.name} ({emp.role})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={!assignPick[bp.id]}
                            onClick={() => {
                              const employeeId = assignPick[bp.id];
                              if (!employeeId) return;
                              runAction(
                                () => masterApi.addAssignment({ employeeId, brandProcessId: bp.id }),
                                `Assigned employee to ${brand.name} (${bp.process.code}).`
                              );
                            }}
                            className="px-2 py-0.5 rounded bg-emerald-600 text-white font-semibold disabled:opacity-40"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : tab === 'EMPLOYEES' ? (
          <div className="space-y-5">
            <form
              onSubmit={handleCreateEmployee}
              className="bg-white p-4 rounded-xl border border-slate-200 grid grid-cols-1 md:grid-cols-6 gap-2.5 text-xs"
            >
              <input
                required
                placeholder="Full Name"
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5"
              />
              <input
                required
                type="email"
                placeholder="Email"
                value={empEmail}
                onChange={(e) => setEmpEmail(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5"
              />
              <select
                value={empPodId}
                onChange={(e) => setEmpPodId(e.target.value)}
                className="border border-slate-300 rounded-lg px-2 py-1.5"
              >
                {data.pods.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <select
                value={empRole}
                onChange={(e) => setEmpRole(e.target.value as typeof empRole)}
                className="border border-slate-300 rounded-lg px-2 py-1.5"
              >
                <option value="AGENT">AGENT</option>
                <option value="FLOATER">FLOATER</option>
                <option value="POD_LEAD">POD_LEAD</option>
              </select>
              <div className="flex gap-1.5">
                <select
                  value={empOff}
                  onChange={(e) => setEmpOff(Number(e.target.value))}
                  className="border border-slate-300 rounded-lg px-1.5 py-1.5 w-1/2"
                  title="Default Weekly Off"
                >
                  {DAYS.map((d, idx) => (
                    <option key={d} value={idx}>Off: {d}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={empMaxBrands}
                  onChange={(e) => setEmpMaxBrands(Number(e.target.value))}
                  className="border border-slate-300 rounded-lg px-2 py-1.5 w-1/2"
                  title="Max Daily Brands"
                />
              </div>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 text-white font-semibold py-1.5 hover:bg-slate-800"
              >
                + Add Employee
              </button>
            </form>

            <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-left">
                  <tr>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Pod</th>
                    <th className="px-3 py-2">Role</th>
                    <th className="px-3 py-2">Default Off</th>
                    <th className="px-3 py-2">Preferred Off</th>
                    <th className="px-3 py-2">Max Brands/Day</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.employees.map((e) => (
                    <tr key={e.id}>
                      <td className="px-3 py-2 font-semibold">{e.name}</td>
                      <td className="px-3 py-2 text-slate-600">{e.pod.name}</td>
                      <td className="px-3 py-2">
                        <select
                          value={e.role}
                          onChange={(ev) =>
                            runAction(
                              () =>
                                masterApi.updateEmployee(e.id, {
                                  role: ev.target.value as typeof e.role,
                                }),
                              `Updated role for ${e.name}.`
                            )
                          }
                          className="border border-slate-300 rounded px-1.5 py-0.5"
                        >
                          <option value="AGENT">AGENT</option>
                          <option value="FLOATER">FLOATER</option>
                          <option value="POD_LEAD">POD_LEAD</option>
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={e.defaultWeeklyOff}
                          onChange={(ev) =>
                            runAction(
                              () =>
                                masterApi.updateEmployee(e.id, {
                                  defaultWeeklyOff: Number(ev.target.value),
                                }),
                              `Updated default weekly off for ${e.name}.`
                            )
                          }
                          className="border border-slate-300 rounded px-1.5 py-0.5"
                        >
                          {DAYS.map((d, i) => (
                            <option key={d} value={i}>{d}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={e.preferredWeeklyOff === null ? '' : String(e.preferredWeeklyOff)}
                          onChange={(ev) =>
                            runAction(
                              () =>
                                masterApi.updateEmployee(e.id, {
                                  preferredWeeklyOff: ev.target.value === '' ? null : Number(ev.target.value),
                                }),
                              `Updated preferred weekly off for ${e.name}.`
                            )
                          }
                          className="border border-slate-300 rounded px-1.5 py-0.5"
                        >
                          <option value="">None</option>
                          {DAYS.map((d, i) => (
                            <option key={d} value={i}>{d}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          min={1}
                          max={5}
                          defaultValue={e.maxDailyBrands}
                          onBlur={(ev) => {
                            const val = Number(ev.target.value);
                            if (val >= 1 && val !== e.maxDailyBrands) {
                              runAction(
                                () => masterApi.updateEmployee(e.id, { maxDailyBrands: val }),
                                `Updated daily brand limit for ${e.name} to ${val}.`
                              );
                            }
                          }}
                          className="w-14 border border-slate-300 rounded px-1.5 py-0.5"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <form
              onSubmit={handleAddHoliday}
              className="bg-white p-4 rounded-xl border border-slate-200 flex flex-wrap gap-3 text-xs"
            >
              <input
                type="date"
                required
                value={holDate}
                onChange={(e) => setHolDate(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5"
              />
              <input
                type="text"
                required
                placeholder="Holiday name (e.g. Republic Day)"
                value={holName}
                onChange={(e) => setHolName(e.target.value)}
                className="border border-slate-300 rounded-lg px-3 py-1.5 flex-1 min-w-[200px]"
              />
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-slate-900 text-white font-semibold"
              >
                + Save Holiday
              </button>
            </form>

            <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100 text-xs">
              {data.publicHolidays.map((h) => (
                <div key={h.id} className="px-4 py-2.5 flex items-center justify-between">
                  <div>
                    <span className="font-bold text-slate-900 mr-3">{h.date}</span>
                    <span className="text-slate-700">{h.name}</span>
                  </div>
                  <button
                    onClick={() =>
                      runAction(() => masterApi.deleteHoliday(h.id), `Deleted holiday ${h.name}.`)
                    }
                    className="text-rose-600 font-semibold hover:underline"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}