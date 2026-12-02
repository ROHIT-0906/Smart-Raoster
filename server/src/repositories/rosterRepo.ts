import { DayStatus, LeaveType, OverrideType } from '@prisma/client';
import {
  EngineAssignment,
  EngineBrandProcess,
  EngineCoverageOverride,
  EngineDayEntry,
  EngineEmployee,
  EngineLeave,
  ValidationResult,
  Violation,
} from '../../../shared/types';
import { BackupCandidate, rankBackupCandidates } from '../engine/backups';
import { generateMonthlyRoster, getMonthDates } from '../engine/generator';
import { validateRoster } from '../engine/validator';
import { prisma } from '../lib/prisma';

const toIsoDate = (d: Date): string => d.toISOString().slice(0, 10);
const fromIsoDate = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

export interface HydratedRosterPayload {
  rosterMonthId: string | null;
  year: number;
  month: number;
  status: 'UNCREATED' | 'DRAFT' | 'PUBLISHED';
  dates: string[];
  pods: { id: string; name: string; leadId: string | null }[];
  employees: EngineEmployee[];
  brandProcesses: EngineBrandProcess[];
  assignments: EngineAssignment[];
  leaves: EngineLeave[];
  publicHolidays: { date: string; name: string }[];
  dayEntries: EngineDayEntry[];
  overrides: EngineCoverageOverride[];
  validation: ValidationResult | null;
}

/**
 * Loads all master entities + persisted roster state for (year, month) in a single parallel batch.
 */
export async function loadRosterSnapshot(
  year: number,
  month: number
): Promise<HydratedRosterPayload> {
  const dates = getMonthDates(year, month);
  const monthStart = fromIsoDate(dates[0]);
  const monthEnd = fromIsoDate(dates[dates.length - 1]);

  const [pods, rawEmps, rawBps, rawAssignments, rawLeaves, rawHolidays, rosterMonth] =
    await Promise.all([
      prisma.pod.findMany({ orderBy: { name: 'asc' } }),
      prisma.employee.findMany({
        where: { isActive: true },
        include: { skills: true },
        orderBy: { name: 'asc' },
      }),
      prisma.brandProcess.findMany({
        include: { brand: true, process: true },
        where: { brand: { isActive: true } },
        orderBy: [{ brand: { name: 'asc' } }, { process: { code: 'asc' } }],
      }),
      prisma.assignment.findMany(),
      prisma.employeeLeave.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lte: monthEnd },
          endDate: { gte: monthStart },
        },
      }),
      prisma.publicHoliday.findMany({
        where: { date: { gte: monthStart, lte: monthEnd } },
        orderBy: { date: 'asc' },
      }),
      prisma.rosterMonth.findUnique({
        where: { year_month: { year, month } },
        include: { dayStatuses: true, overrides: true },
      }),
    ]);

  const employees: EngineEmployee[] = rawEmps.map((e) => ({
    id: e.id,
    name: e.name,
    role: e.role,
    podId: e.podId,
    defaultWeeklyOff: e.defaultWeeklyOff,
    preferredWeeklyOff: e.preferredWeeklyOff,
    maxDailyBrands: e.maxDailyBrands,
    skillProcessIds: e.skills.map((s) => s.processId),
  }));

  const brandProcesses: EngineBrandProcess[] = rawBps.map((bp) => ({
    id: bp.id,
    brandId: bp.brandId,
    brandName: bp.brand.name,
    processId: bp.processId,
    processCode: bp.process.code,
    calendarRule: bp.calendarRule,
    shiftSlot: bp.shiftSlot,
    minStaffDefault: bp.minStaffDefault,
    dayOfWeekMinStaff: bp.dayOfWeekMinStaff as Record<string, number> | null,
  }));

  const assignments: EngineAssignment[] = rawAssignments.map((a) => ({
    employeeId: a.employeeId,
    brandProcessId: a.brandProcessId,
    isPrimary: a.isPrimary,
  }));

  const leaves: EngineLeave[] = rawLeaves.map((l) => ({
    employeeId: l.employeeId,
    startDate: toIsoDate(l.startDate),
    endDate: toIsoDate(l.endDate),
    type: l.type,
  }));

  const publicHolidays = rawHolidays.map((h) => ({
    date: toIsoDate(h.date),
    name: h.name,
  }));

  const dayEntries: EngineDayEntry[] =
    rosterMonth?.dayStatuses.map((ds) => ({
      employeeId: ds.employeeId,
      date: toIsoDate(ds.date),
      status: ds.status,
      isManualOverride: ds.isManualOverride,
    })) ?? [];

  const overrides: EngineCoverageOverride[] =
    rosterMonth?.overrides.map((ov) => ({
      date: toIsoDate(ov.date),
      brandProcessId: ov.brandProcessId,
      employeeId: ov.employeeId,
      type: ov.type,
    })) ?? [];

  const validation = rosterMonth
    ? validateRoster({
        dates,
        employees,
        brandProcesses,
        assignments,
        leaves,
        publicHolidays: new Set(publicHolidays.map((h) => h.date)),
        dayEntries,
        overrides,
      })
    : null;

  return {
    rosterMonthId: rosterMonth?.id ?? null,
    year,
    month,
    status: rosterMonth?.status ?? 'UNCREATED',
    dates,
    pods: pods.map((p) => ({ id: p.id, name: p.name, leadId: p.leadId })),
    employees,
    brandProcesses,
    assignments,
    leaves,
    publicHolidays,
    dayEntries,
    overrides,
    validation,
  };
}

