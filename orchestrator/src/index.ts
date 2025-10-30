import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Queue, QueueEvents } from 'bullmq';
import Redis from 'ioredis';
import jwt from 'jsonwebtoken';
import pino from 'pino';

const log = pino({ level: 'info' });

const {
  ORCH_PORT = '4000',
  ORCH_JWT_SECRET = 'secret',
  QUEUE_HOST, QUEUE_PORT, QUEUE_DB, QUEUE_PASSWORD
} = process.env;

const connection = new Redis({
  host: QUEUE_HOST, port: Number(QUEUE_PORT), db: Number(QUEUE_DB),
  password: QUEUE_PASSWORD, maxRetriesPerRequest: null
});

const queue = new Queue('jobs', { connection });
const qevents = new QueueEvents('jobs', { connection });

const app = express();
app.use(express.json());

function auth(req: Request, res: Response, next: NextFunction) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'no token' });
  try { jwt.verify(token, ORCH_JWT_SECRET as string); next(); }
  catch { return res.status(401).json({ error: 'bad token' }); }
}

app.get('/health', (_req: Request, res: Response)=> res.json({ ok: true }));

type JobRequestBody = { url: string; steps?: unknown[]; proxyUrl?: string; priority?: number };

app.post('/api/job', auth, async (req: Request, res: Response) => {
  const { url, steps = [], proxyUrl = process.env.PROXY_URL, priority = 1 } = (req.body || {}) as Partial<JobRequestBody>;
  if (!url) return res.status(400).json({ error: 'url required' });

  const job = await queue.add('run', { url, steps, proxyUrl }, {
    priority, attempts: 2, backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: 5000, removeOnFail: 5000
  });
  res.json({ id: job.id });
});

app.get('/api/stats', auth, async (_req: Request, res: Response) => {
  const counts = await queue.getJobCounts();
  res.json(counts);
});

app.listen(Number(ORCH_PORT), () => log.info({ port: ORCH_PORT }, 'orchestrator up'));
