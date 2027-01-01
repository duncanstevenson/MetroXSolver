#include "types.hpp"
#include "parser.hpp"
#include "solver.hpp"
#include <iostream>
#include <cassert>
#include <string>
#include <vector>

static int g_tests_run = 0;
static int g_tests_passed = 0;

#define ASSERT_EQ(actual, expected) do { \
    if ((actual) != (expected)) { \
        std::cerr << "  FAIL: " << #actual << " == " << #expected \
                  << " (got " << (actual) << ", expected " << (expected) << ") at " \
                  << __FILE__ << ":" << __LINE__ << std::endl; \
        return false; \
    } \
} while(0)

#define ASSERT_TRUE(cond) do { \
    if (!(cond)) { \
        std::cerr << "  FAIL: " << #cond << " is false at " \
                  << __FILE__ << ":" << __LINE__ << std::endl; \
        return false; \
    } \
} while(0)

#define RUN_TEST(fn) do { \
    g_tests_run++; \
    std::cout << "[TEST " << g_tests_run << "] " << #fn << "... "; \
    if (fn()) { \
        std::cout << "PASSED" << std::endl; \
        g_tests_passed++; \
    } else { \
        std::cout << "FAILED" << std::endl; \
    } \
} while(0)

// Test 1: Penalty table for empty stations
bool test_penalty_table() {
    for (int i = 0; i <= 4; ++i) {
        ASSERT_EQ(get_empty_stations_penalty(i), 0);
    }
    ASSERT_EQ(get_empty_stations_penalty(5), -1);
    ASSERT_EQ(get_empty_stations_penalty(6), -2);
    ASSERT_EQ(get_empty_stations_penalty(7), -3);
    ASSERT_EQ(get_empty_stations_penalty(8), -4);
    ASSERT_EQ(get_empty_stations_penalty(9), -4);
    ASSERT_EQ(get_empty_stations_penalty(10), -5);
    ASSERT_EQ(get_empty_stations_penalty(11), -5);
    ASSERT_EQ(get_empty_stations_penalty(12), -6);
    ASSERT_EQ(get_empty_stations_penalty(13), -6);
    ASSERT_EQ(get_empty_stations_penalty(14), -7);
    ASSERT_EQ(get_empty_stations_penalty(15), -7);
    ASSERT_EQ(get_empty_stations_penalty(16), -8);
    ASSERT_EQ(get_empty_stations_penalty(17), -8);
    ASSERT_EQ(get_empty_stations_penalty(18), -9);
    ASSERT_EQ(get_empty_stations_penalty(19), -9);
    ASSERT_EQ(get_empty_stations_penalty(20), -10);
    ASSERT_EQ(get_empty_stations_penalty(99), -10);
    return true;
}

// Test 2: Card parsing
bool test_card_parsing() {
    Card c1 = parse_card_token("3");
    ASSERT_EQ((int)c1.type, (int)CardType::NUMBER);
    ASSERT_EQ(c1.value, 3);

    Card c2 = parse_card_token("S2");
    ASSERT_EQ((int)c2.type, (int)CardType::SKIP);
    ASSERT_EQ(c2.value, 2);

    Card c3 = parse_card_token("SKIP3");
    ASSERT_EQ((int)c3.type, (int)CardType::SKIP);
    ASSERT_EQ(c3.value, 3);

    Card c4 = parse_card_token("TRANSFER");
    ASSERT_EQ((int)c4.type, (int)CardType::TRANSFER);

    Card c5 = parse_card_token("T");
    ASSERT_EQ((int)c5.type, (int)CardType::TRANSFER);

    Card c6 = parse_card_token("FREE");
    ASSERT_EQ((int)c6.type, (int)CardType::FREE);

    Card c7 = parse_card_token("F");
    ASSERT_EQ((int)c7.type, (int)CardType::FREE);

    return true;
}

