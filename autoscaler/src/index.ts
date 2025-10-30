import 'dotenv/config';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import pino from 'pino';

const log = pino({ level: 'info' });
const pexec = promisify(execFile);

const {
  AUTOSCALER_ENABLED = 'true',
  AUTOSCALER_POLL_MS = '8000',
  AUTOSCALER_MIN_REPLICAS = '10',
  AUTOSCALER_MAX_REPLICAS = '150',
  AUTOSCALER_TARGET_QUEUE_PER_WORKER = '2',
  AUTOSCALER_SERVICE_NAME = 'workers',
  DOCKER_HOST,
  QUEUE_HOST, QUEUE_PORT, QUEUE_DB, QUEUE_PASSWORD
} = process.env;

const connection = new Redis({
  host: QUEUE_HOST, port: Number(QUEUE_PORT), db: Number(QUEUE_DB),
  password: QUEUE_PASSWORD, maxRetriesPerRequest: null
});

const queue = new Queue('jobs', { connection });

async function getServiceReplicas(serviceName: string) {
  const { stdout } = await pexec('docker', ['service', 'ls', '--format', '{{.Name}} {{.Replicas}}']);
  const line = stdout.split('\n').find((l: string) => l.startsWith(serviceName + ' '));
  if (!line) return 0;
  const m = line.match(/\s(\d+)\/\d+$/);
  return m ? Number(m[1]) : 0;
}

async function scale(serviceName: string, replicas: number) {
  await pexec('docker', ['service', 'scale', `${serviceName}=${replicas}`]);
}

async function loop() {
  if (AUTOSCALER_ENABLED !== 'true') {
    log.info('autoscaler disabled');
    return;
  }
  const pollMs = Number(AUTOSCALER_POLL_MS);
  const minReplicas = Number(AUTOSCALER_MIN_REPLICAS);
  const maxReplicas = Number(AUTOSCALER_MAX_REPLICAS);
  const targetPerWorker = Number(AUTOSCALER_TARGET_QUEUE_PER_WORKER);
  const service = AUTOSCALER_SERVICE_NAME!;

  for (;;) {
    try {
      const counts = await queue.getJobCounts('waiting', 'delayed', 'active');
      const waiting = (counts.waiting ?? 0) + (counts.delayed ?? 0);
      const active = (counts.active ?? 0);

      const current = await getServiceReplicas(service);
      const desired = Math.min(
        maxReplicas,
        Math.max(minReplicas, Math.ceil(waiting / Math.max(1, targetPerWorker)))
      );

      log.info({ waiting, active, current, desired }, 'autoscale heartbeat');

      if (desired !== current) {
        await scale(service, desired);
        log.info({ service, desired }, 'scaled');
      }
    } catch (e: any) {
      log.warn({ err: e?.message }, 'autoscaler error');
    }
    await new Promise(r => setTimeout(r, pollMs));
  }
}

loop().catch(e => { log.error(e); process.exit(1); });
