# EpisodeIndex Workflow (Ingestion Pipeline)

This folder is a standalone project for running the content ingestion workflow. It shares the same database as the web app but keeps all code, configs, and processing artifacts locally under `workflow/`.

## Setup
- Install deps: `pnpm install`
- Copy envs: `cp .env.example .env`
- Run commands from this directory so outputs land in `workflow/processing`

## Stages

| Stage | Command | Outputs (under `workflow/processing`) |
| --- | --- | --- |
| 0 · Channel setup | `pnpm workflow:stage0 --channel <url|id|@handle>` | `channel/<slug>/channel-profile.json` |
| 1 · Episode list | `pnpm workflow:stage1 [--channel <slug>] [--limit 20] [--after ISO]` | `channel/<slug>/episode-list.json` |
| 2 · Episode bootstrap | `pnpm workflow:stage2 [--channel <slug>] [--video <id>] [--force]` | `basic_episode_info.json`, `transcript-raw.json` |
| 3 · Guest enrichment | `pnpm workflow:stage3 [--channel <slug>] [--video <id>]` | `guest_info_from_llm.json`, `guest_info_from_web.json` |
| 4 · Episode enrichment | `pnpm workflow:stage4 [--channel <slug>] [--video <id>] [--manual-llm]` | `transcript-merged.txt`, `episode_info_from_llm.json` |
| 5 · Presentation prep | `pnpm workflow:stage5 [--channel <slug>] [--video <id>]` | `episode_page.json`, refreshed guest pages |

Utilities:
- `pnpm workflow:report` prints tracker summaries (DB + filesystem).
- `pnpm workflow:sync [--channel <slug>] [--video <id>]` rescans artifacts and updates DB tracker rows.
- `pnpm workflow:validate-json` validates workflow JSON outputs.

## Required environment
- `DATABASE_URL`
- `YOUTUBE_API_KEY`
- `GOOGLE_KNOWLEDGE_GRAPH_API_KEY`
- `OPENAI_API_KEY` or `GOOGLE_GENAI_API_KEY`
- Optional: `WEB_PROXY_ENABLED`/`WEB_PROXY_URL`, `WIKIPEDIA_USER_AGENT`, timeout vars in `.env.example`