/**
 * Generates and atomically persists a full monthly roster using bulk createMany().
 */
export async function generateAndPersistRoster(
  year: number,
  month: number,
  autoAssignFloaters = false
): Promise<HydratedRosterPayload> {
  const snapshot = await loadRosterSnapshot(year, month);

  const generated = generateMonthlyRoster({
    year,
    month,
    employees: snapshot.employees,
    brandProcesses: snapshot.brandProcesses,
    assignments: snapshot.assignments,
    leaves: snapshot.leaves,
    publicHolidays: new Set(snapshot.publicHolidays.map((h) => h.date)),
    autoAssignFloaters,
  });

  await prisma.$transaction(async (tx) => {
    const rm = await tx.rosterMonth.upsert({
      where: { year_month: { year, month } },
      create: { year, month, status: 'DRAFT' },
      update: { generatedAt: new Date(), status: 'DRAFT' },
    });

    // Clear only this month's previous draft rows before bulk-inserting the fresh generation
    await tx.rosterCoverageOverride.deleteMany({ where: { rosterMonthId: rm.id } });
    await tx.rosterDayStatus.deleteMany({ where: { rosterMonthId: rm.id } });

    if (generated.dayEntries.length > 0) {
      await tx.rosterDayStatus.createMany({
        data: generated.dayEntries.map((entry) => ({
          rosterMonthId: rm.id,
          employeeId: entry.employeeId,
          date: fromIsoDate(entry.date),
          status: entry.status,
          isManualOverride: false,
        })),
      });
    }

    if (generated.overrides.length > 0) {
      await tx.rosterCoverageOverride.createMany({
        data: generated.overrides.map((ov) => ({
          rosterMonthId: rm.id,
          date: fromIsoDate(ov.date),
          brandProcessId: ov.brandProcessId,
          employeeId: ov.employeeId,
          type: ov.type,
        })),
      });
    }
  });

  return loadRosterSnapshot(year, month);
}

/**
 * Surgical Leave Application:
 * Persists the leave + updates ONLY the affected employee's dates inside the existing roster.
 * Never touches unrelated employees or manual overrides. Returns exact before/after violation diff + ranked backups.
 */
export async function applyLeaveSurgically(params: {
  year: number;
  month: number;
  employeeId: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  type: LeaveType;
  reason?: string;
}): Promise<{
  roster: HydratedRosterPayload;
  newViolations: Violation[];
  resolvedViolations: Violation[];
  suggestedBackups: Record<string, BackupCandidate[]>; // keyed by `${date}:${brandProcessId}`
}> {
  const before = await loadRosterSnapshot(params.year, params.month);
  if (!before.rosterMonthId) {
    throw new Error(`No generated roster found for ${params.year}-${params.month}. Generate it first.`);
  }

  const affectedDates = before.dates.filter(
    (d) => d >= params.startDate && d <= params.endDate
  );
  const targetDayStatus: DayStatus =
    params.type === 'COMP_OFF' ? 'COMP_OFF' : 'PLANNED_LEAVE';

  await prisma.$transaction(async (tx) => {
    // 1. Persist the source-of-truth leave record
    await tx.employeeLeave.create({
      data: {
        employeeId: params.employeeId,
        startDate: fromIsoDate(params.startDate),
        endDate: fromIsoDate(params.endDate),
        type: params.type,
        status: 'APPROVED',
        reason: params.reason ?? null,
      },
    });

    // 2. Surgically flip ONLY this employee's affected dates in the roster
    for (const date of affectedDates) {
      await tx.rosterDayStatus.upsert({
        where: {
          rosterMonthId_employeeId_date: {
            rosterMonthId: before.rosterMonthId!,
            employeeId: params.employeeId,
            date: fromIsoDate(date),
          },
        },
        create: {
          rosterMonthId: before.rosterMonthId!,
          employeeId: params.employeeId,
          date: fromIsoDate(date),
          status: targetDayStatus,
          isManualOverride: true,
          note: params.reason ?? `Approved ${params.type}`,
        },
        update: {
          status: targetDayStatus,
          isManualOverride: true,
          note: params.reason ?? `Approved ${params.type}`,
        },
      });
    }
  });

  const after = await loadRosterSnapshot(params.year, params.month);

  // 3. Diff violations before vs. after to isolate the exact blast radius
  const beforeIds = new Set((before.validation?.violations ?? []).map((v) => v.id));
  const afterIds = new Set((after.validation?.violations ?? []).map((v) => v.id));

  const newViolations = (after.validation?.violations ?? []).filter(
    (v) => !beforeIds.has(v.id)
  );
  const resolvedViolations = (before.validation?.violations ?? []).filter(
    (v) => !afterIds.has(v.id)
  );

  // 4. Automatically compute ranked WORKING backup candidates for every newly created gap
  const holidaySet = new Set(after.publicHolidays.map((h) => h.date));
  const suggestedBackups: Record<string, BackupCandidate[]> = {};

  for (const v of newViolations) {
    if (
      (v.code === 'CRITICAL_COVERAGE_GAP' || v.code === 'UNDERSTAFFED_PROCESS') &&
      v.brandProcessId
    ) {
      const key = `${v.date}:${v.brandProcessId}`;
      suggestedBackups[key] = rankBackupCandidates({
        date: v.date,
        targetBrandProcessId: v.brandProcessId,
        employees: after.employees,
        brandProcesses: after.brandProcesses,
        assignments: after.assignments,
        dayEntries: after.dayEntries,
        overrides: after.overrides,
        publicHolidays: holidaySet,
      }).slice(0, 5);
    }
  }

  return { roster: after, newViolations, resolvedViolations, suggestedBackups };
}