// Test 3: Scenario parser with MAP, SETTINGS, OPPONENTS, TURNS
bool test_scenario_parser() {
    std::string text = 
        "[MAP]\n"
        "LineA | 2 | 6 | 3 | S1 S2 S3\n"
        "LineB | 1 | 4 | 2 | S2 S4\n"
        "\n"
        "[SETTINGS]\n"
        "allow_short_use: false\n"
        "\n"
        "[OPPONENTS]\n"
        "LineA : 3\n"
        "\n"
        "[TURNS]\n"
        "3 S2 T FREE\n";

    Scenario sc = parse_scenario_string(text);
    ASSERT_EQ((int)sc.map.routes.size(), 2);
    ASSERT_EQ((int)sc.map.total_stations, 4); // S1, S2, S3, S4
    ASSERT_EQ(sc.settings.allow_short_use, false);
    ASSERT_EQ((int)sc.turns.size(), 4);
    ASSERT_EQ(sc.opponent_finish_turns[0], 3); // LineA finished on turn 3
    ASSERT_EQ(sc.opponent_finish_turns[1], 999999); // LineB unlisted

    // S2 is shared by LineA and LineB -> degree 2, transfer points 4
    int s2_id = -1;
    for (size_t i = 0; i < sc.map.station_names.size(); ++i) {
        if (sc.map.station_names[i] == "S2") s2_id = (int)i;
    }
    ASSERT_TRUE(s2_id >= 0);
    ASSERT_EQ(sc.map.station_degrees[s2_id], 2);
    ASSERT_EQ(sc.map.station_transfer_pts[s2_id], 4);

    return true;
}

// Test 4: Move generation for Number card and station blocking
bool test_number_card_move_generation() {
    std::string text = 
        "[MAP]\n"
        "LineA | 2 | 5 | 2 | S1 S2 S3 S4\n"
        "\n"
        "[TURNS]\n"
        "3\n";

    Scenario sc = parse_scenario_string(text);
    MetroXSolver solver(sc);

    // Initial state: empty board
    BoardState state;
    auto moves = solver.generate_moves(state, 0);
    ASSERT_TRUE(!moves.empty());

    // First move should mark up to 3 stations
    ASSERT_EQ(moves[0].route_idx, 0);
    ASSERT_EQ((int)moves[0].marked_stations.size(), 3);

    // If S2 is already marked, a Number card 3 should STOP before S2 (marking only S1)
    state.stations_marked.set(1); // mark S2
    auto blocked_moves = solver.generate_moves(state, 0);
    ASSERT_TRUE(!blocked_moves.empty());
    // In strict mode or default mode, since S2 is marked, train stops at S1
    ASSERT_EQ((int)blocked_moves[0].marked_stations.size(), 1);
    ASSERT_EQ(blocked_moves[0].marked_stations[0], 0); // S1

    return true;
}

// Test 5: Move generation for Skip card
bool test_skip_card_move_generation() {
    std::string text = 
        "[MAP]\n"
        "LineA | 2 | 5 | 2 | S1 S2 S3 S4\n"
        "\n"
        "[TURNS]\n"
        "S2\n";

    Scenario sc = parse_scenario_string(text);
    MetroXSolver solver(sc);

    // If S2 is marked, Skip 2 should jump over S2 and mark S1 and S3!
    BoardState state;
    state.stations_marked.set(1); // S2 is marked

    auto moves = solver.generate_moves(state, 0);
    ASSERT_TRUE(!moves.empty());
    ASSERT_EQ((int)moves[0].marked_stations.size(), 2);
    ASSERT_EQ(moves[0].marked_stations[0], 0); // S1
    ASSERT_EQ(moves[0].marked_stations[1], 2); // S3 (jumped over S2!)

    return true;
}

// Test 6: Transfer card mechanics
bool test_transfer_card_mechanics() {
    std::string text = 
        "[MAP]\n"
        "LineA | 2 | 5 | 2 | S1 S2 S3\n"
        "LineB | 1 | 5 | 2 | S2 S4\n"
        "\n"
        "[TURNS]\n"
        "TRANSFER\n";

    Scenario sc = parse_scenario_string(text);
    MetroXSolver solver(sc);

    BoardState state;
    state.stations_marked.set(0); // S1 already marked

    // LineA first empty station is now S2 (Transfer hub, deg 2 = 4 pts)
    auto moves = solver.generate_moves(state, 0);
    bool found_s2_transfer = false;
    for (const auto& m : moves) {
        if (m.route_idx == 0 && m.is_transfer && m.transfer_points == 4) {
            found_s2_transfer = true;
            break;
        }
    }
    ASSERT_TRUE(found_s2_transfer);
    return true;
}

