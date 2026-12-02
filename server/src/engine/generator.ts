import {
  EngineAssignment,
  EngineBrandProcess,
  EngineCoverageOverride,
  EngineDayEntry,
  EngineEmployee,
  EngineLeave,
  ValidationResult,
} from '../../../shared/types';
import { rankBackupCandidates } from './backups';
import { getDayOfWeek, getRequiredStaff, isOperatingDay, validateRoster } from './validator';

export interface GenerateRosterInput {
  year: number;
  month: number; // 1..12
  employees: EngineEmployee[];
  brandProcesses: EngineBrandProcess[];
  assignments: EngineAssignment[];
  leaves: EngineLeave[];
  publicHolidays: Set<string>;
  autoAssignFloaters?: boolean; // Lets managers choose automated floater patching vs pure gap flagging
}

export interface GenerateRosterOutput {
  dates: string[];
  dayEntries: EngineDayEntry[];
  overrides: EngineCoverageOverride[];
  validation: ValidationResult;
}

export function getMonthDates(year: number, month: number): string[] {
  const dates: string[] = [];
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  for (let d = 1; d <= daysInMonth; d++) {
    dates.push(`${year}-${mm}-${String(d).padStart(2, '0')}`);
  }
  return dates;
}

export function generateMonthlyRoster(input: GenerateRosterInput): GenerateRosterOutput {
  const dates = getMonthDates(input.year, input.month);
  const bpMap = new Map(input.brandProcesses.map((bp) => [bp.id, bp]));

  // Map employee -> assigned BrandProcesses
  const empBps = new Map<string, EngineBrandProcess[]>();
  const bpAssignedEmps = new Map<string, string[]>();
  for (const a of input.assignments) {
    const bp = bpMap.get(a.brandProcessId);
    if (!bp) continue;
    if (!empBps.has(a.employeeId)) empBps.set(a.employeeId, []);
    empBps.get(a.employeeId)!.push(bp);

    if (!bpAssignedEmps.has(a.brandProcessId)) bpAssignedEmps.set(a.brandProcessId, []);
    bpAssignedEmps.get(a.brandProcessId)!.push(a.employeeId);
  }

  // Index approved leaves: `${empId}:${date}` -> DayStatus
  const leaveMap = new Map<string, 'PLANNED_LEAVE' | 'COMP_OFF'>();
  for (const lv of input.leaves) {
    const status = lv.type === 'COMP_OFF' ? 'COMP_OFF' : 'PLANNED_LEAVE';
    for (const date of dates) {
      if (date >= lv.startDate && date <= lv.endDate) {
        leaveMap.set(`${lv.employeeId}:${date}`, status);
      }
    }
  }

  // Track chosen weekly-off weekday (0..6) per employee to stagger teammates
  const chosenWeeklyOff = new Map<string, number>();

  // Sort employees so dedicated/multi-brand agents pick before floaters, and floaters stagger across the week
  const sortedEmployees = [...input.employees].sort((a, b) => {
    const roleRank = { AGENT: 0, POD_LEAD: 1, FLOATER: 2 };
    return roleRank[a.role] - roleRank[b.role];
  });

  // Track how many teammates per BrandProcess already took a given weekday off
  const bpOffCountByDow = new Map<string, number[]>();
  const getOffCounts = (bpId: string) => {
    if (!bpOffCountByDow.has(bpId)) bpOffCountByDow.set(bpId, [0, 0, 0, 0, 0, 0, 0]);
    return bpOffCountByDow.get(bpId)!;
  };

  // Track floater weekly offs per pod so floaters never all take the same day off
  const podFloaterOffByDow = new Map<string, number[]>();
  const getPodFloaterCounts = (podId: string) => {
    if (!podFloaterOffByDow.has(podId)) podFloaterOffByDow.set(podId, [0, 0, 0, 0, 0, 0, 0]);
    return podFloaterOffByDow.get(podId)!;
  };

  for (const emp of sortedEmployees) {
    const assigned = empBps.get(emp.id) ?? [];

    // Floaters: distribute weekly offs evenly across Mon-Thu (1..4) first to maximize Fri-Sun coverage
    if (emp.role === 'FLOATER') {
      const counts = getPodFloaterCounts(emp.podId);
      const preferredOrder = [
        ...(emp.preferredWeeklyOff !== null ? [emp.preferredWeeklyOff] : []),
        2, 3, 4, 1, 5, 6, 0,
      ];
      let bestDow = emp.defaultWeeklyOff;
      let minCount = Infinity;
      for (const dow of new Set(preferredOrder)) {
        if (counts[dow] < minCount) {
          minCount = counts[dow];
          bestDow = dow;
        }
      }
      counts[bestDow]++;
      chosenWeeklyOff.set(emp.id, bestDow);
      continue;
    }

    // If all assigned processes are closed on Sundays, Sunday (0) is a zero-damage weekly off
    const allClosedSunday =
      assigned.length > 0 &&
      assigned.every((bp) => bp.calendarRule === 'NO_SUNDAYS_OR_HOLIDAYS');

    if (allClosedSunday && (emp.preferredWeeklyOff === null || emp.preferredWeeklyOff === 0)) {
      chosenWeeklyOff.set(emp.id, 0);
      for (const bp of assigned) getOffCounts(bp.id)[0]++;
      continue;
    }

    // Evaluate each weekday 0..6 by coverage damage (Hard priority) then preference (Soft priority)
    let bestDow = emp.defaultWeeklyOff;
    let bestCost = Infinity;

    for (let dow = 0; dow < 7; dow++) {
      let cost = 0;

      for (const bp of assigned) {
        if (dow === 0 && bp.calendarRule === 'NO_SUNDAYS_OR_HOLIDAYS') continue;

        const totalAssigned = (bpAssignedEmps.get(bp.id) ?? []).length;
        const alreadyOff = getOffCounts(bp.id)[dow];
        const remainingStaff = totalAssigned - (alreadyOff + 1);
        const reqOnDow =
          bp.dayOfWeekMinStaff && typeof bp.dayOfWeekMinStaff[String(dow)] === 'number'
            ? bp.dayOfWeekMinStaff[String(dow)]
            : bp.minStaffDefault;

        if (remainingStaff < reqOnDow) {
          // Hard coverage breach penalty (multi-resource brands will immediately pick another weekday)
          cost += remainingStaff <= 0 ? 1000 : 500;
        } else {
          // Mild load-balancing penalty to spread teammates evenly across the week
          cost += alreadyOff * 15;
        }
      }

      // Soft preference tie-breaker: prefer employee's preferredWeeklyOff, then defaultWeeklyOff
      if (emp.preferredWeeklyOff !== null && dow !== emp.preferredWeeklyOff) {
        cost += 10;
      } else if (emp.preferredWeeklyOff === null && dow !== emp.defaultWeeklyOff) {
        cost += 5;
      }

      if (cost < bestCost) {
        bestCost = cost;
        bestDow = dow;
      }
    }

    chosenWeeklyOff.set(emp.id, bestDow);
    for (const bp of assigned) getOffCounts(bp.id)[bestDow]++;
  }

  // Build daily statuses for every (employee, date)
  const dayEntries: EngineDayEntry[] = [];
  for (const emp of input.employees) {
    const assigned = empBps.get(emp.id) ?? [];
    const offDow = chosenWeeklyOff.get(emp.id) ?? emp.defaultWeeklyOff;

    for (const date of dates) {
      const leaveStatus = leaveMap.get(`${emp.id}:${date}`);
      if (leaveStatus) {
        dayEntries.push({
          employeeId: emp.id,
          date,
          status: leaveStatus,
          isManualOverride: false,
        });
        continue;
      }

      // If it is a public holiday AND none of this employee's assigned processes operate on holidays
      if (input.publicHolidays.has(date)) {
        const needsHolidayWork =
          emp.role === 'FLOATER' ||
          assigned.some((bp) => bp.calendarRule === 'DAYS_365');
        if (!needsHolidayWork) {
          dayEntries.push({
            employeeId: emp.id,
            date,
            status: 'PUBLIC_HOLIDAY',
            isManualOverride: false,
          });
          continue;
        }
      }

      if (getDayOfWeek(date) === offDow) {
        dayEntries.push({
          employeeId: emp.id,
          date,
          status: 'WEEKLY_OFF',
          isManualOverride: false,
        });
        continue;
      }

      dayEntries.push({
        employeeId: emp.id,
        date,
        status: 'WORKING',
        isManualOverride: false,
      });
    }
  }

  const overrides: EngineCoverageOverride[] = [];

  // Optional Phase 4: Auto-assign available WORKING floaters within capacity to patch single-resource gaps
  if (input.autoAssignFloaters) {
    const initialCheck = validateRoster({
      dates,
      employees: input.employees,
      brandProcesses: input.brandProcesses,
      assignments: input.assignments,
      leaves: input.leaves,
      publicHolidays: input.publicHolidays,
      dayEntries,
      overrides,
    });

    const gapCells = initialCheck.coverageMatrix.filter(
      (c) => c.status === 'UNCOVERED' || c.status === 'UNDERSTAFFED'
    );

    for (const cell of gapCells) {
      let deficit = cell.requiredStaff - cell.assignedEmployeeIds.length;
      while (deficit > 0) {
        const candidates = rankBackupCandidates({
          date: cell.date,
          targetBrandProcessId: cell.brandProcessId,
          employees: input.employees,
          brandProcesses: input.brandProcesses,
          assignments: input.assignments,
          dayEntries,
          overrides,
          publicHolidays: input.publicHolidays,
        });

        // Strictly auto-assign ONLY trained floaters who won't exceed their daily brand cap
        const safeFloater = candidates.find(
          (c) => c.role === 'FLOATER' && c.hasSkill && !c.willExceedCapacity
        );
        if (!safeFloater) break;

        overrides.push({
          date: cell.date,
          brandProcessId: cell.brandProcessId,
          employeeId: safeFloater.employeeId,
          type: 'BACKUP_ASSIGNED',
        });
        deficit--;
      }
    }
  }

  const validation = validateRoster({
    dates,
    employees: input.employees,
    brandProcesses: input.brandProcesses,
    assignments: input.assignments,
    leaves: input.leaves,
    publicHolidays: input.publicHolidays,
    dayEntries,
    overrides,
  });

  return { dates, dayEntries, overrides, validation };
}

