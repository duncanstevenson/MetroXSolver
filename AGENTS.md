# AGENTS.md

Guidance for AI coding agents working in this repository (**Metro X Solver**).

## Project Overview

Theoretical maximum score optimizer and Web Studio UI for the flip-and-write board game **Metro X** (Hisashi Hayashi). Given a subway map, a sequence of revealed Transit cards, and opponent route-completion turns, it computes the optimal move sequence to maximize score.

The project uses a **single-source C++20 solver engine** compiled to both native CLI and a checked-in single-file WebAssembly bundle:
- **C++20 Core Engine (`src/`)** — zero-allocation solver using 2×64-bit (`Bit128`) station bitboards + 64-bit incremental path masks, Zobrist-deduplicated stratified Beam Search warm-start, root-sliced & root-sharded Anytime DFBnB, 2-way learned-bound transposition table, 1D interval-stabbing route bounds, per-transfer-turn transversal matroid matching, and coupled 0-1 subset branch-and-bound with optimality certificates (`proven_optimal`, `upper_bound`).
- **Checked-In Single-File WebAssembly Engine (`ui/metrox_engine.js`)** — generated via `python build_wasm.py` (using Emscripten `em++ -O3 -flto -msimd128` + `src/wasm_api.cpp` + `src/metrox_engine_template.js`). Embeds the standalone `.wasm` binary directly inside `ui/metrox_engine.js` (~96% of native C++ speed per thread, plus multi-core parallel Web Worker sharding via `solveMetroXAsync`) so the Web Studio stays 100% zero-dependency, serverless, `file://`-compatible, and GitHub Pages-ready.

## Repository Layout

| Path | Role |
| :--- | :--- |
| `src/types.hpp` | `BoardState`, `Route`, `GameMap`, `Card`, `ScenarioSettings` (`allow_short_use`, `max_states`, `validate_deck`), empty-station penalty table, and OKAZU 20-card deck validator (`validate_turn_sequence`). |
| `src/parser.hpp` | Scenario parser (`parse_scenario_string`, `parse_scenario_stream`, `load_scenario`) for `[MAP]`, `[SETTINGS]`, `[OPPONENTS]`, `[TURNS]`. |
| `src/solver.hpp` | `MetroXSolver` v2 (Zobrist-deduplicated stratified Beam Search + root-sliced/root-sharded DFBnB + 2-way learned-UB TT + 1D interval-stabbing + per-transfer-turn matroid matching + coupled 0-1 route/Gold/transfer/penalty UB + `proven_optimal` / `upper_bound` reporting). `compute_upper_bound`, `generate_moves`, `solve_warm_start`, and `solve_root_shard` are public. |
| `src/wasm_api.cpp` | C-ABI exports (`mx_create_solver`, `mx_solve`, `mx_solve_warm_start`, `mx_solve_root_shard`, `mx_compute_upper_bound`, `mx_generate_moves`, etc.) compiled to standalone WebAssembly. |
| `src/metrox_engine_template.js` | UMD/CommonJS/browser JS wrapper & parallel Web Worker coordinator template into which `build_wasm.py` embeds the compiled WASM binary and `Source-SHA256` stamp. |
| `build_wasm.py` | Compiles `src/wasm_api.cpp` with `em++` into checked-in `ui/metrox_engine.js`, and provides `--verify-hash` (run automatically by `run_tests.py` & CI) to enforce that `ui/metrox_engine.js` matches `src/`. |
| `src/main.cpp` | Native CLI entry point supporting `--json`, `--strict` / `--allow-short-use`, `--max-states <N>` (`--budget`, `-b`), and `--no-deck-validation` / `--validate-deck`. |
| `ui/metrox_engine.js` | **Generated** checked-in single-file WASM + JS wrapper (`ready`, `TRANSIT_DECK_COUNTS`, `validateTurnSequence`, `parseScenario`, `serializeScenario`, `parseCardToken`, `cardToString`, `MetroXSolver`, `solveMetroX`, `solveMetroXAsync`, `getEmptyStationsPenalty`). Do not hand-edit; rebuild via `python build_wasm.py`. |
| `ui/metrox_maps.js` | Zero-dependency UMD/browser/CommonJS catalog of `MAP_PRESETS` and interactive SVG `BOARD_LAYOUTS` for all 8 official OKAZU maps (Tokyo, Osaka, Sendai, Hakata, Nagoya, Sapporo, Kobe, Kyoto) plus Sample. |
| `ui/index.html` | Tailwind-styled Web Studio UI with all 8 official map presets, raw map editor, turn builder with live per-card remaining deck counts, cumulative card usage counts, inline validation feedback, per-turn-chip searchable opponent win picker, solver settings, `.txt` import/export, interactive Play-by-Play Replay (SVG original board + line tracks + theater mode), and parallel WASM Web Worker solving with live shard progress & instant **Stop** button. |
| `index.html` | Root redirect to `ui/index.html` for GitHub Pages deployment. |
| `server.py` | Optional local Python HTTP server serving `ui/` on `http://localhost:8000` with `POST /api/solve` delegating to `metrox_solver.exe --json`. |
| `scenarios/` | Built-in scenarios (`tokyo.txt`, `osaka.txt`, `sendai.txt`, `hakata.txt`, `nagoya.txt`, `sapporo.txt`, `kobe.txt`, `kyoto.txt`, `sample_game.txt`, `test_timing.txt`). |
| `tests/test_cpp.cpp` | C++ unit & integration test suite (zero external dependencies). |
| `tests/test.js` | Matching JavaScript/WASM test suite (Node.js & browser compatible). |
| `tests/test_js.html` | Browser/headless runner for `tests/test.js`. |
| `run_tests.py` | Unified test runner verifying `ui/metrox_engine.js` `Source-SHA256` freshness, compiling/running C++ tests, and executing JS/WASM tests via Node.js (with headless Edge/Chrome fallback). |
| `.github/workflows/test.yml` | GitHub Actions CI running `python run_tests.py` on Ubuntu and Windows. |

