import {
  DailyCoverageCell,
  EngineAssignment,
  EngineBrandProcess,
  EngineCoverageOverride,
  EngineDayEntry,
  EngineEmployee,
  EngineLeave,
  ShiftSlot,
  ValidationResult,
  Violation,
} from '../../../shared/types';

export interface ValidationInput {
  dates: string[]; // Sorted ["2026-12-01", ..., "2026-12-31"]
  employees: EngineEmployee[];
  brandProcesses: EngineBrandProcess[];
  assignments: EngineAssignment[];
  leaves: EngineLeave[];
  publicHolidays: Set<string>; // Set<"YYYY-MM-DD">
  dayEntries: EngineDayEntry[];
  overrides: EngineCoverageOverride[];
}

export function getDayOfWeek(isoDate: string): number {
  return new Date(`${isoDate}T00:00:00Z`).getUTCDay(); // 0=Sun .. 6=Sat
}

export function isOperatingDay(
  bp: EngineBrandProcess,
  isoDate: string,
  holidays: Set<string>
): boolean {
  const isHoliday = holidays.has(isoDate);
  const isSunday = getDayOfWeek(isoDate) === 0;

  if (bp.calendarRule === 'DAYS_365') return true;
  if (bp.calendarRule === 'NO_PUBLIC_HOLIDAYS') return !isHoliday;
  return !isSunday && !isHoliday;
}

export function getRequiredStaff(bp: EngineBrandProcess, isoDate: string): number {
  const dow = String(getDayOfWeek(isoDate));
  if (bp.dayOfWeekMinStaff && typeof bp.dayOfWeekMinStaff[dow] === 'number') {
    return bp.dayOfWeekMinStaff[dow];
  }
  return bp.minStaffDefault;
}

export function hasIncompatibleShifts(shifts: Set<ShiftSlot>): boolean {
  if (shifts.size <= 1) return false;
  // GENERAL is compatible with a single daytime shift; NIGHT conflicts with MORNING/GENERAL; MORNING conflicts with EVENING
  if (shifts.has('NIGHT') && (shifts.has('MORNING') || shifts.has('GENERAL'))) return true;
  if (shifts.has('MORNING') && shifts.has('EVENING')) return true;
  return false;
}

