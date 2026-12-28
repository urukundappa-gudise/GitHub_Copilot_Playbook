import { useEffect, useMemo, useState } from 'react';
import {
  getUsageSummary,
  UsageAuthenticationError,
  UsageGroup,
  UsageMetrics,
  UsageSummary,
} from '../services/usage';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'unauthenticated' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; summary: UsageSummary };

type TimelineMetric = 'total_tokens' | 'output_tokens' | 'requests' | 'cost_usd' | 'ai_credits';

const TIMELINE_METRICS: { value: TimelineMetric; label: string }[] = [
  { value: 'total_tokens', label: 'Total tokens' },
  { value: 'output_tokens', label: 'Output tokens' },
  { value: 'requests', label: 'Requests' },
  { value: 'cost_usd', label: 'Cost (USD)' },
  { value: 'ai_credits', label: 'AI credits' },
];

const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

const formatUsd = (value: number) => `$${value.toFixed(value < 1 ? 4 : 2)}`;
const formatSeconds = (value: number) => (value ? `${(value / 1000).toFixed(1)}s` : '-');
const formatPercent = (value: number) => `${(value * 100).toFixed(1)}%`;
const formatTime = (value: string | null) => (value ?? '').replace('T', ' ').slice(0, 16);

function formatMetric(metric: TimelineMetric, value: number) {
  return metric === 'cost_usd' ? formatUsd(value) : integer.format(value);
}