// Test 7: Window exhaustion prevents route usage
bool test_window_exhaustion() {
    std::string text = 
        "[MAP]\n"
        "LineA | 1 | 5 | 2 | S1 S2\n"
        "LineB | 2 | 5 | 2 | S3 S4\n"
        "\n"
        "[TURNS]\n"
        "2\n";

    Scenario sc = parse_scenario_string(text);
    MetroXSolver solver(sc);

    BoardState state;
    state.windows_used[0] = 1; // LineA used its 1 allowed window

    auto moves = solver.generate_moves(state, 0);
    for (const auto& m : moves) {
        ASSERT_TRUE(m.route_idx != 0); // LineA should NOT be available
    }
    return true;
}

// Test 8: Free Space card marks any station without window consumption
bool test_free_space_card() {
    std::string text = 
        "[MAP]\n"
        "LineA | 1 | 5 | 2 | S1 S2 S3\n"
        "\n"
        "[TURNS]\n"
        "FREE\n";

    Scenario sc = parse_scenario_string(text);
    MetroXSolver solver(sc);

    BoardState state;
    state.windows_used[0] = 1; // LineA windows already exhausted!

    auto moves = solver.generate_moves(state, 0);
    // FREE card can still be played!
    ASSERT_TRUE(!moves.empty());
    ASSERT_EQ(moves[0].route_idx, -1); // Route index is -1 for Free card
    return true;
}

// Test 9: Route completion bonuses (Gold vs Silver timing)
bool test_route_completion_timing() {
    std::string text = 
        "[MAP]\n"
        "LineA | 2 | 6 | 2 | S1 S2\n"
        "\n"
        "[OPPONENTS]\n"
        "LineA : 1\n" // Opponent finishes on turn 1
        "\n"
        "[TURNS]\n"
        "2\n";

    Scenario sc = parse_scenario_string(text);
    MetroXSolver solver(sc);

    // Completed on turn 1 -> On or before turn 1 opponent finish -> Gold (+6)
    Solution sol = solver.solve(false);
    ASSERT_EQ(sol.route_score, 6);

    // Now scenario where opponent finished before turn 1 (impossible in game, but say turn 0)
    std::string text2 = 
        "[MAP]\n"
        "LineA | 2 | 6 | 2 | S1 S2\n"
        "\n"
        "[OPPONENTS]\n"
        "LineA : 0\n"
        "\n"
        "[TURNS]\n"
        "2\n";

    Scenario sc2 = parse_scenario_string(text2);
    MetroXSolver solver2(sc2);
    Solution sol2 = solver2.solve(false);
    ASSERT_EQ(sol2.route_score, 2); // Silver bonus awarded (+2)

    return true;
}

// Test 10: Dead-route upper-bound pruning accounts for Free cards
bool test_upper_bound_pruning_with_free_cards() {
    // 2-turn scenario: Turn 0 is '2', Turn 1 is 'FREE'
    std::string text_with_free = 
        "[MAP]\n"
        "LineA | 1 | 6 | 2 | S1 S2 S3\n"
        "\n"
        "[TURNS]\n"
        "2 FREE\n";

    Scenario sc = parse_scenario_string(text_with_free);
    MetroXSolver solver(sc);

    // State at turn 1: LineA window exhausted, S1 & S2 marked, S3 unmarked
    BoardState state;
    state.windows_used[0] = 1; // 0 windows left
    state.stations_marked.set(0); // S1
    state.stations_marked.set(1); // S2
    // S3 (idx 2) is empty and LineA is dead on normal turns

    // With 1 FREE card remaining at turn 1, compute_upper_bound must NOT prune LineA's completion bonus!
    int ub = solver.compute_upper_bound(state, 1);
    ASSERT_TRUE(ub >= 6); // LineA's gold bonus (+6) should be preserved in UB!

    return true;
}

