import type {
  DayStatus,
  EngineAssignment,
  EngineBrandProcess,
  EngineCoverageOverride,
  EngineDayEntry,
  EngineEmployee,
  EngineLeave,
  ValidationResult,
  Violation,
} from '../../../shared/types';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000';

export interface HydratedRoster {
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

export interface BackupCandidate {
  employeeId: string;
  name: string;
  role: EngineEmployee['role'];
  samePod: boolean;
  hasSkill: boolean;
  currentActiveBrands: number;
  maxDailyBrands: number;
  willExceedCapacity: boolean;
  score: number;
  reasons: string[];
}

export interface MasterOverview {
  pods: {
    id: string;
    name: string;
    leadId: string | null;
    lead: { id: string; name: string } | null;
  }[];
  processes: { id: string; code: string; name: string }[];
  employees: {
    id: string;
    name: string;
    email: string;
    role: 'AGENT' | 'POD_LEAD' | 'FLOATER';
    podId: string;
    pod: { id: string; name: string };
    defaultWeeklyOff: number;
    preferredWeeklyOff: number | null;
    maxDailyBrands: number;
    skills: { processId: string; process: { code: string; name: string } }[];
  }[];
  brands: {
    id: string;
    name: string;
    brandProcesses: {
      id: string;
      calendarRule: 'DAYS_365' | 'NO_PUBLIC_HOLIDAYS' | 'NO_SUNDAYS_OR_HOLIDAYS';
      shiftSlot: 'GENERAL' | 'MORNING' | 'EVENING' | 'NIGHT';
      minStaffDefault: number;
      process: { id: string; code: string; name: string };
      assignments: {
        id: string;
        isPrimary: boolean;
        employee: { id: string; name: string; role: string };
      }[];
    }[];
  }[];
  publicHolidays: { id: string; date: string; name: string }[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export const rosterApi = {
  checkHealth: () => request<{ status: string }>('/api/health'),

  getRoster: (year: number, month: number) =>
    request<HydratedRoster>(`/api/rosters/${year}/${month}`),

  generateRoster: (year: number, month: number, autoAssignFloaters: boolean) =>
    request<HydratedRoster>(`/api/rosters/${year}/${month}/generate`, {
      method: 'POST',
      body: JSON.stringify({ autoAssignFloaters }),
    }),

  updateDayStatus: (
    year: number,
    month: number,
    payload: { employeeId: string; date: string; status: DayStatus; note?: string }
  ) =>
    request<HydratedRoster>(`/api/rosters/${year}/${month}/day-status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  applyLeave: (
    year: number,
    month: number,
    payload: {
      employeeId: string;
      startDate: string;
      endDate: string;
      type: 'PLANNED_LEAVE' | 'COMP_OFF' | 'SICK_LEAVE';
      reason?: string;
    }
  ) =>
    request<{
      roster: HydratedRoster;
      newViolations: Violation[];
      resolvedViolations: Violation[];
      suggestedBackups: Record<string, BackupCandidate[]>;
    }>(`/api/rosters/${year}/${month}/apply-leave`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getBackups: (year: number, month: number, date: string, brandProcessId: string) =>
    request<{ candidates: BackupCandidate[] }>(
      `/api/rosters/${year}/${month}/backups?date=${encodeURIComponent(date)}&brandProcessId=${encodeURIComponent(brandProcessId)}`
    ),

  assignBackup: (
    year: number,
    month: number,
    payload: { date: string; brandProcessId: string; employeeId: string }
  ) =>
    request<HydratedRoster>(`/api/rosters/${year}/${month}/overrides`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  removeBackup: (
    year: number,
    month: number,
    payload: { date: string; brandProcessId: string; employeeId: string }
  ) =>
    request<HydratedRoster>(`/api/rosters/${year}/${month}/overrides`, {
      method: 'DELETE',
      body: JSON.stringify(payload),
    }),

  publishRoster: (year: number, month: number) =>
    request<HydratedRoster>(`/api/rosters/${year}/${month}/publish`, { method: 'POST' }),

  resetSeed: () => request<{ status: string }>('/api/admin/reset-seed', { method: 'POST' }),
};

export const masterApi = {
  getOverview: () => request<MasterOverview>('/api/master/overview'),

  createEmployee: (payload: {
    name: string;
    email: string;
    role: 'AGENT' | 'POD_LEAD' | 'FLOATER';
    podId: string;
    defaultWeeklyOff: number;
    preferredWeeklyOff: number | null;
    maxDailyBrands: number;
    skillProcessIds: string[];
  }) =>
    request('/api/master/employees', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateEmployee: (
    id: string,
    payload: Partial<{
      role: 'AGENT' | 'POD_LEAD' | 'FLOATER';
      defaultWeeklyOff: number;
      preferredWeeklyOff: number | null;
      maxDailyBrands: number;
    }>
  ) =>
    request(`/api/master/employees/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  createBrand: (payload: {
    name: string;
    processes: {
      processId: string;
      calendarRule: 'DAYS_365' | 'NO_PUBLIC_HOLIDAYS' | 'NO_SUNDAYS_OR_HOLIDAYS';
      minStaffDefault: number;
    }[];
  }) =>
    request('/api/master/brands', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateBrandProcess: (
    id: string,
    payload: {
      calendarRule?: 'DAYS_365' | 'NO_PUBLIC_HOLIDAYS' | 'NO_SUNDAYS_OR_HOLIDAYS';
      minStaffDefault?: number;
    }
  ) =>
    request(`/api/master/brand-processes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  addAssignment: (payload: { employeeId: string; brandProcessId: string }) =>
    request('/api/master/assignments', {
      method: 'POST',
      body: JSON.stringify({ ...payload, isPrimary: true }),
    }),

  removeAssignment: (id: string) =>
    request<void>(`/api/master/assignments/${id}`, { method: 'DELETE' }),

  addHoliday: (payload: { date: string; name: string }) =>
    request('/api/master/holidays', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteHoliday: (id: string) =>
    request<void>(`/api/master/holidays/${id}`, { method: 'DELETE' }),
};