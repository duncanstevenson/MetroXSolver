# AGENTS.md

Guidance for AI coding agents working in this repository (**Metro X Solver**).

## Project Overview

Theoretical maximum score optimizer and Web Studio UI for the flip-and-write board game **Metro X** (Hisashi Hayashi). Given a subway map, a sequence of revealed Transit cards, and opponent route-completion turns, it computes the optimal move sequence to maximize score.

The project maintains **two feature-parity engines**:
- **C++20 CLI Engine (`src/`)** — native solver using `std::bitset<128>` bitboards, Beam Search warm-start, DFBnB, transposition memoization, and dead-route upper-bound pruning.
- **Pure JavaScript Engine (`ui/metrox_engine.js`)** — zero-dependency UMD/CommonJS/browser port using `BigInt` bitmasks so the Web Studio works 100% client-side (e.g., GitHub Pages or embedded in another repository).

## Repository Layout

| Path | Role |
| :--- | :--- |
| `src/types.hpp` | `BoardState`, `Route`, `GameMap`, `Card`, `ScenarioSettings` (`allow_short_use`, `max_states`, `validate_deck`), empty-station penalty table, and OKAZU 20-card deck validator (`validate_turn_sequence`). |
| `src/parser.hpp` | Scenario parser (`parse_scenario_stream`, `parse_scenario_string`, `load_scenario`) for `[MAP]`, `[SETTINGS]`, `[OPPONENTS]`, `[TURNS]`. |
| `src/solver.hpp` | `MetroXSolver` (Beam Search warm-start + DFBnB + transposition table + Free-card-aware dead-route UB pruning + `max_states` budget + deck validation guard). `compute_upper_bound` and `generate_moves` are public for tests. |
| `src/main.cpp` | CLI entry point supporting `--json`, `--strict` / `--allow-short-use`, `--max-states <N>` (`--budget`, `-b`), and `--no-deck-validation` / `--validate-deck`. |
| `ui/metrox_engine.js` | Pure JS engine (`TRANSIT_DECK_COUNTS`, `validateTurnSequence`, `parseScenario`, `parseCardToken`, `cardToString`, `MetroXSolver`, `solveMetroX`, `getEmptyStationsPenalty`). |
| `ui/metrox_maps.js` | Zero-dependency UMD/browser/CommonJS catalog of `MAP_PRESETS` and interactive SVG `BOARD_LAYOUTS` for all 8 official OKAZU maps (Tokyo, Osaka, Sendai, Hakata, Nagoya, Sapporo, Kobe, Kyoto) plus Sample. |
| `ui/index.html` | Tailwind-styled Web Studio UI with all 8 official map presets, raw map editor, turn builder with live per-card remaining deck counts, cumulative card usage counts, inline validation feedback, per-turn-chip searchable opponent win picker, solver settings, `.txt` import/export, interactive Play-by-Play Replay (SVG original board + line tracks + theater mode), and client-side solve with `/api/solve` fallback. |
| `index.html` | Root redirect to `ui/index.html` for GitHub Pages deployment. |
| `server.py` | Optional local Python HTTP server serving `ui/` on `http://localhost:8000` with `POST /api/solve` delegating to `metrox_solver.exe --json`. |
| `scenarios/` | Built-in scenarios (`tokyo.txt`, `osaka.txt`, `sendai.txt`, `hakata.txt`, `nagoya.txt`, `sapporo.txt`, `kobe.txt`, `kyoto.txt`, `sample_game.txt`, `test_timing.txt`). |
| `tests/test_cpp.cpp` | C++ unit & integration test suite (zero external dependencies). |
| `tests/test.js` | Matching JavaScript test suite (Node.js & browser compatible). |
| `tests/test_js.html` | Browser/headless runner for `tests/test.js`. |
| `run_tests.py` | Unified test runner compiling/running C++ tests and executing JS tests via Node.js (with headless Edge/Chrome fallback). |
| `.github/workflows/test.yml` | GitHub Actions CI running `python run_tests.py` on Ubuntu and Windows. |

## Engineering Rules & Constraints

1. **Strict C++ / JS / Test Parity:** Whenever modifying solver rules, settings, scenario parsing, or validation, apply the exact same change to both `src/` and `ui/metrox_engine.js`, expose it consistently in `src/main.cpp` and `ui/index.html`, and add matching tests in both `tests/test_cpp.cpp` and `tests/test.js`.
2. **Keep Web UI & JS Engine Zero-Dependency / Serverless:** Do not introduce a build step or npm runtime dependencies for `ui/`. It must open directly from `ui/index.html`, deploy statically on GitHub Pages, and remain copy/import-friendly for external repos.
3. **Never Commit Local Assets or Binaries:** Rulebook PDFs, map/sheet images (`MetroX_rules_English.pdf`, `london_map.jpg`, `metrox_sheet.jpg`), and compiled binaries (`*.exe`) are intentionally gitignored via `.gitignore`. Never force-add them.

## Key Game & Solver Rules

- **Transit Deck Validation (OKAZU Brand 20-Card Deck):**
  - Per shuffle cycle: `2` (×2), `3` (×4), `4` (×4), `5` (×2), `6` (×1, Re-Shuffle), `S2` (×2), `S3` (×1), `TRANSFER` (×3), `FREE` (×1).
  - Drawing `6` resets all 20 card counts at the end of that turn.
  - Enforced strictly by default (`validate_deck = true`). Opt-out for synthetic tests via `[SETTINGS]` (`validate_deck: false`), CLI (`--no-deck-validation`), JS (`solveMetroX(text, { validate_deck: false })`), or the UI checkbox.
- **Empty Station Penalty Table:** Currently follows the Gamewright English rulebook table (`0–4 → 0`, `5 → -1`, `6 → -2`, `7 → -3`, `8–9 → -4`, …, `18–19 → -9`, `20+ → -10`).
- **Route Completion Timing:** Opponent finish turns are 1-indexed; completing on or before an opponent's turn (including ties) awards Gold, otherwise Silver.
- **Dead-Route Upper-Bound Pruning:** When a route has 0 windows remaining, `compute_upper_bound` / `computeUpperBound` counts unmarked stations unreachable by any open intersecting line and only prunes the route bonus if that count exceeds `remaining_free_cards[turn]`.
- **Expansion Map Route Mechanics (C++ & JS Parity):**
  - **Bidirectional Loops (`| LOOP`):** Used by Sapporo `Streetcar (SC)` and Nagoya `Meijo (M)`. Each card played on a loop route may expand either clockwise or counterclockwise from its start station.
  - **Exclusive Branching (`| BRANCH a:G/S:... ; b:G/S:...`):** Used by Sendai `Tohoku (TH)`. Players may commit to at most one branch past the fork and earn only that branch's Gold/Silver bonus.
- **Search Settings:** `allow_short_use` defaults to `true` (allows voluntary underfilling before transfer hubs when future transfers exist); `max_states` defaults to `250000` (`0` = unlimited search).

## Build & Verification Commands

```powershell
# Compile C++ solver
g++ -O3 -std=c++20 -I src src/main.cpp -o metrox_solver.exe

# Run unified C++ + JavaScript test suite (must pass before finishing)
python run_tests.py

# Run CLI solver
.\metrox_solver.exe scenarios/tokyo.txt
.\metrox_solver.exe scenarios/osaka.txt --strict --max-states 500000
.\metrox_solver.exe scenarios/sample_game.txt --no-deck-validation

# Serve Web Studio locally (optional)
python server.py
```
