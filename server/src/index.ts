// server/src/index.ts
import cors from 'cors';
import dotenv from 'dotenv';
import express, { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { seedDatabase } from '../prisma/seed';
import { rosterRouter } from './routes/rosterRoutes';
import { masterRouter } from './routes/masterRoutes';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 4000;

const allowedOrigins = process.env.CLIENT_ORIGIN
  ? process.env.CLIENT_ORIGIN.split(',').map((o) => o.trim().replace(/\/+$/, ''))
  : null;

const corsOptions: cors.CorsOptions = {
  origin: allowedOrigins ?? '*',
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json());

// Non-blocking health check for Render cold-start wake-up / Oracle Nginx checks
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use('/api/rosters', rosterRouter);
app.use('/api/master', masterRouter);

// One-click demo reset so evaluators can test destructive changes and reset cleanly
app.post('/api/admin/reset-seed', async (_req, res, next) => {
  try {
    await seedDatabase();
    res.json({ status: 'reset_complete' });
  } catch (err) {
    next(err);
  }
});

// Central error handler (preserves 400 Zod validation errors & 409 domain rejections)
app.use((err: Error & { statusCode?: number }, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: 'Invalid request payload', details: err.flatten() });
  }
  const status = err.statusCode ?? 500;
  res.status(status).json({ error: err.message || 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`Smart Roster API listening on port ${PORT}`);
});