// Test 11: End-to-end full solve on sample scenario
bool test_end_to_end_solver() {
    std::string text = 
        "[MAP]\n"
        "LineA | 2 | 6 | 3 | S1 S2 S3 S4\n"
        "LineB | 2 | 4 | 2 | S4 S5 S6\n"
        "\n"
        "[TURNS]\n"
        "3 2 3\n";

    Scenario sc = parse_scenario_string(text);
    MetroXSolver solver(sc);
    Solution sol = solver.solve(false);

    // Total stations = 6.
    // Turn 1: LineA (3) -> marks S1, S2, S3
    // Turn 2: LineA (2) -> marks S4 (LineA complete: +6 pts)
    // Turn 3: LineB (3) -> marks S5, S6 (LineB complete: +4 pts)
    // All 6 stations marked -> 0 empty stations penalty = 0.
    // S4 is shared (deg 2) -> transfer on S4 if transfer was played, here only completion bonuses: 6 + 4 = 10 pts.
    ASSERT_EQ(sol.total_score, 10);
    ASSERT_EQ((int)sol.playbook.size(), 3);
    return true;
}

// Test 12: Customizable search state budget
bool test_custom_max_states_budget() {
    std::string text = 
        "[MAP]\n"
        "LineA | 2 | 6 | 3 | S1 S2 S3 S4\n"
        "LineB | 2 | 4 | 2 | S4 S5 S6\n"
        "\n"
        "[SETTINGS]\n"
        "max_states: 50\n"
        "\n"
        "[TURNS]\n"
        "3 2 3\n";

    Scenario sc = parse_scenario_string(text);
    ASSERT_EQ(sc.settings.max_states, (uint64_t)50);

    MetroXSolver solver(sc);
    ASSERT_EQ(solver.get_max_states(), (uint64_t)50);
    Solution sol = solver.solve(false);
    ASSERT_TRUE(sol.states_evaluated <= (uint64_t)60);

    // Verify dynamic setter
    solver.set_max_states(100);
    ASSERT_EQ(solver.get_max_states(), (uint64_t)100);

    return true;
}

// Test 13: Transit deck validation - valid sequences and '6' reshuffle
bool test_deck_validation_valid_and_reshuffle() {
    // Full 20-card OKAZU deck drawn in one cycle ending with '6' reshuffle
    std::vector<std::string> full_cycle_tokens = {
        "2", "2",
        "3", "3", "3", "3",
        "4", "4", "4", "4",
        "5", "5",
        "S2", "S2",
        "S3",
        "T", "T", "T",
        "FREE",
        "6"
    };
    std::vector<Card> turns;
    for (const auto& tok : full_cycle_tokens) turns.push_back(parse_card_token(tok));

    DeckValidationResult res = validate_turn_sequence(turns);
    ASSERT_TRUE(res.valid);
    ASSERT_EQ((int)res.errors.size(), 0);
    ASSERT_EQ(res.shuffle_cycles, 2);
    ASSERT_EQ(res.remaining_counts["2"], 2);
    ASSERT_EQ(res.remaining_counts["3"], 4);
    ASSERT_EQ(res.remaining_counts["4"], 4);
    ASSERT_EQ(res.remaining_counts["5"], 2);
    ASSERT_EQ(res.remaining_counts["6"], 1);
    ASSERT_EQ(res.remaining_counts["S2"], 2);
    ASSERT_EQ(res.remaining_counts["S3"], 1);
    ASSERT_EQ(res.remaining_counts["TRANSFER"], 3);
    ASSERT_EQ(res.remaining_counts["FREE"], 1);

    // Multi-cycle sequence with two '6' reshuffles
    std::vector<std::string> multi_tokens = {"2", "2", "FREE", "6", "2", "2", "FREE", "6", "S3"};
    std::vector<Card> multi_turns;
    for (const auto& tok : multi_tokens) multi_turns.push_back(parse_card_token(tok));

    DeckValidationResult multi_res = validate_turn_sequence(multi_turns);
    ASSERT_TRUE(multi_res.valid);
    ASSERT_EQ(multi_res.shuffle_cycles, 3);
    ASSERT_EQ(multi_res.remaining_counts["S3"], 0);
    return true;
}

