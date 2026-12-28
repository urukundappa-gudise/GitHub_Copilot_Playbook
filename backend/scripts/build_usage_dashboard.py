"""Build a self-contained offline HTML dashboard from `.copilot/usage.jsonl`.

Usage:
    uv run --project backend python backend/scripts/build_usage_dashboard.py \
        [--input .copilot/usage.jsonl] [--output copilot-usage-dashboard.html]
"""

from __future__ import annotations

import argparse
import html
import json
from pathlib import Path
from typing import Any

from aimplify_intake.observability.copilot_usage import (
    DEFAULT_USAGE_PATH,
    load_usage_summary,
)

DEFAULT_OUTPUT = Path("copilot-usage-dashboard.html")

TEMPLATE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__TITLE__</title>
<style>
:root { --ink:#182b2a; --muted:#64736d; --line:#dce4dd; --paper:#fffefa; --green:#176f5d; --green-soft:#e4f0e9; --coral:#c86c4e; }
* { box-sizing: border-box; }
body { margin:0; font-family:'Avenir Next',Avenir,'Trebuchet MS',sans-serif; color:var(--ink); background:#f3f5f1; }
header { padding:22px 5vw; background:var(--paper); border-bottom:1px solid var(--line); display:flex; justify-content:space-between; align-items:flex-end; gap:16px; flex-wrap:wrap; }
h1 { margin:0; font-family:Georgia,serif; font-weight:500; font-size:26px; }
h2 { margin:0 0 12px; font-family:Georgia,serif; font-weight:500; font-size:19px; }
.eyebrow { margin:0 0 6px; color:var(--coral); font-size:10px; letter-spacing:.13em; font-weight:800; }
.meta { color:var(--muted); font-size:12px; }
main { padding:22px 5vw 40px; display:grid; gap:18px; }
.cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; }
.card, .panel { background:var(--paper); border:1px solid var(--line); border-radius:6px; padding:14px 16px; }
.card span { display:block; color:var(--muted); font-size:11px; font-weight:700; }
.card strong { display:block; margin-top:6px; font-size:22px; }
.card small { color:var(--muted); font-size:11px; }
.grid2 { display:grid; grid-template-columns:repeat(auto-fit,minmax(380px,1fr)); gap:18px; }
table { width:100%; border-collapse:collapse; font-size:12px; }
th, td { text-align:right; padding:7px 6px; border-bottom:1px solid #e6ebe6; white-space:nowrap; }
th:first-child, td:first-child { text-align:left; white-space:normal; }
th { color:var(--muted); font-size:10px; text-transform:uppercase; letter-spacing:.06em; cursor:pointer; }
.bar { height:6px; margin-top:4px; border-radius:3px; background:var(--green-soft); overflow:hidden; }
.bar i { display:block; height:100%; background:var(--green); }
.chart { display:flex; align-items:flex-end; gap:4px; height:180px; padding-top:8px; border-bottom:1px solid var(--line); }
.chart div { flex:1; min-width:6px; background:var(--green); border-radius:3px 3px 0 0; position:relative; }
.chart div:hover { background:var(--coral); }
.chart-labels { display:flex; gap:4px; font-size:9px; color:var(--muted); }
.chart-labels span { flex:1; min-width:6px; text-align:center; overflow:hidden; }
.controls { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:10px; }
select, input { padding:6px 8px; border:1px solid #cbd6cc; border-radius:3px; font:inherit; font-size:12px; background:white; }
.scroll { max-height:460px; overflow:auto; }
.note { color:var(--muted); font-size:11px; }
.empty { color:var(--muted); padding:30px 0; text-align:center; }
</style>
</head>
<body>
<header>
  <div><p class="eyebrow">GITHUB COPILOT / USAGE ANALYTICS</p><h1>__TITLE__</h1></div>
  <div class="meta" id="period"></div>
</header>
<main id="app"></main>
<script id="usage-data" type="application/json">__DATA__</script>
<script>
(function () {
  var data = JSON.parse(document.getElementById('usage-data').textContent);
  var app = document.getElementById('app');
  var fmt = new Intl.NumberFormat('en-US');
  function num(v) { return fmt.format(Math.round(v || 0)); }
  function compact(v) { return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v || 0); }
  function usd(v) { return '$' + (v || 0).toFixed((v || 0) < 1 ? 4 : 2); }
  function ms(v) { return v ? (v / 1000).toFixed(1) + 's' : '-'; }
  function pct(v) { return ((v || 0) * 100).toFixed(1) + '%'; }
  function esc(v) { var d = document.createElement('div'); d.textContent = v == null ? '' : String(v); return d.innerHTML; }
  function section(title, body, note) { return '<section class="panel"><h2>' + title + '</h2>' + body + (note ? '<p class="note">' + note + '</p>' : '') + '</section>'; }

  if (!data.available || !data.record_count) {
    app.innerHTML = '<p class="empty">No usage telemetry was found.</p>';
    return;
  }
  var t = data.totals;
  document.getElementById('period').textContent = (data.period.start || '').replace('T', ' ').slice(0, 16) + ' to ' + (data.period.end || '').replace('T', ' ').slice(0, 16) + ' | ' + num(data.record_count) + ' requests';

  var cards = [
    ['Requests', num(t.requests), data.invalid_line_count ? data.invalid_line_count + ' invalid lines skipped' : ''],
    ['Total tokens', compact(t.total_tokens), compact(t.prompt_tokens) + ' in / ' + compact(t.output_tokens) + ' out'],
    ['Cache hit rate', pct(t.cache_hit_rate), compact(t.cache_tokens) + ' cached input tokens'],
    ['Cost (' + data.cost_kinds.join(', ') + ')', usd(t.cost_usd), num(t.ai_credits) + ' AI credits'],
    ['Avg latency', ms(t.avg_duration_ms), 'p95 ' + ms(t.p95_duration_ms)],
    ['Models', String(data.by_model.length), data.by_model[0] ? 'top: ' + data.by_model[0].key : '']
  ];
  var html = '<div class="cards">' + cards.map(function (c) {
    return '<div class="card"><span>' + esc(c[0]) + '</span><strong>' + esc(c[1]) + '</strong><small>' + esc(c[2]) + '</small></div>';
  }).join('') + '</div>';

  var metric = 'total_tokens';
  function timeline() {
    var measuredMax = Math.max.apply(null, data.timeline.map(function (b) { return b[metric]; }).concat([0]));
    var max = measuredMax > 0 ? measuredMax : 1;
    var bars = data.timeline.map(function (b) {
      var label = b.hour.replace('T', ' ') + ': ' + (metric === 'cost_usd' ? usd(b[metric]) : num(b[metric]));
      return '<div title="' + esc(label) + '" style="height:' + (b[metric] / max * 100) + '%"></div>';
    }).join('');
    var labels = data.timeline.map(function (b) { return '<span>' + esc(b.hour.slice(5).replace('T', ' ').slice(0, 8)) + '</span>'; }).join('');
    return '<div class="controls"><select id="metric">' +
      [['total_tokens', 'Total tokens'], ['output_tokens', 'Output tokens'], ['requests', 'Requests'], ['cost_usd', 'Cost (USD)'], ['ai_credits', 'AI credits']].map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === metric ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select></div><div class="chart">' + bars + '</div><div class="chart-labels">' + labels + '</div>';
  }
  html += '<section class="panel"><h2>Usage over time (hourly)</h2><div id="timeline"></div></section>';

  function breakdown(rows, labelKey) {
    var measuredMax = Math.max.apply(null, rows.map(function (r) { return r.total_tokens; }).concat([0]));
    var max = measuredMax > 0 ? measuredMax : 1;
    return '<div class="scroll"><table><thead><tr><th>Name</th><th>Requests</th><th>Tokens</th><th>Cache</th><th>Cost</th><th>Credits</th><th>Avg latency</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + esc(r[labelKey] || r.key) + '<div class="bar"><i style="width:' + (r.total_tokens / max * 100) + '%"></i></div></td><td>' + num(r.requests) + '</td><td>' + compact(r.total_tokens) +
          '</td><td>' + pct(r.cache_hit_rate) + '</td><td>' + usd(r.cost_usd) + '</td><td>' + num(r.ai_credits) + '</td><td>' + ms(r.avg_duration_ms) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  html += '<div class="grid2">' + section('By model', breakdown(data.by_model)) + section('By feature', breakdown(data.by_feature)) + '</div>';
  html += '<div class="grid2">' + section('By chat', breakdown(data.by_chat, 'title'), 'Chats are Copilot conversations; titles come from usage_metadata.json.') + section('By request type', breakdown(data.by_request_type)) + '</div>';

  html += '<section class="panel"><h2>Recent requests</h2><div class="controls"><select id="model-filter"><option value="">All models</option>' +
    data.by_model.map(function (m) { return '<option>' + esc(m.key) + '</option>'; }).join('') +
    '</select><input id="feature-filter" placeholder="Filter feature or chat"></div><div class="scroll" id="requests"></div>' +
    '<p class="note">Showing the newest ' + data.recent_requests.length + ' requests. Costs are ' + esc(data.cost_kinds.join(', ')) + ' from published model pricing.</p></section>';
  app.innerHTML = html;

  function renderTimeline() {
    document.getElementById('timeline').innerHTML = timeline();
    document.getElementById('metric').onchange = function (e) { metric = e.target.value; renderTimeline(); };
  }
  function renderRequests() {
    var model = document.getElementById('model-filter').value;
    var text = document.getElementById('feature-filter').value.toLowerCase();
    var rows = data.recent_requests.filter(function (r) {
      return (!model || r.model === model) && (!text || (r.feature + ' ' + (r.chat_title || '')).toLowerCase().indexOf(text) !== -1);
    });
    document.getElementById('requests').innerHTML = '<table><thead><tr><th>Time</th><th>Model</th><th>Feature</th><th>Chat</th><th>Input</th><th>Cached</th><th>Output</th><th>Cost</th><th>Latency</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + esc((r.timestamp || '').replace('T', ' ').slice(0, 19)) + '</td><td>' + esc(r.model) + '</td><td>' + esc(r.feature) + '</td><td>' + esc(r.chat_title || '-') +
          '</td><td>' + num(r.prompt_tokens) + '</td><td>' + num(r.cache_tokens) + '</td><td>' + num(r.output_tokens) + '</td><td>' + usd(r.cost_usd) + '</td><td>' + ms(r.duration_ms) + '</td></tr>';
      }).join('') + '</tbody></table>' + (rows.length ? '' : '<p class="empty">No matching requests.</p>');
  }
  renderTimeline();
  renderRequests();
  document.getElementById('model-filter').onchange = renderRequests;
  document.getElementById('feature-filter').oninput = renderRequests;
})();
</script>
</body>
</html>
"""


def render_dashboard(summary: dict[str, Any], title: str = "Copilot Usage Dashboard") -> str:
    payload = (
        json.dumps(summary, ensure_ascii=False)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
    )
    return TEMPLATE.replace("__TITLE__", html.escape(title)).replace("__DATA__", payload)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--input", type=Path, default=DEFAULT_USAGE_PATH)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--title", default="Copilot Usage Dashboard")
    parser.add_argument("--recent", type=int, default=1000, help="Requests to include in the table.")
    args = parser.parse_args(argv)

    if not args.input.is_file():
        parser.error(f"Usage telemetry not found: {args.input}")
    summary = load_usage_summary(args.input, recent_limit=args.recent)
    args.output.write_text(render_dashboard(summary, args.title), encoding="utf-8")
    print(
        f"Wrote {args.output} ({summary['record_count']} requests, "
        f"{summary['totals']['total_tokens']} tokens)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
