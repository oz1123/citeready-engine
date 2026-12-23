# CiteReady — AI Search (GEO/AEO) Audit & Auto-Fix Kit

Audit any website for **ChatGPT Search, Claude, Perplexity, and Google AI Overviews** readiness — and automatically generate copy-paste fixes (`/llms.txt`, `/robots.txt` AI crawler patch, and valid Schema.org JSON-LD).

## Why CiteReady?
Most GEO/AEO checkers only list problems. **CiteReady** returns:
1. **Deterministic 0–100 AI Visibility Score (Grade A–F)** across 6 transparent pillars:
   - **AI Crawler Access (25 pts):** RFC 9309 `robots.txt` matrix for 8 AI bots (`OAI-SearchBot`, `PerplexityBot`, `GPTBot`, `ClaudeBot`, `Claude-SearchBot`, `Google-Extended`, `Applebot-Extended`, `CCBot`) + `noindex`/`noai` penalties.
   - **`/llms.txt` Discovery (20 pts):** Spec validation against `llmstxt.org` + `/llms-full.txt` check.
   - **Structured Data (20 pts):** JSON-LD syntax, `Organization`/`WebSite`, and citable types (`FAQPage`, `Article`, `Product`, `SoftwareApplication`).
   - **SSR Content Visibility (15 pts):** Detects empty JS/SPA shells that AI crawlers cannot read.
   - **Citability Structure (12 pts):** H1, 20–120 word lead answer paragraph, H2/H3 chunking, lists/tables/FAQ headings.
   - **Canonical & Discovery (8 pts):** Canonical URL, XML sitemap, OpenGraph, `<html lang>`.
2. **Ready-to-Deploy Auto-Fix Kit** generated from the site's real pages, headings, and sitemap:
   - `/llms.txt` ready to upload
   - `/robots.txt` AI-search allow patch
   - Validated `<script type="application/ld+json">` snippet

## Transparent Pay-Per-Event Pricing
- **No Actor start fee.**
- **`url-audited`: $0.01** per successfully audited URL. Failed, blocked, or non-HTML URLs are **never charged**.
- **`fix-kit-generated`: $0.02** charged **once per unique domain** (never duplicated across pages on the same domain).
- Single site with full Auto-Fix Kit = **$0.03 total**.

## Quick Usage (API / n8n / Make / Claude MCP)

### Input Example
```json
{
  "urls": ["https://example.com"],
  "generateFixes": true,
  "discoverFromSitemap": false,
  "maxUrls": 50
}
```

### n8n / Make Integration
1. Add the **Apify → Run Actor** node.
2. Select `citeready-geo-auditor` and pass `urls` from your CRM, Sheet, or webhook.
3. Read `score`, `grade`, `aiBotMatrix`, `priorityFixes`, and `fixKit.llmsTxt` from the output dataset.

### Claude / Cursor MCP
Connect Apify MCP and ask:
> "Run CiteReady on `https://mysite.com` and give me the exact `llms.txt` and `robots.txt` fixes."