// Test 14: Transit deck validation - rejects invalid counts and unknown cards
bool test_deck_validation_invalid_sequences() {
    // 3rd '2' without a '6' reshuffle
    std::vector<Card> too_many_twos = {
        parse_card_token("2"), parse_card_token("2"), parse_card_token("2")
    };
    DeckValidationResult r1 = validate_turn_sequence(too_many_twos);
    ASSERT_TRUE(!r1.valid);
    ASSERT_EQ((int)r1.errors.size(), 1);
    ASSERT_EQ(r1.errors[0].turn, 3);
    ASSERT_TRUE(!r1.summary().empty());

    // 2nd FREE before reshuffle
    std::vector<Card> two_frees = {
        parse_card_token("FREE"), parse_card_token("3"), parse_card_token("FREE")
    };
    DeckValidationResult r2 = validate_turn_sequence(two_frees);
    ASSERT_TRUE(!r2.valid);
    ASSERT_EQ(r2.errors[0].turn, 3);

    // 4th TRANSFER before reshuffle (OKAZU deck has 3x Transfer)
    std::vector<Card> four_transfers = {
        parse_card_token("T"), parse_card_token("T"), parse_card_token("T"), parse_card_token("T")
    };
    DeckValidationResult r3 = validate_turn_sequence(four_transfers);
    ASSERT_TRUE(!r3.valid);
    ASSERT_EQ(r3.errors[0].turn, 4);

    // Non-existent card values (Number 7, Skip S4)
    std::vector<Card> invalid_cards = {
        parse_card_token("3"), parse_card_token("7"), parse_card_token("S4")
    };
    DeckValidationResult r4 = validate_turn_sequence(invalid_cards);
    ASSERT_TRUE(!r4.valid);
    ASSERT_EQ((int)r4.errors.size(), 2);
    ASSERT_EQ(r4.errors[0].turn, 2);
    ASSERT_EQ(r4.errors[1].turn, 3);

    return true;
}

// Test 15: Solver enforces deck validation by default and supports opt-out
bool test_deck_validation_solver_enforcement_and_opt_out() {
    std::string invalid_default =
        "[MAP]\n"
        "LineA | 3 | 6 | 3 | S1 S2 S3 S4 S5 S6\n"
        "\n"
        "[TURNS]\n"
        "2 2 2\n";

    Scenario sc_strict = parse_scenario_string(invalid_default);
    ASSERT_EQ(sc_strict.settings.validate_deck, true);

    bool threw = false;
    try {
        MetroXSolver solver(sc_strict);
        solver.solve(false);
    } catch (const std::invalid_argument&) {
        threw = true;
    }
    ASSERT_TRUE(threw);

    // Opt-out via [SETTINGS]
    std::string invalid_opt_out =
        "[MAP]\n"
        "LineA | 3 | 6 | 3 | S1 S2 S3 S4 S5 S6\n"
        "\n"
        "[SETTINGS]\n"
        "validate_deck: false\n"
        "\n"
        "[TURNS]\n"
        "2 2 2\n";

    Scenario sc_opt_out = parse_scenario_string(invalid_opt_out);
    ASSERT_EQ(sc_opt_out.settings.validate_deck, false);
    MetroXSolver solver_opt_out(sc_opt_out);
    Solution sol = solver_opt_out.solve(false);
    ASSERT_EQ(sol.total_score, 6);

    return true;
}

