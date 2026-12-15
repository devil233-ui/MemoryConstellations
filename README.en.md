# Memory Constellations

[中文](README.md) | [English](README.en.md)

A local-first, verifiable **long-term companion memory engine & interactive constellation starmap** (Node.js + SQLite WAL + ChromaDB + Starlight Vault Collection UI).

Built around **verbatim quote grounding, zero ungrounded fabrication, and deterministic-first maintenance**:

```text
Raw Messages
  └─▶ Scribe: exact quote anchoring, active-horizon deduplication, structured projections
        └─▶ Fragment-first Evidence Ledger & Constellation Engine: seed graduation, stem dedup, 1-hop event grouping
              └─▶ Profile Distillation (3-month Facts Merge + Zero-LLM deterministic Status + optional subjective Judgment)
                    └─▶ Hybrid Recall (SQLite FTS5 + Vector fusion + Possessions + Collections + 520-token Continuity Packet)
```

---

## Highlights (v128 · Modern Pipeline)

- **Modern Pipeline Enabled by Default (`pipeline.mode = "modern"`)**: Runs the controlled fragment-first evidence pipeline while remaining configurable.
- **Blank, Provider-Neutral Pluggable Executor**: The open-source default ships with no vendor, CLI, or endpoint locked in. Plug in any OpenAI-compatible API, local LLM/proxy, Gemini, AGY, or Codex CLI via settings or a custom `MEMORY_MAINTENANCE_BACKEND` module implementing `propose({ stage, job, input })`.
- **Scribe Quality Guardrails**:
  - Brainstorm convergence (drops superseded drafts, keeps finalized decisions), filters transient news/appearance chatter and ephemeral mode/device commands.
  - Truncated sentence & unclosed delimiter guards, fabricated book/work title stripping (`brokenSyntax` check), and third-party assistant speculation leak rejection.
  - Zero-LLM `memoryActiveHorizon` injection for pre-write deduplication and open follow-ups.
- **Episode & Story Thread Composition**:
  - 1-hop entity/time bounded neighborhood expansion with 10-minute settling window (fast-tracks on `>= 3` fragments or `>= 2` with lifecycle transitions).
  - Canonical `append_to` / `merge_episode_ids` event lifecycle, relaxed `in_progress + completed` temporal checks, and `memory_story_threads` grouping excluding core identities.
  - Global `attempts >= 5` circuit breaker -> `needs_review` with live-lane isolation.
- **Constellations & Objective Profiles**:
  - Automatic Seed graduation (`approved >= 3 && distinct_days >= 2` or event threshold) and periodic cross-day cluster discovery.
  - Single-track incremental **Facts Merge** ("three-month test" metabolism, long-baseline shrink guard, 7-day / delta debounce) + **Zero-LLM deterministic Status recompute** + Judgment auto-queuing.
- **Live State, Fragment-First Corrections, Possessions & Collections**:
  - `update_current_state` tool with `match_text` resolution, `delete`, `schedule`, modern queue-aware `update_overview`, and 48h fallback expiry.
  - Exclusive active possession tracking (`memory_possessions`) with retirement/replacement lineage and 5-retry circuit breaker.
  - Structured Collections & Working Items (`memory_collections`, `memberships`, `state_events`, `memory_working_items`) with 5 states (`considering`, `ordered`, `in_transit`, `owned`, `removed`), chat tools (`update_collection_member`, `browse_collection`), and `/api/recall` collapsed 520-token continuity injection.
- **Refined Observatory & Starlight Vault UI (`memory.html`)**:
  - Minimalist docked glass pill bar at bottom-left (`Current State` · `Intuition Memory` · `Active Possessions` · `Observatory Log`), opening one spacious glass drawer at a time with full mobile responsiveness.
  - 3-way constellation detail tabs (`Facts` · `Status` · `Reflections`), subtle golden planetary star rings rendered around collection-backed constellations on the canvas, and the **✦ Starlight Vault** modal featuring both searchable grid view (with transition timelines & linked fragments) and concentric **Orbital Star-Ring View**.

---

## Quick Start

```bash
git clone https://github.com/ClaraShafiq/MemoryConstellations.git
cd MemoryConstellations
cp .env.example .env
cp memory_config.example.json memory_config.json
cp core-prompt.example.txt core-prompt.txt
npm install
```

1. **Configure encryption & model adapters** (see [OSS_SETUP.md](OSS_SETUP.md) & [docs/CONFIGURATION.md](docs/CONFIGURATION.md)):
   - Generate a 64-hex `SANCTUARY_ENCRYPTION_KEY`, set `SESSION_SECRET` and `LOGIN_PASSWORD` in `.env`.
   - Connect your chosen LLM endpoint (`openai_compatible` or `gemini`), and optionally wire a maintenance reviewer adapter (`MEMORY_MAINTENANCE_BACKEND` or `ALLOW_MEMORY_CODEX_CLI=1`; left blank by default).
2. **Initialize database and start**:
   ```bash
   DB_PATH=./memory_constellations.db npm run setup:llm
   DB_PATH=./memory_constellations.db npm start
   ```
   Open `http://127.0.0.1:3000/memory.html` in your browser.

---

## Documentation Index

- [Setup Guide (OSS_SETUP.md)](OSS_SETUP.md)
- [Memory Architecture & Pipeline (docs/MEMORY_ARCHITECTURE.md)](docs/MEMORY_ARCHITECTURE.md)
- [Configuration & Pluggable Adapters (docs/CONFIGURATION.md)](docs/CONFIGURATION.md)
- [Database Migrations v104–v128 (docs/MIGRATIONS.md)](docs/MIGRATIONS.md)
- [Testing Guide (docs/TESTING.md)](docs/TESTING.md)
- [Cost & Budget Controls (docs/COST.md)](docs/COST.md)
- [Troubleshooting (docs/TROUBLESHOOTING.md)](docs/TROUBLESHOOTING.md)
- [Porting Status (docs/PORTING_STATUS.md)](docs/PORTING_STATUS.md)
- [Known Engineering Pitfalls (docs/MEMORY_PITFALLS.md)](docs/MEMORY_PITFALLS.md)

---

## Verification

```bash
PATH="/usr/bin:$PATH" SANCTUARY_ENCRYPTION_KEY=$(openssl rand -hex 32) node tests/memory_v128_sync.js
npm run test:contracts
npm run check:docs
npm run check:privacy
```
