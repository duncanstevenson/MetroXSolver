# Metro X Theoretical Max Score Optimizer

A high-performance C++20 solver that computes the theoretical maximum score for any **Metro X** subway map given a fixed sequence of turn cards and other players' route completion timings.

---

## Features

- **Optimal Move Discovery:** Combines **Beam Search** (warm-start) with **Depth-First Branch and Bound (DFBnB)** and bitboard states to find the proven mathematical optimum in seconds.
- **Opponent Timing Competition:** Takes opponent finish turns per route into account. If you complete a route on or before the opponent's completion turn, you receive the **Gold Diamond** bonus; otherwise you receive the **Silver/White Square** bonus.
- **Full Rules Fidelity:** Accurately models Number cards, Skip cards, Transfer cards ($2 \times \text{degree}$), Free Space cards, route stop rules, train car window limits, and the official empty station penalty table.
- **Transit Deck & Reshuffle Validation:** Enforces the 20-card OKAZU Brand Transit deck composition (`2`×2, `3`×4, `4`×4, `5`×2, `6`×1 reshuffle, `S2`×2, `S3`×1, `TRANSFER`×3, `FREE`×1) and `'6'`-triggered deck reshuffles by default, with live remaining-card tracking in the Web Studio UI and an opt-out setting/flag for synthetic test sequences.
- **Human-Readable Playbook:** Outputs a turn-by-turn log showing which route to play, which stations to cross off or transfer, and when route completion bonuses are triggered.

---

## File Format (`scenarios/*.txt`)

Each scenario file contains up to four sections:

```text
[MAP]
# RouteName | Windows | GoldBonus | SilverBonus | StationIDs (ordered Start -> End)
LineA | 2 | 6 | 3 | S1 S2 S3 S4 S10 S5
LineB | 3 | 8 | 4 | S6 S3 S7 S8 S9
...

[SETTINGS]
# Optional. Default is true (underfilling allowed).
# Set to false to force using all available squares unless blocked.
allow_short_use: true

# Search state budget limit (default: 1500000, 0 = unlimited)
max_states: 1500000

# Validate turn sequence against the 20-card Transit deck + '6' reshuffle (default: true)
validate_deck: true

[OPPONENTS]
# RouteName : turn_completed (1-indexed)
# If omitted or unlisted, defaults to None (Gold is always available)
LineA : 8
LineC : 11
LineE : 14

[TURNS]
# Space-separated transit cards in drawn order:
# Numbers: 2 (x2), 3 (x4), 4 (x4), 5 (x2), 6 (x1, Re-Shuffle)
# Skips: S2 (x2), S3 (x1)
# Transfers: T or TRANSFER (x3)
# Free Space: FREE (x1)
3 4 S2 T 5 FREE 6 2 S3 T 4 3 5 2 4 3 S2 4 3
```

---

## How to Build & Run

### Compilation
Using `g++` (C++20):
```bash
g++ -O3 -std=c++20 -I src src/main.cpp -o metrox_solver.exe
```

### Running a Scenario (CLI)
```bash
# Default mode (allows voluntary underfilling if beneficial)
.\metrox_solver.exe scenarios/sample_game.txt

# Strict mode: forces maximal fill (disallows voluntary short uses)
.\metrox_solver.exe scenarios/sample_game.txt --strict

# Custom search state budget (e.g. 500,000 states, or 0 for unlimited)
.\metrox_solver.exe scenarios/sample_game.txt --max-states 500000

# Disable 20-card Transit deck validation for custom/synthetic turn sequences
.\metrox_solver.exe scenarios/sample_game.txt --no-deck-validation
```

---

## Interactive Web UI Studio & Client-Side WebAssembly Engine

A web-based interface and single-file C++20 WebAssembly solver bundle ([`ui/metrox_engine.js`](ui/metrox_engine.js), generated via `python build_wasm.py`) are included in [`ui/`](ui/). It runs **100% in the browser** with zero dependencies and multi-core Web Worker parallelism, making it ready for **GitHub Pages (`github.io`)** or embedding into any other site.

### Running Locally (Zero Server Needed)
You can directly double-click or open [`ui/index.html`](ui/index.html) in any web browser, or serve it with Python:
```bash
python server.py
```
Then visit **`http://localhost:8000`**.

---

## Importing into Another Repository

You can easily integrate this project into your main website or portfolio repository in two ways:

### Option A: Import as a Git Submodule
If you want to keep this repo as a submodule inside another repository:
```bash
git submodule add https://github.com/<your-username>/metrox.git metrox
```
Then embed the UI via an `<iframe>` or link to `metrox/ui/index.html`:
```html
<iframe src="metrox/ui/index.html" class="w-full h-[800px] border-none"></iframe>
```

### Option B: Use the Single-File WebAssembly Solver Library (`ui/metrox_engine.js`)
If you have an existing React, Vue, Next.js, or vanilla JS site in another repo, copy [`ui/metrox_engine.js`](ui/metrox_engine.js). The compiled C++20 WebAssembly binary is embedded directly inside the JS file, so it has zero external dependencies or `.wasm` fetch requirements and works with CommonJS, ES bundlers, and standard `<script>` tags:

```javascript
// Via script tag:
// <script src="metrox_engine.js"></script>

const scenario = `
[MAP]
LineA | 2 | 6 | 3 | S1 S2 S3 S4
LineB | 2 | 6 | 3 | S5 S2 S6

[TURNS]
3 4
`;

// Validate a turn sequence directly:
const check = MetroXEngine.validateTurnSequence(["3", "4", "6", "3"]);
console.log("Valid:", check.valid, "Remaining:", check.remaining_counts);

// Multi-core parallel Web Worker WASM solve (recommended in browser):
const solution = await MetroXEngine.solveMetroXAsync(scenario, {
  allow_short_use: true,
  max_states: 1500000,
  validate_deck: true
});
console.log("Max Score:", solution.total_score, "Optimal:", solution.proven_optimal);
console.log("Playbook:", solution.playbook);
```

---

## Automated Tests

Both the C++ optimizer and JavaScript engine include matching test suites covering game mechanics, card parsing, Transit deck and reshuffle validation, transfer hub scoring, voluntary underfilling, upper-bound dead route pruning with Free cards, custom state budgets, and solver parity.

### Run All Tests (Unified Runner)
```bash
python run_tests.py
```
This automatically compiles and executes the C++ test suite, runs the JavaScript test suite (via Node.js or headless browser), and reports unified pass/fail results.

### Run C++ Tests Directly
```bash
g++ -O3 -std=c++20 -I src tests/test_cpp.cpp -o tests/test_cpp.exe
.\tests\test_cpp.exe
```

### Run JavaScript Tests Directly
- **Node.js:** `node tests/test.js`
- **Browser:** Open [`tests/test_js.html`](tests/test_js.html) in any browser.
