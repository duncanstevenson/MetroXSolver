/**
 * Metro X Optimizer - JavaScript Automated Test Suite
 * Compatible with Node.js and Browser environments.
 */

(function (root) {
  let engine = null;
  if (typeof require !== 'undefined') {
    engine = require('../ui/metrox_engine.js');
  } else if (typeof root.MetroXEngine !== 'undefined') {
    engine = root.MetroXEngine;
  } else {
    throw new Error("MetroXEngine not found in environment.");
  }

  let testsRun = 0;
  let testsPassed = 0;
  const results = [];
  const registeredTests = [];

  function assertEqual(actual, expected, msg) {
    if (actual !== expected) {
      throw new Error((msg ? msg + ": " : "") + `Expected ${expected}, but got ${actual}`);
    }
  }

  function assertTrue(cond, msg) {
    if (!cond) {
      throw new Error(msg || "Assertion failed: expected true, got false");
    }
  }

  function test(name, fn) {
    registeredTests.push({ name, fn });
  }

  // Test 1: Penalty table
  test("test_penalty_table", () => {
    for (let i = 0; i <= 4; ++i) {
      assertEqual(engine.getEmptyStationsPenalty(i), 0);
    }
    assertEqual(engine.getEmptyStationsPenalty(5), -1);
    assertEqual(engine.getEmptyStationsPenalty(6), -2);
    assertEqual(engine.getEmptyStationsPenalty(7), -3);
    assertEqual(engine.getEmptyStationsPenalty(8), -4);
    assertEqual(engine.getEmptyStationsPenalty(9), -4);
    assertEqual(engine.getEmptyStationsPenalty(10), -5);
    assertEqual(engine.getEmptyStationsPenalty(11), -5);
    assertEqual(engine.getEmptyStationsPenalty(12), -6);
    assertEqual(engine.getEmptyStationsPenalty(13), -6);
    assertEqual(engine.getEmptyStationsPenalty(14), -7);
    assertEqual(engine.getEmptyStationsPenalty(15), -7);
    assertEqual(engine.getEmptyStationsPenalty(16), -8);
    assertEqual(engine.getEmptyStationsPenalty(17), -8);
    assertEqual(engine.getEmptyStationsPenalty(18), -9);
    assertEqual(engine.getEmptyStationsPenalty(19), -9);
    assertEqual(engine.getEmptyStationsPenalty(20), -10);
    assertEqual(engine.getEmptyStationsPenalty(50), -10);
  });

  // Test 2: Card parsing
  test("test_card_parsing", () => {
    const c1 = engine.parseCardToken("3");
    assertEqual(c1.type, "NUMBER");
    assertEqual(c1.value, 3);

    const c2 = engine.parseCardToken("S2");
    assertEqual(c2.type, "SKIP");
    assertEqual(c2.value, 2);

    const c3 = engine.parseCardToken("SKIP4");
    assertEqual(c3.type, "SKIP");
    assertEqual(c3.value, 4);

    const c4 = engine.parseCardToken("TRANSFER");
    assertEqual(c4.type, "TRANSFER");

    const c5 = engine.parseCardToken("T");
    assertEqual(c5.type, "TRANSFER");

    const c6 = engine.parseCardToken("FREE");
    assertEqual(c6.type, "FREE");

    const c7 = engine.parseCardToken("F");
    assertEqual(c7.type, "FREE");
  });

  // Test 3: Scenario parser
  test("test_scenario_parser", () => {
    const text = `
[MAP]
LineA | 2 | 6 | 3 | S1 S2 S3
LineB | 1 | 4 | 2 | S2 S4

[SETTINGS]
allow_short_use: false

[OPPONENTS]
LineA : 3

[TURNS]
3 S2 T FREE
`;
    const sc = engine.parseScenario(text);
    assertEqual(sc.map.routes.length, 2);
    assertEqual(sc.map.total_stations, 4);
    assertEqual(sc.settings.allow_short_use, false);
    assertEqual(sc.turns.length, 4);
    assertEqual(sc.opponent_finish_turns[0], 3);
    assertEqual(sc.opponent_finish_turns[1], 999999);

    const s2Id = sc.map.station_names.indexOf("S2");
    assertTrue(s2Id >= 0);
    assertEqual(sc.map.station_degrees[s2Id], 2);
    assertEqual(sc.map.station_transfer_pts[s2Id], 4);
  });

  // Test 4: Move generation for Number card (stops when blocked by marked station)
  test("test_number_card_move_generation", () => {
    const text = `
[MAP]
LineA | 2 | 5 | 2 | S1 S2 S3 S4

[TURNS]
3
`;
    const sc = engine.parseScenario(text);
    const solver = new engine.MetroXSolver(sc);

    const state = {
      stations_marked: 0n,
      completed_routes_mask: 0,
      windows_used: new Array(sc.map.routes.length).fill(0),
      transfer_score: 0,
      route_score: 0
    };

    const moves = solver.generateMoves(state, 0);
    assertTrue(moves.length > 0);
    assertEqual(moves[0].marked_stations.length, 3); // Marks S1, S2, S3

    // When S2 (index 1) is already marked:
    state.stations_marked = 1n << 1n; // S2 marked
    const blockedMoves = solver.generateMoves(state, 0);
    assertTrue(blockedMoves.length > 0);
    assertEqual(blockedMoves[0].marked_stations.length, 1); // Only marks S1 then stops
    assertEqual(blockedMoves[0].marked_stations[0], 0);
  });

  // Test 5: Move generation for Skip card (skips over marked stations)
  test("test_skip_card_move_generation", () => {
    const text = `
[MAP]
LineA | 2 | 5 | 2 | S1 S2 S3 S4

[TURNS]
S2
`;
    const sc = engine.parseScenario(text);
    const solver = new engine.MetroXSolver(sc);

    const state = {
      stations_marked: 1n << 1n, // S2 marked
      completed_routes_mask: 0,
      windows_used: new Array(sc.map.routes.length).fill(0),
      transfer_score: 0,
      route_score: 0
    };

    const moves = solver.generateMoves(state, 0);
    assertTrue(moves.length > 0);
    assertEqual(moves[0].marked_stations.length, 2);
    assertEqual(moves[0].marked_stations[0], 0); // S1
    assertEqual(moves[0].marked_stations[1], 2); // S3 (jumped over S2!)
  });

  // Test 6: Transfer card mechanics
  test("test_transfer_card_mechanics", () => {
    const text = `
[MAP]
LineA | 2 | 5 | 2 | S1 S2 S3
LineB | 1 | 5 | 2 | S2 S4

[TURNS]
TRANSFER
`;
    const sc = engine.parseScenario(text);
    const solver = new engine.MetroXSolver(sc);

    const state = {
      stations_marked: 1n << 0n, // S1 marked
      completed_routes_mask: 0,
      windows_used: new Array(sc.map.routes.length).fill(0),
      transfer_score: 0,
      route_score: 0
    };

    const moves = solver.generateMoves(state, 0);
    const s2Transfer = moves.find(m => m.route_idx === 0 && m.is_transfer && m.transfer_points === 4);
    assertTrue(!!s2Transfer, "Must generate transfer move for S2 with 4 points");
  });

  // Test 7: Window exhaustion prevents route usage
  test("test_window_exhaustion", () => {
    const text = `
[MAP]
LineA | 1 | 5 | 2 | S1 S2
LineB | 2 | 5 | 2 | S3 S4

[TURNS]
2
`;
    const sc = engine.parseScenario(text);
    const solver = new engine.MetroXSolver(sc);

    const state = {
      stations_marked: 0n,
      completed_routes_mask: 0,
      windows_used: [1, 0], // LineA exhausted
      transfer_score: 0,
      route_score: 0
    };

    const moves = solver.generateMoves(state, 0);
    for (const m of moves) {
      assertTrue(m.route_idx !== 0, "LineA should not be played when windows exhausted");
    }
  });

  // Test 8: Free Space card marks any empty station
  test("test_free_space_card", () => {
    const text = `
[MAP]
LineA | 1 | 5 | 2 | S1 S2 S3

[TURNS]
FREE
`;
    const sc = engine.parseScenario(text);
    const solver = new engine.MetroXSolver(sc);

    const state = {
      stations_marked: 0n,
      completed_routes_mask: 0,
      windows_used: [1], // LineA windows already exhausted
      transfer_score: 0,
      route_score: 0
    };

    const moves = solver.generateMoves(state, 0);
    assertTrue(moves.length > 0, "Free card should generate moves even when route windows are exhausted");
    assertEqual(moves[0].route_idx, -1);
  });

  // Test 9: Route completion timing (Gold vs Silver)
  test("test_route_completion_timing", () => {
    const textGold = `
[MAP]
LineA | 2 | 6 | 2 | S1 S2

[OPPONENTS]
LineA : 1

[TURNS]
2
`;
    const solGold = engine.solveMetroX(textGold);
    assertEqual(solGold.route_score, 6, "Should award Gold Diamond (+6) when on/before opponent finish");

    const textSilver = `
[MAP]
LineA | 2 | 6 | 2 | S1 S2

[OPPONENTS]
LineA : 0

[TURNS]
2
`;
    const solSilver = engine.solveMetroX(textSilver);
    assertEqual(solSilver.route_score, 2, "Should award Silver Square (+2) when after opponent finish");
  });

  // Test 10: Dead-route upper-bound pruning accounts for Free cards
  test("test_upper_bound_pruning_with_free_cards", () => {
    const text = `
[MAP]
LineA | 1 | 6 | 2 | S1 S2 S3

[TURNS]
2 FREE
`;
    const sc = engine.parseScenario(text);
    const solver = new engine.MetroXSolver(sc);

    // At turn 1 (FREE card remaining):
    const state = {
      stations_marked: (1n << 0n) | (1n << 1n), // S1, S2 marked
      completed_routes_mask: 0,
      windows_used: [1], // LineA window exhausted
      transfer_score: 0,
      route_score: 0
    };

    const ub = solver.computeUpperBound(state, 1);
    assertTrue(ub >= 6, "UB must include LineA bonus (+6) because FREE card can finish it");
  });

  // Test 11: End-to-end full solve (matches C++ output)
  test("test_end_to_end_solver_parity", () => {
    const text = `
[MAP]
LineA | 2 | 6 | 3 | S1 S2 S3 S4
LineB | 2 | 4 | 2 | S4 S5 S6

[TURNS]
3 2 3
`;
    const sol = engine.solveMetroX(text);
    assertEqual(sol.total_score, 10, "Total score must equal 10 (matching C++ solver)");
    assertEqual(sol.playbook.length, 3);
  });

  // Test 12: Customizable search state budget
  test("test_custom_max_states_budget", () => {
    const text = `
[MAP]
LineA | 2 | 6 | 3 | S1 S2 S3 S4
LineB | 2 | 4 | 2 | S4 S5 S6

[SETTINGS]
max_states: 50

[TURNS]
3 2 3
`;
    const sc = engine.parseScenario(text);
    assertEqual(sc.settings.max_states, 50);

    const solver = new engine.MetroXSolver(sc);
    assertEqual(solver.maxStatesBudget, 50);
    const sol = solver.solve();
    assertTrue(sol.states_evaluated <= 60);

    // Test override via solveMetroX options
    const solOption = engine.solveMetroX(text, { max_states: 20 });
    assertTrue(solOption.states_evaluated <= 25);
  });

  // Test 13: Transit deck validation - valid sequences and '6' reshuffle
  test("test_deck_validation_valid_and_reshuffle", () => {
    const fullCycle = [
      "2", "2",
      "3", "3", "3", "3",
      "4", "4", "4", "4",
      "5", "5",
      "S2", "S2",
      "S3",
      "T", "T", "T",
      "FREE",
      "6"
    ];
    const res = engine.validateTurnSequence(fullCycle);
    assertTrue(res.valid, "Full 20-card deck ending with 6 must be valid");
    assertEqual(res.errors.length, 0);
    assertEqual(res.shuffle_cycles, 2);
    assertEqual(res.remaining_counts['2'], 2);
    assertEqual(res.remaining_counts['3'], 4);
    assertEqual(res.remaining_counts['4'], 4);
    assertEqual(res.remaining_counts['5'], 2);
    assertEqual(res.remaining_counts['6'], 1);
    assertEqual(res.remaining_counts['S2'], 2);
    assertEqual(res.remaining_counts['S3'], 1);
    assertEqual(res.remaining_counts['TRANSFER'], 3);
    assertEqual(res.remaining_counts['FREE'], 1);

    const multiRes = engine.validateTurnSequence(["2", "2", "FREE", "6", "2", "2", "FREE", "6", "S3"]);
    assertTrue(multiRes.valid, "Multi-cycle sequence with 6 reshuffles must be valid");
    assertEqual(multiRes.shuffle_cycles, 3);
    assertEqual(multiRes.remaining_counts['S3'], 0);
  });

  // Test 14: Transit deck validation - rejects invalid counts and unknown cards
  test("test_deck_validation_invalid_sequences", () => {
    const r1 = engine.validateTurnSequence(["2", "2", "2"]);
    assertTrue(!r1.valid, "Three 2s without reshuffle must be invalid");
    assertEqual(r1.errors.length, 1);
    assertEqual(r1.errors[0].turn, 3);
    assertTrue(r1.summary.length > 0);

    const r2 = engine.validateTurnSequence(["FREE", "3", "FREE"]);
    assertTrue(!r2.valid, "Two FREEs without reshuffle must be invalid");
    assertEqual(r2.errors[0].turn, 3);

    const r3 = engine.validateTurnSequence(["T", "T", "T", "T"]);
    assertTrue(!r3.valid, "Four TRANSFERs without reshuffle must be invalid");
    assertEqual(r3.errors[0].turn, 4);

    const r4 = engine.validateTurnSequence(["3", "7", "S4"]);
    assertTrue(!r4.valid, "Cards 7 and S4 are not in the Transit deck");
    assertEqual(r4.errors.length, 2);
    assertEqual(r4.errors[0].turn, 2);
    assertEqual(r4.errors[1].turn, 3);
  });

  // Test 15: Solver enforces deck validation by default and supports opt-out
  test("test_deck_validation_solver_enforcement_and_opt_out", () => {
    const invalidDefault = `
[MAP]
LineA | 3 | 6 | 3 | S1 S2 S3 S4 S5 S6

[TURNS]
2 2 2
`;
    const scStrict = engine.parseScenario(invalidDefault);
    assertEqual(scStrict.settings.validate_deck, true);

    let threw = false;
    try {
      engine.solveMetroX(invalidDefault);
    } catch (e) {
      threw = true;
    }
    assertTrue(threw, "solveMetroX must throw on invalid deck sequence by default");

    // Opt-out via solveMetroX option
    const solOpt = engine.solveMetroX(invalidDefault, { validate_deck: false });
    assertEqual(solOpt.total_score, 6);

    // Opt-out via [SETTINGS]
    const invalidOptOut = `
[MAP]
LineA | 3 | 6 | 3 | S1 S2 S3 S4 S5 S6

[SETTINGS]
validate_deck: false

[TURNS]
2 2 2
`;
    const scOptOut = engine.parseScenario(invalidOptOut);
    assertEqual(scOptOut.settings.validate_deck, false);
    const solSettings = engine.solveMetroX(invalidOptOut);
    assertEqual(solSettings.total_score, 6);
  });

  // Test 16: Bidirectional loop route expands from either end per card
  test("test_bidirectional_loop_route", () => {
    const text = `
[MAP]
CrossLine | 1 | 2 | 1 | S3
LoopLine  | 2 | 8 | 4 | S1 S2 S3 S4 S5 | LOOP

[SETTINGS]
validate_deck: false

[TURNS]
2 2 2
`;
    const sc = engine.parseScenario(text);
    assertTrue(sc.map.routes[1].is_loop, "LoopLine must be parsed as a loop");
    assertEqual(sc.map.routes[1].reverse_stations.length, 5);
    assertEqual(sc.map.routes[1].reverse_stations[0], sc.map.routes[1].stations[0]);
    assertEqual(sc.map.routes[1].reverse_stations[1], sc.map.routes[1].stations[4]);

    const sol = engine.solveMetroX(text);
    assertEqual(sol.total_score, 10, "Bidirectional loop should complete both lines for 10 pts");
    assertEqual(sol.route_score, 10);
    assertEqual(sol.empty_stations, 0);
  });

  // Test 17: Mutually-exclusive branching route (choose branch a OR b, never both)
  test("test_exclusive_branching_route", () => {
    const shortText = `
[MAP]
ForkLine | 1 | 6 | 3 | S1 S2 | BRANCH a:6/3:A1 A2 A3 ; b:3/2:B1

[TURNS]
3
`;
    const scShort = engine.parseScenario(shortText);
    assertTrue(scShort.map.routes[0].is_branching, "ForkLine must be parsed as branching");
    assertEqual(scShort.map.routes[0].branches.length, 2);
    assertEqual(scShort.map.total_stations, 6);

    const solShort = engine.solveMetroX(shortText);
    assertEqual(solShort.route_score, 3, "Single 3 card should complete branch b for +3 pts");
    assertEqual(solShort.total_score, 3);

    const fullText = `
[MAP]
ForkLine | 2 | 6 | 3 | S1 S2 | BRANCH a:6/3:A1 A2 A3 ; b:3/2:B1

[TURNS]
5 2
`;
    const solFull = engine.solveMetroX(fullText);
    assertEqual(solFull.route_score, 6, "Must score only branch a (+6), never both branches");
    assertEqual(solFull.total_score, 6);
  });

  // Test 18: Optimality certificate (proven_optimal & upper_bound) and inevitable empty-station penalty UB
  test("test_optimality_certificate_and_tight_penalty_bound", () => {
    const exactText = `
[MAP]
LineA | 2 | 6 | 3 | S1 S2 S3 S4
LineB | 2 | 4 | 2 | S4 S5 S6

[TURNS]
3 2 3
`;
    const solExact = engine.solveMetroX(exactText);
    assertTrue(solExact.proven_optimal, "Solvable small map must certify proven_optimal = true");
    assertEqual(solExact.upper_bound, solExact.total_score);
    assertEqual(solExact.total_score, 10);

    const sparseText = `
[MAP]
LongLine | 1 | 10 | 5 | S1 S2 S3 S4 S5 S6 S7 S8 S9 S10 S11 S12 S13 S14 S15 S16 S17 S18 S19 S20 S21 S22 S23 S24 S25

[TURNS]
2
`;
    const scSparse = engine.parseScenario(sparseText);
    const solverSparse = new engine.MetroXSolver(scSparse);
    const blankState = {
      stations_marked: 0n,
      completed_routes_mask: 0,
      windows_used: [0],
      transfer_score: 0,
      route_score: 0
    };
    assertEqual(solverSparse.computeUpperBound(blankState, 0), -10, "UB must reflect inevitable -10 empty penalty");

    const solSparse = solverSparse.solve();
    assertTrue(solSparse.proven_optimal);
    assertEqual(solSparse.total_score, -10);
    assertEqual(solSparse.upper_bound, -10);
  });

  // Test 19: 1D interval-stabbing route pruning and per-transfer-turn matroid reachability bound
  test("test_interval_stabbing_and_matroid_transfer_bounds", () => {
    const spanText = `
[MAP]
LineA | 2 | 10 | 5 | P1 P2 H1 H2 H3 H4 H5 H6 P3 P4
LineB | 2 | 2  | 1 | H1 H2 H3 H4 H5 H6

[TURNS]
5
`;
    const scSpan = engine.parseScenario(spanText);
    const solverSpan = new engine.MetroXSolver(scSpan);
    const stSpan = {
      stations_marked: 0n,
      completed_routes_mask: 0,
      windows_used: [1, 0], // Only 1 window left on LineA
      transfer_score: 0,
      route_score: 0
    };
    const ubSpan = solverSpan.computeUpperBound(stSpan, 0);
    assertTrue(ubSpan < 10, "1D interval stabbing must prune LineA (+10) when 1 card of 5 cannot span pos 0..9");

    const trText = `
[MAP]
LineA | 2 | 4 | 2 | A1 A2 A3 A4 A5 H_BIG
LineB | 2 | 4 | 2 | B1 B2 H_BIG
LineC | 2 | 4 | 2 | C1 C2 H_BIG

[TURNS]
TRANSFER
`;
    const scTr = engine.parseScenario(trText);
    const solverTr = new engine.MetroXSolver(scTr);
    const stTr = {
      stations_marked: 0n,
      completed_routes_mask: 0,
      windows_used: [0, 0, 0],
      transfer_score: 0,
      route_score: 0
    };
    const ubTr = solverTr.computeUpperBound(stTr, 0);
    assertEqual(ubTr, -2, "Immediate Turn-1 TRANSFER cannot teleport past unmarked stops to H_BIG");
  });

  // Test 20: Canonical FREE interior barrier alignment before unmarked hub in strict mode
  test("test_free_card_interior_alignment_and_solver_parity", () => {
    const puzzleText = `
[MAP]
Main   | 3 | 2  | 1 | S1 S2 S3 S4 H1
Cross1 | 1 | 10 | 5 | X1 X2 H1
Cross2 | 1 | 10 | 5 | Y1 Y2 H1

[SETTINGS]
allow_short_use: false
validate_deck: false

[TURNS]
2 2 FREE 4 2 TRANSFER
`;
    const sol = engine.solveMetroX(puzzleText);
    assertTrue(sol.proven_optimal, "Strict-mode FREE interior alignment puzzle must prove optimal");
    assertEqual(sol.transfer_score, 6);
    assertEqual(sol.route_score, 22);
    assertEqual(sol.penalty, 0);
    assertEqual(sol.total_score, 28);
    assertEqual(sol.upper_bound, 28);
  });

  // Test 21: WASM bundle scenario serialization round-trip (loops, branches, settings) & solver parity
  test("test_wasm_bundle_and_scenario_serialization_parity", () => {
    const complexText = `
[MAP]
LoopLine | 2 | 8 | 4 | S1 S2 S3 S4 S5 | LOOP
ForkLine | 2 | 6 | 3 | S3 S6 | BRANCH a:6/3:A1 A2 ; b:3/2:B1

[SETTINGS]
allow_short_use: true
validate_deck: false
max_states: 50000

[OPPONENTS]
LoopLine : 2

[TURNS]
3 2 3
`;
    const parsed = engine.parseScenario(complexText);
    const serialized = engine.serializeScenario(parsed);
    const solDirect = engine.solveMetroX(complexText);
    const solFromParsed = (new engine.MetroXSolver(parsed)).solve();
    const solFromSerialized = engine.solveMetroX(serialized);

    assertEqual(solFromParsed.total_score, solDirect.total_score, "Parsed Scenario object solve must match raw text solve");
    assertEqual(solFromSerialized.total_score, solDirect.total_score, "Serialized scenario solve must match raw text solve");
    assertEqual(solFromParsed.upper_bound, solDirect.upper_bound);
    assertEqual(solFromParsed.proven_optimal, solDirect.proven_optimal);
  });

  function runAll() {
    testsRun = 0;
    testsPassed = 0;
    results.length = 0;

    for (let i = 0; i < registeredTests.length; ++i) {
      const t = registeredTests[i];
      testsRun++;
      try {
        t.fn();
        testsPassed++;
        results.push({ name: t.name, status: 'PASSED' });
      } catch (err) {
        results.push({ name: t.name, status: 'FAILED', error: err.message });
      }
    }

    const outputLines = [
      "========================================",
      "     METRO X JAVASCRIPT TEST SUITE      ",
      "========================================"
    ];

    results.forEach((r, idx) => {
      if (r.status === 'PASSED') {
        outputLines.push(`[TEST ${idx + 1}] ${r.name}... PASSED`);
      } else {
        outputLines.push(`[TEST ${idx + 1}] ${r.name}... FAILED (${r.error})`);
      }
    });

    outputLines.push("========================================");
    outputLines.push(`Tests Passed: ${testsPassed} / ${testsRun}`);
    outputLines.push("========================================");

    return {
      total: testsRun,
      passed: testsPassed,
      failed: testsRun - testsPassed,
      results,
      output: outputLines.join('\n')
    };
  }

  // Node.js execution
  if (typeof module !== 'undefined' && module.exports) {
    const res = runAll();
    console.log(res.output);
    if (res.failed > 0) {
      process.exit(1);
    }
  }

  // Browser execution
  if (typeof window !== 'undefined') {
    window.MetroXTests = {
      runAll
    };
  }

})(typeof globalThis !== 'undefined' ? globalThis : this);
