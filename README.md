# Smart Roster Engine

A full-stack workforce scheduling, constraint validation, and mid-month change impact engine built for multi-brand D2C operations teams managing mixed single-resource and shared-process coverage rules.

- **Live App:** https://smart-roster-engine.vercel.app
- **API Health:** https://smart-roster-api-fh7d.onrender.com/api/health
- **Demo Video:** https://drive.google.com/file/d/1vc6clUAVyZGwP8kyfSicSLdRz3UwYoI-/view?usp=drive_link

> **Note on Hosting:** The Express API runs on Render's free tier and spins down after 15 minutes of inactivity. The first request after an idle period may take 30–50 seconds to cold-start before responding normally.

---

## Architecture & Tech Stack

Monorepo layout sharing strict domain contracts (`shared/types.ts`) across backend and frontend:

```text
├── shared/          # Shared TypeScript domain interfaces & violation contracts
├── server/          # Node.js, Express, TypeScript, Prisma ORM, PostgreSQL (Supabase)
│   └── src/
│       ├── engine/  # Pure deterministic generator, validator, backup scorer, change simulator
│       ├── repos/   # Roster hydration & transactional persistence
│       └── routes/  # /api/rosters and /api/master CRUD endpoints
└── client/          # React, TypeScript, Vite, Tailwind CSS v4 (5 stakeholder views + /config)
```

### Core Capabilities Implemented
- **Seeded Realistic Topology:** 4 pods, 32 employees (`AGENT`, `POD_LEAD`, `FLOATER`), 16 brands (13 single-resource / 3 multi-resource; ~80% / ~20% split), and 40 brand-processes with distinct operating calendars (`DAYS_365`, `NO_PUBLIC_HOLIDAYS`, `NO_SUNDAYS_OR_HOLIDAYS`) and day-of-week staffing minimums (e.g., `GlowRoot Naturals · CS` requiring 2 agents on Saturdays).
- **Deterministic Generation & Live Validation:** Generates monthly rosters with optional floater auto-patching and evaluates `HARD` vs. `SOFT` violations on every read and mutation.
- **5 Stakeholder Views:** Brand Coverage, Company-Wide, Pod-Wise, Process-Wise, and Employee-Wise grids with inline day-status editing.
- **Post-Generation Change Simulator:** Applies mid-month leave surgically without regenerating untouched rows, surfaces cross-brand blast radius (e.g., an agent spanning multiple brands), ranks `WORKING` backup candidates, and supports 1-click assignment and removal.
- **Dynamic Runtime Configuration (`/config`):** Add or edit brands, process rules, employees, assignments, and public holidays without code changes; rule updates re-evaluate active rosters immediately.

---

## Local Setup

### Prerequisites
- Node.js 20+
- PostgreSQL database (Supabase or local Postgres)

### 1. Clone & Configure Environment
```bash
git clone git@github.com:ROHIT-0906/Smart-Raoster.git
cd "Smart roaster"
```

Create `server/.env` (see `server/.env.example`):
```env
PORT=4000
DATABASE_URL="postgresql://..."   # Pooled connection (e.g., Supabase port 6543 with ?pgbouncer=true)
DIRECT_URL="postgresql://..."     # Direct connection (e.g., Supabase port 5432 for Prisma schema pushes)
CLIENT_ORIGIN="http://localhost:5173"
```

Create `client/.env` (see `client/.env.example`):
```env
VITE_API_URL=http://localhost:4000
```

### 2. Install, Push Schema, Seed, Test & Run Backend
```bash
cd server
npm install
npm run db:push
npm run db:seed
npm test
npm run dev
```

### 3. Install & Run Frontend
```bash
cd ../client
npm install
npm run dev
```

Open `http://localhost:5173`.

---

## Tell Us How You Think

### 1. How did you model employees, brands, processes, pods, and their relationships?
I modeled the domain in two cleanly separated relational layers in PostgreSQL (via Prisma):

- **Static Operational Graph:**
  - `Pod` groups `Employee` records (with a designated `POD_LEAD` and roles `AGENT`, `POD_LEAD`, or `FLOATER`). Each employee carries `defaultWeeklyOff`, `preferredWeeklyOff`, `maxDailyBrands`, and a many-to-many skill map (`EmployeeSkill` → `Process`).
  - `Brand` and `Process` (`CS`, `NDR`, `ACC`, etc.) join through **`BrandProcess`**, which acts as the true **demand unit**. Calendar rules (`DAYS_365`, `NO_PUBLIC_HOLIDAYS`, `NO_SUNDAYS_OR_HOLIDAYS`), `shiftSlot`, `minStaffDefault`, and `dayOfWeekMinStaff` live on `BrandProcess`—not on `Brand`—because one brand frequently runs CS 365 days while keeping Accounts/NDR off on Sundays and public holidays.
  - `Assignment` maps employees to `BrandProcess` units (`isPrimary`), supporting both 1-to-many (one agent owning multiple processes/brands) and many-to-many (shared multi-agent processes).