## Engineering Rules & Constraints

1. **Rebuild Checked-In WASM Bundle on Every Engine Change:** `src/` is the single source of truth for the solver. Whenever modifying `src/types.hpp`, `src/parser.hpp`, `src/solver.hpp`, `src/wasm_api.cpp`, or `src/metrox_engine_template.js`, you **MUST** run `python build_wasm.py` to regenerate and commit `ui/metrox_engine.js`, and add matching tests in `tests/test_cpp.cpp` and `tests/test.js`. (`python run_tests.py` verifies the `Source-SHA256` stamp and fails if `ui/metrox_engine.js` is stale.)
2. **Keep Web UI & WASM Bundle Zero-Dependency / Serverless:** Do not introduce npm runtime dependencies or separate external `.wasm` fetch files that break `file://` CORS. Keep the WASM binary embedded inside `ui/metrox_engine.js` so `ui/index.html` opens directly from disk, deploys statically on GitHub Pages, and remains copy/import-friendly.
3. **Never Commit Local Assets or Native Executables:** Rulebook PDFs, map/sheet images (`MetroX_rules_English.pdf`, `london_map.jpg`, `metrox_sheet.jpg`), and native executables (`*.exe`) are intentionally gitignored via `.gitignore`. Never force-add them.

## Key Game & Solver Rules

- **Transit Deck Validation (OKAZU Brand 20-Card Deck):**
  - Per shuffle cycle: `2` (×2), `3` (×4), `4` (×4), `5` (×2), `6` (×1, Re-Shuffle), `S2` (×2), `S3` (×1), `TRANSFER` (×3), `FREE` (×1).
  - Drawing `6` resets all 20 card counts at the end of that turn.
  - Enforced strictly by default (`validate_deck = true`). Opt-out for synthetic tests via `[SETTINGS]` (`validate_deck: false`), CLI (`--no-deck-validation`), JS (`solveMetroX(text, { validate_deck: false })`), or the UI checkbox.
- **Empty Station Penalty Table:** Currently follows the Gamewright English rulebook table (`0–4 → 0`, `5 → -1`, `6 → -2`, `7 → -3`, `8–9 → -4`, …, `18–19 → -9`, `20+ → -10`).
- **Route Completion Timing:** Opponent finish turns are 1-indexed; completing on or before an opponent's turn (including ties) awards Gold, otherwise Silver.
- **Combinatorial Upper Bounds & Optimality Certificates:** `compute_upper_bound` / `computeUpperBound` combines Free-card-aware dead-route elimination, 1D interval-stabbing private-stop bounds, per-transfer-turn transversal matroid reachability matching, inevitable empty-station penalty bounds, and coupled 0-1 route-subset + opponent Gold-deadline branch-and-bound. Both native C++ and WASM return `upper_bound` and `proven_optimal` (`upper_bound == total_score`).
- **Expansion Map Route Mechanics:**
  - **Bidirectional Loops (`| LOOP`):** Used by Sapporo `Streetcar (SC)` and Nagoya `Meijo (M)`. Each card played on a loop route may expand either clockwise or counterclockwise from its start station.
  - **Exclusive Branching (`| BRANCH a:G/S:... ; b:G/S:...`):** Used by Sendai `Tohoku (TH)`. Players may commit to at most one branch past the fork and earn only that branch's Gold/Silver bonus.
- **Search Settings:** `allow_short_use` defaults to `true` (allows voluntary underfilling before transfer hubs when future transfers exist); `max_states` defaults to `1500000` (`0` = unlimited search).

## Build & Verification Commands

```powershell
# Rebuild checked-in single-file WebAssembly bundle (required after any src/ edit)
python build_wasm.py

# Compile native C++ CLI solver
g++ -O3 -std=c++20 -I src src/main.cpp -o metrox_solver.exe

# Run WASM hash check + unified C++ + JavaScript/WASM test suite (must pass before finishing)
python run_tests.py

# Run CLI solver
.\metrox_solver.exe scenarios/tokyo.txt
.\metrox_solver.exe scenarios/osaka.txt --strict --max-states 2000000
.\metrox_solver.exe scenarios/sample_game.txt --no-deck-validation

# Serve Web Studio locally (optional; enables parallel Web Workers over http://localhost:8000)
python server.py
```
