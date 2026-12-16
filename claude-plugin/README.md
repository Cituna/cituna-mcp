# Cituna for Claude

[Cituna](https://cituna.com) tracks how seven AI engines (ChatGPT, Perplexity, Gemini,
Claude, Grok, Google AI Overviews and Google AI Mode) mention and cite your brand, next to
your Google Search Console data. This plugin connects Claude to the hosted Cituna MCP
server at `https://mcp.cituna.com/mcp` and adds eight skills that show Claude how to use
its 31 tools accurately.

## Skills

- `visibility-analysis`: what the engines answered, which brands they cited, audits and
  competitor discovery.
- `prompt-tracking`: choose and manage the buyer questions Cituna tracks.
- `citation-sources`: the pages engines cite, verified gaps and outreach statuses.
- `search-console`: Google Search Console reporting and analysis.
- `content-and-fixes`: the fix queue, keywords and AutoSEO articles.
- `autopilot`, `autopilot-write` and `autopilot-measure`: a weekly plan built only from
  evidence, drafts of the pages you approve with a claims ledger and a separate fact
  check, and a re-check of each change after its 28-day window.

## Connecting

Each person signs in to their own Cituna account through OAuth the first time Claude calls
a Cituna tool. No credentials are bundled. On the approval screen you choose read only, or
read and write. A Cituna account is needed: the 7-day free trial, with no card, can use the
tools except Search Console and `enrich_article`; every paid plan includes them all. Google
Search Console must first be connected in the Cituna app.

## Where data goes

Cituna tool calls go only to Cituna's server at `mcp.cituna.com`. One skill can send data
elsewhere, and only to your own repository: when you approve a drafted page while Claude
Code is open in your site's repository, `autopilot-write` opens a pull request there with
your own git and GitHub tools. It never pushes to the default branch or merges.

## What it will not do

The plugin does not publish new pages to your CMS, merge code or send outreach messages.
The one live change it can make is a refresh of an AutoSEO article's title, description and
FAQs through Cituna's existing site connection, and only when you ask for it. Fresh scans
and article refreshes draw on your plan's allowances.

## Links

- Website: https://cituna.com
- Documentation: https://cituna.com/mcp
- Setup guide: https://cituna.com/help/mcp
- Privacy: https://cituna.com/privacy
- Terms: https://cituna.com/terms

Cituna is operated by Eternum Capital FZE LLC.