export function validateRoster(input: ValidationInput): ValidationResult {
  const violations: Violation[] = [];
  const coverageMatrix: DailyCoverageCell[] = [];

  // 1. Pre-index lookup tables: O(E + A + D*E + O)
  const bpMap = new Map(input.brandProcesses.map((bp) => [bp.id, bp]));
  const empMap = new Map(input.employees.map((e) => [e.id, e]));

  const statusByEmpDate = new Map<string, EngineDayEntry>();
  for (const entry of input.dayEntries) {
    statusByEmpDate.set(`${entry.employeeId}:${entry.date}`, entry);
  }

  const assignedEmpsByBp = new Map<string, string[]>();
  for (const a of input.assignments) {
    const list = assignedEmpsByBp.get(a.brandProcessId) ?? [];
    list.push(a.employeeId);
    assignedEmpsByBp.set(a.brandProcessId, list);
  }

  const overridesByDateBp = new Map<string, EngineCoverageOverride[]>();
  for (const ov of input.overrides) {
    const key = `${ov.date}:${ov.brandProcessId}`;
    const list = overridesByDateBp.get(key) ?? [];
    list.push(ov);
    overridesByDateBp.set(key, list);
  }

  const approvedLeaveSet = new Set<string>();
  for (const lv of input.leaves) {
    for (const d of input.dates) {
      if (d >= lv.startDate && d <= lv.endDate) {
        approvedLeaveSet.add(`${lv.employeeId}:${d}`);
      }
    }
  }

  // Track active brands & shifts per employee per day to detect overload/shift clashes
  const empDayBrands = new Map<string, Set<string>>();
  const empDayShifts = new Map<string, Set<ShiftSlot>>();

  // 2. Evaluate Demand vs. Supply for every (date, BrandProcess)
  for (const date of input.dates) {
    for (const bp of input.brandProcesses) {
      const operating = isOperatingDay(bp, date, input.publicHolidays);
      if (!operating) {
        coverageMatrix.push({
          date,
          brandProcessId: bp.id,
          isOperating: false,
          requiredStaff: 0,
          assignedEmployeeIds: [],
          status: 'NOT_OPERATING',
        });
        continue;
      }

      const requiredStaff = getRequiredStaff(bp, date);
      const baseAssigned = assignedEmpsByBp.get(bp.id) ?? [];
      const dayOverrides = overridesByDateBp.get(`${date}:${bp.id}`) ?? [];

      const removedSet = new Set(
        dayOverrides.filter((o) => o.type === 'REMOVED').map((o) => o.employeeId)
      );
      const backupIds = dayOverrides
        .filter((o) => o.type === 'BACKUP_ASSIGNED')
        .map((o) => o.employeeId);

      for (const backupId of backupIds) {
        const backupEntry = statusByEmpDate.get(`${backupId}:${date}`);
        const backupEmp = empMap.get(backupId);
        if (backupEntry?.status !== 'WORKING') {
          violations.push({
            id: `invalid-backup:${date}:${bp.id}:${backupId}`,
            date,
            severity: 'HARD',
            code: 'BACKUP_ON_NON_WORKING_DAY',
            brandId: bp.brandId,
            brandProcessId: bp.id,
            employeeId: backupId,
            message: `${backupEmp?.name ?? backupId} cannot cover ${bp.brandName} (${bp.processCode}) on ${date} because their status is ${backupEntry?.status ?? 'UNSCHEDULED'}.`,
          });
        }
      }

      const candidateIds = new Set<string>([...baseAssigned, ...backupIds]);
      const activeIds: string[] = [];

      for (const empId of candidateIds) {
        if (removedSet.has(empId)) continue;
        const entry = statusByEmpDate.get(`${empId}:${date}`);
        if (entry?.status === 'WORKING') {
          activeIds.push(empId);

          const edKey = `${empId}:${date}`;
          if (!empDayBrands.has(edKey)) empDayBrands.set(edKey, new Set());
          if (!empDayShifts.has(edKey)) empDayShifts.set(edKey, new Set());
          empDayBrands.get(edKey)!.add(bp.brandId);
          empDayShifts.get(edKey)!.add(bp.shiftSlot);
        }
      }

      let cellStatus: DailyCoverageCell['status'] = 'COVERED';
      if (activeIds.length === 0 && requiredStaff > 0) {
        cellStatus = 'UNCOVERED';
        violations.push({
          id: `gap:${date}:${bp.id}`,
          date,
          severity: 'HARD',
          code: 'CRITICAL_COVERAGE_GAP',
          brandId: bp.brandId,
          brandProcessId: bp.id,
          requiredStaff,
          actualStaff: 0,
          message: `${bp.brandName} (${bp.processCode}) has 0/${requiredStaff} coverage on ${date}.`,
        });
      } else if (activeIds.length < requiredStaff) {
        cellStatus = 'UNDERSTAFFED';
        violations.push({
          id: `under:${date}:${bp.id}`,
          date,
          severity: 'HARD',
          code: 'UNDERSTAFFED_PROCESS',
          brandId: bp.brandId,
          brandProcessId: bp.id,
          requiredStaff,
          actualStaff: activeIds.length,
          message: `${bp.brandName} (${bp.processCode}) is understaffed (${activeIds.length}/${requiredStaff}) on ${date}.`,
        });
      }

      coverageMatrix.push({
        date,
        brandProcessId: bp.id,
        isOperating: true,
        requiredStaff,
        assignedEmployeeIds: activeIds,
        status: cellStatus,
      });
    }
  }

  // 3. Evaluate Employee-level constraints (leaves, shifts, capacity, fatigue, preferences)
  for (const emp of input.employees) {
    let consecutiveWorkDays = 0;

    for (const date of input.dates) {
      const edKey = `${emp.id}:${date}`;
      const entry = statusByEmpDate.get(edKey);
      const isWorking = entry?.status === 'WORKING';

      if (isWorking) {
        consecutiveWorkDays++;
      } else {
        consecutiveWorkDays = 0;
      }

      // Hard: Working during approved leave/comp-off
      if (isWorking && approvedLeaveSet.has(edKey)) {
        violations.push({
          id: `leave:${edKey}`,
          date,
          severity: 'HARD',
          code: 'WORKING_ON_APPROVED_LEAVE',
          employeeId: emp.id,
          message: `${emp.name} is scheduled WORKING on ${date} during an approved leave/comp-off.`,
        });
      }

      // Hard: Incompatible shifts on same day
      const shifts = empDayShifts.get(edKey);
      if (shifts && hasIncompatibleShifts(shifts)) {
        violations.push({
          id: `shift:${edKey}`,
          date,
          severity: 'HARD',
          code: 'INCOMPATIBLE_SHIFTS',
          employeeId: emp.id,
          message: `${emp.name} has incompatible shifts (${Array.from(shifts).join(' + ')}) on ${date}.`,
        });
      }

      // Soft: Brand concurrency capacity exceeded (valid multi-hatting on 1 brand won't trigger this)
      const activeBrands = empDayBrands.get(edKey);
      if (activeBrands && activeBrands.size > emp.maxDailyBrands) {
        violations.push({
          id: `cap:${edKey}`,
          date,
          severity: 'SOFT',
          code: 'BRAND_CAPACITY_EXCEEDED',
          employeeId: emp.id,
          message: `${emp.name} is covering ${activeBrands.size} brands on ${date} (limit: ${emp.maxDailyBrands}).`,
        });
      }

      // Soft: Preferred weekly-off overridden
      if (
        isWorking &&
        emp.preferredWeeklyOff !== null &&
        getDayOfWeek(date) === emp.preferredWeeklyOff
      ) {
        violations.push({
          id: `pref:${edKey}`,
          date,
          severity: 'SOFT',
          code: 'PREFERENCE_OVERRIDDEN',
          employeeId: emp.id,
          message: `${emp.name}'s preferred weekly off on ${date} was overridden.`,
        });
      }

      // Soft: Fatigue guard (> 6 consecutive working days)
      if (consecutiveWorkDays === 7) {
        violations.push({
          id: `fatigue:${edKey}`,
          date,
          severity: 'SOFT',
          code: 'CONSECUTIVE_WORKDAYS_HIGH',
          employeeId: emp.id,
          message: `${emp.name} is scheduled for 7+ consecutive working days as of ${date}.`,
        });
      }
    }
  }

  const hardViolationCount = violations.filter((v) => v.severity === 'HARD').length;
  const softViolationCount = violations.length - hardViolationCount;

  return {
    isValid: hardViolationCount === 0,
    hardViolationCount,
    softViolationCount,
    violations,
    coverageMatrix,
  };
}