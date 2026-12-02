// server/src/routes/masterRoutes.ts
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';

export const masterRouter = Router();

const fromIsoDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

// Fetch all master configuration tables for the Config page
masterRouter.get('/overview', async (_req, res, next) => {
  try {
    const [pods, processes, employees, brands, publicHolidays] = await Promise.all([
      prisma.pod.findMany({ include: { lead: true }, orderBy: { name: 'asc' } }),
      prisma.process.findMany({ orderBy: { code: 'asc' } }),
      prisma.employee.findMany({
        include: { pod: true, skills: { include: { process: true } }, assignments: true },
        orderBy: { name: 'asc' },
      }),
      prisma.brand.findMany({
        include: {
          brandProcesses: {
            include: { process: true, assignments: { include: { employee: true } } },
          },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.publicHoliday.findMany({ orderBy: { date: 'asc' } }),
    ]);

    res.json({
      pods,
      processes,
      employees,
      brands,
      publicHolidays: publicHolidays.map((h) => ({
        id: h.id,
        name: h.name,
        date: h.date.toISOString().slice(0, 10),
      })),
    });
  } catch (err) {
    next(err);
  }
});

// Create Employee + Process Skills
masterRouter.post('/employees', async (req, res, next) => {
  try {
    const body = z
      .object({
        name: z.string().min(2),
        email: z.string().email(),
        role: z.enum(['AGENT', 'POD_LEAD', 'FLOATER']).default('AGENT'),
        podId: z.string().min(1),
        defaultWeeklyOff: z.number().int().min(0).max(6).default(0),
        preferredWeeklyOff: z.number().int().min(0).max(6).nullable().optional(),
        maxDailyBrands: z.number().int().min(1).max(5).default(1),
        skillProcessIds: z.array(z.string()).default([]),
      })
      .parse(req.body);

    const emp = await prisma.employee.create({
      data: {
        name: body.name,
        email: body.email,
        role: body.role,
        podId: body.podId,
        defaultWeeklyOff: body.defaultWeeklyOff,
        preferredWeeklyOff: body.preferredWeeklyOff ?? null,
        maxDailyBrands: body.maxDailyBrands,
        skills: {
          create: body.skillProcessIds.map((processId) => ({ processId })),
        },
      },
      include: { skills: true },
    });

    res.status(201).json(emp);
  } catch (err) {
    next(err);
  }
});

// Edit employee weekly off, preference, role, or maxDailyBrands dynamically
masterRouter.patch('/employees/:id', async (req, res, next) => {
  try {
    const body = z
      .object({
        role: z.enum(['AGENT', 'POD_LEAD', 'FLOATER']).optional(),
        podId: z.string().min(1).optional(),
        defaultWeeklyOff: z.number().int().min(0).max(6).optional(),
        preferredWeeklyOff: z.number().int().min(0).max(6).nullable().optional(),
        maxDailyBrands: z.number().int().min(1).max(5).optional(),
        isActive: z.boolean().optional(),
      })
      .parse(req.body);

    const updated = await prisma.employee.update({
      where: { id: req.params.id },
      data: body,
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// Create Brand with initial BrandProcess rules
masterRouter.post('/brands', async (req, res, next) => {
  try {
    const body = z
      .object({
        name: z.string().min(2),
        processes: z
          .array(
            z.object({
              processId: z.string().min(1),
              calendarRule: z.enum(['DAYS_365', 'NO_PUBLIC_HOLIDAYS', 'NO_SUNDAYS_OR_HOLIDAYS']),
              shiftSlot: z.enum(['GENERAL', 'MORNING', 'EVENING', 'NIGHT']).default('GENERAL'),
              minStaffDefault: z.number().int().min(1).default(1),
              dayOfWeekMinStaff: z.record(z.string(), z.number().int().min(0)).optional(),
            })
          )
          .min(1),
      })
      .parse(req.body);

    const brand = await prisma.brand.create({
      data: {
        name: body.name,
        brandProcesses: {
          create: body.processes.map((p) => ({
            processId: p.processId,
            calendarRule: p.calendarRule,
            shiftSlot: p.shiftSlot,
            minStaffDefault: p.minStaffDefault,
            dayOfWeekMinStaff: p.dayOfWeekMinStaff ?? undefined,
          })),
        },
      },
      include: { brandProcesses: { include: { process: true } } },
    });

    res.status(201).json(brand);
  } catch (err) {
    next(err);
  }
});

// Update operating calendar or min staffing on an existing BrandProcess (no code change required)
masterRouter.patch('/brand-processes/:id', async (req, res, next) => {
  try {
    const body = z
      .object({
        calendarRule: z.enum(['DAYS_365', 'NO_PUBLIC_HOLIDAYS', 'NO_SUNDAYS_OR_HOLIDAYS']).optional(),
        shiftSlot: z.enum(['GENERAL', 'MORNING', 'EVENING', 'NIGHT']).optional(),
        minStaffDefault: z.number().int().min(1).optional(),
        dayOfWeekMinStaff: z.record(z.string(), z.number().int().min(0)).nullable().optional(),
      })
      .parse(req.body);

    const updated = await prisma.brandProcess.update({
      where: { id: req.params.id },
      data: {
        ...(body.calendarRule && { calendarRule: body.calendarRule }),
        ...(body.shiftSlot && { shiftSlot: body.shiftSlot }),
        ...(body.minStaffDefault !== undefined && { minStaffDefault: body.minStaffDefault }),
        ...(body.dayOfWeekMinStaff !== undefined && {
          dayOfWeekMinStaff: body.dayOfWeekMinStaff ?? undefined,
        }),
      },
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// Add / Remove Employee <-> BrandProcess Assignment
masterRouter.post('/assignments', async (req, res, next) => {
  try {
    const body = z
      .object({
        employeeId: z.string().min(1),
        brandProcessId: z.string().min(1),
        isPrimary: z.boolean().default(true),
      })
      .parse(req.body);

    const assignment = await prisma.assignment.upsert({
      where: {
        employeeId_brandProcessId: {
          employeeId: body.employeeId,
          brandProcessId: body.brandProcessId,
        },
      },
      create: body,
      update: { isPrimary: body.isPrimary },
    });

    res.status(201).json(assignment);
  } catch (err) {
    next(err);
  }
});

masterRouter.delete('/assignments/:id', async (req, res, next) => {
  try {
    await prisma.assignment.delete({ where: { id: req.params.id } });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

// Add / Remove Public Holiday
masterRouter.post('/holidays', async (req, res, next) => {
  try {
    const body = z
      .object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        name: z.string().min(2),
      })
      .parse(req.body);

    const holiday = await prisma.publicHoliday.upsert({
      where: { date: fromIsoDate(body.date) },
      create: { date: fromIsoDate(body.date), name: body.name },
      update: { name: body.name },
    });

    res.status(201).json({
      id: holiday.id,
      name: holiday.name,
      date: holiday.date.toISOString().slice(0, 10),
    });
  } catch (err) {
    next(err);
  }
});

masterRouter.delete('/holidays/:id', async (req, res, next) => {
  try {
    await prisma.publicHoliday.delete({ where: { id: req.params.id } });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});