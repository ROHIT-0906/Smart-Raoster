// server/src/routes/rosterRoutes.ts
import { Router } from 'express';
import { z } from 'zod';
import { rankBackupCandidates } from '../engine/backups';
import {
  applyLeaveSurgically,
  assignBackupOverride,
  generateAndPersistRoster,
  loadRosterSnapshot,
  updateSingleDayStatus,
} from '../repositories/rosterRepo';
import { prisma } from '../lib/prisma';

export const rosterRouter = Router();

const monthParamsSchema = z.object({
  year: z.coerce.number().int().min(2024).max(2035),
  month: z.coerce.number().int().min(1).max(12),
});

// 1. Fetch hydrated roster + live validation (powers all 5 views on the frontend)
rosterRouter.get('/:year/:month', async (req, res, next) => {
  try {
    const { year, month } = monthParamsSchema.parse(req.params);
    const data = await loadRosterSnapshot(year, month);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// 2. Generate (or regenerate) a monthly roster
rosterRouter.post('/:year/:month/generate', async (req, res, next) => {
  try {
    const { year, month } = monthParamsSchema.parse(req.params);
    const { autoAssignFloaters } = z
      .object({ autoAssignFloaters: z.boolean().optional().default(false) })
      .parse(req.body ?? {});
    const data = await generateAndPersistRoster(year, month, autoAssignFloaters);
    res.status(201).json(data);
  } catch (err) {
    next(err);
  }
});

// 3. Surgically apply a mid-month leave & return before/after conflict diff + backup candidates
rosterRouter.post('/:year/:month/apply-leave', async (req, res, next) => {
  try {
    const { year, month } = monthParamsSchema.parse(req.params);
    const body = z
      .object({
        employeeId: z.string().min(1),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        type: z.enum(['PLANNED_LEAVE', 'COMP_OFF', 'SICK_LEAVE']),
        reason: z.string().optional(),
      })
      .parse(req.body);

    const result = await applyLeaveSurgically({ year, month, ...body });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// 4. Manual single-cell status override (re-validates entire month automatically)
rosterRouter.patch('/:year/:month/day-status', async (req, res, next) => {
  try {
    const { year, month } = monthParamsSchema.parse(req.params);
    const body = z
      .object({
        employeeId: z.string().min(1),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        status: z.enum(['WORKING', 'WEEKLY_OFF', 'PUBLIC_HOLIDAY', 'PLANNED_LEAVE', 'COMP_OFF']),
        note: z.string().optional(),
      })
      .parse(req.body);

    const updated = await updateSingleDayStatus({ year, month, ...body });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// 5. Query ranked WORKING backup candidates for a specific gap cell
rosterRouter.get('/:year/:month/backups', async (req, res, next) => {
  try {
    const { year, month } = monthParamsSchema.parse(req.params);
    const { date, brandProcessId } = z
      .object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        brandProcessId: z.string().min(1),
      })
      .parse(req.query);

    const snapshot = await loadRosterSnapshot(year, month);
    const candidates = rankBackupCandidates({
      date,
      targetBrandProcessId: brandProcessId,
      employees: snapshot.employees,
      brandProcesses: snapshot.brandProcesses,
      assignments: snapshot.assignments,
      dayEntries: snapshot.dayEntries,
      overrides: snapshot.overrides,
      publicHolidays: new Set(snapshot.publicHolidays.map((h) => h.date)),
    });
    res.json({ candidates });
  } catch (err) {
    next(err);
  }
});

// 6. Assign backup override (returns HTTP 409 if candidate is WEEKLY_OFF / on leave)
rosterRouter.post('/:year/:month/overrides', async (req, res, next) => {
  try {
    const { year, month } = monthParamsSchema.parse(req.params);
    const body = z
      .object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        brandProcessId: z.string().min(1),
        employeeId: z.string().min(1),
      })
      .parse(req.body);

    const updated = await assignBackupOverride({ year, month, ...body });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// Remove a backup override
rosterRouter.delete('/:year/:month/overrides', async (req, res, next) => {
  try {
    const { year, month } = monthParamsSchema.parse(req.params);
    const body = z
      .object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        brandProcessId: z.string().min(1),
        employeeId: z.string().min(1),
      })
      .parse(req.body);

    const rm = await prisma.rosterMonth.findUnique({
      where: { year_month: { year, month } },
    });
    if (!rm) return res.status(404).json({ error: 'Roster month not found.' });

    await prisma.rosterCoverageOverride.deleteMany({
      where: {
        rosterMonthId: rm.id,
        date: new Date(`${body.date}T00:00:00.000Z`),
        brandProcessId: body.brandProcessId,
        employeeId: body.employeeId,
      },
    });

    res.json(await loadRosterSnapshot(year, month));
  } catch (err) {
    next(err);
  }
});

// 7. Publish roster (blocked if any HARD violations remain unless force=true is explicitly passed)
rosterRouter.post('/:year/:month/publish', async (req, res, next) => {
  try {
    const { year, month } = monthParamsSchema.parse(req.params);
    const snapshot = await loadRosterSnapshot(year, month);
    if (!snapshot.rosterMonthId) {
      return res.status(404).json({ error: 'Generate the roster before publishing.' });
    }
    if ((snapshot.validation?.hardViolationCount ?? 0) > 0) {
      return res.status(409).json({
        error: `Cannot publish roster with ${snapshot.validation!.hardViolationCount} unresolved HARD conflicts.`,
        hardViolations: snapshot.validation!.violations.filter((v) => v.severity === 'HARD'),
      });
    }
    await prisma.rosterMonth.update({
      where: { id: snapshot.rosterMonthId },
      data: { status: 'PUBLISHED' },
    });
    res.json(await loadRosterSnapshot(year, month));
  } catch (err) {
    next(err);
  }
});