- **Dynamic Monthly Schedule (Split Persistence):**
  - Instead of storing a bloated flat table of `(date, employeeId, brandProcessId)`, monthly state is split into **`RosterDayStatus`** (one row per employee per day: `WORKING`, `WEEKLY_OFF`, `PLANNED_LEAVE`, `SICK_LEAVE`, `COMP_OFF`) and sparse **`RosterCoverageOverride`** rows (`BACKUP_ASSIGNED` for a specific `(date, brandProcessId, employeeId)`).
  - **Why this tradeoff matters:** An employee's physical availability is a single source of truth per day. When a multi-brand employee takes mid-month leave, flipping one `RosterDayStatus` row atomically reflects across every brand-process they own—eliminating partial-update drift and keeping backup patches isolated, auditable, and cleanly reversible.

### 2. How does your system generate a roster and determine whether it satisfies the required constraints?
Generation and validation are decoupled into pure, deterministic engine modules (`server/src/engine/`):

- **Generation (`generator.ts`):**
  1. Initializes each employee's 30/31-day baseline from approved leaves, comp-offs, and weekly-off rules.
  2. For multi-agent processes, staggers weekly offs across teammates so mandatory off-days do not collide on the same date.
  3. Optionally executes a scored **Auto-Assign Floaters** pass that inspects remaining coverage gaps and inserts `RosterCoverageOverride` rows using only eligible `WORKING` candidates (prioritizing `FLOATER` role, process skill match, same pod, and remaining daily brand capacity).
- **Validation (`validator.ts`):**
  - A single stateless function, `validateRoster()`, runs on every roster hydration, manual cell edit, leave simulation, and `/config` rule mutation.
  - For every `(date, BrandProcess)`, it evaluates the active operating calendar (checking Sundays and `PublicHoliday` records), computes required headcount (including `dayOfWeekMinStaff` overrides), aggregates active `WORKING` primaries plus `BACKUP_ASSIGNED` overrides, and emits typed `HARD` and `SOFT` violations.
  - Because validation is computed live from normalized state rather than cached stale flags, changing a brand process from `Mon–Sat` to `365 Days` in `/config` exposes new Sunday gaps immediately without forcing a full roster regeneration.

### 3. How did you handle the difference between single-resource brands and brands with multiple employees?
They represent two fundamentally different mathematical regimes:

- **Multi-Employee Processes (~20% of brands):** Because 2+ primaries share the demand unit, the generator can satisfy both mandatory weekly offs and continuous coverage internally by **staggering off-days** across the team (e.g., Agent A off Sunday, Agent B off Tuesday) while respecting peak-day minimums such as `GlowRoot Naturals · CS` requiring 2 staff on Saturdays.
- **Single-Resource Brands (~80% of brands):** One primary agent cannot legally or sustainably work 31 consecutive days on a `DAYS_365` or `NO_PUBLIC_HOLIDAYS` process. The engine never strips an employee's mandatory weekly off to fake 100% coverage. Instead, it honors the primary's off-day, explicitly detects the resulting `0/1` coverage gap, and resolves it through the **override layer**—either automatically via the `FLOATER` pool (rendered as `1/1*` in the Brand grid) or manually via ranked backup assignment.

### 4. What happens when an employee manages all processes for a brand but is unavailable on a required working day?
Because availability lives on `RosterDayStatus` and demand lives on `BrandProcess`, marking that employee unavailable (via weekly off, inline edit, or `+ Mid-Month Leave`) triggers a deterministic cascade:

1. **Surgical Update:** Only that employee's affected `RosterDayStatus` rows are modified; all other 31 employees' schedules remain untouched.
2. **Cross-Brand Blast Radius Detection:** `ChangeSimulator` compares `validateRoster()` before and after the change and isolates every newly created `HARD` `CRITICAL_COVERAGE_GAP` across *all* processes and brands the employee owns (for example, marking `Neha Kulkarni` on leave simultaneously flags gaps on both `LinenVerse Home` and `DriftCarry Bags`).
3. **Ranked Backup Recovery:** For every affected `(date, BrandProcess)`, the backup scorer filters strictly to employees whose status on that date is `WORKING` (never cannibalizing someone's weekly off or leave), ranks them by `FLOATER` priority, process skill match, same-pod affinity, and daily brand headroom (`maxDailyBrands`), and exposes 1-click **Assign Backup** (plus 1-click **Remove** in the `Overrides` tab).

### 5. How does your system handle conflicting requirements or insufficient staffing?
The system enforces an explicit **Hard vs. Soft constraint hierarchy** and refuses to silently hide infeasible math:

- **HARD Violations (Publish Blockers):** `CRITICAL_COVERAGE_GAP` (`0` active staff on an operating process), `UNDERSTAFFED_PROCESS` (active staff below required minimum), leave/working clashes, and incompatible shift assignments. The engine does not fabricate a zero-conflict schedule by forcing agents to work 31 days or violating leaves. For instance, on the seeded December 2026 dataset, even with `Auto-Assign Floaters` enabled and 47 overrides applied, 16 `HARD` conflicts remain because genuine headcount, skill, and shift capacity across the team is exhausted. Exposing those 16 gaps accurately tells operations leadership *where* they need cross-training, shift realignment, or hiring—rather than hiding operational risk behind a green dashboard.
- **SOFT Warnings (Visible Tradeoffs):** Exceeding `maxDailyBrands` or overriding an employee's `preferredWeeklyOff` (22 warnings on the seeded December 2026 baseline). These are surfaced in the `SOFT` tab so managers can make conscious workload tradeoffs without halting operations.

### 6. Which parts of the process did you automate, and which did you leave under human control? Why?
- **Automated:** Deterministic monthly baseline generation, multi-calendar/holiday rule resolution, multi-agent off-day staggering, optional floater gap-patching, full-month `HARD`/`SOFT` constraint validation, mid-month blast-radius diffing, and backup candidate scoring.
- **Human-Controlled:** Approving/applying mid-month leaves, choosing whether to accept a `SOFT` capacity overload when patching an urgent gap, manual day-status edits, adding/reverting specific backup overrides, modifying brand rules in `/config`, and final `Publish` approval.
- **Why:** Deterministic math and exhaustive conflict scanning are error-prone for humans across 32 employees × 40 demand units × 31 days (~39,680 implicit checks per month), so computers should own them completely. Conversely, exception handling involves off-system context—client SLA sensitivity, agent fatigue, or verbal shift swaps—that no database captures. Automation surfaces exact truth and ranked options; humans make the final accountability call.

### 7. If the company doubled its team and brand count, what would you change about your solution?
Scaling to 64+ employees, 32+ brands, and ~80 brand-processes (~160,000 cell/rule checks) exposes four specific bottlenecks I would address:

1. **Incremental Validation & Caching:** Currently `getRoster` hydrates the full month and re-runs `validateRoster()` across all 31 days on every read/write. At 2× scale, I would cache hydrated month snapshots in Redis (invalidated per `rosterMonthId` on write) and scope single-day edits to re-validate only affected dates instead of scanning the whole month.
2. **Global Constraint Optimization:** The current greedy floater pass allocates backups sequentially by date/gap, which can strand a specialized floater on an easy gap while leaving a harder skill gap unfilled. At 2× scale, I would replace greedy patching with a bounded constraint solver (CP-SAT / min-cost max-flow) to optimize floater allocation globally across pods and weeks.
3. **Database Indexing & Concurrency:** Add composite indexes on `(rosterMonthId, date, employeeId)` and introduce optimistic locking (`version` column on `RosterMonth`) so two ops managers editing the same month simultaneously cannot overwrite each other's changes.
4. **Frontend Virtualization:** Render the 31-day matrix using windowed virtualization (`@tanstack/react-virtual`) and default to pod-scoped queries so the DOM stays responsive regardless of headcount.

### 8. If you had one additional week to work on this, what would you improve first?
Ordered by operational leverage:

1. **Day-of-Week Staffing UI in `/config`:** The database schema, seed data, and engine already enforce `dayOfWeekMinStaff` (e.g., Saturday = 2 on `GlowRoot Naturals · CS`), but `/config` currently edits `minStaffDefault` only. Exposing per-weekday staffing rules in the UI closes the last config gap.
2. **Cross-Month Fairness & Burnout Tracking:** Track rolling consecutive working days (flagging >6 consecutive shifts across month boundaries) and weekend-off rotation fairness so the same agents are not repeatedly assigned Sunday shifts.
3. **Immutable Audit Log & Optimistic Locking:** Record who modified each `RosterDayStatus` or `RosterCoverageOverride`, when, and why—essential once multiple pod leads share edit access.
4. **API & Infrastructure Hardening:** Refactor `DELETE /api/rosters/:year/:month/overrides` from a JSON request body to `DELETE /api/rosters/:year/:month/overrides/:overrideId` (eliminating reverse-proxy body-stripping risk), move the backend off a cold-starting free tier, and add automated Playwright E2E tests covering all 5 views and the leave-impact workflow.