/**
 * Manual single-cell edit (e.g., manager flips a WEEKLY_OFF to WORKING or vice versa).
 */
export async function updateSingleDayStatus(params: {
  year: number;
  month: number;
  employeeId: string;
  date: string;
  status: DayStatus;
  note?: string;
}): Promise<HydratedRosterPayload> {
  const rm = await prisma.rosterMonth.findUnique({
    where: { year_month: { year: params.year, month: params.month } },
  });
  if (!rm) throw new Error('Roster month not generated yet.');

  await prisma.rosterDayStatus.upsert({
    where: {
      rosterMonthId_employeeId_date: {
        rosterMonthId: rm.id,
        employeeId: params.employeeId,
        date: fromIsoDate(params.date),
      },
    },
    create: {
      rosterMonthId: rm.id,
      employeeId: params.employeeId,
      date: fromIsoDate(params.date),
      status: params.status,
      isManualOverride: true,
      note: params.note ?? null,
    },
    update: {
      status: params.status,
      isManualOverride: true,
      note: params.note ?? null,
    },
  });

  return loadRosterSnapshot(params.year, params.month);
}

/**
 * Assigns a backup employee to cover a gap.
 * HARD INVARIANT: Strictly rejects any employee whose RosterDayStatus is NOT 'WORKING' on that date.
 */
export async function assignBackupOverride(params: {
  year: number;
  month: number;
  date: string;
  brandProcessId: string;
  employeeId: string;
}): Promise<HydratedRosterPayload> {
  const rm = await prisma.rosterMonth.findUnique({
    where: { year_month: { year: params.year, month: params.month } },
  });
  if (!rm) throw new Error('Roster month not generated yet.');

  // Enforce the rejection invariant inside a transaction so concurrent edits cannot slip past
  await prisma.$transaction(async (tx) => {
    const empDay = await tx.rosterDayStatus.findUnique({
      where: {
        rosterMonthId_employeeId_date: {
          rosterMonthId: rm.id,
          employeeId: params.employeeId,
          date: fromIsoDate(params.date),
        },
      },
    });

    if (!empDay || empDay.status !== 'WORKING') {
      const statusLabel = empDay?.status ?? 'UNSCHEDULED';
      const err = new Error(
        `Rejected: Employee cannot be assigned as backup on ${params.date} because their status is ${statusLabel}. Change their day status to WORKING first if an override is intended.`
      ) as Error & { statusCode?: number };
      err.statusCode = 409;
      throw err;
    }

    await tx.rosterCoverageOverride.upsert({
      where: {
        rosterMonthId_date_brandProcessId_employeeId: {
          rosterMonthId: rm.id,
          date: fromIsoDate(params.date),
          brandProcessId: params.brandProcessId,
          employeeId: params.employeeId,
        },
      },
      create: {
        rosterMonthId: rm.id,
        date: fromIsoDate(params.date),
        brandProcessId: params.brandProcessId,
        employeeId: params.employeeId,
        type: OverrideType.BACKUP_ASSIGNED,
      },
      update: { type: OverrideType.BACKUP_ASSIGNED },
    });
  });

  return loadRosterSnapshot(params.year, params.month);
}