import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { UsageDashboard } from '../components/UsageDashboard';
import type { UsageMetrics, UsageSummary } from '../services/usage';

function metrics(overrides: Partial<UsageMetrics> = {}): UsageMetrics {
  return {
    requests: 2,
    prompt_tokens: 3000,
    fresh_input_tokens: 1000,
    cache_tokens: 2000,
    output_tokens: 100,
    total_tokens: 3100,
    cost_usd: 0.25,
    ai_credits: 25,
    cache_hit_rate: 0.6667,
    avg_duration_ms: 1500,
    p95_duration_ms: 2000,
    ...overrides,
  };
}

const summary: UsageSummary = {
  available: true,
  generated_at: '2026-11-05T00:00:00+00:00',
  record_count: 2,
  invalid_line_count: 0,
  period: { start: '2026-11-04T10:00:00+00:00', end: '2026-11-04T11:30:00+00:00' },
  cost_kinds: ['estimated'],
  totals: metrics(),
  by_model: [
    { key: 'gpt-alpha', ...metrics({ requests: 1, total_tokens: 2000 }) },
    { key: 'gpt-beta', ...metrics({ requests: 1, total_tokens: 1100 }) },
  ],
  by_feature: [{ key: 'panel/editAgent', ...metrics() }],
  by_request_type: [{ key: 'chat', ...metrics() }],
  by_chat: [{ key: 'chat-1', title: 'Phase 3 implementation', ...metrics() }],
  timeline: [
    { hour: '2026-11-04T10:00', ...metrics({ requests: 1 }) },
    { hour: '2026-11-04T11:00', ...metrics({ requests: 1 }) },
  ],
  recent_requests: [
    {
      timestamp: '2026-11-04T11:30:00+00:00', model: 'gpt-beta', feature: 'title', request_type: 'utility',
      chat_title: null, prompt_tokens: 100, fresh_input_tokens: 100, cache_tokens: 0, output_tokens: 5,
      cost_usd: 0, ai_credits: 0, duration_ms: 500, tool_call_count: 0, cost_kind: 'estimated',
    },
    {
      timestamp: '2026-11-04T10:00:00+00:00', model: 'gpt-alpha', feature: 'panel/editAgent', request_type: 'chat',
      chat_title: 'Phase 3 implementation', prompt_tokens: 2900, fresh_input_tokens: 900, cache_tokens: 2000,
      output_tokens: 95, cost_usd: 0.25, ai_credits: 25, duration_ms: 2500, tool_call_count: 3, cost_kind: 'estimated',
    },
  ],
};

function stubFetch(body: unknown, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('usage dashboard', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.pushState({}, '', '/');
  });

  it('renders totals, breakdowns and the hourly timeline from the usage API', async () => {
    const fetchMock = stubFetch(summary);
    render(<UsageDashboard />);

    expect(screen.getByRole('status')).toHaveTextContent(/loading usage/i);
    const models = await screen.findByRole('table', { name: 'By model' });
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/usage', expect.objectContaining({ credentials: 'include' }));
    expect(within(models).getByText('gpt-alpha')).toBeInTheDocument();
    expect(within(models).getByText('gpt-beta')).toBeInTheDocument();
    expect(screen.getByText('Cost (estimated)')).toBeInTheDocument();
    expect(screen.getByText('Cache hit rate').closest('div')).toHaveTextContent('66.7%');
    expect(within(screen.getByRole('table', { name: 'By chat' })).getByText('Phase 3 implementation')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Hourly usage' })).getAllByRole('listitem')).toHaveLength(2);
  });

  it('filters recent requests by model and by feature or chat text', async () => {
    stubFetch(summary);
    render(<UsageDashboard />);
    const recent = await screen.findByRole('table', { name: 'Recent requests' });
    expect(within(recent).getAllByRole('row')).toHaveLength(3);

    fireEvent.change(screen.getByLabelText('Filter by model'), { target: { value: 'gpt-alpha' } });
    expect(within(recent).getAllByRole('row')).toHaveLength(2);
    expect(within(recent).getByText('panel/editAgent')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by feature or chat'), { target: { value: 'no such feature' } });
    expect(screen.getByText('No matching requests.')).toBeInTheDocument();
  });

  it('asks the employee to sign in when the API requires authentication', async () => {
    stubFetch({ error: { code: 'UNAUTHENTICATED' } }, 401);
    render(<UsageDashboard />);

    expect(await screen.findByRole('link', { name: /sign in with infovision sso/i })).toHaveAttribute('href', '/login');
  });

  it('shows an empty state when no telemetry is available and an alert on failure', async () => {
    stubFetch({ ...summary, available: false });
    const { unmount } = render(<UsageDashboard />);
    expect(await screen.findByText(/no copilot usage telemetry is available/i)).toBeInTheDocument();
    unmount();

    stubFetch({ error: 'boom' }, 500);
    render(<UsageDashboard />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/i);
  });

  it('is routed at /usage', async () => {
    stubFetch(summary);
    window.history.pushState({}, '', '/usage');
    render(<App />);

    expect(await screen.findByRole('heading', { name: /token and model usage/i })).toBeInTheDocument();
  });

  it('uses whitespace-free breakdown IDs and opens usage in a new tab', async () => {
    stubFetch(summary);
    window.history.pushState({}, '', '/');
    const intake = render(<App />);

    const usageLink = await screen.findByRole('link', { name: 'Usage' });
    expect(usageLink).toHaveAttribute('target', '_blank');
    expect(usageLink).toHaveAttribute('rel', 'noopener noreferrer');
    intake.unmount();

    stubFetch(summary);
    render(<UsageDashboard />);
    const byModel = await screen.findByRole('table', { name: 'By model' });
    expect(byModel.closest('section')).toHaveAttribute('aria-labelledby', 'usage-by-model');
    expect(document.querySelector('#usage-by-model')).not.toBeNull();
  });
});
