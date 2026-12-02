export type CalendarRule = 'DAYS_365' | 'NO_PUBLIC_HOLIDAYS' | 'NO_SUNDAYS_OR_HOLIDAYS';
export type ShiftSlot = 'GENERAL' | 'MORNING' | 'EVENING' | 'NIGHT';
export type DayStatus = 'WORKING' | 'WEEKLY_OFF' | 'PUBLIC_HOLIDAY' | 'PLANNED_LEAVE' | 'COMP_OFF';
export type ViolationSeverity = 'HARD' | 'SOFT';

export type ViolationCode =
  | 'CRITICAL_COVERAGE_GAP'     // 0 active staff on a required operating day
  | 'UNDERSTAFFED_PROCESS'      // active staff < minRequiredStaff
  | 'BACKUP_ON_NON_WORKING_DAY' // backup assigned when the employee is not working
  | 'WORKING_ON_APPROVED_LEAVE' // employee scheduled WORKING despite approved leave/comp-off
  | 'INCOMPATIBLE_SHIFTS'       // e.g., MORNING + NIGHT on same day
  | 'BRAND_CAPACITY_EXCEEDED'   // distinct active brands > employee.maxDailyBrands
  | 'PREFERENCE_OVERRIDDEN'     // preferred weekly off moved to satisfy hard coverage
  | 'CONSECUTIVE_WORKDAYS_HIGH';// > 6 consecutive working days (fatigue warning)

export interface Violation {
  id: string;
  date: string; // YYYY-MM-DD
  severity: ViolationSeverity;
  code: ViolationCode;
  message: string;
  brandId?: string;
  brandProcessId?: string;
  employeeId?: string;
  requiredStaff?: number;
  actualStaff?: number;
}

export interface EngineEmployee {
  id: string;
  name: string;
  role: 'AGENT' | 'POD_LEAD' | 'FLOATER';
  podId: string;
  defaultWeeklyOff: number;
  preferredWeeklyOff: number | null;
  maxDailyBrands: number;
  skillProcessIds: string[];
}

export interface EngineBrandProcess {
  id: string;
  brandId: string;
  brandName: string;
  processId: string;
  processCode: string;
  calendarRule: CalendarRule;
  shiftSlot: ShiftSlot;
  minStaffDefault: number;
  dayOfWeekMinStaff?: Record<string, number> | null;
}

export interface EngineAssignment {
  employeeId: string;
  brandProcessId: string;
  isPrimary: boolean;
}

export interface EngineLeave {
  employeeId: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  type: 'PLANNED_LEAVE' | 'COMP_OFF' | 'SICK_LEAVE';
}

export interface EngineDayEntry {
  employeeId: string;
  date: string; // YYYY-MM-DD
  status: DayStatus;
  isManualOverride: boolean;
}

export interface EngineCoverageOverride {
  date: string;
  brandProcessId: string;
  employeeId: string;
  type: 'BACKUP_ASSIGNED' | 'REMOVED';
}

export interface DailyCoverageCell {
  date: string;
  brandProcessId: string;
  isOperating: boolean;
  requiredStaff: number;
  assignedEmployeeIds: string[];
  status: 'NOT_OPERATING' | 'COVERED' | 'UNDERSTAFFED' | 'UNCOVERED';
}

export interface ValidationResult {
  isValid: boolean; // true only when hardViolationCount === 0
  hardViolationCount: number;
  softViolationCount: number;
  violations: Violation[];
  coverageMatrix: DailyCoverageCell[];
}