// Test 16: Bidirectional loop route expands from either end per card
bool test_bidirectional_loop_route() {
    // S3 is blocked by CrossLine; linear route would need 3 cards to fill [S1,S2] and [S4,S5],
    // while a bidirectional LOOP fills [S1,S2] clockwise and [S5,S4] counterclockwise in 2 cards!
    std::string text =
        "[MAP]\n"
        "CrossLine | 1 | 2 | 1 | S3\n"
        "LoopLine  | 2 | 8 | 4 | S1 S2 S3 S4 S5 | LOOP\n"
        "\n"
        "[SETTINGS]\n"
        "validate_deck: false\n"
        "\n"
        "[TURNS]\n"
        "2 2 2\n";

    Scenario sc = parse_scenario_string(text);
    ASSERT_TRUE(sc.map.routes[1].is_loop);
    ASSERT_EQ((int)sc.map.routes[1].reverse_stations.size(), 5);
    ASSERT_EQ(sc.map.routes[1].reverse_stations[0], sc.map.routes[1].stations[0]); // starts at S1
    ASSERT_EQ(sc.map.routes[1].reverse_stations[1], sc.map.routes[1].stations[4]); // then S5

    MetroXSolver solver(sc);
    Solution sol = solver.solve(false);
    // CrossLine (+2) + LoopLine (+8) + 0 empty penalty = 10 pts
    ASSERT_EQ(sol.total_score, 10);
    ASSERT_EQ(sol.route_score, 10);
    ASSERT_EQ(sol.empty_stations, 0);
    return true;
}

// Test 17: Mutually-exclusive branching route (choose branch a OR b, never both)
bool test_exclusive_branching_route() {
    // Trunk has 2 stops (S1 S2); branch a has 3 stops (A1 A2 A3, 6/3); branch b has 1 stop (B1, 3/2).
    // With only a single '3' card, only branch b (S1 S2 B1) can be completed (+3 pts).
    std::string short_text =
        "[MAP]\n"
        "ForkLine | 1 | 6 | 3 | S1 S2 | BRANCH a:6/3:A1 A2 A3 ; b:3/2:B1\n"
        "\n"
        "[TURNS]\n"
        "3\n";

    Scenario sc_short = parse_scenario_string(short_text);
    ASSERT_TRUE(sc_short.map.routes[0].is_branching);
    ASSERT_EQ((int)sc_short.map.routes[0].branches.size(), 2);
    ASSERT_EQ(sc_short.map.total_stations, 6); // S1 S2 A1 A2 A3 B1

    MetroXSolver solver_short(sc_short);
    Solution sol_short = solver_short.solve(false);
    // Branch b completes (+3), leaving A1, A2, A3 empty (3 empty -> 0 penalty) = 3 pts
    ASSERT_EQ(sol_short.route_score, 3);
    ASSERT_EQ(sol_short.total_score, 3);

    // With two cards ('5' and '2'), committing to branch a scores +6 and CANNOT also score branch b!
    std::string full_text =
        "[MAP]\n"
        "ForkLine | 2 | 6 | 3 | S1 S2 | BRANCH a:6/3:A1 A2 A3 ; b:3/2:B1\n"
        "\n"
        "[TURNS]\n"
        "5 2\n";

    Scenario sc_full = parse_scenario_string(full_text);
    MetroXSolver solver_full(sc_full);
    Solution sol_full = solver_full.solve(false);
    // Must score ONLY branch a (+6), never branch a + b (+9)
    ASSERT_EQ(sol_full.route_score, 6);
    ASSERT_EQ(sol_full.total_score, 6);
    return true;
}

// Test 18: Optimality certificate (proven_optimal & upper_bound) and inevitable empty-station penalty UB
bool test_optimality_certificate_and_tight_penalty_bound() {
    // 1. Complete search on solvable map must certify proven_optimal == true and upper_bound == total_score
    std::string exact_text =
        "[MAP]\n"
        "LineA | 2 | 6 | 3 | S1 S2 S3 S4\n"
        "LineB | 2 | 4 | 2 | S4 S5 S6\n"
        "\n"
        "[TURNS]\n"
        "3 2 3\n";

    Scenario sc_exact = parse_scenario_string(exact_text);
    MetroXSolver solver_exact(sc_exact);
    Solution sol_exact = solver_exact.solve(false);
    ASSERT_TRUE(sol_exact.proven_optimal);
    ASSERT_EQ(sol_exact.upper_bound, sol_exact.total_score);
    ASSERT_EQ(sol_exact.total_score, 10);

    // 2. Inevitable empty-station penalty bound: 25 stations, 1 window, single '2' card -> >= 23 empty (-10)
    std::string sparse_text =
        "[MAP]\n"
        "LongLine | 1 | 10 | 5 | S1 S2 S3 S4 S5 S6 S7 S8 S9 S10 S11 S12 S13 S14 S15 S16 S17 S18 S19 S20 S21 S22 S23 S24 S25\n"
        "\n"
        "[TURNS]\n"
        "2\n";

    Scenario sc_sparse = parse_scenario_string(sparse_text);
    MetroXSolver solver_sparse(sc_sparse);
    BoardState blank_state;
    int ub = solver_sparse.compute_upper_bound(blank_state, 0);
    ASSERT_EQ(ub, -10);

    Solution sol_sparse = solver_sparse.solve(false);
    ASSERT_TRUE(sol_sparse.proven_optimal);
    ASSERT_EQ(sol_sparse.total_score, -10);
    ASSERT_EQ(sol_sparse.upper_bound, -10);
    return true;
}