function Breakdown({ title, groups, useTitle = false }: { title: string; groups: UsageGroup[]; useTitle?: boolean }) {
  const measuredMax = Math.max(0, ...groups.map((group) => group.total_tokens));
  const max = measuredMax > 0 ? measuredMax : 1;
  const headingId = `usage-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
  return (
    <section className="usage-panel" aria-labelledby={headingId}>
      <h2 id={headingId}>{title}</h2>
      {groups.length ? (
        <div className="usage-scroll">
          <table className="usage-table" aria-label={title}>
            <thead>
              <tr><th>Name</th><th>Requests</th><th>Tokens</th><th>Cache</th><th>Cost</th><th>Avg latency</th></tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <tr key={group.key}>
                  <td>
                    {(useTitle && group.title) || group.key}
                    <span className="usage-bar" aria-hidden="true"><i style={{ width: `${(group.total_tokens / max) * 100}%` }} /></span>
                  </td>
                  <td>{integer.format(group.requests)}</td>
                  <td>{compactNumber.format(group.total_tokens)}</td>
                  <td>{formatPercent(group.cache_hit_rate)}</td>
                  <td>{formatUsd(group.cost_usd)}</td>
                  <td>{formatSeconds(group.avg_duration_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="empty-state">No data.</p>}
    </section>
  );
}

function SummaryCards({ summary }: { summary: UsageSummary }) {
  const totals: UsageMetrics = summary.totals;
  const cards = [
    ['Requests', integer.format(totals.requests), summary.invalid_line_count ? `${summary.invalid_line_count} invalid lines skipped` : `${summary.by_model.length} models`],
    ['Total tokens', compactNumber.format(totals.total_tokens), `${compactNumber.format(totals.prompt_tokens)} in / ${compactNumber.format(totals.output_tokens)} out`],
    ['Cache hit rate', formatPercent(totals.cache_hit_rate), `${compactNumber.format(totals.cache_tokens)} cached input tokens`],
    [`Cost (${summary.cost_kinds.join(', ') || 'n/a'})`, formatUsd(totals.cost_usd), `${integer.format(totals.ai_credits)} AI credits`],
    ['Avg latency', formatSeconds(totals.avg_duration_ms), `p95 ${formatSeconds(totals.p95_duration_ms)}`],
  ];
  return (
    <dl className="usage-cards">
      {cards.map(([label, value, detail]) => (
        <div className="usage-card" key={label}>
          <dt>{label}</dt>
          <dd><strong>{value}</strong><small>{detail}</small></dd>
        </div>
      ))}
    </dl>
  );
}

function Timeline({ summary }: { summary: UsageSummary }) {
  const [metric, setMetric] = useState<TimelineMetric>('total_tokens');
  const measuredMax = Math.max(0, ...summary.timeline.map((entry) => entry[metric]));
  const max = measuredMax > 0 ? measuredMax : 1;
  return (
    <section className="usage-panel" aria-labelledby="usage-timeline">
      <div className="usage-panel-heading">
        <h2 id="usage-timeline">Usage over time (hourly)</h2>
        <label>
          <span className="visually-hidden">Timeline metric</span>
          <select value={metric} onChange={(event) => setMetric(event.target.value as TimelineMetric)}>
            {TIMELINE_METRICS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
      </div>
      <div className="usage-chart" role="list" aria-label="Hourly usage">
        {summary.timeline.map((entry) => (
          <div
            key={entry.hour}
            role="listitem"
            className="usage-chart-bar"
            title={`${formatTime(entry.hour)}: ${formatMetric(metric, entry[metric])}`}
            aria-label={`${formatTime(entry.hour)}: ${formatMetric(metric, entry[metric])}`}
          >
            <i style={{ height: `${(entry[metric] / max) * 100}%` }} />
            <span>{entry.hour.slice(5).replace('T', ' ').slice(0, 8)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function RecentRequests({ summary }: { summary: UsageSummary }) {
  const [model, setModel] = useState('');
  const [query, setQuery] = useState('');
  const rows = useMemo(() => {
    const text = query.trim().toLowerCase();
    return summary.recent_requests.filter((request) => (!model || request.model === model)
      && (!text || `${request.feature} ${request.chat_title ?? ''}`.toLowerCase().includes(text)));
  }, [summary.recent_requests, model, query]);
  return (
    <section className="usage-panel" aria-labelledby="usage-recent">
      <div className="usage-panel-heading">
        <h2 id="usage-recent">Recent requests</h2>
        <div className="usage-filters">
          <label>
            <span className="visually-hidden">Filter by model</span>
            <select value={model} onChange={(event) => setModel(event.target.value)}>
              <option value="">All models</option>
              {summary.by_model.map((group) => <option key={group.key} value={group.key}>{group.key}</option>)}
            </select>
          </label>
          <label>
            <span className="visually-hidden">Filter by feature or chat</span>
            <input value={query} placeholder="Filter feature or chat" onChange={(event) => setQuery(event.target.value)} />
          </label>
        </div>
      </div>
      <div className="usage-scroll">
        <table className="usage-table" aria-label="Recent requests">
          <thead>
            <tr><th>Time</th><th>Model</th><th>Feature</th><th>Chat</th><th>Input</th><th>Cached</th><th>Output</th><th>Cost</th><th>Latency</th></tr>
          </thead>
          <tbody>
            {rows.map((request, index) => (
              <tr key={`${request.timestamp}-${index}`}>
                <td>{formatTime(request.timestamp)}</td>
                <td>{request.model}</td>
                <td>{request.feature}</td>
                <td>{request.chat_title ?? '-'}</td>
                <td>{integer.format(request.prompt_tokens)}</td>
                <td>{integer.format(request.cache_tokens)}</td>
                <td>{integer.format(request.output_tokens)}</td>
                <td>{formatUsd(request.cost_usd)}</td>
                <td>{formatSeconds(request.duration_ms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="empty-state">No matching requests.</p>}
      </div>
      <p className="usage-note">Showing the newest {summary.recent_requests.length} requests. Costs are {summary.cost_kinds.join(', ') || 'unavailable'}.</p>
    </section>
  );
}

export function UsageDashboard() {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });

  useEffect(() => {
    let active = true;
    getUsageSummary()
      .then((summary) => { if (active) setState({ kind: 'ready', summary }); })
      .catch((error: unknown) => {
        if (!active) return;
        setState(error instanceof UsageAuthenticationError
          ? { kind: 'unauthenticated' }
          : { kind: 'error', message: 'Usage data could not be loaded. Please try again.' });
      });
    return () => { active = false; };
  }, []);

  return (
    <main className="workspace usage-page">
      <header className="topbar">
        <a className="brand" href="/" aria-label="AIMPLIFY home">
          <span className="brand-mark" aria-hidden="true">A</span>
          <span>AIMPLIFY <small>COPILOT USAGE</small></span>
        </a>
        <a className="topbar-link" href="/">Back to intake</a>
      </header>
      <div className="usage-content">
        <div>
          <p className="eyebrow">GITHUB COPILOT / USAGE ANALYTICS</p>
          <h1 className="usage-title">Token and model usage</h1>
          {state.kind === 'ready' && state.summary.available && (
            <p className="usage-note">
              {formatTime(state.summary.period.start)} to {formatTime(state.summary.period.end)}
            </p>
          )}
        </div>
        {state.kind === 'loading' && <p className="empty-state" role="status">Loading usage…</p>}
        {state.kind === 'unauthenticated' && (
          <div className="authentication-status">
            <p className="empty-state">Sign in to view usage analytics.</p>
            <a className="sign-in-button" href="/login">Sign in with InfoVision SSO</a>
          </div>
        )}
        {state.kind === 'error' && <p className="error-message" role="alert">{state.message}</p>}
        {state.kind === 'ready' && !state.summary.available && (
          <p className="empty-state">No Copilot usage telemetry is available.</p>
        )}
        {state.kind === 'ready' && state.summary.available && (
          <>
            <SummaryCards summary={state.summary} />
            <Timeline summary={state.summary} />
            <div className="usage-grid">
              <Breakdown title="By model" groups={state.summary.by_model} />
              <Breakdown title="By feature" groups={state.summary.by_feature} />
              <Breakdown title="By chat" groups={state.summary.by_chat} useTitle />
              <Breakdown title="By request type" groups={state.summary.by_request_type} />
            </div>
            <RecentRequests summary={state.summary} />
          </>
        )}
      </div>
      <footer className="page-footer"><span>COPILOT USAGE</span><span>Aggregated from .copilot/usage.jsonl</span></footer>
    </main>
  );
}
