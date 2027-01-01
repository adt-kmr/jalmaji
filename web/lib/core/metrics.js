// Prometheus metrics. Labels are low-cardinality on purpose: routes are patterns, never raw URLs.
import client from 'prom-client';

export function createMetrics({ defaults = false } = {}) {
  const registers = [new client.Registry()], reg = registers[0];
  if (defaults) client.collectDefaultMetrics({ register: reg });
  const H = (name, help, labelNames, buckets) => new client.Histogram({ name, help, labelNames, buckets, registers });
  const C = (name, help, labelNames = []) => new client.Counter({ name, help, labelNames, registers });
  return {
    registry: reg,
    http: H('aquora_http_request_seconds', 'HTTP request duration', ['method', 'route', 'status'], [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15, 60]),
    source: H('aquora_source_request_seconds', 'Public data source request duration', ['host', 'outcome'], [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 45]),
    sourceCache: C('aquora_source_cache_total', 'Data source cache results', ['result']),
    db: H('aquora_db_query_seconds', 'Database query duration', ['outcome'], [0.001, 0.005, 0.02, 0.05, 0.1, 0.5, 1, 5]),
    jobs: C('aquora_jobs_total', 'Background jobs finished', ['kind', 'outcome']),
    assess: C('aquora_assessments_total', 'Assessments by safety level', ['level', 'confidence']),
    modelSupport: H('aquora_model_support', 'Share of the chemistry model resting on live, in-range inputs (drift signal)', [], [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]),
    modelOutside: C('aquora_model_feature_outside_total', 'Model inputs outside the training range (drift signal)', ['feature']),
    modelInvalid: C('aquora_model_invalid_output_total', 'Model outputs rejected as invalid'),
    llm: C('aquora_llm_requests_total', 'Language model calls', ['outcome']),
    auth: C('aquora_auth_events_total', 'Authentication events', ['event']),
    notifications: C('aquora_notifications_total', 'Notifications', ['channel', 'outcome']),
    gauge: (name, help, collect, labelNames = []) => new client.Gauge({ name, help, labelNames, registers, collect }),
  };
}
