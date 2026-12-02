import { describe, expect, it } from 'vitest';
import type { EngineBrandProcess, EngineEmployee } from '../../../shared/types';
import { rankBackupCandidates } from './backups';
import { generateMonthlyRoster } from './generator';
import { validateRoster } from './validator';

const makeEmp = (overrides: Partial<EngineEmployee>): EngineEmployee => ({
  id: 'e1',
  name: 'Agent One',
  role: 'AGENT',
  podId: 'pod1',
  defaultWeeklyOff: 0,
  preferredWeeklyOff: 0,
  maxDailyBrands: 1,
  skillProcessIds: ['p-cs', 'p-acc', 'p-ndr'],
  ...overrides,
});

const makeBp = (overrides: Partial<EngineBrandProcess>): EngineBrandProcess => ({
  id: 'bp1',
  brandId: 'b1',
  brandName: 'VedaSkin',
  processId: 'p-cs',
  processCode: 'CS',
  calendarRule: 'DAYS_365',
  shiftSlot: 'GENERAL',
  minStaffDefault: 1,
  ...overrides,
});

describe('Smart Roster Engine — Core Invariants', () => {
  it('1. Allows valid multi-hatting (1 agent handling CS + ACC + NDR on the SAME brand)', () => {
    const emp = makeEmp({ id: 'e1', maxDailyBrands: 1 });
    const bps = [
      makeBp({ id: 'bp-cs', processId: 'p-cs', processCode: 'CS', calendarRule: 'NO_SUNDAYS_OR_HOLIDAYS' }),
      makeBp({ id: 'bp-acc', processId: 'p-acc', processCode: 'ACC', calendarRule: 'NO_SUNDAYS_OR_HOLIDAYS' }),
      makeBp({ id: 'bp-ndr', processId: 'p-ndr', processCode: 'NDR', calendarRule: 'NO_SUNDAYS_OR_HOLIDAYS' }),
    ];

    const res = generateMonthlyRoster({
      year: 2026,
      month: 12,
      employees: [emp],
      brandProcesses: bps,
      assignments: bps.map((bp) => ({ employeeId: 'e1', brandProcessId: bp.id, isPrimary: true })),
      leaves: [],
      publicHolidays: new Set(['2026-12-25']),
    });

    expect(res.validation.hardViolationCount).toBe(0);
    expect(res.validation.violations.some((v) => v.code === 'BRAND_CAPACITY_EXCEEDED')).toBe(false);
  });

  it('2. Flags CRITICAL_COVERAGE_GAP on a 365-day single-resource brand when agent takes weekly off', () => {
    const emp = makeEmp({ id: 'e1', defaultWeeklyOff: 0, preferredWeeklyOff: 0 });
    const bp = makeBp({ id: 'bp-cs', calendarRule: 'DAYS_365' });

    const res = generateMonthlyRoster({
      year: 2026,
      month: 12,
      employees: [emp],
      brandProcesses: [bp],
      assignments: [{ employeeId: 'e1', brandProcessId: 'bp-cs', isPrimary: true }],
      leaves: [],
      publicHolidays: new Set(['2026-12-25']),
      autoAssignFloaters: false,
    });

    const gaps = res.validation.violations.filter((v) => v.code === 'CRITICAL_COVERAGE_GAP');
    expect(gaps.length).toBeGreaterThanOrEqual(4); // All 4 Sundays in Dec 2026
  });

  it('3. Staggers weekly offs for a 3-agent process (minStaff=2) to achieve zero gaps, then catches leave collision', () => {
    const emps = [
      makeEmp({ id: 'e1', name: 'A1', preferredWeeklyOff: 0 }),
      makeEmp({ id: 'e2', name: 'A2', preferredWeeklyOff: 0 }),
      makeEmp({ id: 'e3', name: 'A3', preferredWeeklyOff: 0 }),
    ];
    const bp = makeBp({ id: 'bp-cs', calendarRule: 'DAYS_365', minStaffDefault: 2 });

    const clean = generateMonthlyRoster({
      year: 2026,
      month: 12,
      employees: emps,
      brandProcesses: [bp],
      assignments: emps.map((e) => ({ employeeId: e.id, brandProcessId: bp.id, isPrimary: true })),
      leaves: [],
      publicHolidays: new Set(),
    });
    expect(clean.validation.hardViolationCount).toBe(0);

    // Find a date where e2 is WEEKLY_OFF and put e1 on PLANNED_LEAVE -> only e3 works (1/2)
    const e2OffDay = clean.dayEntries.find((d) => d.employeeId === 'e2' && d.status === 'WEEKLY_OFF')!.date;
    const mutatedEntries = clean.dayEntries.map((d) =>
      d.employeeId === 'e1' && d.date === e2OffDay ? { ...d, status: 'PLANNED_LEAVE' as const } : d
    );

    const postLeave = validateRoster({
      dates: clean.dates,
      employees: emps,
      brandProcesses: [bp],
      assignments: emps.map((e) => ({ employeeId: e.id, brandProcessId: bp.id, isPrimary: true })),
      leaves: [{ employeeId: 'e1', startDate: e2OffDay, endDate: e2OffDay, type: 'PLANNED_LEAVE' }],
      publicHolidays: new Set(),
      dayEntries: mutatedEntries,
      overrides: [],
    });

    expect(postLeave.violations.some((v) => v.code === 'UNDERSTAFFED_PROCESS' && v.date === e2OffDay)).toBe(true);
  });

  it('4. Rejects WEEKLY_OFF employees from backup ranking and flags forced non-working overrides', () => {
    const owner = makeEmp({ id: 'e1', name: 'Owner' });
    const offFloater = makeEmp({ id: 'f1', name: 'Off Floater', role: 'FLOATER', maxDailyBrands: 2 });
    const workingFloater = makeEmp({ id: 'f2', name: 'Working Floater', role: 'FLOATER', maxDailyBrands: 2 });
    const bp = makeBp({ id: 'bp1' });

    const dayEntries = [
      { employeeId: 'e1', date: '2026-12-06', status: 'WEEKLY_OFF' as const, isManualOverride: false },
      { employeeId: 'f1', date: '2026-12-06', status: 'WEEKLY_OFF' as const, isManualOverride: false },
      { employeeId: 'f2', date: '2026-12-06', status: 'WORKING' as const, isManualOverride: false },
    ];

    const candidates = rankBackupCandidates({
      date: '2026-12-06',
      targetBrandProcessId: 'bp1',
      employees: [owner, offFloater, workingFloater],
      brandProcesses: [bp],
      assignments: [{ employeeId: 'e1', brandProcessId: 'bp1', isPrimary: true }],
      dayEntries,
      overrides: [],
      publicHolidays: new Set(),
    });

    expect(candidates.map((c) => c.employeeId)).toEqual(['f2']);

    const invalidCheck = validateRoster({
      dates: ['2026-12-06'],
      employees: [owner, offFloater],
      brandProcesses: [bp],
      assignments: [{ employeeId: 'e1', brandProcessId: 'bp1', isPrimary: true }],
      leaves: [],
      publicHolidays: new Set(),
      dayEntries: dayEntries.slice(0, 2),
      overrides: [{ date: '2026-12-06', brandProcessId: 'bp1', employeeId: 'f1', type: 'BACKUP_ASSIGNED' }],
    });

    expect(invalidCheck.violations.some((v) => v.code === 'BACKUP_ON_NON_WORKING_DAY')).toBe(true);
  });

  it('5. Multi-brand agent taking leave flags CRITICAL_COVERAGE_GAP across ALL owned brands', () => {
    const emp = makeEmp({ id: 'neha', maxDailyBrands: 2 });
    const bp1 = makeBp({ id: 'bp1', brandId: 'b1', brandName: 'LinenVerse' });
    const bp2 = makeBp({ id: 'bp2', brandId: 'b2', brandName: 'DriftCarry' });

    const check = validateRoster({
      dates: ['2026-12-18'],
      employees: [emp],
      brandProcesses: [bp1, bp2],
      assignments: [
        { employeeId: 'neha', brandProcessId: 'bp1', isPrimary: true },
        { employeeId: 'neha', brandProcessId: 'bp2', isPrimary: true },
      ],
      leaves: [{ employeeId: 'neha', startDate: '2026-12-18', endDate: '2026-12-18', type: 'PLANNED_LEAVE' }],
      publicHolidays: new Set(),
      dayEntries: [{ employeeId: 'neha', date: '2026-12-18', status: 'PLANNED_LEAVE', isManualOverride: true }],
      overrides: [],
    });

    const gapBrands = check.violations
      .filter((v) => v.code === 'CRITICAL_COVERAGE_GAP')
      .map((v) => v.brandId)
      .sort();
    expect(gapBrands).toEqual(['b1', 'b2']);
  });
});