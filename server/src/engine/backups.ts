import {
  EngineAssignment,
  EngineBrandProcess,
  EngineCoverageOverride,
  EngineDayEntry,
  EngineEmployee,
  ShiftSlot,
} from '../../../shared/types';
import { hasIncompatibleShifts, isOperatingDay } from './validator';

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

export interface BackupRankInput {
  date: string;
  targetBrandProcessId: string;
  employees: EngineEmployee[];
  brandProcesses: EngineBrandProcess[];
  assignments: EngineAssignment[];
  dayEntries: EngineDayEntry[];
  overrides: EngineCoverageOverride[];
  publicHolidays: Set<string>;
}

export function rankBackupCandidates(input: BackupRankInput): BackupCandidate[] {
  const bpMap = new Map(input.brandProcesses.map((bp) => [bp.id, bp]));
  const targetBp = bpMap.get(input.targetBrandProcessId);
  if (!targetBp) return [];

  // Identify pods owning this brand-process to prioritize same-pod backups
  const primaryEmpIds = new Set(
    input.assignments
      .filter((a) => a.brandProcessId === targetBp.id)
      .map((a) => a.employeeId)
  );
  const empMap = new Map(input.employees.map((e) => [e.id, e]));
  const targetPodIds = new Set(
    Array.from(primaryEmpIds)
      .map((id) => empMap.get(id)?.podId)
      .filter((p): p is string => Boolean(p))
  );

  // Already assigned (primary or backup) to this exact brand-process on this date
  const alreadyCovering = new Set<string>(primaryEmpIds);
  for (const ov of input.overrides) {
    if (ov.date === input.date && ov.brandProcessId === targetBp.id) {
      if (ov.type === 'BACKUP_ASSIGNED') alreadyCovering.add(ov.employeeId);
      if (ov.type === 'REMOVED') alreadyCovering.delete(ov.employeeId);
    }
  }

  // Day status lookup
  const statusMap = new Map<string, EngineDayEntry['status']>();
  for (const e of input.dayEntries) {
    if (e.date === input.date) statusMap.set(e.employeeId, e.status);
  }

  // Compute each employee's active brands and shifts on `input.date`
  const empBrands = new Map<string, Set<string>>();
  const empShifts = new Map<string, Set<ShiftSlot>>();

  const recordLoad = (empId: string, bp: EngineBrandProcess) => {
    if (!empBrands.has(empId)) empBrands.set(empId, new Set());
    if (!empShifts.has(empId)) empShifts.set(empId, new Set());
    empBrands.get(empId)!.add(bp.brandId);
    empShifts.get(empId)!.add(bp.shiftSlot);
  };

  for (const a of input.assignments) {
    if (statusMap.get(a.employeeId) !== 'WORKING') continue;
    const bp = bpMap.get(a.brandProcessId);
    if (bp && isOperatingDay(bp, input.date, input.publicHolidays)) {
      recordLoad(a.employeeId, bp);
    }
  }
  for (const ov of input.overrides) {
    if (ov.date !== input.date || ov.type !== 'BACKUP_ASSIGNED') continue;
    if (statusMap.get(ov.employeeId) !== 'WORKING') continue;
    const bp = bpMap.get(ov.brandProcessId);
    if (bp) recordLoad(ov.employeeId, bp);
  }

  const candidates: BackupCandidate[] = [];

  for (const emp of input.employees) {
    // HARD REJECTION 1: Must be WORKING today (rejects WEEKLY_OFF, PLANNED_LEAVE, COMP_OFF, PUBLIC_HOLIDAY)
    if (statusMap.get(emp.id) !== 'WORKING') continue;

    // HARD REJECTION 2: Already covering this brand-process
    if (alreadyCovering.has(emp.id)) continue;

    // HARD REJECTION 3: Shift incompatibility
    const projectedShifts = new Set(empShifts.get(emp.id) ?? []);
    projectedShifts.add(targetBp.shiftSlot);
    if (hasIncompatibleShifts(projectedShifts)) continue;

    const currentBrands = empBrands.get(emp.id) ?? new Set<string>();
    const projectedBrandCount = currentBrands.has(targetBp.brandId)
      ? currentBrands.size
      : currentBrands.size + 1;
    const willExceedCapacity = projectedBrandCount > emp.maxDailyBrands;

    const samePod = targetPodIds.has(emp.podId);
    const hasSkill = emp.skillProcessIds.includes(targetBp.processId);
    const reasons: string[] = [];
    let score = 0;

    if (emp.role === 'FLOATER') {
      score += 45;
      reasons.push('Designated Floater');
    } else if (emp.role === 'POD_LEAD') {
      score += 15;
      reasons.push('Pod Lead Escalation');
    }
    if (hasSkill) {
      score += 35;
      reasons.push(`Trained in ${targetBp.processCode}`);
    }
    if (samePod) {
      score += 20;
      reasons.push('Same Pod');
    }
    if (!willExceedCapacity) {
      score += 25;
      reasons.push(`Within brand limit (${projectedBrandCount}/${emp.maxDailyBrands})`);
    } else {
      score -= 30;
      reasons.push(`Exceeds brand limit (${projectedBrandCount}/${emp.maxDailyBrands})`);
    }

    // Prefer lower current daily brand load
    score -= currentBrands.size * 10;

    candidates.push({
      employeeId: emp.id,
      name: emp.name,
      role: emp.role,
      samePod,
      hasSkill,
      currentActiveBrands: currentBrands.size,
      maxDailyBrands: emp.maxDailyBrands,
      willExceedCapacity,
      score,
      reasons,
    });
  }

  return candidates.sort((a, b) => b.score - a.score);
}