// Test 19: 1D interval-stabbing route pruning and per-transfer-turn matroid reachability bound
bool test_interval_stabbing_and_matroid_transfer_bounds() {
    // Part A: LineA has 1 remaining window, private stops at P1,P2 (pos 0..1) and P3,P4 (pos 8..9)
    // separated by 6 shared stops H1..H6. A single '5' card (no SKIP, no FREE) cannot span pos 0..9!
    std::string span_text =
        "[MAP]\n"
        "LineA | 2 | 10 | 5 | P1 P2 H1 H2 H3 H4 H5 H6 P3 P4\n"
        "LineB | 2 | 2  | 1 | H1 H2 H3 H4 H5 H6\n"
        "\n"
        "[TURNS]\n"
        "5\n";

    Scenario sc_span = parse_scenario_string(span_text);
    MetroXSolver solver_span(sc_span);
    BoardState st_span;
    st_span.windows_used[0] = 1; // Only 1 window left on LineA
    int ub_span = solver_span.compute_upper_bound(st_span, 0);
    // LineA (+10) is impossible in 1 window of '5'; at most LineB (+2) + penalty <= 2
    ASSERT_TRUE(ub_span < 10);

    // Part B: Immediate Turn-1 TRANSFER cannot teleport past 5 unmarked private stops to H_BIG (deg 3 = +6)
    std::string tr_text =
        "[MAP]\n"
        "LineA | 2 | 4 | 2 | A1 A2 A3 A4 A5 H_BIG\n"
        "LineB | 2 | 4 | 2 | B1 B2 H_BIG\n"
        "LineC | 2 | 4 | 2 | C1 C2 H_BIG\n"
        "\n"
        "[TURNS]\n"
        "TRANSFER\n";

    Scenario sc_tr = parse_scenario_string(tr_text);
    MetroXSolver solver_tr(sc_tr);
    BoardState st_tr;
    int ub_tr = solver_tr.compute_upper_bound(st_tr, 0);
    // 10 total stations; 1 mark leaves 9 empty (-4 penalty); frontier stops A1/B1/C1 have deg 1 (+2 pts) -> UB = -2
    ASSERT_EQ(ub_tr, -2);
    return true;
}

// Test 20: Canonical FREE interior barrier alignment before unmarked hub in strict mode
bool test_free_card_interior_alignment_and_solver_parity() {
    // Under strict mode (allow_short_use: false), Cross1 & Cross2 must spend the two early '2's on [X1,X2]
    // and [Y1,Y2], leaving Main as the only route with open windows for [FREE, 4, 2, TRANSFER].
    // FREE must mark interior stop S2 so '4' marks [S1] (blocked at S2), '2' marks [S3,S4], and TRANSFER
    // hits 3-line hub H1 (+6 transfer + Main +2 + Cross1 +10 + Cross2 +10 + 0 penalty = 28 pts).
    std::string puzzle_text =
        "[MAP]\n"
        "Main   | 3 | 2  | 1 | S1 S2 S3 S4 H1\n"
        "Cross1 | 1 | 10 | 5 | X1 X2 H1\n"
        "Cross2 | 1 | 10 | 5 | Y1 Y2 H1\n"
        "\n"
        "[SETTINGS]\n"
        "allow_short_use: false\n"
        "validate_deck: false\n"
        "\n"
        "[TURNS]\n"
        "2 2 FREE 4 2 TRANSFER\n";

    Scenario sc = parse_scenario_string(puzzle_text);
    MetroXSolver solver(sc);
    Solution sol = solver.solve(false);
    ASSERT_TRUE(sol.proven_optimal);
    ASSERT_EQ(sol.transfer_score, 6);
    ASSERT_EQ(sol.route_score, 22);
    ASSERT_EQ(sol.penalty, 0);
    ASSERT_EQ(sol.total_score, 28);
    ASSERT_EQ(sol.upper_bound, 28);
    return true;
}

