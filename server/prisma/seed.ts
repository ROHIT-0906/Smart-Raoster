import { PrismaClient, CalendarRule, EmployeeRole, LeaveType, ShiftSlot } from '@prisma/client';

const prisma = new PrismaClient();

export async function seedDatabase() {
  // Wipe in dependency-safe order so Reset Seed button works cleanly in prod
  await prisma.rosterCoverageOverride.deleteMany();
  await prisma.rosterDayStatus.deleteMany();
  await prisma.rosterMonth.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.employeeLeave.deleteMany();
  await prisma.employeeSkill.deleteMany();
  await prisma.brandProcess.deleteMany();
  await prisma.brand.deleteMany();
  await prisma.pod.updateMany({ data: { leadId: null } });
  await prisma.employee.deleteMany();
  await prisma.pod.deleteMany();
  await prisma.process.deleteMany();
  await prisma.publicHoliday.deleteMany();

  // 1. Processes
  const processes = await Promise.all([
    prisma.process.create({ data: { code: 'CS', name: 'Customer Support' } }),
    prisma.process.create({ data: { code: 'ACC', name: 'Abandoned Cart Conversions' } }),
    prisma.process.create({ data: { code: 'NDR', name: 'Non-Delivery Report Management' } }),
    prisma.process.create({ data: { code: 'RET', name: 'Retention & Escalations' } }),
  ]);
  const procByCode = Object.fromEntries(processes.map((p) => [p.code, p]));

  // 2. Pods (leadId wired after employees are created to avoid circular FK)
  const podNames = ['Pod Alpha (Beauty & Wellness)', 'Pod Beta (Apparel & Lifestyle)', 'Pod Gamma (Food & Nutrition)', 'Pod Delta (Electronics & Home)'];
  const pods = await Promise.all(podNames.map((name) => prisma.pod.create({ data: { name } })));

  // 3. 32 Employees (4 Pod Leads + 4 Floaters + 24 Agents)
  type EmpSeed = {
    name: string;
    role: EmployeeRole;
    podIdx: number;
    defaultOff: number;
    prefOff: number | null;
    maxBrands: number;
    skills: string[];
  };

  const empSeeds: EmpSeed[] = [
    // Pod Leads (4)
    { name: 'Rohan Deshmukh', role: 'POD_LEAD', podIdx: 0, defaultOff: 0, prefOff: 0, maxBrands: 2, skills: ['CS', 'ACC', 'NDR', 'RET'] },
    { name: 'Ananya Nair', role: 'POD_LEAD', podIdx: 1, defaultOff: 0, prefOff: 6, maxBrands: 2, skills: ['CS', 'ACC', 'NDR', 'RET'] },
    { name: 'Vikramjit Singh', role: 'POD_LEAD', podIdx: 2, defaultOff: 0, prefOff: 0, maxBrands: 2, skills: ['CS', 'ACC', 'NDR', 'RET'] },
    { name: 'Meera Iyer', role: 'POD_LEAD', podIdx: 3, defaultOff: 0, prefOff: 0, maxBrands: 2, skills: ['CS', 'ACC', 'NDR', 'RET'] },

    // Floaters (4 — 1 per pod, maxDailyBrands=2, staggered mid-week offs)
    { name: 'Karan Malhotra', role: 'FLOATER', podIdx: 0, defaultOff: 2, prefOff: 2, maxBrands: 2, skills: ['CS', 'ACC', 'NDR'] },
    { name: 'Sneha Joshi', role: 'FLOATER', podIdx: 1, defaultOff: 3, prefOff: 3, maxBrands: 2, skills: ['CS', 'ACC', 'NDR', 'RET'] },
    { name: 'Arjun Reddy', role: 'FLOATER', podIdx: 2, defaultOff: 4, prefOff: 4, maxBrands: 2, skills: ['CS', 'ACC', 'NDR'] },
    { name: 'Pooja Verma', role: 'FLOATER', podIdx: 3, defaultOff: 1, prefOff: 1, maxBrands: 2, skills: ['CS', 'ACC', 'NDR', 'RET'] },

    // Agents for 13 Single-Resource Brands (12 agents — Neha covers 2 smaller brands to demo multi-brand blast radius)
    { name: 'Aarav Sharma', role: 'AGENT', podIdx: 0, defaultOff: 0, prefOff: 0, maxBrands: 1, skills: ['CS', 'ACC', 'NDR'] },
    { name: 'Diya Patel', role: 'AGENT', podIdx: 0, defaultOff: 1, prefOff: 0, maxBrands: 1, skills: ['CS', 'ACC', 'NDR'] },
    { name: 'Kabir Mehta', role: 'AGENT', podIdx: 0, defaultOff: 0, prefOff: 6, maxBrands: 1, skills: ['CS', 'NDR'] },
    { name: 'Riya Chatterjee', role: 'AGENT', podIdx: 0, defaultOff: 2, prefOff: 2, maxBrands: 1, skills: ['CS', 'ACC', 'RET'] },
    { name: 'Siddharth Rao', role: 'AGENT', podIdx: 1, defaultOff: 0, prefOff: 0, maxBrands: 1, skills: ['CS', 'ACC', 'NDR'] },
    { name: 'Tanvi Kulkarni', role: 'AGENT', podIdx: 1, defaultOff: 3, prefOff: 0, maxBrands: 1, skills: ['CS', 'ACC'] },
    { name: 'Neha Kulkarni', role: 'AGENT', podIdx: 1, defaultOff: 0, prefOff: 0, maxBrands: 2, skills: ['CS', 'ACC', 'NDR'] }, // Multi-brand agent!
    { name: 'Aditya Pillai', role: 'AGENT', podIdx: 2, defaultOff: 0, prefOff: 0, maxBrands: 1, skills: ['CS', 'ACC', 'NDR'] },
    { name: 'Ishita Banerjee', role: 'AGENT', podIdx: 2, defaultOff: 4, prefOff: 4, maxBrands: 1, skills: ['CS', 'RET'] },
    { name: 'Pranav Gupta', role: 'AGENT', podIdx: 2, defaultOff: 0, prefOff: 0, maxBrands: 1, skills: ['CS', 'ACC', 'NDR'] },
    { name: 'Nisha Menon', role: 'AGENT', podIdx: 3, defaultOff: 5, prefOff: 0, maxBrands: 1, skills: ['CS', 'ACC', 'NDR'] },
    { name: 'Harshvardhan Tiwari', role: 'AGENT', podIdx: 3, defaultOff: 0, prefOff: 0, maxBrands: 1, skills: ['CS', 'NDR'] },

    // Agents for 3 Multi-Resource Brands (12 agents across 3 flagship accounts)
    // Flagship 1 (GlowRoot Naturals — 4 agents: 2 share 365-day CS, 1 ACC, 1 NDR)
    { name: 'Shreya Kapoor', role: 'AGENT', podIdx: 0, defaultOff: 1, prefOff: 0, maxBrands: 1, skills: ['CS', 'RET'] },
    { name: 'Manish Yadav', role: 'AGENT', podIdx: 0, defaultOff: 2, prefOff: 0, maxBrands: 1, skills: ['CS', 'ACC'] },
    { name: 'Kavya Krishnan', role: 'AGENT', podIdx: 0, defaultOff: 0, prefOff: 0, maxBrands: 1, skills: ['ACC', 'RET'] },
    { name: 'Devansh Jain', role: 'AGENT', podIdx: 0, defaultOff: 0, prefOff: 6, maxBrands: 1, skills: ['NDR', 'CS'] },

    // Flagship 2 (UrbanLoom Apparel — 4 agents: 3 share CS with minStaff=2, 1 handles ACC+NDR)
    { name: 'Ritika Saxena', role: 'AGENT', podIdx: 1, defaultOff: 1, prefOff: 0, maxBrands: 1, skills: ['CS'] },
    { name: 'Yashwant Gowda', role: 'AGENT', podIdx: 1, defaultOff: 3, prefOff: 3, maxBrands: 1, skills: ['CS'] },
    { name: 'Sanya Mirza', role: 'AGENT', podIdx: 1, defaultOff: 5, prefOff: 5, maxBrands: 1, skills: ['CS', 'RET'] },
    { name: 'Nikhil Bhosale', role: 'AGENT', podIdx: 1, defaultOff: 0, prefOff: 0, maxBrands: 1, skills: ['ACC', 'NDR'] },

    // Flagship 3 (VoltEdge Audio — 4 agents: 2 share 365-day CS, 2 share NDR/ACC)
    { name: 'Tanya Choudhary', role: 'AGENT', podIdx: 3, defaultOff: 2, prefOff: 2, maxBrands: 1, skills: ['CS', 'RET'] },
    { name: 'Omkar Sawant', role: 'AGENT', podIdx: 3, defaultOff: 4, prefOff: 4, maxBrands: 1, skills: ['CS'] },
    { name: 'Bhavna Chauhan', role: 'AGENT', podIdx: 3, defaultOff: 0, prefOff: 0, maxBrands: 1, skills: ['ACC', 'NDR'] },
    { name: 'Gaurav Mishra', role: 'AGENT', podIdx: 3, defaultOff: 6, prefOff: 6, maxBrands: 1, skills: ['NDR', 'CS'] },
  ];

  const createdEmps = new Map<string, string>();
  for (const e of empSeeds) {
    const email = `${e.name.toLowerCase().replace(/\s+/g, '.')}@datastraw-ops.demo`;
    const emp = await prisma.employee.create({
      data: {
        name: e.name,
        email,
        role: e.role,
        podId: pods[e.podIdx].id,
        defaultWeeklyOff: e.defaultOff,
        preferredWeeklyOff: e.prefOff,
        maxDailyBrands: e.maxBrands,
        skills: {
          create: e.skills.map((code) => ({ processId: procByCode[code].id })),
        },
      },
    });
    createdEmps.set(e.name, emp.id);
    if (e.role === 'POD_LEAD') {
      await prisma.pod.update({ where: { id: pods[e.podIdx].id }, data: { leadId: emp.id } });
    }
  }

  // Helper to create Brand + BrandProcesses + Assignments cleanly
  async function createBrandWithSetup(config: {
    name: string;
    processes: {
      code: string;
      rule: CalendarRule;
      minStaff?: number;
      dayOfWeekMinStaff?: Record<string, number>;
      shift?: ShiftSlot;
      agents: string[];
    }[];
  }) {
    const brand = await prisma.brand.create({ data: { name: config.name } });
    for (const p of config.processes) {
      const bp = await prisma.brandProcess.create({
        data: {
          brandId: brand.id,
          processId: procByCode[p.code].id,
          calendarRule: p.rule,
          shiftSlot: p.shift ?? 'GENERAL',
          minStaffDefault: p.minStaff ?? 1,
          dayOfWeekMinStaff: p.dayOfWeekMinStaff ?? undefined,
        },
      });
      for (const agentName of p.agents) {
        await prisma.assignment.create({
          data: {
            employeeId: createdEmps.get(agentName)!,
            brandProcessId: bp.id,
            isPrimary: true,
          },
        });
      }
    }
  }

  // 4. 13 Single-Resource Brands (~81% of 16 brands)
  const singleBrands: { name: string; agent: string; procs: [string, CalendarRule][] }[] = [
    { name: 'VedaSkin Botanicals', agent: 'Aarav Sharma', procs: [['CS', 'DAYS_365'], ['ACC', 'NO_PUBLIC_HOLIDAYS'], ['NDR', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    { name: 'PureSutra Oils', agent: 'Diya Patel', procs: [['CS', 'DAYS_365'], ['ACC', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    { name: 'AuraMist Fragrances', agent: 'Kabir Mehta', procs: [['CS', 'NO_SUNDAYS_OR_HOLIDAYS'], ['NDR', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    { name: 'KayaBloom Ayurveda', agent: 'Riya Chatterjee', procs: [['CS', 'NO_PUBLIC_HOLIDAYS'], ['ACC', 'NO_PUBLIC_HOLIDAYS'], ['RET', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    { name: 'ThreadCraft Denim', agent: 'Siddharth Rao', procs: [['CS', 'NO_SUNDAYS_OR_HOLIDAYS'], ['ACC', 'NO_SUNDAYS_OR_HOLIDAYS'], ['NDR', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    { name: 'SoleStride Sneakers', agent: 'Tanvi Kulkarni', procs: [['CS', 'DAYS_365'], ['ACC', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    // Neha Kulkarni manages TWO single-resource brands (tests cross-brand impact on leave!)
    { name: 'LinenVerse Home', agent: 'Neha Kulkarni', procs: [['CS', 'NO_SUNDAYS_OR_HOLIDAYS'], ['NDR', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    { name: 'DriftCarry Bags', agent: 'Neha Kulkarni', procs: [['CS', 'NO_PUBLIC_HOLIDAYS'], ['ACC', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    { name: 'NutriPulse Snacks', agent: 'Aditya Pillai', procs: [['CS', 'NO_SUNDAYS_OR_HOLIDAYS'], ['ACC', 'NO_SUNDAYS_OR_HOLIDAYS'], ['NDR', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    { name: 'RoastCraft Coffee', agent: 'Ishita Banerjee', procs: [['CS', 'DAYS_365'], ['RET', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    { name: 'MilletBox Organics', agent: 'Pranav Gupta', procs: [['CS', 'NO_PUBLIC_HOLIDAYS'], ['NDR', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    { name: 'LuminaSmart Lights', agent: 'Nisha Menon', procs: [['CS', 'DAYS_365'], ['ACC', 'NO_PUBLIC_HOLIDAYS'], ['NDR', 'NO_SUNDAYS_OR_HOLIDAYS']] },
    { name: 'BreezeNest Fans', agent: 'Harshvardhan Tiwari', procs: [['CS', 'NO_SUNDAYS_OR_HOLIDAYS'], ['NDR', 'NO_SUNDAYS_OR_HOLIDAYS']] },
  ];

  for (const sb of singleBrands) {
    await createBrandWithSetup({
      name: sb.name,
      processes: sb.procs.map(([code, rule]) => ({ code, rule, agents: [sb.agent] })),
    });
  }

  // 5. 3 Multi-Resource Flagship Brands (~19% of 16 brands)
  await createBrandWithSetup({
    name: 'GlowRoot Naturals',
    processes: [
      { code: 'CS', rule: 'DAYS_365', minStaff: 1, dayOfWeekMinStaff: { '6': 2 }, agents: ['Shreya Kapoor', 'Manish Yadav'] },
      { code: 'ACC', rule: 'NO_PUBLIC_HOLIDAYS', minStaff: 1, agents: ['Kavya Krishnan'] },
      { code: 'NDR', rule: 'NO_SUNDAYS_OR_HOLIDAYS', minStaff: 1, agents: ['Devansh Jain'] },
    ],
  });

  await createBrandWithSetup({
    name: 'UrbanLoom Apparel',
    processes: [
      { code: 'CS', rule: 'DAYS_365', minStaff: 2, agents: ['Ritika Saxena', 'Yashwant Gowda', 'Sanya Mirza'] },
      { code: 'ACC', rule: 'NO_SUNDAYS_OR_HOLIDAYS', minStaff: 1, agents: ['Nikhil Bhosale'] },
      { code: 'NDR', rule: 'NO_SUNDAYS_OR_HOLIDAYS', minStaff: 1, agents: ['Nikhil Bhosale'] },
    ],
  });

  await createBrandWithSetup({
    name: 'VoltEdge Audio',
    processes: [
      { code: 'CS', rule: 'DAYS_365', minStaff: 1, agents: ['Tanya Choudhary', 'Omkar Sawant'] },
      { code: 'ACC', rule: 'NO_PUBLIC_HOLIDAYS', minStaff: 1, agents: ['Bhavna Chauhan'] },
      { code: 'NDR', rule: 'NO_PUBLIC_HOLIDAYS', minStaff: 1, agents: ['Bhavna Chauhan', 'Gaurav Mishra'] },
    ],
  });

  // 6. Public Holidays (Dec 2026 & Jan 2027)
  await prisma.publicHoliday.createMany({
    data: [
      { date: new Date('2026-12-25'), name: 'Christmas Day' },
      { date: new Date('2027-01-01'), name: 'New Year Day' },
      { date: new Date('2027-01-26'), name: 'Republic Day' },
    ],
  });

  // 7. Pre-seeded Leaves & Comp-Offs for Dec 2026
  await prisma.employeeLeave.createMany({
    data: [
      {
        employeeId: createdEmps.get('Aarav Sharma')!,
        startDate: new Date('2026-12-10'),
        endDate: new Date('2026-12-11'),
        type: LeaveType.PLANNED_LEAVE,
        reason: 'Family wedding',
      },
      {
        employeeId: createdEmps.get('Ritika Saxena')!,
        startDate: new Date('2026-12-15'),
        endDate: new Date('2026-12-16'),
        type: LeaveType.COMP_OFF,
        reason: 'Comp-off for Diwali support shift',
      },
      {
        employeeId: createdEmps.get('Neha Kulkarni')!,
        startDate: new Date('2026-12-18'),
        endDate: new Date('2026-12-18'),
        type: LeaveType.PLANNED_LEAVE,
        reason: 'Personal appointment',
      },
    ],
  });

  console.log('Seed complete: 4 pods, 32 employees, 16 brands (13 single / 3 multi), holidays & leaves.');
}

if (require.main === module) {
  seedDatabase()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}