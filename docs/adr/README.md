# Architecture decisions

**1. One server with Docker Compose, not Kubernetes.** A small team, hundreds of customers at most, and measured capacity far above that. Cost: the server is a single point of failure, with recovery in about two hours. Look again when a contract demands 99.9% or more.

**2. One Node application with a worker role, not microservices.** The verdict logic, console and API share code and data. `PROCESS_ROLE` separates slow background work from requests. Cost: both are released together.

**3. PostgreSQL also as job queue.** An alert is stored in the same transaction as the test that caused it, so it cannot be lost. `SKIP LOCKED` lets several workers run. Redis would add a service and lose that guarantee. Look again above some hundred jobs per second.

**4. Own accounts instead of an identity provider.** Works for customers everywhere without per-user fees, and data stays in one place. Cost: we maintain it; single sign-on for large customers is not built.

**5. Tenant separation by `org_id` and composite foreign keys, not row-level security or a database each.** Simple and tested. Cost: a new query without `org_id` would be a leak, so every new endpoint needs an isolation test.

**6. No front-end framework.** Kept from the original: pages are light on 2G/3G and allow a strict CSP.

**7. Stored model trees evaluated in Node.** No Python needed in production. Tests hold both to the same results. The Python API stays optional.

**8. When in doubt, the stricter verdict.** Missing tests, pending tests and failing sources can raise the warning and never lower it. Cost: more "boil" advice than strictly needed.
