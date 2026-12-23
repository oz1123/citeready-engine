export function renderDemoHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>CiteReady — AI Search (GEO/AEO) Visibility Auditor &amp; Auto-Fix Kit</title>
  <meta name="description" content="Audit any website for AI search visibility (GPTBot, ClaudeBot, PerplexityBot, llms.txt, Schema.org JSON-LD, SSR) and generate ready-to-deploy fixes." />
  <style>
    :root {
      --bg: #0b0f19;
      --card: #121826;
      --border: #1f2a40;
      --text: #e6edf7;
      --muted: #93a4c3;
      --accent: #38bdf8;
      --green: #22c55e;
      --yellow: #eab308;
      --red: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: radial-gradient(circle at top, #131c31 0%, var(--bg) 55%);
      color: var(--text);
      line-height: 1.5;
    }
    main { max-width: 920px; margin: 0 auto; padding: 48px 20px 80px; }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      background: rgba(56, 189, 248, 0.14);
      color: var(--accent);
      border: 1px solid rgba(56, 189, 248, 0.35);
    }
    h1 { font-size: clamp(28px, 5vw, 44px); line-height: 1.15; margin: 14px 0 10px; }
    .lead { color: var(--muted); font-size: 17px; max-width: 680px; margin: 0 0 28px; }
    .form-card, .panel {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px;
      margin-bottom: 18px;
    }
    form { display: flex; gap: 10px; flex-wrap: wrap; }
    input[type="url"] {
      flex: 1 1 280px;
      padding: 13px 16px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: #090d16;
      color: var(--text);
      font-size: 15px;
    }
    button {
      padding: 13px 22px;
      border-radius: 10px;
      border: 0;
      background: var(--accent);
      color: #06121f;
      font-weight: 700;
      font-size: 15px;
      cursor: pointer;
    }
    button:disabled { opacity: 0.6; cursor: wait; }
    .hint { font-size: 13px; color: var(--muted); margin-top: 10px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; }
    .score-box { display: flex; align-items: baseline; gap: 16px; }
    .score-num { font-size: 56px; font-weight: 800; line-height: 1; }
    .grade { font-size: 28px; font-weight: 700; padding: 4px 12px; border-radius: 8px; background: #1e293b; }
    .bar-wrap { height: 8px; background: #1c2538; border-radius: 99px; overflow: hidden; margin-top: 6px; }
    .bar-fill { height: 100%; background: var(--accent); }
    .bots { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .bot-chip { font-size: 12px; padding: 5px 10px; border-radius: 8px; border: 1px solid var(--border); }
    .bot-allowed { border-color: rgba(34,197,94,.4); color: #86efac; background: rgba(34,197,94,.1); }
    .bot-blocked { border-color: rgba(239,68,68,.4); color: #fca5a5; background: rgba(239,68,68,.1); }
    pre {
      background: #080c14;
      border: 1px solid var(--border);
      padding: 14px;
      border-radius: 10px;
      overflow-x: auto;
      font-size: 12.5px;
      color: #cbd5e1;
      white-space: pre-wrap;
    }
    .finding { border-left: 3px solid var(--accent); padding-left: 12px; margin: 12px 0; }
    .finding.critical { border-color: var(--red); }
    .finding.high { border-color: var(--yellow); }
    .shelves { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 14px; }
    .shelf-link {
      color: var(--text);
      text-decoration: none;
      padding: 9px 14px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: #0e1422;
      font-size: 13px;
      font-weight: 600;
    }
    .shelf-link:hover { border-color: var(--accent); }
    .error { color: #fca5a5; background: rgba(239,68,68,.12); border: 1px solid rgba(239,68,68,.35); padding: 12px 14px; border-radius: 10px; }
    #results { display: none; }
  </style>
</head>
<body>
  <main>
    <span class="badge">GEO / AEO 2026 · Cloudflare Edge · Deterministic API &amp; MCP</span>
    <h1>CiteReady — Is Your Site Visible to ChatGPT, Claude &amp; Perplexity?</h1>
    <p class="lead">Run a deterministic 0–100 AI Search Visibility audit across 8 AI crawlers, <code>/llms.txt</code>, Schema.org JSON-LD, and SSR content — and unlock a copy-paste Auto-Fix Kit via API, MCP, or Apify.</p>

    <section class="form-card">
      <form id="audit-form">
        <input id="url-input" type="url" placeholder="https://example.com" required />
        <button id="submit-btn" type="submit">Audit AI Readiness</button>
      </form>
      <div class="hint">Free preview: 5 audits/hour per IP · Full copy-paste Fix Kit &amp; bulk runs available via Apify Store, MCPize, and RapidAPI.</div>
      <div class="shelves">
        <a class="shelf-link" href="/openapi.json" target="_blank" rel="noopener">OpenAPI 3.1 Spec</a>
        <a class="shelf-link" href="/health" target="_blank" rel="noopener">Health Status</a>
        <a class="shelf-link" href="https://github.com/oz1123/citeready-engine" target="_blank" rel="noopener">GitHub &amp; MCP / Apify Docs</a>
      </div>
    </section>

    <div id="error-box"></div>
    <section id="results"></section>
  </main>

  <script>
    const form = document.getElementById("audit-form");
    const input = document.getElementById("url-input");
    const btn = document.getElementById("submit-btn");
    const errBox = document.getElementById("error-box");
    const results = document.getElementById("results");

    function esc(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errBox.innerHTML = "";
      results.style.display = "none";
      btn.disabled = true;
      btn.textContent = "Auditing...";
      try {
        const res = await fetch("/api/demo/audit", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: input.value.trim() }),
        });
        const data = await res.json();
        if (!res.ok || data.status === "error") {
          errBox.innerHTML = '<div class="error">' + esc(data.errorMessage || data.error || "Audit failed") + "</div>";
          return;
        }
        const pillarsHtml = Object.entries(data.pillars).map(([name, p]) => {
          const pct = Math.round((p.score / p.maxScore) * 100);
          return '<div class="panel"><strong>' + esc(name) + '</strong><div>' + p.score + " / " + p.maxScore + '</div><div class="bar-wrap"><div class="bar-fill" style="width:' + pct + '%"></div></div></div>';
        }).join("");

        const botsHtml = Object.entries(data.aiBotMatrix).map(([bot, st]) =>
          '<span class="bot-chip bot-' + esc(st) + '">' + esc(bot) + ": " + esc(st) + "</span>"
        ).join("");

        const fixesHtml = (data.priorityFixes || []).map((f) =>
          '<div class="finding ' + esc(f.severity) + '"><strong>[' + esc(f.severity.toUpperCase()) + " · +" + f.impactPoints + " pts]</strong> " + esc(f.issue) + "<br/><span class='hint'>" + esc(f.howToFix) + "</span></div>"
        ).join("") || "<p>No critical issues detected.</p>";

        results.innerHTML =
          '<div class="panel"><div class="score-box"><span class="score-num">' + data.score + '</span><span class="grade">Grade ' + esc(data.grade) + '</span></div><div class="hint">' + esc(data.finalUrl) + ' · Visible words: ' + data.meta.visibleWordCount + '</div><div class="bots">' + botsHtml + '</div></div>' +
          '<div class="grid">' + pillarsHtml + '</div>' +
          '<div class="panel"><h3>Top Priority Fixes</h3>' + fixesHtml + '</div>' +
          '<div class="panel"><h3>Auto-Fix Kit Preview (Redacted in Free Demo)</h3><pre>' + esc(data.fixKit.llmsTxtPreview) + '</pre><p class="hint">' + esc(data.fixKit.robotsTxtSummary) + '</p><p class="hint">JSON-LD schemas prepared: ' + esc((data.fixKit.jsonLdTypes || []).join(", ")) + '</p><p class="hint"><strong>' + esc(data.fixKit.upgradeNote) + '</strong></p></div>';
        results.style.display = "block";
      } catch (err) {
        errBox.innerHTML = '<div class="error">Network error: ' + esc(err) + "</div>";
      } finally {
        btn.disabled = false;
        btn.textContent = "Audit AI Readiness";
      }
    });
  </script>
</body>
</html>`;
}
