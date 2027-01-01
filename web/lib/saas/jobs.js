// Background jobs in PostgreSQL. A job is written in the same transaction as the change that caused it, so it is
// never lost; workers claim with SKIP LOCKED, so any number can run. Failures back off with jitter and, after
// max_attempts, stop as `dead` for a person to look at (metric aquora_jobs{status="dead"}, scripts/admin.js jobs).
export async function enqueue(q, kind, payload = {}, { dedupe = null, delayMs = 0, maxAttempts = 5 } = {}) {
  await q.query(`INSERT INTO jobs (kind, payload, dedupe_key, run_at, max_attempts) VALUES ($1, $2, $3, now() + $4 * interval '1 millisecond', $5)
    ON CONFLICT (dedupe_key) WHERE status = 'queued' AND dedupe_key IS NOT NULL DO UPDATE SET run_at = LEAST(jobs.run_at, EXCLUDED.run_at)`, [kind, payload, dedupe, delayMs, maxAttempts]);
}

export function createWorker({ db, handlers, recurring = [], log, metrics, concurrency = 4, pollMs = 1000, leaseMs = 10 * 60e3 }) {
  let stopping = false, loops = [], tickTimer = null, lastBeat = Date.now();

  async function claim() {
    return db.one(`UPDATE jobs SET status = 'running', attempts = attempts + 1, locked_until = now() + $1 * interval '1 millisecond'
      WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND run_at <= now() ORDER BY run_at, id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`, [leaseMs]);
  }
  /** Run one job. Exported for tests: `await worker.runOne()` returns false when nothing is due. */
  async function runOne() {
    const j = await claim();
    if (!j) return false;
    const t0 = Date.now();
    let timer;
    try {
      const h = handlers[j.kind];
      if (!h) throw Object.assign(new Error(`no handler for ${j.kind}`), { permanent: true });
      await Promise.race([h(j.payload, j), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('job timed out')), leaseMs * 0.9); })]);
      await db.query("UPDATE jobs SET status = 'done', finished_at = now(), locked_until = NULL, last_error = NULL, payload = CASE WHEN kind = 'email' THEN '{}'::jsonb ELSE payload END WHERE id = $1 AND attempts = $2", [j.id, j.attempts]);
      // (sent e-mails can carry sign-in links: they are not kept)
      metrics?.jobs.inc({ kind: j.kind, outcome: 'ok' });
      log?.info({ job: j.id, kind: j.kind, ms: Date.now() - t0 }, 'job done');
    } catch (e) {
      const dead = e.permanent || j.attempts >= j.max_attempts;
      const wait = Math.min(3600e3, 5000 * 4 ** (j.attempts - 1)) * (0.75 + Math.random() / 2);
      await db.query(`UPDATE jobs SET status = $2, run_at = now() + $3 * interval '1 millisecond', finished_at = CASE WHEN $2 = 'dead' THEN now() END, locked_until = NULL, last_error = $4,
        dedupe_key = CASE WHEN $2 = 'queued' AND EXISTS (SELECT 1 FROM jobs x WHERE x.dedupe_key = jobs.dedupe_key AND x.status = 'queued') THEN NULL ELSE dedupe_key END
        WHERE id = $1 AND attempts = $5`, [j.id, dead ? 'dead' : 'queued', Math.round(wait), String(e.message).slice(0, 500), j.attempts]);
      metrics?.jobs.inc({ kind: j.kind, outcome: dead ? 'dead' : 'retry' });
      log?.[dead ? 'error' : 'warn']({ job: j.id, kind: j.kind, attempt: j.attempts, err: e.message }, dead ? 'job failed for good' : 'job failed, will retry');
    } finally { clearTimeout(timer); }
    return true;
  }
  async function loop() {
    while (!stopping) {
      let ran = false;
      try { ran = await runOne(); lastBeat = Date.now(); } catch (e) { log?.error({ err: e.message }, 'job loop error'); await new Promise((r) => setTimeout(r, 3000)); }
      if (!ran && !stopping) await new Promise((r) => setTimeout(r, pollMs * (0.75 + Math.random() / 2)));
    }
  }
  // jobs whose worker died come back; recurring work is queued once per period however many workers run
  async function tick() {
    await db.query("UPDATE jobs SET status = CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'queued' END, finished_at = CASE WHEN attempts >= max_attempts THEN now() END, locked_until = NULL, dedupe_key = NULL, last_error = 'worker stopped while running this job' WHERE status = 'running' AND locked_until < now()");
    for (const r of recurring) {
      await db.tx(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(727002)');
        const last = await tx.one("SELECT 1 FROM jobs WHERE kind = $1 AND payload->>'recurring' = 'true' AND (status IN ('queued', 'running') OR created_at > now() - $2 * interval '1 millisecond') LIMIT 1", [r.kind, r.everyMs]);
        if (!last) await enqueue(tx, r.kind, { recurring: true }, { dedupe: `recurring:${r.kind}`, maxAttempts: 3 });
      });
    }
  }
  return {
    runOne, tick,
    start() {
      const go = () => tick().catch((e) => log?.error({ err: e.message }, 'job scheduler error')); go();
      tickTimer = setInterval(go, 15000); tickTimer.unref?.();
      loops = Array.from({ length: concurrency }, loop);
    },
    async stop() { stopping = true; clearInterval(tickTimer); await Promise.all(loops); },
    healthy: () => Date.now() - lastBeat < leaseMs,
  };
}
