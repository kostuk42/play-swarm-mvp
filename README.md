# play-swarm-mvp

An MVP stack to run hundreds of parallel Playwright browser sessions on Docker Swarm.

## What’s inside
- orchestrator: small Express API to enqueue jobs and expose basic stats
- worker: Playwright-based runner consuming jobs from Redis/Valkey
- autoscaler: adjusts worker replicas based on queue depth
- valkey: Redis-compatible queue
- postgres: application DB (placeholder here)
- minio: S3-compatible storage for artifacts

## Quick start
Build local images (the stack references local images by default):

```bash
docker build -t play-swarm/orchestrator:latest orchestrator
docker build -t play-swarm/worker:latest       worker
docker build -t play-swarm/autoscaler:latest   autoscaler
```

Initialize Swarm and deploy:

```bash
docker swarm init
docker stack deploy -c docker-stack.yml play-swarm
```

Notes:
- The stack file contains sane defaults so it works without exporting .env.
- For multi-node clusters, adjust placement constraints in `docker-stack.yml` (by default, services are scheduled on the manager for single-node dev).

Check health of the API:

```bash
curl http://localhost:4000/health
```

Open MinIO Console and create the `artifacts` bucket:

- URL: http://localhost:9001
- Credentials: `minioadmin / minioadmin`

## Smoke test (optional)
After deploy, run a tiny smoke to verify services and health:

```bash
bash scripts/smoke.sh
```

This checks the orchestrator health and prints service/task status.

## Environment configuration
You can use the baked-in defaults in `docker-stack.yml` out of the box, or override via environment variables. If you prefer `.env`, export it before deploying:

```bash
set -a
source .env
set +a
docker stack deploy -c docker-stack.yml play-swarm
```

Key variables (defaults shown in stack file):
- Orchestrator: `ORCH_PORT=4000`, `ORCH_JWT_SECRET=super-secret-change-me`
- Queue: `QUEUE_HOST=valkey`, `QUEUE_PORT=6379`, `QUEUE_DB=0`, `QUEUE_PASSWORD=valkeypass`
- Postgres: `PG_HOST=postgres`, `PG_PORT=5432`, `PG_DB=playdb`, `PG_USER=playuser`, `PG_PASSWORD=playpass`
- MinIO: `S3_ENDPOINT=http://minio:9000`, `S3_REGION=us-east-1`, `S3_ACCESS_KEY=minioadmin`, `S3_SECRET_KEY=minioadmin`
- Workers: `CONTEXTS_PER_WORKER`, `JOB_CONCURRENCY`, `DEFAULT_NAV_TIMEOUT_MS`, `DEFAULT_STEP_TIMEOUT_MS`, `PROXY_URL`
- Autoscaler: `AUTOSCALER_ENABLED=true`, `AUTOSCALER_POLL_MS=8000`, `AUTOSCALER_MIN_REPLICAS`, `AUTOSCALER_MAX_REPLICAS`, `AUTOSCALER_TARGET_QUEUE_PER_WORKER`, `AUTOSCALER_SERVICE_NAME=workers`

## Troubleshooting
- Orchestrator not reachable (health fails):
	- Ensure the service is running: `docker service ls`
	- Check tasks: `docker service ps play-swarm_orchestrator`
	- View logs: `docker service logs play-swarm_orchestrator`
- MinIO failed to pull: the stack uses `minio/minio:latest`; verify image reachability.
- Postgres restarts with password error:
	- Ensure `PG_USER` and `PG_PASSWORD` are set (defaults are applied in the stack).
- Single-node Swarm scheduling:
	- For dev, services run on the manager node. For multi-node clusters, change placement constraints to `node.role == worker` where appropriate and scale replicas.

## License
MIT
