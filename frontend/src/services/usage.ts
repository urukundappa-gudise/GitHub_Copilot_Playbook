export type UsageMetrics = {
  requests: number;
  prompt_tokens: number;
  fresh_input_tokens: number;
  cache_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cost_usd: number;
  ai_credits: number;
  cache_hit_rate: number;
  avg_duration_ms: number;
  p95_duration_ms: number;
};

export type UsageGroup = UsageMetrics & { key: string; title?: string | null };

export type UsageTimelineEntry = UsageMetrics & { hour: string };

export type UsageRequest = {
  timestamp: string | null;
  model: string;
  feature: string;
  request_type: string;
  chat_title: string | null;
  prompt_tokens: number;
  fresh_input_tokens: number;
  cache_tokens: number;
  output_tokens: number;
  cost_usd: number;
  ai_credits: number;
  duration_ms: number;
  tool_call_count: number;
  cost_kind: string;
};

export type UsageSummary = {
  available: boolean;
  generated_at: string;
  record_count: number;
  invalid_line_count: number;
  period: { start: string | null; end: string | null };
  cost_kinds: string[];
  totals: UsageMetrics;
  by_model: UsageGroup[];
  by_feature: UsageGroup[];
  by_request_type: UsageGroup[];
  by_chat: UsageGroup[];
  timeline: UsageTimelineEntry[];
  recent_requests: UsageRequest[];
};

export class UsageAuthenticationError extends Error {
  constructor() {
    super('Authentication is required.');
    this.name = 'UsageAuthenticationError';
  }
}

function isUsageSummary(value: unknown): value is UsageSummary {
  if (!value || typeof value !== 'object') return false;
  const summary = value as Record<string, unknown>;
  return typeof summary.available === 'boolean'
    && typeof summary.totals === 'object' && summary.totals !== null
    && ['by_model', 'by_feature', 'by_request_type', 'by_chat', 'timeline', 'recent_requests', 'cost_kinds']
      .every((key) => Array.isArray(summary[key]));
}

export async function getUsageSummary(): Promise<UsageSummary> {
  const response = await fetch('/api/v1/usage', {
    credentials: 'include',
    cache: 'no-store',
    headers: { accept: 'application/json' },
  });
  if (response.status === 401) throw new UsageAuthenticationError();
  if (!response.ok) throw new Error('Usage data could not be loaded.');
  const body: unknown = await response.json();
  if (!isUsageSummary(body)) throw new Error('Usage data could not be loaded.');
  return body;
}
