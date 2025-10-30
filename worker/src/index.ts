import 'dotenv/config';
import { Worker as BullWorker, Queue, type Job } from 'bullmq';
import Redis from 'ioredis';
import pino from 'pino';
import { chromium, Browser } from 'playwright';

const log = pino({ level: 'info' });

const {
  QUEUE_HOST, QUEUE_PORT, QUEUE_DB, QUEUE_PASSWORD,
  CONTEXTS_PER_WORKER = '3',
  JOB_CONCURRENCY = '1',
  DEFAULT_NAV_TIMEOUT_MS = '20000',
  DEFAULT_STEP_TIMEOUT_MS = '15000',
} = process.env;

const connection = new Redis({
  host: QUEUE_HOST, port: Number(QUEUE_PORT), db: Number(QUEUE_DB),
  password: QUEUE_PASSWORD, maxRetriesPerRequest: null
});

const queue = new Queue('jobs', { connection });

let browser: Browser | null = null;

async function ensureBrowser() {
  if (!browser) {
    const launchOpts: any = {
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage']
    };
    browser = await chromium.launch(launchOpts);
    log.info('browser launched');
  }
  return browser;
}

type Step =
  | { type: 'goto', url: string, waitUntil?: 'domcontentloaded'|'load'|'networkidle' }
  | { type: 'click', selector: string }
  | { type: 'fill', selector: string, value: string }
  | { type: 'waitForToast', locator?: string, timeoutMs?: number }
  | { type: 'waitForSelector', selector: string, state?: 'visible'|'attached'|'detached'|'hidden', timeoutMs?: number }
  | { type: 'screenshot', path?: string, fullPage?: boolean };

interface JobData {
  url: string;
  steps: Step[];
  proxyUrl?: string;
}

const contextsSemaphore = createSemaphore(Number(CONTEXTS_PER_WORKER));

const bw = new BullWorker<JobData>('jobs', async (job: Job<JobData>) => {
  return contextsSemaphore.run(async () => {
    const data = job.data;
    const br = await ensureBrowser();

    const context = await br.newContext({
      viewport: { width: 1280, height: 800 },
      proxy: data.proxyUrl ? { server: data.proxyUrl } : undefined
    });
    const page = await context.newPage();

    page.setDefaultNavigationTimeout(Number(DEFAULT_NAV_TIMEOUT_MS));
    page.setDefaultTimeout(Number(DEFAULT_STEP_TIMEOUT_MS));

    try {
      await page.goto(data.url, { waitUntil: 'domcontentloaded' });

      for (const step of data.steps || []) {
        if (step.type === 'goto') {
          await page.goto(step.url, { waitUntil: step.waitUntil ?? 'domcontentloaded' });
        } else if (step.type === 'click') {
          await page.locator(step.selector).click();
        } else if (step.type === 'fill') {
          await page.locator(step.selector).fill(step.value);
        } else if (step.type === 'waitForToast') {
          const loc = page.locator(step.locator ?? '[role="status"], .toast, .MuiSnackbar-root').first();
          await loc.waitFor({ state: 'visible', timeout: step.timeoutMs ?? 5000 });
        } else if (step.type === 'waitForSelector') {
          await page.locator(step.selector).waitFor({ state: step.state ?? 'visible', timeout: step.timeoutMs ?? 5000 });
        } else if (step.type === 'screenshot') {
          const path = step.path ?? `/tmp/${job.id}.png`;
          await page.screenshot({ path, fullPage: step.fullPage ?? true });
        }
      }

      const t = await page.title();
      return { ok: true, title: t };
    } catch (e: any) {
      log.error({ err: e?.message, jobId: job.id }, 'job failed');
      throw e;
    } finally {
      await context.close();
    }
  });
}, {
  connection,
  concurrency: Number(JOB_CONCURRENCY)
});

bw.on('completed', (job: Job) => log.info({ jobId: job.id }, 'completed'));
bw.on('failed',   (job: Job<JobData> | undefined, err: Error, _prev: string) =>
  log.warn({ jobId: job?.id, err: err.message }, 'failed')
);

process.on('SIGTERM', async () => {
  log.info('SIGTERM received');
  await bw.close();
  if (browser) await browser.close();
  process.exit(0);
});

function createSemaphore(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  const run = async <T>(fn: () => Promise<T>) => {
    if (active >= max) {
      await new Promise<void>(resolve => queue.push(resolve));
    }
    active++;
    try { return await fn(); }
    finally {
      active--;
      const next = queue.shift();
      if (next) next();
    }
  };
  return { run };
}