// Test 21: Warm-start + parallel Turn-1 root-branch sharding matches single-threaded solve
bool test_warm_start_and_parallel_root_sharding() {
    std::string puzzle_text =
        "[MAP]\n"
        "Main   | 3 | 2  | 1 | S1 S2 S3 S4 H1\n"
        "Cross1 | 1 | 10 | 5 | X1 X2 H1\n"
        "Cross2 | 1 | 10 | 5 | Y1 Y2 H1\n"
        "\n"
        "[SETTINGS]\n"
        "allow_short_use: false\n"
        "validate_deck: false\n"
        "\n"
        "[TURNS]\n"
        "2 2 FREE 4 2 TRANSFER\n";

    Scenario sc = parse_scenario_string(puzzle_text);
    MetroXSolver single_solver(sc);
    Solution single_sol = single_solver.solve(false);

    MetroXSolver warm_solver(sc);
    int open_branches = 0;
    Solution warm_sol = warm_solver.solve_warm_start(open_branches);

    int best_total = warm_sol.total_score;
    int max_shard_ub = best_total;
    if (!warm_sol.proven_optimal && open_branches > 0) {
        const int W = 3;
        for (int w = 0; w < W; ++w) {
            MetroXSolver shard_solver(sc);
            Solution sh = shard_solver.solve_root_shard(w, W, warm_sol.total_score);
            if (sh.total_score > best_total) best_total = sh.total_score;
            if (sh.upper_bound > max_shard_ub) max_shard_ub = sh.upper_bound;
        }
    } else {
        max_shard_ub = warm_sol.upper_bound;
    }
    int final_ub = std::max(best_total, max_shard_ub);
    ASSERT_EQ(best_total, single_sol.total_score);
    ASSERT_EQ(final_ub, single_sol.upper_bound);
    ASSERT_EQ((final_ub == best_total), single_sol.proven_optimal);
    return true;
}

int main() {
    std::cout << "========================================\n";
    std::cout << "       METRO X C++ TEST SUITE           \n";
    std::cout << "========================================\n";

    RUN_TEST(test_penalty_table);
    RUN_TEST(test_card_parsing);
    RUN_TEST(test_scenario_parser);
    RUN_TEST(test_number_card_move_generation);
    RUN_TEST(test_skip_card_move_generation);
    RUN_TEST(test_transfer_card_mechanics);
    RUN_TEST(test_window_exhaustion);
    RUN_TEST(test_free_space_card);
    RUN_TEST(test_route_completion_timing);
    RUN_TEST(test_upper_bound_pruning_with_free_cards);
    RUN_TEST(test_end_to_end_solver);
    RUN_TEST(test_custom_max_states_budget);
    RUN_TEST(test_deck_validation_valid_and_reshuffle);
    RUN_TEST(test_deck_validation_invalid_sequences);
    RUN_TEST(test_deck_validation_solver_enforcement_and_opt_out);
    RUN_TEST(test_bidirectional_loop_route);
    RUN_TEST(test_exclusive_branching_route);
    RUN_TEST(test_optimality_certificate_and_tight_penalty_bound);
    RUN_TEST(test_interval_stabbing_and_matroid_transfer_bounds);
    RUN_TEST(test_free_card_interior_alignment_and_solver_parity);
    RUN_TEST(test_warm_start_and_parallel_root_sharding);

    std::cout << "========================================\n";
    std::cout << "Tests Passed: " << g_tests_passed << " / " << g_tests_run << "\n";
    std::cout << "========================================\n";

    return (g_tests_passed == g_tests_run) ? 0 : 1;
}
