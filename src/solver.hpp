#pragma once
#include "types.hpp"
#include "parser.hpp"
#include <vector>
#ifndef __EMSCRIPTEN__
#include <iostream>
#endif
#include <chrono>
#include <numeric>
#include <stdexcept>
#include <bit>
#include <array>
#include <cstring>
#include <cstdint>
#include <algorithm>

struct Solution {
    int total_score = -9999;
    int upper_bound = 9999;
    bool proven_optimal = false;
    int route_score = 0;
    int transfer_score = 0;
    int empty_stations = 0;
    int penalty = 0;
    std::vector<Move> playbook;
    uint64_t states_evaluated = 0;
    double search_time_ms = 0.0;
};

// Fast 128-bit bitboard backed by two 64-bit limbs
struct Bit128 {
    uint64_t lo = 0;
    uint64_t hi = 0;

    constexpr Bit128 operator|(const Bit128& o) const noexcept { return {lo | o.lo, hi | o.hi}; }
    constexpr Bit128 operator&(const Bit128& o) const noexcept { return {lo & o.lo, hi & o.hi}; }
    constexpr Bit128 operator^(const Bit128& o) const noexcept { return {lo ^ o.lo, hi ^ o.hi}; }
    constexpr Bit128 and_not(const Bit128& o) const noexcept { return {lo & ~o.lo, hi & ~o.hi}; }
    constexpr Bit128& operator|=(const Bit128& o) noexcept { lo |= o.lo; hi |= o.hi; return *this; }
    constexpr Bit128& operator&=(const Bit128& o) noexcept { lo &= o.lo; hi &= o.hi; return *this; }
    constexpr bool operator==(const Bit128& o) const noexcept { return lo == o.lo && hi == o.hi; }
    constexpr bool operator!=(const Bit128& o) const noexcept { return lo != o.lo || hi != o.hi; }
    constexpr bool empty() const noexcept { return (lo | hi) == 0; }

    constexpr bool contains_all(const Bit128& m) const noexcept {
        return ((lo & m.lo) == m.lo) && ((hi & m.hi) == m.hi);
    }

    constexpr bool test(int s) const noexcept {
        return (s < 64) ? (((lo >> s) & 1ULL) != 0) : (((hi >> (s - 64)) & 1ULL) != 0);
    }

    constexpr void set(int s) noexcept {
        if (s < 64) lo |= (1ULL << s);
        else hi |= (1ULL << (s - 64));
    }

    int popcount() const noexcept {
        return std::popcount(lo) + std::popcount(hi);
    }

    static Bit128 from_bitset(const StationMask& bs, int total_stations) noexcept {
        Bit128 out;
        int lim = std::min(total_stations, MAX_STATIONS);
        for (int s = 0; s < lim; ++s) {
            if (bs.test(s)) out.set(s);
        }
        return out;
    }
};

class MetroXSolver {
public:
    MetroXSolver(const Scenario& sc) : scenario(sc), map(sc.map) {
        max_states_budget = sc.settings.max_states;
        precalculate();
    }

    void set_max_states(uint64_t budget) {
        max_states_budget = budget;
    }

    uint64_t get_max_states() const {
        return max_states_budget;
    }

    Solution solve(bool verbose = true) {
        if (scenario.settings.validate_deck) {
            DeckValidationResult validation = validate_turn_sequence(scenario.turns);
            if (!validation.valid) {
#if defined(__EXCEPTIONS) || defined(__cpp_exceptions)
                throw std::invalid_argument(validation.summary());
#else
                return Solution{};
#endif
            }
        }

        auto start_time = std::chrono::high_resolution_clock::now();

        best_score = -99999;
        best_playbook.clear();
        best_solution_breakdown = {};
        states_evaluated = 0;

        const int T = (int)scenario.turns.size();
        FastState init_state = make_initial_fast_state();

        if (T == 0) {
            int empty_st = map.total_stations;
            int pen = get_empty_stations_penalty(empty_st);
            Solution sol;
            sol.total_score = pen;
            sol.upper_bound = pen;
            sol.proven_optimal = true;
            sol.empty_stations = empty_st;
            sol.penalty = pen;
            sol.states_evaluated = 1;
            auto end_time = std::chrono::high_resolution_clock::now();
            sol.search_time_ms = std::chrono::duration<double, std::milli>(end_time - start_time).count();
            return sol;
        }

        // Allocate per-depth move/candidate pools on heap (keeps recursion stack tiny on Windows)
        const size_t pool_depths = (size_t)(T + 2);
        raw_moves_pool.resize(pool_depths * MAX_MOVES_BUF);
        children_pool.resize(pool_depths * MAX_MOVES_BUF);
        move_stack_pool.resize(pool_depths);

        // Phase 1: Zobrist-deduplicated, stratified UB Beam Search warm-start
        int beam_w = 3500;
        if (max_states_budget > 0 && max_states_budget < 12000) {
            beam_w = (int)std::max<uint64_t>(16, max_states_budget / 4);
        }
        run_beam_search(beam_w);

#ifndef __EMSCRIPTEN__
        if (verbose) {
            std::cout << "[Solver] Warm-start Beam Search finished with score: "
                      << best_score << " (LB established)\n";
        }
#else
        (void)verbose;
#endif

        // Check root UB immediately before DFBnB
        int root_delta_ub = compute_fast_delta_ub(init_state, 0);
        int global_ub = std::max(best_score, root_delta_ub);

        if (global_ub > best_score && (max_states_budget == 0 || states_evaluated < max_states_budget)) {
            init_tt();
            global_ub = run_root_search(init_state);
        } else if (global_ub <= best_score) {
            states_evaluated = std::max<uint64_t>(states_evaluated, 1);
            global_ub = best_score;
        }

        auto end_time = std::chrono::high_resolution_clock::now();
        std::chrono::duration<double, std::milli> elapsed = end_time - start_time;

        Solution sol;
        sol.total_score = best_score;
        sol.upper_bound = std::max(best_score, global_ub);
        sol.proven_optimal = (sol.upper_bound == sol.total_score);
        sol.route_score = best_solution_breakdown.route_score;
        sol.transfer_score = best_solution_breakdown.transfer_score;
        sol.empty_stations = best_solution_breakdown.empty_stations;
        sol.penalty = best_solution_breakdown.penalty;
        sol.playbook = best_playbook;
        sol.states_evaluated = states_evaluated;
        sol.search_time_ms = elapsed.count();
        return sol;
    }

    // Phase-1 warm-start (Beam Search + exact root & Turn-1 UB check, zero 29MB TT allocation).
    // Sets `out_open_branches` to the count of Turn-1 branches still above `best_score`.
    Solution solve_warm_start(int& out_open_branches) {
        if (scenario.settings.validate_deck) {
            DeckValidationResult validation = validate_turn_sequence(scenario.turns);
            if (!validation.valid) {
#if defined(__EXCEPTIONS) || defined(__cpp_exceptions)
                throw std::invalid_argument(validation.summary());
#else
                return Solution{};
#endif
            }
        }

        auto start_time = std::chrono::high_resolution_clock::now();
        out_open_branches = 0;

        best_score = -99999;
        best_playbook.clear();
        best_solution_breakdown = {};
        states_evaluated = 0;

        const int T = (int)scenario.turns.size();
        FastState init_state = make_initial_fast_state();

        if (T == 0) {
            int empty_st = map.total_stations;
            int pen = get_empty_stations_penalty(empty_st);
            Solution sol;
            sol.total_score = pen;
            sol.upper_bound = pen;
            sol.proven_optimal = true;
            sol.empty_stations = empty_st;
            sol.penalty = pen;
            sol.states_evaluated = 1;
            auto end_time = std::chrono::high_resolution_clock::now();
            sol.search_time_ms = std::chrono::duration<double, std::milli>(end_time - start_time).count();
            return sol;
        }

        const size_t pool_depths = (size_t)(T + 2);
        raw_moves_pool.resize(pool_depths * MAX_MOVES_BUF);
        children_pool.resize(pool_depths * MAX_MOVES_BUF);
        move_stack_pool.resize(pool_depths);

        int beam_w = 3500;
        if (max_states_budget > 0 && max_states_budget < 12000) {
            beam_w = (int)std::max<uint64_t>(16, max_states_budget / 4);
        }
        run_beam_search(beam_w);

        int root_delta_ub = compute_fast_delta_ub(init_state, 0);
        int global_ub = std::max(best_score, root_delta_ub);
        states_evaluated = 1;

        if (global_ub > best_score) {
            FastMove* raw_moves = &raw_moves_pool[0];
            int nmoves = generate_fast_moves(init_state, 0, raw_moves, /*canonical_prune=*/true);
            int max_child_ub = best_score;
            int open_cnt = 0;
            for (int i = 0; i < nmoves; ++i) {
                FastState nxt = apply_fast_move(init_state, 0, raw_moves[i]);
                int nxt_acc = (int)nxt.route_score + (int)nxt.transfer_score;
                int d_ub = (num_turns == 1)
                    ? get_empty_stations_penalty(map.total_stations - (int)nxt.marked_count)
                    : compute_fast_delta_ub(nxt, 1);
                int t_ub = nxt_acc + d_ub;
                if (t_ub > best_score) {
                    open_cnt++;
                    if (t_ub > max_child_ub) max_child_ub = t_ub;
                }
            }
            global_ub = std::min(global_ub, max_child_ub);
            out_open_branches = (global_ub > best_score) ? open_cnt : 0;
        }

        auto end_time = std::chrono::high_resolution_clock::now();
        Solution sol;
        sol.total_score = best_score;
        sol.upper_bound = std::max(best_score, global_ub);
        sol.proven_optimal = (sol.upper_bound == sol.total_score);
        sol.route_score = best_solution_breakdown.route_score;
        sol.transfer_score = best_solution_breakdown.transfer_score;
        sol.empty_stations = best_solution_breakdown.empty_stations;
        sol.penalty = best_solution_breakdown.penalty;
        sol.playbook = best_playbook;
        sol.states_evaluated = states_evaluated;
        sol.search_time_ms = std::chrono::duration<double, std::milli>(end_time - start_time).count();
        return sol;
    }

    // Phase-2 parallel shard solver over Turn-1 root branches (`idx % num_workers == worker_id`).
    // Seeded with `initial_lb` from Phase-1 warm-start; populates `sol.playbook` iff a score > `initial_lb` is found.
    Solution solve_root_shard(int worker_id, int num_workers, int initial_lb) {
        auto start_time = std::chrono::high_resolution_clock::now();
        if (num_workers < 1) num_workers = 1;
        if (worker_id < 0) worker_id = 0;

        best_score = initial_lb;
        best_playbook.clear();
        best_solution_breakdown = {};
        states_evaluated = 0;

        const int T = (int)scenario.turns.size();
        if (T == 0) {
            Solution sol;
            sol.total_score = initial_lb;
            sol.upper_bound = initial_lb;
            sol.proven_optimal = true;
            return sol;
        }

        const size_t pool_depths = (size_t)(T + 2);
        raw_moves_pool.resize(pool_depths * MAX_MOVES_BUF);
        children_pool.resize(pool_depths * MAX_MOVES_BUF);
        move_stack_pool.resize(pool_depths);

        FastState init_state = make_initial_fast_state();
        init_tt();
        int shard_ub = run_root_search(init_state, worker_id, num_workers, /*count_root_node=*/false);

        auto end_time = std::chrono::high_resolution_clock::now();
        Solution sol;
        sol.total_score = best_score;
        sol.upper_bound = std::max(best_score, shard_ub);
        sol.proven_optimal = (sol.upper_bound == sol.total_score);
        sol.route_score = best_solution_breakdown.route_score;
        sol.transfer_score = best_solution_breakdown.transfer_score;
        sol.empty_stations = best_solution_breakdown.empty_stations;
        sol.penalty = best_solution_breakdown.penalty;
        sol.playbook = best_playbook;
        sol.states_evaluated = states_evaluated;
        sol.search_time_ms = std::chrono::duration<double, std::milli>(end_time - start_time).count();
        return sol;
    }

    int compute_upper_bound(const BoardState& state, int turn) {
        if (turn >= (int)scenario.turns.size()) {
            int emp = map.total_stations - (int)state.stations_marked.count();
            return state.route_score + state.transfer_score + get_empty_stations_penalty(emp);
        }
        FastState fs = to_fast_state(state);
        return (int)fs.route_score + (int)fs.transfer_score + compute_fast_delta_ub(fs, turn);
    }

    std::vector<Move> generate_moves(const BoardState& state, int turn) {
        FastState fs = to_fast_state(state);
        std::vector<FastMove> buf(MAX_MOVES_BUF);
        int n = generate_fast_moves(fs, turn, buf.data(), /*canonical_prune=*/false);
        std::vector<Move> out;
        out.reserve(n);
        for (int i = 0; i < n; ++i) {
            out.push_back(materialize_move(fs, turn, buf[i]));
        }
        return out;
    }

private:
    static constexpr int MAX_PATHS = 40;
    static constexpr int MAX_MOVES_BUF = 160;
    static constexpr int INF_SCORE = 30000;

    struct ExpansionPath {
        int route_id = 0;
        int branch_idx = -1; // -1 for linear / loop, >=0 for branch index
        bool is_reverse_loop = false;
        int len = 0;
        bool use_bit64 = true; // true when len <= 64
        std::vector<int> stations;
        std::vector<Bit128> prefix_masks;
        bool has_dup_station = false;
        uint64_t full_local_mask = 0;
        uint64_t hub_pos_mask = 0;
        uint64_t deg1_pos_mask = 0;
        Bit128 excl_branch_mask;
    };

    struct PathIncidence {
        uint8_t path_id;
        uint64_t clear_mask;
    };

    struct RouteMeta {
        int id = 0;
        int max_windows = 0;
        int gold_bonus = 0;
        int silver_bonus = 0;
        int opp_turn = 999999; // 1-based
        bool is_loop = false;
        bool is_branching = false;
        Bit128 mask;
        int primary_path = -1;
        int reverse_path = -1;
        struct BranchMeta {
            int path_id = -1;
            int gold = 0;
            int silver = 0;
            Bit128 mask;
            Bit128 excl_mask;
            Bit128 other_excl_union;
        };
        std::vector<BranchMeta> branches;
    };

    struct FastState {
        Bit128 marked;
        uint64_t hash = 0;
        uint32_t completed_mask = 0;
        int16_t route_score = 0;
        int16_t transfer_score = 0;
        uint8_t marked_count = 0;
        uint8_t windows_used[MAX_LINES] = {0};
        int8_t branch_choices[MAX_LINES] = {0};
        uint64_t path_unmarked[MAX_PATHS] = {0};
    };

    struct FastMove {
        Bit128 delta;
        int8_t route_idx = -1;
        int8_t path_idx = -1;
        int8_t branch_choice = -1;
        uint8_t is_transfer = 0;
        int16_t transfer_station = -1;
        int16_t transfer_points = 0;
    };

    struct ChildCandidate {
        FastMove move;
        FastState next_state;
        int child_delta_ub = 0;
        int child_total_ub = 0;
        int order_score = 0;
    };

    struct TTEntry {
        uint64_t hash = 0;
        Bit128 marked;
        uint64_t win_lo = 0;
        uint64_t win_hi = 0;
        uint64_t branches = 0;
        uint32_t completed_mask = 0;
        int16_t delta_ub = INF_SCORE;
        uint8_t turn = 255;
        uint8_t gen = 0;
    };

    struct FracItem {
        int val;
        int wt;
    };

    // Exact integer-safe fractional 0-1 knapsack upper bound:
    // max sum x_i * val_i s.t. 0 <= x_i <= 1, sum x_i * wt_i <= cap (returns floor of LP optimum).
    static int solve_fractional_knapsack(FracItem* items, int n, int cap) noexcept {
        if (n <= 0 || cap < 0) return 0;
        int base_val = 0;
        int m = 0;
        for (int i = 0; i < n; ++i) {
            if (items[i].val <= 0) continue;
            if (items[i].wt <= 0) {
                base_val += items[i].val;
            } else {
                items[m++] = items[i];
            }
        }
        if (m == 0 || cap == 0) return base_val;

        // Insertion sort (m <= 15) descending by val / wt
        for (int i = 1; i < m; ++i) {
            FracItem key = items[i];
            int j = i - 1;
            while (j >= 0 && (int64_t)key.val * items[j].wt > (int64_t)items[j].val * key.wt) {
                items[j + 1] = items[j];
                j--;
            }
            items[j + 1] = key;
        }

        int rem = cap;
        int acc = base_val;
        for (int i = 0; i < m && rem > 0; ++i) {
            if (items[i].wt <= rem) {
                acc += items[i].val;
                rem -= items[i].wt;
            } else {
                acc += (int)(((int64_t)items[i].val * rem) / items[i].wt);
                break;
            }
        }
        return acc;
    }

    Scenario scenario;
    GameMap map;
    int num_routes = 0;
    int num_paths = 0;
    int max_route_gold_sum = 0;
    int top_hub_pts = 2;
    Bit128 all_stations_mask;
    Bit128 static_deg1_mask;
    std::vector<Bit128> station_bit;
    std::vector<ExpansionPath> paths;
    std::vector<RouteMeta> rmeta;
    std::vector<std::vector<PathIncidence>> station_incidences;
    std::vector<int> multi_hubs_sorted; // ONLY stations with degree >= 2 (pts > 2), sorted desc
    std::vector<int> distinct_opp_deadlines; // sorted distinct opponent turns < T

    int num_turns = 0;
    std::vector<int> remaining_transfers;
    std::vector<int> remaining_free_cards;
    std::vector<int> transfer_turn_indices;

    struct IntervalStats {
        uint8_t non_free = 0;
        uint8_t non_trans_nf = 0;
        uint8_t free_cnt = 0;
        uint8_t skip_cnt = 0;
        uint8_t trans_cnt = 0;
        uint8_t num_cnt = 0;
        uint8_t max_num_val = 0;
        uint8_t skip_extra_bridges = 0;
        uint16_t max_total_marks = 0;
        uint16_t top_non_free_sum[36] = {0};
        uint16_t top_non_trans_sum[36] = {0};
        uint16_t top_num_sum[36] = {0};
        uint16_t top_skip_sum[16] = {0};
    };
    std::vector<IntervalStats> interval_stats;

    const IntervalStats& get_interval(int t, int h) const noexcept {
        return interval_stats[t * (num_turns + 1) + h];
    }

    // Zobrist keys
    uint64_t zob_station[MAX_STATIONS] = {0};
    uint64_t zob_window[MAX_LINES][32] = {{0}};
    uint64_t zob_branch[MAX_LINES][8] = {{0}};
    uint64_t zob_completed[MAX_LINES] = {0};
    uint64_t zob_turn[128] = {0};

    // Flat 2-way associative transposition table
    static constexpr size_t TT_BUCKETS = (1ULL << 18);
    static constexpr size_t TT_MASK = TT_BUCKETS - 1;
    std::vector<TTEntry> tt_table;
    uint8_t tt_gen = 1;

    // Heap-backed recursion buffers (prevents stack overflow on deep 25-40 turn scenarios)
    std::vector<FastMove> raw_moves_pool;
    std::vector<ChildCandidate> children_pool;
    std::vector<FastMove> move_stack_pool;

    // Solver runtime state
    int best_score = -99999;
    std::vector<Move> best_playbook;
    struct ScoreBreakdown {
        int route_score = 0;
        int transfer_score = 0;
        int empty_stations = 0;
        int penalty = 0;
    } best_solution_breakdown;

    uint64_t states_evaluated = 0;
    uint64_t max_states_budget = 1500000;
    uint64_t active_slice_limit = 0;
    bool slice_aborted = false;

    static uint64_t splitmix64(uint64_t& x) noexcept {
        uint64_t z = (x += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }

    void precalculate() {
        num_routes = (int)map.routes.size();
        num_turns = (int)scenario.turns.size();

        station_bit.assign(map.total_stations, Bit128{});
        all_stations_mask = {};
        static_deg1_mask = {};
        multi_hubs_sorted.clear();
        top_hub_pts = 2;

        for (int s = 0; s < map.total_stations; ++s) {
            station_bit[s].set(s);
            all_stations_mask.set(s);
            if (map.station_degrees[s] == 1) {
                static_deg1_mask.set(s);
            } else if (map.station_degrees[s] >= 2) {
                multi_hubs_sorted.push_back(s);
                if (map.station_transfer_pts[s] > top_hub_pts) {
                    top_hub_pts = map.station_transfer_pts[s];
                }
            }
        }

        std::sort(multi_hubs_sorted.begin(), multi_hubs_sorted.end(), [&](int a, int b) {
            return map.station_transfer_pts[a] > map.station_transfer_pts[b];
        });

        paths.clear();
        rmeta.assign(num_routes, RouteMeta{});
        station_incidences.assign(map.total_stations, {});
        max_route_gold_sum = 0;
        distinct_opp_deadlines.clear();

        auto add_path = [&](int rid, int bidx, bool is_rev, const std::vector<int>& st_list, Bit128 excl) -> int {
            int pid = (int)paths.size();
            ExpansionPath ep;
            ep.route_id = rid;
            ep.branch_idx = bidx;
            ep.is_reverse_loop = is_rev;
            ep.stations = st_list;
            ep.len = (int)st_list.size();
            ep.use_bit64 = (ep.len <= 64 && pid < MAX_PATHS);
            ep.excl_branch_mask = excl;

            Bit128 seen;
            ep.prefix_masks.resize(ep.len + 1);
            ep.prefix_masks[0] = {};
            for (int i = 0; i < ep.len; ++i) {
                int sid = st_list[i];
                if (seen.test(sid)) ep.has_dup_station = true;
                seen.set(sid);
                ep.prefix_masks[i + 1] = seen;
                if (ep.use_bit64) {
                    if (map.station_degrees[sid] >= 2) {
                        ep.hub_pos_mask |= (1ULL << i);
                    } else if (map.station_degrees[sid] == 1) {
                        ep.deg1_pos_mask |= (1ULL << i);
                    }
                }
            }
            if (ep.use_bit64) {
                ep.full_local_mask = (ep.len == 64) ? ~0ULL : ((1ULL << ep.len) - 1ULL);
                for (int i = 0; i < ep.len; ++i) {
                    int sid = st_list[i];
                    bool merged = false;
                    for (auto& inc : station_incidences[sid]) {
                        if (inc.path_id == (uint8_t)pid) {
                            inc.clear_mask |= (1ULL << i);
                            merged = true;
                            break;
                        }
                    }
                    if (!merged) {
                        station_incidences[sid].push_back({(uint8_t)pid, (1ULL << i)});
                    }
                }
            }
            paths.push_back(std::move(ep));
            return pid;
        };

        for (int r = 0; r < num_routes; ++r) {
            const auto& rt = map.routes[r];
            RouteMeta rm;
            rm.id = r;
            rm.max_windows = rt.max_windows;
            rm.gold_bonus = rt.gold_bonus;
            rm.silver_bonus = rt.silver_bonus;
            rm.opp_turn = (r < (int)scenario.opponent_finish_turns.size())
                ? scenario.opponent_finish_turns[r] : 999999;
            rm.is_loop = rt.is_loop;
            rm.is_branching = rt.is_branching;
            rm.mask = Bit128::from_bitset(rt.mask, map.total_stations);
            max_route_gold_sum += rm.gold_bonus;

            if (rm.opp_turn >= 1 && rm.opp_turn < num_turns) {
                distinct_opp_deadlines.push_back(rm.opp_turn);
            }

            if (rt.is_branching) {
                rm.branches.resize(rt.branches.size());
                for (size_t b = 0; b < rt.branches.size(); ++b) {
                    Bit128 bmask = Bit128::from_bitset(rt.branches[b].mask, map.total_stations);
                    Bit128 excl = Bit128::from_bitset(rt.branches[b].exclusive_mask, map.total_stations);
                    int pid = add_path(r, (int)b, false, rt.branches[b].stations, excl);
                    rm.branches[b].path_id = pid;
                    rm.branches[b].gold = rt.branches[b].gold_bonus;
                    rm.branches[b].silver = rt.branches[b].silver_bonus;
                    rm.branches[b].mask = bmask;
                    rm.branches[b].excl_mask = excl;
                }
                for (size_t b = 0; b < rm.branches.size(); ++b) {
                    Bit128 other_u;
                    for (size_t b2 = 0; b2 < rm.branches.size(); ++b2) {
                        if (b2 != b) other_u |= rm.branches[b2].excl_mask;
                    }
                    rm.branches[b].other_excl_union = other_u.and_not(rm.branches[b].mask);
                }
            } else if (rt.is_loop && !rt.reverse_stations.empty()) {
                rm.primary_path = add_path(r, -1, false, rt.stations, {});
                rm.reverse_path = add_path(r, -1, true, rt.reverse_stations, {});
            } else {
                rm.primary_path = add_path(r, -1, false, rt.stations, {});
            }
            rmeta[r] = std::move(rm);
        }
        num_paths = (int)paths.size();

        std::sort(distinct_opp_deadlines.begin(), distinct_opp_deadlines.end());
        distinct_opp_deadlines.erase(
            std::unique(distinct_opp_deadlines.begin(), distinct_opp_deadlines.end()),
            distinct_opp_deadlines.end()
        );

        remaining_transfers.assign(num_turns + 1, 0);
        remaining_free_cards.assign(num_turns + 1, 0);
        transfer_turn_indices.clear();
        for (int i = 0; i < num_turns; ++i) {
            if (scenario.turns[i].type == CardType::TRANSFER) {
                transfer_turn_indices.push_back(i);
            }
        }
        for (int i = num_turns - 1; i >= 0; --i) {
            remaining_transfers[i] = remaining_transfers[i + 1] +
                (scenario.turns[i].type == CardType::TRANSFER ? 1 : 0);
            remaining_free_cards[i] = remaining_free_cards[i + 1] +
                (scenario.turns[i].type == CardType::FREE ? 1 : 0);
        }

        interval_stats.assign((num_turns + 1) * (num_turns + 1), IntervalStats{});
        for (int t = 0; t <= num_turns; ++t) {
            for (int h = t; h <= num_turns; ++h) {
                IntervalStats st;
                std::vector<int> nf_caps, nt_caps, num_caps, skip_caps;
                for (int i = t; i < h; ++i) {
                    const Card& c = scenario.turns[i];
                    if (c.type == CardType::FREE) {
                        st.free_cnt++;
                    } else if (c.type == CardType::TRANSFER) {
                        st.non_free++;
                        st.trans_cnt++;
                        if (st.max_num_val < 1) st.max_num_val = 1;
                        nf_caps.push_back(1);
                    } else if (c.type == CardType::SKIP) {
                        st.non_free++;
                        st.non_trans_nf++;
                        st.skip_cnt++;
                        if (c.value > 1) st.skip_extra_bridges += (uint8_t)(c.value - 1);
                        nf_caps.push_back(c.value);
                        nt_caps.push_back(c.value);
                        skip_caps.push_back(c.value);
                    } else {
                        st.non_free++;
                        st.non_trans_nf++;
                        st.num_cnt++;
                        if (c.value > (int)st.max_num_val) st.max_num_val = (uint8_t)c.value;
                        nf_caps.push_back(c.value);
                        nt_caps.push_back(c.value);
                        num_caps.push_back(c.value);
                    }
                }
                std::sort(nf_caps.rbegin(), nf_caps.rend());
                std::sort(nt_caps.rbegin(), nt_caps.rend());
                std::sort(num_caps.rbegin(), num_caps.rend());
                std::sort(skip_caps.rbegin(), skip_caps.rend());

                for (int k = 1; k < 36; ++k) {
                    st.top_non_free_sum[k] = st.top_non_free_sum[k - 1] +
                        (k <= (int)nf_caps.size() ? (uint16_t)nf_caps[k - 1] : 0);
                    st.top_non_trans_sum[k] = st.top_non_trans_sum[k - 1] +
                        (k <= (int)nt_caps.size() ? (uint16_t)nt_caps[k - 1] : 0);
                    st.top_num_sum[k] = st.top_num_sum[k - 1] +
                        (k <= (int)num_caps.size() ? (uint16_t)num_caps[k - 1] : 0);
                }
                for (int k = 1; k < 16; ++k) {
                    st.top_skip_sum[k] = st.top_skip_sum[k - 1] +
                        (k <= (int)skip_caps.size() ? (uint16_t)skip_caps[k - 1] : 0);
                }
                st.max_total_marks = st.top_non_free_sum[std::min<int>(st.non_free, 35)] + st.free_cnt;
                interval_stats[t * (num_turns + 1) + h] = st;
            }
        }

        uint64_t seed = 0x4d4554524f585f32ULL;
        for (int s = 0; s < MAX_STATIONS; ++s) zob_station[s] = splitmix64(seed);
        for (int r = 0; r < MAX_LINES; ++r) {
            for (int w = 0; w < 32; ++w) zob_window[r][w] = splitmix64(seed);
            for (int b = 0; b < 8; ++b) zob_branch[r][b] = splitmix64(seed);
            zob_completed[r] = splitmix64(seed);
        }
        for (int t = 0; t < 128; ++t) zob_turn[t] = splitmix64(seed);
    }

    void init_tt() {
        if (tt_table.empty()) {
            tt_table.resize(TT_BUCKETS * 2);
        }
        tt_gen++;
        if (tt_gen == 0) {
            for (auto& e : tt_table) e.gen = 0;
            tt_gen = 1;
        }
    }

    FastState make_initial_fast_state() const {
        FastState fs;
        uint64_t h = 0;
        for (int r = 0; r < MAX_LINES; ++r) {
            fs.windows_used[r] = 0;
            fs.branch_choices[r] = -1;
            if (r < num_routes) {
                h ^= zob_window[r][0];
                h ^= zob_branch[r][0];
            }
        }
        for (int p = 0; p < std::min(num_paths, MAX_PATHS); ++p) {
            fs.path_unmarked[p] = paths[p].full_local_mask;
        }
        fs.hash = h;
        return fs;
    }

    FastState to_fast_state(const BoardState& bs) const {
        FastState fs = make_initial_fast_state();
        fs.completed_mask = bs.completed_routes_mask;
        fs.route_score = bs.route_score;
        fs.transfer_score = bs.transfer_score;

        uint64_t h = 0;
        for (int s = 0; s < map.total_stations; ++s) {
            if (bs.stations_marked.test(s)) {
                fs.marked.set(s);
                fs.marked_count++;
                h ^= zob_station[s];
                for (const auto& inc : station_incidences[s]) {
                    fs.path_unmarked[inc.path_id] &= ~inc.clear_mask;
                }
            }
        }
        for (int r = 0; r < num_routes; ++r) {
            fs.windows_used[r] = bs.windows_used[r];
            fs.branch_choices[r] = bs.branch_choices[r];
            h ^= zob_window[r][std::min<int>(fs.windows_used[r], 31)];
            h ^= zob_branch[r][(fs.branch_choices[r] + 1) & 7];
            if (fs.completed_mask & (1U << r)) {
                h ^= zob_completed[r];
            }
        }
        fs.hash = h;
        return fs;
    }

    static void pack_state_key(const FastState& fs, int num_routes,
                               uint64_t& win_lo, uint64_t& win_hi, uint64_t& br) noexcept {
        win_lo = 0;
        win_hi = 0;
        br = 0;
        for (int r = 0; r < num_routes; ++r) {
            uint64_t w = (uint64_t)(fs.windows_used[r] & 0xF);
            if (r < 16) win_lo |= (w << (r * 4));
            else win_hi |= (w << ((r - 16) * 4));
            uint64_t b = (uint64_t)((fs.branch_choices[r] + 1) & 0x3);
            br |= (b << (r * 2));
        }
    }

    inline Bit128 range_mask_for_path(const ExpansionPath& ep, int start, int len) const noexcept {
        if (!ep.has_dup_station) {
            return ep.prefix_masks[start + len] ^ ep.prefix_masks[start];
        }
        Bit128 m;
        for (int i = start; i < start + len; ++i) m |= station_bit[ep.stations[i]];
        return m;
    }

    void append_fast_moves_for_path(const FastState& state, int pid, const Card& card,
                                    bool allow_short, bool future_transfers,
                                    const Bit128& open2, bool is_last_window_on_route,
                                    FastMove* out, int& count, int route_start_idx,
                                    int8_t fixed_branch, bool canonical_prune) const noexcept {
        const ExpansionPath& ep = paths[pid];
        const int rid = ep.route_id;

        auto push_unique = [&](const FastMove& cand) {
            for (int i = route_start_idx; i < count; ++i) {
                if (out[i].delta == cand.delta &&
                    out[i].is_transfer == cand.is_transfer &&
                    out[i].transfer_station == cand.transfer_station &&
                    out[i].branch_choice == cand.branch_choice) {
                    return;
                }
            }
            out[count++] = cand;
        };

        auto resolve_branch = [&](const Bit128& delta) -> int8_t {
            if (ep.branch_idx < 0) return -1;
            if (fixed_branch >= 0) return fixed_branch;
            return !(delta & ep.excl_branch_mask).empty() ? (int8_t)ep.branch_idx : (int8_t)-1;
        };

        if (ep.use_bit64) {
            uint64_t u = state.path_unmarked[pid];

            if (card.type == CardType::TRANSFER) {
                FastMove m;
                m.route_idx = (int8_t)rid;
                m.path_idx = (int8_t)pid;
                if (u != 0) {
                    int pos = std::countr_zero(u);
                    int sid = ep.stations[pos];
                    m.delta = station_bit[sid];
                    m.is_transfer = 1;
                    m.transfer_station = (int16_t)sid;
                    m.transfer_points = (int16_t)map.station_transfer_pts[sid];
                }
                m.branch_choice = resolve_branch(m.delta);
                push_unique(m);
                return;
            }

            if (card.type == CardType::NUMBER) {
                if (u == 0) {
                    FastMove m;
                    m.route_idx = (int8_t)rid;
                    m.path_idx = (int8_t)pid;
                    m.branch_choice = fixed_branch;
                    push_unique(m);
                    return;
                }

                int first = std::countr_zero(u);
                uint64_t shifted = u >> first;
                int contig = (shifted == ~0ULL) ? 64 : std::countr_zero(~shifted);
                int take = std::min(card.value, contig);

                FastMove full_m;
                full_m.route_idx = (int8_t)rid;
                full_m.path_idx = (int8_t)pid;
                full_m.delta = range_mask_for_path(ep, first, take);
                full_m.branch_choice = resolve_branch(full_m.delta);
                push_unique(full_m);

                if (allow_short && future_transfers && take > 1) {
                    uint64_t window_mask = (take - 1 >= 64) ? ~0ULL : ((1ULL << (take - 1)) - 1ULL);
                    uint64_t hub_stops = (ep.hub_pos_mask >> (first + 1)) & window_mask;
                    while (hub_stops) {
                        int offset = std::countr_zero(hub_stops);
                        hub_stops &= (hub_stops - 1);
                        int len = offset + 1;
                        int next_sid = ep.stations[first + len];
                        if (canonical_prune && is_last_window_on_route && !open2.test(next_sid)) {
                            continue;
                        }
                        FastMove sm;
                        sm.route_idx = (int8_t)rid;
                        sm.path_idx = (int8_t)pid;
                        sm.delta = range_mask_for_path(ep, first, len);
                        sm.branch_choice = resolve_branch(sm.delta);
                        push_unique(sm);
                    }
                }
                return;
            }

            if (card.type == CardType::SKIP) {
                if (u == 0) {
                    FastMove m;
                    m.route_idx = (int8_t)rid;
                    m.path_idx = (int8_t)pid;
                    m.branch_choice = fixed_branch;
                    push_unique(m);
                    return;
                }

                int picked_pos[16];
                Bit128 prefix_delta[17];
                int take = 0;
                uint64_t tmp = u;
                while (tmp && take < card.value && take < 16) {
                    int pos = std::countr_zero(tmp);
                    tmp &= (tmp - 1);
                    picked_pos[take] = pos;
                    prefix_delta[take + 1] = prefix_delta[take] | station_bit[ep.stations[pos]];
                    take++;
                }

                FastMove full_m;
                full_m.route_idx = (int8_t)rid;
                full_m.path_idx = (int8_t)pid;
                full_m.delta = prefix_delta[take];
                full_m.branch_choice = resolve_branch(full_m.delta);
                push_unique(full_m);

                if (allow_short && future_transfers && take > 1) {
                    for (int len = 1; len < take; ++len) {
                        int next_sid = ep.stations[picked_pos[len]];
                        if (map.station_degrees[next_sid] >= 2) {
                            if (canonical_prune && is_last_window_on_route && !open2.test(next_sid)) {
                                continue;
                            }
                            FastMove sm;
                            sm.route_idx = (int8_t)rid;
                            sm.path_idx = (int8_t)pid;
                            sm.delta = prefix_delta[len];
                            sm.branch_choice = resolve_branch(sm.delta);
                            push_unique(sm);
                        }
                    }
                }
                return;
            }
        }

        // Fallback for synthetic paths > 64 stations
        if (card.type == CardType::TRANSFER) {
            int first_sid = -1;
            for (int sid : ep.stations) {
                if (!state.marked.test(sid)) { first_sid = sid; break; }
            }
            FastMove m;
            m.route_idx = (int8_t)rid;
            m.path_idx = (int8_t)pid;
            if (first_sid != -1) {
                m.delta = station_bit[first_sid];
                m.is_transfer = 1;
                m.transfer_station = (int16_t)first_sid;
                m.transfer_points = (int16_t)map.station_transfer_pts[first_sid];
            }
            m.branch_choice = resolve_branch(m.delta);
            push_unique(m);
        } else if (card.type == CardType::NUMBER) {
            int first_idx = ep.len;
            for (int i = 0; i < ep.len; ++i) {
                if (!state.marked.test(ep.stations[i])) { first_idx = i; break; }
            }
            if (first_idx == ep.len) {
                FastMove m;
                m.route_idx = (int8_t)rid;
                m.path_idx = (int8_t)pid;
                m.branch_choice = fixed_branch;
                push_unique(m);
            } else {
                int cands[128];
                int take = 0;
                Bit128 pref[129];
                for (int i = first_idx; i < ep.len && take < card.value; ++i) {
                    if (state.marked.test(ep.stations[i])) break;
                    cands[take] = ep.stations[i];
                    pref[take + 1] = pref[take] | station_bit[ep.stations[i]];
                    take++;
                }
                FastMove fm;
                fm.route_idx = (int8_t)rid;
                fm.path_idx = (int8_t)pid;
                fm.delta = pref[take];
                fm.branch_choice = resolve_branch(fm.delta);
                push_unique(fm);
                if (allow_short && future_transfers && take > 1) {
                    for (int len = 1; len < take; ++len) {
                        if (map.station_degrees[cands[len]] >= 2) {
                            FastMove sm;
                            sm.route_idx = (int8_t)rid;
                            sm.path_idx = (int8_t)pid;
                            sm.delta = pref[len];
                            sm.branch_choice = resolve_branch(sm.delta);
                            push_unique(sm);
                        }
                    }
                }
            }
        } else if (card.type == CardType::SKIP) {
            int cands[128];
            int take = 0;
            Bit128 pref[129];
            for (int i = 0; i < ep.len && take < card.value; ++i) {
                if (!state.marked.test(ep.stations[i])) {
                    cands[take] = ep.stations[i];
                    pref[take + 1] = pref[take] | station_bit[ep.stations[i]];
                    take++;
                }
            }
            FastMove fm;
            fm.route_idx = (int8_t)rid;
            fm.path_idx = (int8_t)pid;
            fm.delta = pref[take];
            fm.branch_choice = (take == 0) ? fixed_branch : resolve_branch(fm.delta);
            push_unique(fm);
            if (allow_short && future_transfers && take > 1) {
                for (int len = 1; len < take; ++len) {
                    if (map.station_degrees[cands[len]] >= 2) {
                        FastMove sm;
                        sm.route_idx = (int8_t)rid;
                        sm.path_idx = (int8_t)pid;
                        sm.delta = pref[len];
                        sm.branch_choice = resolve_branch(sm.delta);
                        push_unique(sm);
                    }
                }
            }
        }
    }

    int generate_fast_moves(const FastState& state, int turn, FastMove* out, bool canonical_prune) const noexcept {
        int count = 0;
        const Card& card = scenario.turns[turn];
        const bool future_transfers = (remaining_transfers[turn + 1] > 0);
        const bool allow_short = scenario.settings.allow_short_use;
        const Bit128 unmarked = all_stations_mask.and_not(state.marked);

        Bit128 open1, open2;
        for (int r = 0; r < num_routes; ++r) {
            if (state.windows_used[r] < rmeta[r].max_windows) {
                Bit128 rmask = (rmeta[r].is_branching && state.branch_choices[r] >= 0)
                    ? rmeta[r].branches[state.branch_choices[r]].mask
                    : rmeta[r].mask;
                open2 |= (open1 & rmask);
                open1 |= rmask;
            }
        }

        if (card.type == CardType::FREE) {
            if (!canonical_prune) {
                bool found_incomplete = false;
                for (int s = 0; s < map.total_stations; ++s) {
                    if (!state.marked.test(s)) {
                        bool in_inc = false;
                        for (int r = 0; r < num_routes; ++r) {
                            if (!(state.completed_mask & (1U << r))) {
                                Bit128 cm = (rmeta[r].is_branching && state.branch_choices[r] >= 0)
                                    ? rmeta[r].branches[state.branch_choices[r]].mask
                                    : rmeta[r].mask;
                                if (cm.test(s)) { in_inc = true; break; }
                            }
                        }
                        if (in_inc) {
                            found_incomplete = true;
                            FastMove m;
                            m.route_idx = -1;
                            m.delta = station_bit[s];
                            out[count++] = m;
                        }
                    }
                }
                if (!found_incomplete) {
                    for (int s = 0; s < map.total_stations; ++s) {
                        if (!state.marked.test(s)) {
                            FastMove m;
                            m.route_idx = -1;
                            m.delta = station_bit[s];
                            out[count++] = m;
                        }
                    }
                }
                return count;
            }

            const int rem_free_now = remaining_free_cards[turn];
            uint32_t completable_closed_route_bit[MAX_STATIONS] = {0};
            int closed_bit_idx = 0;
            Bit128 dead_completable_union;

            for (int r = 0; r < num_routes; ++r) {
                if ((state.completed_mask & (1U << r)) || state.windows_used[r] < rmeta[r].max_windows) {
                    continue;
                }
                if (rmeta[r].is_branching) {
                    int chosen = state.branch_choices[r];
                    for (int b = 0; b < (int)rmeta[r].branches.size(); ++b) {
                        if (chosen >= 0 && b != chosen) continue;
                        Bit128 need = unmarked & rmeta[r].branches[b].mask.and_not(open1);
                        if (need.popcount() <= rem_free_now && closed_bit_idx < 32) {
                            uint32_t tag = (1U << closed_bit_idx++);
                            dead_completable_union |= (unmarked & rmeta[r].branches[b].mask);
                            for (int s : paths[rmeta[r].branches[b].path_id].stations) {
                                if (unmarked.test(s)) completable_closed_route_bit[s] |= tag;
                            }
                        }
                    }
                } else {
                    Bit128 need = unmarked & rmeta[r].mask.and_not(open1);
                    if (need.popcount() <= rem_free_now && closed_bit_idx < 32) {
                        uint32_t tag = (1U << closed_bit_idx++);
                        dead_completable_union |= (unmarked & rmeta[r].mask);
                        for (int s : paths[rmeta[r].primary_path].stations) {
                            if (unmarked.test(s)) completable_closed_route_bit[s] |= tag;
                        }
                    }
                }
            }

            Bit128 emitted;
            auto emit_free = [&](int s) {
                if (!emitted.test(s)) {
                    emitted.set(s);
                    FastMove m;
                    m.route_idx = -1;
                    m.delta = station_bit[s];
                    out[count++] = m;
                }
            };

            Bit128 special_open = unmarked & (open2 | (open1 & dead_completable_union));
            for (int limb = 0; limb < 2; ++limb) {
                uint64_t w = (limb == 0) ? special_open.lo : special_open.hi;
                while (w) {
                    int b = std::countr_zero(w);
                    w &= (w - 1);
                    emit_free(limb * 64 + b);
                }
            }

            Bit128 pure_open_priv = unmarked & open1.and_not(open2).and_not(dead_completable_union);
            for (int r = 0; r < num_routes; ++r) {
                if (state.windows_used[r] >= rmeta[r].max_windows) continue;
                const bool is_lp = rmeta[r].is_loop;
                auto scan_path_endpoints = [&](int pid) {
                    const auto& ep = paths[pid];
                    uint64_t unmarked_hubs_64 = ep.use_bit64 ? (state.path_unmarked[pid] & ep.hub_pos_mask) : 0ULL;
                    int i = 0;
                    while (i < ep.len) {
                        int sid = ep.stations[i];
                        if (!pure_open_priv.test(sid)) {
                            i++;
                            continue;
                        }
                        int j = i;
                        while (j + 1 < ep.len && pure_open_priv.test(ep.stations[j + 1])) {
                            j++;
                        }
                        bool keep_interior = false;
                        if (future_transfers && j > i + 1) {
                            if (ep.use_bit64) {
                                if (is_lp) {
                                    keep_interior = (unmarked_hubs_64 != 0);
                                } else {
                                    uint64_t after_mask = (j + 1 >= 64) ? 0ULL : (~0ULL << (j + 1));
                                    keep_interior = ((unmarked_hubs_64 & after_mask) != 0);
                                }
                            } else {
                                keep_interior = true;
                            }
                        }
                        if (keep_interior) {
                            for (int k = i; k <= j; ++k) emit_free(ep.stations[k]);
                        } else {
                            emit_free(ep.stations[i]);
                            if (j > i) emit_free(ep.stations[j]);
                        }
                        i = j + 1;
                    }
                };

                if (rmeta[r].is_branching) {
                    int chosen = state.branch_choices[r];
                    for (int b = 0; b < (int)rmeta[r].branches.size(); ++b) {
                        if (chosen >= 0 && b != chosen) continue;
                        scan_path_endpoints(rmeta[r].branches[b].path_id);
                        for (int sid : paths[rmeta[r].branches[b].path_id].stations) {
                            if (pure_open_priv.test(sid) && rmeta[r].branches[b].excl_mask.test(sid)) {
                                emit_free(sid);
                                break;
                            }
                        }
                    }
                } else {
                    scan_path_endpoints(rmeta[r].primary_path);
                }
            }

            Bit128 closed_unmarked = unmarked.and_not(open1);
            uint32_t seen_sigs[64];
            int num_sigs = 0;
            for (int limb = 0; limb < 2; ++limb) {
                uint64_t w = (limb == 0) ? closed_unmarked.lo : closed_unmarked.hi;
                while (w) {
                    int b = std::countr_zero(w);
                    w &= (w - 1);
                    int s = limb * 64 + b;
                    uint32_t sig = completable_closed_route_bit[s];
                    bool dup_sig = false;
                    for (int k = 0; k < num_sigs; ++k) {
                        if (seen_sigs[k] == sig) { dup_sig = true; break; }
                    }
                    if (!dup_sig && num_sigs < 64) {
                        seen_sigs[num_sigs++] = sig;
                        emit_free(s);
                    }
                }
            }
            return count;
        }

        bool emitted_completed_noop = false;

        for (int r = 0; r < num_routes; ++r) {
            if (state.windows_used[r] >= rmeta[r].max_windows) continue;
            const bool is_last_win = (state.windows_used[r] + 1 == rmeta[r].max_windows);
            const int route_start = count;

            if (rmeta[r].is_branching) {
                int8_t chosen = state.branch_choices[r];
                for (int b = 0; b < (int)rmeta[r].branches.size(); ++b) {
                    if (chosen >= 0 && b != chosen) continue;
                    append_fast_moves_for_path(
                        state, rmeta[r].branches[b].path_id, card,
                        allow_short, future_transfers, open2, is_last_win,
                        out, count, route_start, chosen, canonical_prune
                    );
                }
            } else if (rmeta[r].is_loop && rmeta[r].reverse_path >= 0) {
                append_fast_moves_for_path(
                    state, rmeta[r].primary_path, card,
                    allow_short, future_transfers, open2, is_last_win,
                    out, count, route_start, -1, canonical_prune
                );
                append_fast_moves_for_path(
                    state, rmeta[r].reverse_path, card,
                    allow_short, future_transfers, open2, is_last_win,
                    out, count, route_start, -1, canonical_prune
                );
            } else {
                append_fast_moves_for_path(
                    state, rmeta[r].primary_path, card,
                    allow_short, future_transfers, open2, is_last_win,
                    out, count, route_start, -1, canonical_prune
                );
            }

            if (canonical_prune && (state.completed_mask & (1U << r)) && count == route_start + 1 &&
                out[route_start].delta.empty() && !out[route_start].is_transfer) {
                if (emitted_completed_noop) {
                    count = route_start;
                } else {
                    emitted_completed_noop = true;
                }
            }
        }

        return count;
    }

    FastState apply_fast_move(const FastState& state, int turn, const FastMove& move) const noexcept {
        FastState next = state;
        const int turn_1based = turn + 1;

        if (move.route_idx >= 0) {
            int r = move.route_idx;
            next.hash ^= zob_window[r][std::min<int>(next.windows_used[r], 31)];
            next.windows_used[r]++;
            next.hash ^= zob_window[r][std::min<int>(next.windows_used[r], 31)];

            if (move.branch_choice >= 0 && next.branch_choices[r] != move.branch_choice) {
                next.hash ^= zob_branch[r][(next.branch_choices[r] + 1) & 7];
                next.branch_choices[r] = move.branch_choice;
                next.hash ^= zob_branch[r][(next.branch_choices[r] + 1) & 7];
            }
        }

        Bit128 newly = move.delta.and_not(next.marked);
        if (!newly.empty()) {
            next.marked |= newly;
            for (int limb = 0; limb < 2; ++limb) {
                uint64_t w = (limb == 0) ? newly.lo : newly.hi;
                while (w) {
                    int b = std::countr_zero(w);
                    w &= (w - 1);
                    int sid = limb * 64 + b;
                    next.marked_count++;
                    next.hash ^= zob_station[sid];
                    for (const auto& inc : station_incidences[sid]) {
                        next.path_unmarked[inc.path_id] &= ~inc.clear_mask;
                    }
                }
            }
        }

        if (move.is_transfer) {
            next.transfer_score += move.transfer_points;
        }

        for (int r = 0; r < num_routes; ++r) {
            if (!(next.completed_mask & (1U << r))) {
                const auto& rm = rmeta[r];
                const bool is_gold = (turn_1based <= rm.opp_turn);
                if (rm.is_branching) {
                    int chosen = next.branch_choices[r];
                    int best_b = -1;
                    int best_bonus = -1;
                    for (int b = 0; b < (int)rm.branches.size(); ++b) {
                        if (chosen >= 0 && b != chosen) continue;
                        if (next.marked.contains_all(rm.branches[b].mask)) {
                            int bonus = is_gold ? rm.branches[b].gold : rm.branches[b].silver;
                            if (bonus > best_bonus) {
                                best_bonus = bonus;
                                best_b = b;
                            }
                        }
                    }
                    if (best_b >= 0) {
                        next.completed_mask |= (1U << r);
                        next.hash ^= zob_completed[r];
                        if (next.branch_choices[r] != (int8_t)best_b) {
                            next.hash ^= zob_branch[r][(next.branch_choices[r] + 1) & 7];
                            next.branch_choices[r] = (int8_t)best_b;
                            next.hash ^= zob_branch[r][(next.branch_choices[r] + 1) & 7];
                        }
                        next.route_score += (int16_t)best_bonus;
                    }
                } else if (next.marked.contains_all(rm.mask)) {
                    next.completed_mask |= (1U << r);
                    next.hash ^= zob_completed[r];
                    next.route_score += (int16_t)(is_gold ? rm.gold_bonus : rm.silver_bonus);
                }
            }
        }

        return next;
    }

    Move materialize_move(const FastState& before, int turn, const FastMove& fm) const {
        Move m;
        m.route_idx = fm.route_idx;
        m.is_transfer = (fm.is_transfer != 0);
        m.transfer_station = fm.transfer_station;
        m.transfer_points = fm.transfer_points;
        m.branch_choice = fm.branch_choice;

        if (!fm.delta.empty()) {
            if (fm.path_idx >= 0) {
                for (int sid : paths[fm.path_idx].stations) {
                    if (fm.delta.test(sid) && !before.marked.test(sid)) {
                        m.marked_stations.push_back(sid);
                    }
                }
            } else {
                for (int s = 0; s < map.total_stations; ++s) {
                    if (fm.delta.test(s) && !before.marked.test(s)) {
                        m.marked_stations.push_back(s);
                    }
                }
            }
        }

        FastState after = apply_fast_move(before, turn, fm);
        uint32_t newly_comp = after.completed_mask & ~before.completed_mask;
        int turn_1based = turn + 1;
        while (newly_comp) {
            int r = std::countr_zero(newly_comp);
            newly_comp &= (newly_comp - 1);
            const auto& rm = rmeta[r];
            bool is_gold = (turn_1based <= rm.opp_turn);
            int bonus = 0;
            if (rm.is_branching) {
                int b = after.branch_choices[r];
                bonus = is_gold ? rm.branches[b].gold : rm.branches[b].silver;
            } else {
                bonus = is_gold ? rm.gold_bonus : rm.silver_bonus;
            }
            m.completed_routes.push_back(r);
            m.completion_bonuses.push_back(bonus);
            m.is_gold_bonus.push_back(is_gold);
        }
        return m;
    }

    static int count_linear_intervals_64(uint64_t u, uint64_t priv, int v_max) noexcept {
        if (priv == 0) return 0;
        if (v_max <= 1) return std::popcount(priv);
        int cnt = 0;
        while (priv) {
            int pos = std::countr_zero(priv);
            uint64_t u_shifted = u >> pos;
            int contig = (u_shifted == ~0ULL) ? 64 : std::countr_zero(~u_shifted);
            int span = std::min(v_max, contig);
            uint64_t cover = (span >= 64) ? ~0ULL : (((1ULL << span) - 1ULL) << pos);
            priv &= ~cover;
            cnt++;
        }
        return cnt;
    }

    static int count_path_intervals_64(uint64_t u, uint64_t priv, int len, bool is_loop, int v_max) noexcept {
        if (priv == 0) return 0;
        if (!is_loop || len <= 1 || len >= 64) {
            return count_linear_intervals_64(u, priv, v_max);
        }
        if (v_max <= 1) return std::popcount(priv);
        const uint64_t full = (1ULL << len) - 1ULL;
        if ((u & 1ULL) == 0 || ((u >> (len - 1)) & 1ULL) == 0) {
            return count_linear_intervals_64(u, priv, v_max);
        }
        uint64_t marked_bits = (~u) & full;
        if (marked_bits != 0) {
            int m = std::countr_zero(marked_bits);
            int rot = (m + 1) % len;
            uint64_t u_rot = (rot == 0) ? u : (((u >> rot) | (u << (len - rot))) & full);
            uint64_t p_rot = (rot == 0) ? priv : (((priv >> rot) | (priv << (len - rot))) & full);
            return count_linear_intervals_64(u_rot, p_rot, v_max);
        }
        if (v_max >= len) return 1;
        int best = count_linear_intervals_64(u, priv, v_max);
        if (best <= 1) return best;
        uint64_t scan = priv;
        while (scan) {
            int rot = std::countr_zero(scan);
            scan &= (scan - 1);
            if (rot == 0) continue;
            uint64_t p_rot = ((priv >> rot) | (priv << (len - rot))) & full;
            int c = count_linear_intervals_64(full, p_rot, v_max);
            if (c < best) {
                best = c;
                if (best <= 1) break;
            }
        }
        return best;
    }

    void analyze_path_runs(const FastState& state, int pid, bool is_loop, const Bit128& open2,
                           const Bit128& priv_mask, int* top_runs_out, int max_k,
                           int& priv_runs_out, uint64_t& local_priv_out) const noexcept {
        for (int i = 0; i < max_k; ++i) top_runs_out[i] = 0;
        priv_runs_out = 0;
        local_priv_out = 0;

        const ExpansionPath& ep = paths[pid];
        if (!ep.use_bit64) {
            int run_lens[64];
            bool run_priv[64];
            int nr = 0;
            int i = 0;
            while (i < ep.len) {
                if (state.marked.test(ep.stations[i])) { i++; continue; }
                int j = i;
                bool hp = false;
                while (j < ep.len && !state.marked.test(ep.stations[j])) {
                    if (priv_mask.test(ep.stations[j])) hp = true;
                    j++;
                }
                if (nr < 64) { run_lens[nr] = j - i; run_priv[nr] = hp; nr++; }
                i = j;
            }
            if (is_loop && nr >= 2 && !state.marked.test(ep.stations[0]) && !state.marked.test(ep.stations[ep.len - 1])) {
                run_lens[0] += run_lens[nr - 1];
                run_priv[0] = run_priv[0] || run_priv[nr - 1];
                nr--;
            }
            for (int q = 0; q < nr; ++q) {
                if (run_priv[q]) priv_runs_out++;
                int v = run_lens[q];
                for (int k = 0; k < max_k; ++k) {
                    if (v > top_runs_out[k]) std::swap(v, top_runs_out[k]);
                }
            }
            return;
        }

        uint64_t u = state.path_unmarked[pid];
        if (u == 0) return;

        // O(#hubs) extraction of local_priv: deg1 bits are always not in open2!
        uint64_t local_priv = u & ep.deg1_pos_mask;
        uint64_t hub_u = u & ep.hub_pos_mask;
        while (hub_u) {
            int pos = std::countr_zero(hub_u);
            hub_u &= (hub_u - 1);
            if (!open2.test(ep.stations[pos])) {
                local_priv |= (1ULL << pos);
            }
        }
        local_priv_out = local_priv;

        int run_starts[36];
        int run_lens[36];
        bool run_has_priv[36];
        int nr = 0;
        uint64_t scan = u;
        int offset = 0;
        while (scan && nr < 36) {
            int z = std::countr_zero(scan);
            scan >>= z;
            offset += z;
            int len = (scan == ~0ULL) ? 64 : std::countr_zero(~scan);
            uint64_t rmask = (len >= 64) ? ~0ULL : (((1ULL << len) - 1ULL) << offset);
            run_starts[nr] = offset;
            run_lens[nr] = len;
            run_has_priv[nr] = ((local_priv & rmask) != 0);
            nr++;
            if (len >= 64) break;
            scan >>= len;
            offset += len;
        }

        if (is_loop && nr >= 2 && run_starts[0] == 0 &&
            (run_starts[nr - 1] + run_lens[nr - 1] == ep.len)) {
            run_lens[0] += run_lens[nr - 1];
            run_has_priv[0] = run_has_priv[0] || run_has_priv[nr - 1];
            nr--;
        }

        for (int q = 0; q < nr; ++q) {
            if (run_has_priv[q]) priv_runs_out++;
            int v = run_lens[q];
            for (int k = 0; k < max_k; ++k) {
                if (v > top_runs_out[k]) std::swap(v, top_runs_out[k]);
            }
        }
    }

    // Compute LCM(1..6)=60 station-share weights across a given set of route masks:
    // Guarantees sum_{i in S} w60[i] <= 60 * popcount(unmarked & union_{i in S} mask[i]) for EVERY subset S!
    static void compute_union_w60(const Bit128& unmarked, const Bit128* masks, int n, int* w60_out) noexcept {
        Bit128 d1, d2, d3, d4, d5, d6, d7;
        for (int i = 0; i < n; ++i) {
            Bit128 m = unmarked & masks[i];
            d7 |= (d6 & m);
            d6 |= (d5 & m);
            d5 |= (d4 & m);
            d4 |= (d3 & m);
            d3 |= (d2 & m);
            d2 |= (d1 & m);
            d1 |= m;
        }
        const Bit128 eq1 = d1.and_not(d2);
        const Bit128 eq2 = d2.and_not(d3);
        const Bit128 eq3 = d3.and_not(d4);
        const Bit128 eq4 = d4.and_not(d5);
        const Bit128 eq5 = d5.and_not(d6);
        const Bit128 eq6 = d6.and_not(d7);

        for (int i = 0; i < n; ++i) {
            Bit128 m = unmarked & masks[i];
            w60_out[i] = 60 * (m & eq1).popcount()
                       + 30 * (m & eq2).popcount()
                       + 20 * (m & eq3).popcount()
                       + 15 * (m & eq4).popcount()
                       + 12 * (m & eq5).popcount()
                       + 10 * (m & eq6).popcount();
        }
    }

    // Fast, razor-sharp, 100%-admissible upper bound on future score delta
    int compute_fast_delta_ub(const FastState& state, int turn, bool exact_subset_bnb = true) const noexcept {
        const int T = num_turns;
        const IntervalStats& full_iv = get_interval(turn, T);
        const Bit128 unmarked = all_stations_mask.and_not(state.marked);
        const int E_now = map.total_stations - (int)state.marked_count;

        // 1. Compute open1 (>=1 open route) and open2 (>=2 open routes)
        Bit128 open1, open2;
        int total_open_windows = 0;
        int w_rem[MAX_LINES] = {0};
        for (int r = 0; r < num_routes; ++r) {
            int w = rmeta[r].max_windows - (int)state.windows_used[r];
            if (w > 0) {
                w_rem[r] = w;
                total_open_windows += w;
                Bit128 rmask = (rmeta[r].is_branching && state.branch_choices[r] >= 0)
                    ? rmeta[r].branches[state.branch_choices[r]].mask
                    : rmeta[r].mask;
                open2 |= (open1 & rmask);
                open1 |= rmask;
            }
        }

        const int W_usable = std::min<int>(full_iv.non_free, total_open_windows);
        const int F_rem = full_iv.free_cnt;

        // 2. Per-route run lengths, interval stabbing lower bounds, & stranded private stations
        int run_hist[65] = {0};
        int route_top_runs_prefix[MAX_LINES][6] = {{0}};
        int branch_top_runs_prefix[MAX_LINES][4][6] = {{{0}}};
        int branch_priv_runs[MAX_LINES][4] = {{0}};
        int route_priv_runs[MAX_LINES] = {0};
        uint64_t route_local_priv[MAX_LINES] = {0};
        uint64_t branch_local_priv[MAX_LINES][4] = {{0}};

        int dead_unmarked = unmarked.and_not(open1).popcount();
        int stranded_open_priv = 0;

        for (int r = 0; r < num_routes; ++r) {
            int w = w_rem[r];
            if (w <= 0) continue;
            const auto& rm = rmeta[r];
            int k_cap = std::min(w, 5);

            if (rm.is_branching) {
                int chosen = state.branch_choices[r];
                int max_run_at_slot[5] = {0};
                int min_branch_stranded = INF_SCORE;

                for (int b = 0; b < (int)rm.branches.size(); ++b) {
                    if (chosen >= 0 && b != chosen) continue;
                    int pid = rm.branches[b].path_id;
                    const auto& ep = paths[pid];
                    Bit128 pmask = unmarked & rm.branches[b].mask.and_not(open2);
                    int tr[5] = {0};
                    int pr = 0;
                    uint64_t lp = 0;
                    analyze_path_runs(state, pid, false, open2, pmask, tr, k_cap, pr, lp);
                    branch_priv_runs[r][b] = pr;
                    branch_local_priv[r][b] = lp;
                    for (int j = 0; j < k_cap; ++j) {
                        branch_top_runs_prefix[r][b][j + 1] = branch_top_runs_prefix[r][b][j] + tr[j];
                        if (tr[j] > max_run_at_slot[j]) max_run_at_slot[j] = tr[j];
                    }

                    int p_cnt = ep.use_bit64 ? std::popcount(lp) : pmask.popcount();
                    int min_iv_T = ep.use_bit64
                        ? count_path_intervals_64(state.path_unmarked[pid], lp, ep.len, false, full_iv.max_num_val)
                        : pr;
                    int w_eff = std::min<int>(w, full_iv.non_free);
                    int k_eff = std::min(w_eff, k_cap);
                    int max_s = std::min<int>(k_eff, full_iv.skip_cnt);
                    int min_uncov = INF_SCORE;
                    for (int s = 0; s <= max_s; ++s) {
                        int cap_s = std::min<int>(full_iv.top_non_free_sum[std::min(w_eff, 35)],
                                                  (int)full_iv.top_skip_sum[s] + branch_top_runs_prefix[r][b][k_eff - s]);
                        int u1 = std::max(0, p_cnt - cap_s);
                        int u2 = std::max(0, min_iv_T - (w_eff - s) - (int)full_iv.top_skip_sum[s]);
                        int u_s = std::max(u1, u2);
                        if (u_s < min_uncov) min_uncov = u_s;
                    }
                    int abandoned_excl = (chosen < 0)
                        ? (unmarked & rm.branches[b].other_excl_union.and_not(open2)).popcount()
                        : 0;
                    int b_strand = min_uncov + abandoned_excl;
                    if (b_strand < min_branch_stranded) min_branch_stranded = b_strand;
                }
                for (int j = 0; j < k_cap; ++j) {
                    int rl = std::min(max_run_at_slot[j], 64);
                    if (rl > 0) run_hist[rl]++;
                }
                if (min_branch_stranded < INF_SCORE) stranded_open_priv += min_branch_stranded;
            } else {
                int pid = rm.primary_path;
                const auto& ep = paths[pid];
                Bit128 pmask = unmarked & rm.mask.and_not(open2);
                int tr[5] = {0};
                int pr = 0;
                uint64_t lp = 0;
                analyze_path_runs(state, pid, rm.is_loop, open2, pmask, tr, k_cap, pr, lp);
                route_priv_runs[r] = pr;
                route_local_priv[r] = lp;
                for (int j = 0; j < k_cap; ++j) {
                    route_top_runs_prefix[r][j + 1] = route_top_runs_prefix[r][j] + tr[j];
                    int rl = std::min(tr[j], 64);
                    if (rl > 0) run_hist[rl]++;
                }

                int p_cnt = ep.use_bit64 ? std::popcount(lp) : pmask.popcount();
                int min_iv_T = ep.use_bit64
                    ? count_path_intervals_64(state.path_unmarked[pid], lp, ep.len, rm.is_loop, full_iv.max_num_val)
                    : pr;
                int w_eff = std::min<int>(w, full_iv.non_free);
                int k_eff = std::min(w_eff, k_cap);
                int max_s = std::min<int>(k_eff, full_iv.skip_cnt);
                int min_uncov = INF_SCORE;
                for (int s = 0; s <= max_s; ++s) {
                    int cap_s = std::min<int>(full_iv.top_non_free_sum[std::min(w_eff, 35)],
                                              (int)full_iv.top_skip_sum[s] + route_top_runs_prefix[r][k_eff - s]);
                    int u1 = std::max(0, p_cnt - cap_s);
                    int u2 = std::max(0, min_iv_T - (w_eff - s) - (int)full_iv.top_skip_sum[s]);
                    int u_s = std::max(u1, u2);
                    if (u_s < min_uncov) min_uncov = u_s;
                }
                stranded_open_priv += min_uncov;
            }
        }

        // Precompute prefix sums of top run lengths from run_hist for O(1) lookup
        int top_runs_global_prefix[36] = {0};
        {
            int filled = 0;
            for (int len = 64; len >= 1 && filled < 35; --len) {
                int cnt = run_hist[len];
                while (cnt > 0 && filled < 35) {
                    top_runs_global_prefix[filled + 1] = top_runs_global_prefix[filled] + len;
                    filled++;
                    cnt--;
                }
            }
            while (filled < 35) {
                top_runs_global_prefix[filled + 1] = top_runs_global_prefix[filled];
                filled++;
            }
        }

        // Helper to compute tight markable stations M_cap(H) in [turn, H)
        auto compute_M_cap_for_horizon = [&](int H) -> int {
            if (H <= turn) return 0;
            const IntervalStats& iv = get_interval(turn, H);
            int w_use = std::min<int>(iv.non_free, total_open_windows);
            int m1 = (int)iv.top_non_free_sum[std::min(w_use, 35)] + (int)iv.free_cnt;

            int k_num = std::min<int>(iv.num_cnt, w_use);
            int num_c = std::min<int>(iv.top_num_sum[std::min(k_num, 35)], top_runs_global_prefix[std::min(k_num, 35)]);
            int skip_c = (int)iv.top_skip_sum[std::min<int>(iv.skip_cnt, std::min(w_use, 15))];
            int m2 = num_c + skip_c + std::min<int>(iv.trans_cnt, w_use) + (int)iv.free_cnt;
            return std::min({E_now, m1, m2});
        };

        const int min_empty_M3 = std::max(0, dead_unmarked + stranded_open_priv - F_rem);
        const int M_cap_T = std::min(compute_M_cap_for_horizon(T), std::max(0, E_now - min_empty_M3));

        // 3. Exact Per-Transfer-Slot Transversal Matroid Matching tr_gain[0..actual_tr] + Coupled M_cap_ktr
        const int K_tr = remaining_transfers[turn];
        const int actual_tr = (K_tr > 0 && W_usable > 0) ? std::min(K_tr, W_usable) : 0;
        int tr_gain[36] = {0};
        if (actual_tr > 0 && !(unmarked & open1).empty()) {
            // Collect remaining transfer turn indices t_0 < t_1 < ... < t_{n_slots-1}
            int tr_turns[36];
            int n_slots = 0;
            for (int ti : transfer_turn_indices) {
                if (ti >= turn && n_slots < 35) {
                    tr_turns[n_slots++] = ti;
                }
            }

            bool path_active[MAX_PATHS] = {false};
            uint64_t path_priv64[MAX_PATHS] = {0};
            for (int r = 0; r < num_routes; ++r) {
                if (w_rem[r] <= 0) continue;
                const auto& rm = rmeta[r];
                if (rm.is_branching) {
                    int chosen = state.branch_choices[r];
                    for (int b = 0; b < (int)rm.branches.size(); ++b) {
                        if (chosen >= 0 && b != chosen) continue;
                        int pid = rm.branches[b].path_id;
                        if (pid < MAX_PATHS) {
                            path_active[pid] = true;
                            path_priv64[pid] = branch_local_priv[r][b];
                        }
                    }
                } else {
                    if (rm.primary_path < MAX_PATHS) {
                        path_active[rm.primary_path] = true;
                        path_priv64[rm.primary_path] = route_local_priv[r];
                    }
                    if (rm.is_loop && rm.reverse_path >= 0 && rm.reverse_path < MAX_PATHS) {
                        path_active[rm.reverse_path] = true;
                        const auto& rep = paths[rm.reverse_path];
                        if (rep.use_bit64) {
                            uint64_t ru = state.path_unmarked[rm.reverse_path];
                            uint64_t rlp = ru & rep.deg1_pos_mask;
                            uint64_t rhu = ru & rep.hub_pos_mask;
                            while (rhu) {
                                int p = std::countr_zero(rhu);
                                rhu &= (rhu - 1);
                                if (!open2.test(rep.stations[p])) rlp |= (1ULL << p);
                            }
                            path_priv64[rm.reverse_path] = rlp;
                        }
                    }
                }
            }

            auto can_reach_hub_by_slot = [&](int sid, int slot_idx) -> bool {
                const int t_tr = tr_turns[slot_idx];
                const IntervalStats& pre = get_interval(turn, t_tr);
                const int m_pre = (int)pre.max_total_marks;

                for (const auto& inc : station_incidences[sid]) {
                    int pid = inc.path_id;
                    if (!path_active[pid]) continue;
                    const auto& ep = paths[pid];
                    int pos = std::countr_zero(inc.clear_mask);
                    uint64_t prefix = (pos == 0) ? 0ULL : ((1ULL << pos) - 1ULL);
                    uint64_t u_pref = state.path_unmarked[pid] & prefix;
                    int dist = std::popcount(u_pref);
                    if (dist > m_pre) continue;
                    if (dist == 0) return true;

                    int wr = w_rem[ep.route_id];
                    int setup_wins = std::min<int>(std::max(0, wr - 1), pre.non_free);
                    uint64_t p_pref = path_priv64[pid] & prefix;
                    int priv_before = std::popcount(p_pref);
                    int max_priv_clear = (int)pre.top_non_free_sum[std::min(setup_wins, 35)] + (int)pre.free_cnt;
                    if (priv_before > max_priv_clear) continue;

                    int iv_before = count_linear_intervals_64(u_pref, p_pref, pre.max_num_val);
                    int s_max = std::min<int>(setup_wins, std::min<int>(pre.skip_cnt, 15));
                    int max_iv_clear = (setup_wins - s_max) + (int)pre.top_skip_sum[s_max] + (int)pre.free_cnt;
                    if (iv_before <= max_iv_clear) {
                        return true;
                    }
                }
                for (int pid = 0; pid < num_paths; ++pid) {
                    if (paths[pid].use_bit64) continue;
                    if (w_rem[paths[pid].route_id] <= 0) continue;
                    int dist = 0;
                    for (int s2 : paths[pid].stations) {
                        if (s2 == sid) {
                            if (dist <= m_pre) return true;
                            break;
                        }
                        if (!state.marked.test(s2)) dist++;
                    }
                }
                return false;
            };

            int slot_vals[36] = {0};
            int matched_hubs = 0;
            int free_slots = n_slots;

            for (int sid : multi_hubs_sorted) {
                if (free_slots == 0) break;
                if (!unmarked.test(sid) || !open1.test(sid)) continue;

                // Quick check on latest free slot first (if unreachable even at latest free slot, skip immediately!)
                int latest_free = -1;
                for (int s = n_slots - 1; s >= 0; --s) {
                    if (slot_vals[s] == 0) { latest_free = s; break; }
                }
                if (latest_free < 0 || !can_reach_hub_by_slot(sid, latest_free)) continue;

                // Find earliest free slot >= j_min where sid is reachable (exact transversal matroid greedy)
                int chosen_slot = latest_free;
                for (int s = 0; s < latest_free; ++s) {
                    if (slot_vals[s] == 0 && can_reach_hub_by_slot(sid, s)) {
                        chosen_slot = s;
                        break;
                    }
                }
                slot_vals[chosen_slot] = map.station_transfer_pts[sid];
                matched_hubs++;
                free_slots--;
            }

            // Fill remaining free slots with degree-1 (+2 pts) up to available unmarked open stations
            int rem_open_stops = std::max(0, (unmarked & open1).popcount() - matched_hubs);
            for (int s = 0; s < n_slots && rem_open_stops > 0; ++s) {
                if (slot_vals[s] == 0) {
                    slot_vals[s] = 2;
                    rem_open_stops--;
                }
            }

            // Sort matched slot values descending so tr_gain[k] is the exact top-k matroid weight!
            for (int i = 1; i < n_slots; ++i) {
                int v = slot_vals[i];
                int j = i - 1;
                while (j >= 0 && v > slot_vals[j]) {
                    slot_vals[j + 1] = slot_vals[j];
                    j--;
                }
                slot_vals[j + 1] = v;
            }

            const int lim_tr = std::min(actual_tr, 35);
            for (int k = 1; k <= lim_tr; ++k) {
                tr_gain[k] = tr_gain[k - 1] + (k <= n_slots ? slot_vals[k - 1] : 0);
            }
        }

        // Precompute coupled M_cap_ktr[k] and tr_plus_pen[k] for k = 0..actual_tr
        const int max_ktr = std::min(actual_tr, 35);
        int M_cap_ktr[36] = {0};
        int eff_M_cap_ktr[36] = {0};
        int tr_plus_pen[36] = {0};
        int best_tr_plus_pen_all = -INF_SCORE;
        for (int k = 0; k <= max_ktr; ++k) {
            int w_nt = std::min<int>(full_iv.non_trans_nf, std::max(0, total_open_windows - k));
            int m1 = (int)full_iv.top_non_trans_sum[std::min(w_nt, 35)] + k + F_rem;
            int k_num = std::min<int>(full_iv.num_cnt, w_nt);
            int num_c = std::min<int>(full_iv.top_num_sum[std::min(k_num, 35)], top_runs_global_prefix[std::min(k_num, 35)]);
            int skip_c = (int)full_iv.top_skip_sum[std::min<int>(full_iv.skip_cnt, std::min(w_nt, 15))];
            int m2 = num_c + skip_c + k + F_rem;
            int mc = std::min({E_now, m1, m2});
            M_cap_ktr[k] = mc;
            eff_M_cap_ktr[k] = std::min(mc, std::max(0, E_now - min_empty_M3));
            int emp_k = std::max({0, E_now - mc, min_empty_M3});
            tr_plus_pen[k] = tr_gain[k] + get_empty_stations_penalty(emp_k);
            if (tr_plus_pen[k] > best_tr_plus_pen_all) best_tr_plus_pen_all = tr_plus_pen[k];
        }

        // 4. Per-route feasibility (with 1D interval stabbing!) & Coupled 0-1 Subset BnB
        struct AliveRouteInfo {
            int rid;
            int best_bonus;
            int silver_bonus;
            int gold_upgrade;
            int opp_turn;
            int min_cards_T;
            int min_free_T;
            int min_extra_free_T;
            int open_pcnt_T;
            int closed_deg1_T;
            int w_rem;
            int min_cards_G;
            int open_pcnt_G;
            Bit128 union_mask;
        };
        AliveRouteInfo alive[MAX_LINES];
        int n_alive = 0;
        Bit128 dead_uncompletable_masks[MAX_LINES];
        int n_dead_uncomp = 0;

        auto check_branch_feas = [&](int r, int b_idx, const Bit128& bmask, int H, int M_cap_H,
                                     int& min_cards_out, int& min_free_out,
                                     int& min_ef_out, int& pcnt_out, int& cdeg1_out) -> bool {
            if (H <= turn) return false;
            const IntervalStats& iv = get_interval(turn, H);
            int u_all = (unmarked & bmask).popcount();
            if (u_all > M_cap_H) return false;

            int w = w_rem[r];
            if (w == 0) {
                int need_f = (unmarked & bmask.and_not(open1)).popcount();
                if (need_f > (int)iv.free_cnt) return false;
                min_free_out = need_f;
                int d1 = (unmarked & bmask & static_deg1_mask).popcount();
                min_cards_out = d1;
                min_ef_out = d1;
                pcnt_out = 0;
                cdeg1_out = d1;
                return true;
            }

            const auto& rm = rmeta[r];
            int pid = (b_idx >= 0) ? rm.branches[b_idx].path_id : rm.primary_path;
            const auto& ep = paths[pid];
            uint64_t lp = (b_idx >= 0) ? branch_local_priv[r][b_idx] : route_local_priv[r];
            int p_cnt = ep.use_bit64 ? std::popcount(lp) : (unmarked & bmask.and_not(open2)).popcount();
            if (p_cnt > M_cap_H) return false;

            int pr = (b_idx >= 0) ? branch_priv_runs[r][b_idx] : route_priv_runs[r];
            int min_iv = ep.use_bit64
                ? count_path_intervals_64(state.path_unmarked[pid], lp, ep.len, rm.is_loop, iv.max_num_val)
                : pr;
            const int* r_pref = (b_idx >= 0) ? branch_top_runs_prefix[r][b_idx] : route_top_runs_prefix[r];
            int w_max = std::min<int>(w, iv.non_free);

            int best_cards = INF_SCORE;
            int best_f = INF_SCORE;
            int best_ef = INF_SCORE;
            for (int k = 0; k <= w_max; ++k) {
                int k_pref = std::min(k, 5);
                int max_s = std::min<int>(k_pref, iv.skip_cnt);
                int f_req = INF_SCORE;
                for (int s = 0; s <= max_s; ++s) {
                    int r_cap = std::min<int>(iv.top_non_free_sum[std::min(k, 35)],
                                              (int)iv.top_skip_sum[s] + r_pref[k_pref - s]);
                    int u1 = std::max(0, p_cnt - r_cap);
                    int u2 = std::max(0, min_iv - (k - s) - (int)iv.top_skip_sum[s]);
                    int u_s = std::max(u1, u2);
                    if (u_s < f_req) f_req = u_s;
                }
                if (f_req <= (int)iv.free_cnt) {
                    if (k + f_req < best_cards) best_cards = k + f_req;
                    if (f_req < best_f) best_f = f_req;
                    int ef = std::max(f_req, std::max(0, min_iv - k));
                    if (ef < best_ef) best_ef = ef;
                }
            }
            if (best_f > (int)iv.free_cnt || best_ef > (int)iv.skip_extra_bridges + (int)iv.free_cnt) {
                return false;
            }
            min_cards_out = best_cards;
            min_free_out = best_f;
            min_ef_out = best_ef;
            pcnt_out = p_cnt;
            cdeg1_out = 0;
            return true;
        };

        int M_cap_horizon_cache[128];
        for (int i = 0; i <= T && i < 128; ++i) M_cap_horizon_cache[i] = -1;
        M_cap_horizon_cache[T] = M_cap_T;
        auto get_cached_M_cap = [&](int H) -> int {
            if (H >= T) return M_cap_T;
            if (H <= turn) return 0;
            if (H < 128 && M_cap_horizon_cache[H] >= 0) return M_cap_horizon_cache[H];
            int v = compute_M_cap_for_horizon(H);
            if (H < 128) M_cap_horizon_cache[H] = v;
            return v;
        };

        for (int r = 0; r < num_routes; ++r) {
            if (state.completed_mask & (1U << r)) continue;
            const auto& rm = rmeta[r];
            int H_gold = std::min(T, rm.opp_turn);
            bool try_gold = (turn + 1 <= rm.opp_turn);
            int M_cap_gold = (try_gold && H_gold < T) ? get_cached_M_cap(H_gold) : M_cap_T;

            if (rm.is_branching) {
                int chosen = state.branch_choices[r];
                int best_b_val = 0, best_silv_val = 0;
                int min_c_T = INF_SCORE, min_f_T = INF_SCORE, min_ef_T = INF_SCORE;
                int min_pc_T = INF_SCORE, min_cd1_T = INF_SCORE;
                int min_c_G = INF_SCORE, min_pc_G = INF_SCORE;
                Bit128 common_mask = all_stations_mask;
                bool any_ok = false;

                for (int b = 0; b < (int)rm.branches.size(); ++b) {
                    if (chosen >= 0 && b != chosen) continue;
                    int cT = 0, fT = 0, efT = 0, pcT = 0, cd1T = 0;
                    if (check_branch_feas(r, b, rm.branches[b].mask, T, M_cap_T, cT, fT, efT, pcT, cd1T)) {
                        any_ok = true;
                        common_mask &= rm.branches[b].mask;
                        if (cT < min_c_T) min_c_T = cT;
                        if (fT < min_f_T) min_f_T = fT;
                        if (efT < min_ef_T) min_ef_T = efT;
                        if (pcT < min_pc_T) min_pc_T = pcT;
                        if (cd1T < min_cd1_T) min_cd1_T = cd1T;

                        int silv = rm.branches[b].silver;
                        if (silv > best_silv_val) best_silv_val = silv;

                        int bval = silv;
                        if (try_gold) {
                            int cG = cT, fG = fT, efG = efT, pcG = pcT, cd1G = cd1T;
                            if (H_gold == T || check_branch_feas(r, b, rm.branches[b].mask, H_gold, M_cap_gold, cG, fG, efG, pcG, cd1G)) {
                                bval = rm.branches[b].gold;
                                if (cG < min_c_G) min_c_G = cG;
                                if (pcG < min_pc_G) min_pc_G = pcG;
                            }
                        }
                        if (bval > best_b_val) best_b_val = bval;
                    }
                }
                if (any_ok) {
                    int upg = (H_gold < T && best_b_val > best_silv_val) ? (best_b_val - best_silv_val) : 0;
                    alive[n_alive++] = {
                        r, best_b_val, best_silv_val, upg, rm.opp_turn,
                        min_c_T, min_f_T, min_ef_T, min_pc_T, min_cd1_T, w_rem[r],
                        (min_c_G < INF_SCORE ? min_c_G : min_c_T),
                        (min_pc_G < INF_SCORE ? min_pc_G : min_pc_T),
                        common_mask
                    };
                } else {
                    if (chosen >= 0) {
                        dead_uncompletable_masks[n_dead_uncomp++] = rm.branches[chosen].mask;
                    } else if (!rm.branches.empty()) {
                        Bit128 inter = all_stations_mask;
                        for (const auto& bm : rm.branches) inter &= bm.mask;
                        if (!(unmarked & inter).empty()) dead_uncompletable_masks[n_dead_uncomp++] = inter;
                    }
                }
            } else {
                int cT = 0, fT = 0, efT = 0, pcT = 0, cd1T = 0;
                if (check_branch_feas(r, -1, rm.mask, T, M_cap_T, cT, fT, efT, pcT, cd1T)) {
                    int bval = rm.silver_bonus;
                    int cG = cT, pcG = pcT;
                    if (try_gold) {
                        int fG = 0, efG = 0, cd1G = 0;
                        if (H_gold == T || check_branch_feas(r, -1, rm.mask, H_gold, M_cap_gold, cG, fG, efG, pcG, cd1G)) {
                            bval = rm.gold_bonus;
                        }
                    }
                    int upg = (H_gold < T && bval > rm.silver_bonus) ? (bval - rm.silver_bonus) : 0;
                    alive[n_alive++] = {
                        r, bval, rm.silver_bonus, upg, rm.opp_turn,
                        cT, fT, efT, pcT, cd1T, w_rem[r], cG, pcG, rm.mask
                    };
                } else {
                    dead_uncompletable_masks[n_dead_uncomp++] = rm.mask;
                }
            }
        }

        if (n_alive == 0) {
            // Even with 0 alive routes, disjoint uncompletable routes each leave >= 1 empty station
            Bit128 packed;
            int disj = 0;
            for (int d = 0; d < n_dead_uncomp; ++d) {
                Bit128 rem = unmarked & dead_uncompletable_masks[d];
                if (!rem.empty() && (rem & packed).empty()) {
                    packed |= rem;
                    disj++;
                }
            }
            int best_tot = -INF_SCORE;
            for (int k = 0; k <= max_ktr; ++k) {
                int emp = std::max({0, E_now - M_cap_ktr[k], min_empty_M3, disj});
                int val = tr_gain[k] + get_empty_stations_penalty(emp);
                if (val > best_tot) best_tot = val;
            }
            return best_tot;
        }

        // Sort alive routes descending by best_bonus (then larger union_mask first to fail-fast)
        for (int i = 1; i < n_alive; ++i) {
            AliveRouteInfo key = alive[i];
            int key_pop = (unmarked & key.union_mask).popcount();
            int j = i - 1;
            while (j >= 0 && (key.best_bonus > alive[j].best_bonus ||
                  (key.best_bonus == alive[j].best_bonus && key_pop > (unmarked & alive[j].union_mask).popcount()))) {
                alive[j + 1] = alive[j];
                j--;
            }
            alive[j + 1] = key;
        }

        Bit128 alive_unmarked_masks[MAX_LINES];
        int suffix_best_bonus[MAX_LINES + 1] = {0};
        for (int i = 0; i < n_alive; ++i) {
            alive_unmarked_masks[i] = unmarked & alive[i].union_mask;
        }
        for (int i = n_alive - 1; i >= 0; --i) {
            suffix_best_bonus[i] = suffix_best_bonus[i + 1] + alive[i].best_bonus;
        }

        // Fast fractional fallback bound (used ONLY if micro_steps exceeds budget on 12-15 route maps)
        int w60_all[MAX_LINES];
        compute_union_w60(unmarked, alive_unmarked_masks, n_alive, w60_all);

        const int max_eff_M_cap = eff_M_cap_ktr[0];
        const int max_cards_T = W_usable + F_rem;
        const int max_ef_T = (int)full_iv.skip_extra_bridges + F_rem;

        // Fast O(R) fractional knapsack mode (for Beam Search & child ordering)
        if (!exact_subset_bnb) {
            FracItem f_u[MAX_LINES], f_c[MAX_LINES], f_ef[MAX_LINES], f_fr[MAX_LINES];
            int n_fr = 0, fr_indep = 0;
            int n_ef = 0, ef_indep = 0;
            for (int i = 0; i < n_alive; ++i) {
                f_u[i] = {alive[i].best_bonus, w60_all[i]};
                f_c[i] = {alive[i].best_bonus, alive[i].min_cards_T};
                if (alive[i].min_free_T > 0) f_fr[n_fr++] = {alive[i].best_bonus, alive[i].min_free_T};
                else fr_indep += alive[i].best_bonus;
                if (alive[i].min_extra_free_T > 0) f_ef[n_ef++] = {alive[i].best_bonus, alive[i].min_extra_free_T};
                else ef_indep += alive[i].best_bonus;
            }
            const int r_c = solve_fractional_knapsack(f_c, n_alive, max_cards_T);
            const int r_fr = fr_indep + solve_fractional_knapsack(f_fr, n_fr, F_rem);
            const int r_ef = ef_indep + solve_fractional_knapsack(f_ef, n_ef, max_ef_T);
            const int r_cap_non_u = std::min({r_c, r_fr, r_ef});

            int best_fast = -INF_SCORE;
            for (int k = 0; k <= max_ktr; ++k) {
                int r_u = solve_fractional_knapsack(f_u, n_alive, 60 * eff_M_cap_ktr[k]);
                int val = std::min(r_u, r_cap_non_u) + tr_plus_pen[k];
                if (val > best_fast) best_fast = val;
            }
            return best_fast;
        }

        auto cap_for_open_windows = [&](int sum_wrem, int k_tr) -> int {
            int wc = std::min(W_usable, sum_wrem);
            int wc_nt = std::min<int>(full_iv.non_trans_nf, std::min(wc, std::max(0, W_usable - k_tr)));
            return (int)full_iv.top_non_trans_sum[std::min(wc_nt, 35)] + (wc - wc_nt);
        };

        // Exact Gold upgrade evaluator for a feasible completed subset mask `chosen_mask`
        auto eval_max_gold_upgrade = [&](uint32_t chosen_mask) -> int {
            int g_idxs[MAX_LINES];
            int ng = 0;
            for (int i = 0; i < n_alive; ++i) {
                if ((chosen_mask & (1U << i)) && alive[i].gold_upgrade > 0) {
                    g_idxs[ng++] = i;
                }
            }
            if (ng == 0) return 0;
            // Sort Gold candidates ascending by opp_turn so prefix union checks every deadline!
            for (int i = 1; i < ng; ++i) {
                int key = g_idxs[i];
                int j = i - 1;
                while (j >= 0 && alive[key].opp_turn < alive[g_idxs[j]].opp_turn) {
                    g_idxs[j + 1] = g_idxs[j];
                    j--;
                }
                g_idxs[j + 1] = key;
            }
            int suf_upg[MAX_LINES + 1] = {0};
            for (int i = ng - 1; i >= 0; --i) {
                suf_upg[i] = suf_upg[i + 1] + alive[g_idxs[i]].gold_upgrade;
            }

            int best_upg = 0;
            auto dfs_gold = [&](auto& self, int idx, int cur_upg, Bit128 g_union,
                                int g_cards, int g_pcnt, int g_wrem) -> void {
                if (cur_upg > best_upg) best_upg = cur_upg;
                if (idx == ng || cur_upg + suf_upg[idx] <= best_upg) return;

                int ai = g_idxs[idx];
                const auto& ar = alive[ai];
                int H = ar.opp_turn;
                const IntervalStats& iv_H = get_interval(turn, H);
                int M_H = get_cached_M_cap(H);
                int W_H = std::min<int>(iv_H.non_free, total_open_windows);

                Bit128 nxt_u = g_union | alive_unmarked_masks[ai];
                int nc = g_cards + ar.min_cards_G;
                int npc = g_pcnt + ar.open_pcnt_G;
                int nw = g_wrem + ar.w_rem;
                int w_cap_H = (int)iv_H.top_non_free_sum[std::min({W_H, nw, 35})] + (int)iv_H.free_cnt;

                if (nxt_u.popcount() <= M_H && nc <= W_H + (int)iv_H.free_cnt && npc <= w_cap_H) {
                    self(self, idx + 1, cur_upg + ar.gold_upgrade, nxt_u, nc, npc, nw);
                }
                if (cur_upg + suf_upg[idx + 1] > best_upg) {
                    self(self, idx + 1, cur_upg, g_union, g_cards, g_pcnt, g_wrem);
                }
            };
            dfs_gold(dfs_gold, 0, 0, Bit128{}, 0, 0, 0);
            return best_upg;
        };

        int best_coupled_delta = -INF_SCORE;
        int micro_steps = 0;
        constexpr int MAX_MICRO_STEPS = 192;

        auto eval_subset_leaf = [&](uint32_t chosen_mask, const Bit128& u_mask, int u_pop,
                                    int base_silv_or_best, int max_possible_upg,
                                    int open_pcnt, int closed_d1, int open_wrem) {
            if (base_silv_or_best + max_possible_upg + best_tr_plus_pen_all <= best_coupled_delta) {
                return;
            }
            // Check no proven-dead route was inadvertently completed by u_mask, and count disjoint dropped routes
            Bit128 packed_disj;
            int disj_empty = 0;
            for (int d = 0; d < n_dead_uncomp; ++d) {
                Bit128 rem = unmarked & dead_uncompletable_masks[d].and_not(u_mask);
                if (rem.empty()) return; // Contradiction: dead route would have completed!
                if ((rem & packed_disj).empty()) {
                    packed_disj |= rem;
                    disj_empty++;
                }
            }
            for (int i = 0; i < n_alive; ++i) {
                if (!(chosen_mask & (1U << i))) {
                    const auto& rm = rmeta[alive[i].rid];
                    if (!rm.is_branching || state.branch_choices[alive[i].rid] >= 0) {
                        Bit128 rem = alive_unmarked_masks[i].and_not(u_mask);
                        if (rem.empty()) return; // Redundant with chosen_mask | (1 << i)
                        if ((rem & packed_disj).empty()) {
                            packed_disj |= rem;
                            disj_empty++;
                        }
                    }
                }
            }

            if (u_pop > E_now - disj_empty) return;

            // Find best valid (tr_gain + penalty) over k_tr in 0..max_ktr
            int best_tp = -INF_SCORE;
            for (int k = 0; k <= max_ktr; ++k) {
                if (u_pop > eff_M_cap_ktr[k]) continue;
                if (open_pcnt > cap_for_open_windows(open_wrem, k) + F_rem - closed_d1) continue;
                int emp = std::max({0, E_now - M_cap_ktr[k], min_empty_M3, disj_empty});
                int tp = tr_gain[k] + get_empty_stations_penalty(emp);
                if (tp > best_tp) best_tp = tp;
            }
            if (best_tp <= -INF_SCORE / 2) return;
            if (base_silv_or_best + max_possible_upg + best_tp <= best_coupled_delta) return;

            int actual_upg = (max_possible_upg > 0) ? eval_max_gold_upgrade(chosen_mask) : 0;
            int total_delta = base_silv_or_best + actual_upg + best_tp;
            if (total_delta > best_coupled_delta) best_coupled_delta = total_delta;
        };

        auto dfs_routes = [&](auto& self, int idx, uint32_t chosen_mask, Bit128 u_mask, int u_pop,
                              int base_score, int upg_pot, int sum_cards, int sum_free,
                              int sum_ef, int open_pcnt, int closed_d1, int open_wrem) -> void {
            if (base_score + upg_pot + suffix_best_bonus[idx] + best_tr_plus_pen_all <= best_coupled_delta) {
                return;
            }
            if (idx == n_alive) {
                eval_subset_leaf(chosen_mask, u_mask, u_pop, base_score, upg_pot, open_pcnt, closed_d1, open_wrem);
                return;
            }
            if (++micro_steps > MAX_MICRO_STEPS) {
                // Admissible O(R) fractional knapsack relaxation over remaining suffix [idx..n_alive)
                int rem_M = std::max(0, max_eff_M_cap - u_pop);
                int rem_C = std::max(0, max_cards_T - sum_cards);
                FracItem f_u[MAX_LINES], f_c[MAX_LINES];
                int nf = 0;
                for (int j = idx; j < n_alive; ++j) {
                    int add_pop = alive_unmarked_masks[j].and_not(u_mask).popcount();
                    if (add_pop > rem_M || alive[j].min_cards_T > rem_C) continue;
                    // Use w60_all[j] clipped to 60 * add_pop so shared stations in suffix are never over-weighted!
                    int wj = std::min(w60_all[j], 60 * add_pop);
                    f_u[nf] = {alive[j].best_bonus, wj};
                    f_c[nf] = {alive[j].best_bonus, alive[j].min_cards_T};
                    nf++;
                }
                int suf_ub = std::min(solve_fractional_knapsack(f_u, nf, 60 * rem_M),
                                      solve_fractional_knapsack(f_c, nf, rem_C));
                int relax_tot = base_score + upg_pot + suf_ub + best_tr_plus_pen_all;
                if (relax_tot > best_coupled_delta) best_coupled_delta = relax_tot;
                return;
            }

            const auto& ar = alive[idx];
            // Branch 1: Include route idx in completed subset C
            int n_cards = sum_cards + ar.min_cards_T;
            int n_free = sum_free + ar.min_free_T;
            int n_ef = sum_ef + ar.min_extra_free_T;
            if (n_cards <= max_cards_T && n_free <= F_rem && n_ef <= max_ef_T) {
                int n_opcnt = open_pcnt + ar.open_pcnt_T;
                int n_cd1 = closed_d1 + ar.closed_deg1_T;
                int n_owrem = open_wrem + ar.w_rem;
                if (n_opcnt <= cap_for_open_windows(n_owrem, 0) + F_rem - n_cd1) {
                    Bit128 n_umask = u_mask | alive_unmarked_masks[idx];
                    int n_upop = n_umask.popcount();
                    if (n_upop <= max_eff_M_cap) {
                        int b_add = (ar.gold_upgrade > 0) ? ar.silver_bonus : ar.best_bonus;
                        self(self, idx + 1, chosen_mask | (1U << idx), n_umask, n_upop,
                             base_score + b_add, upg_pot + ar.gold_upgrade,
                             n_cards, n_free, n_ef, n_opcnt, n_cd1, n_owrem);
                    }
                }
            }

            // Branch 2: Exclude route idx from completed subset C
            self(self, idx + 1, chosen_mask, u_mask, u_pop, base_score, upg_pot,
                 sum_cards, sum_free, sum_ef, open_pcnt, closed_d1, open_wrem);
        };

        // Always seed best_coupled_delta with C = empty set so best_coupled_delta is well-defined
        eval_subset_leaf(0U, Bit128{}, 0, 0, 0, 0, 0, 0);
        dfs_routes(dfs_routes, 0, 0U, Bit128{}, 0, 0, 0, 0, 0, 0, 0, 0, 0);

        return best_coupled_delta;
    }

    void record_best_solution(const FastState& leaf_state, const FastMove* move_stack, int depth) {
        int empty_st = map.total_stations - (int)leaf_state.marked_count;
        int pen = get_empty_stations_penalty(empty_st);
        int total = (int)leaf_state.route_score + (int)leaf_state.transfer_score + pen;
        if (total > best_score) {
            best_score = total;
            best_solution_breakdown.route_score = leaf_state.route_score;
            best_solution_breakdown.transfer_score = leaf_state.transfer_score;
            best_solution_breakdown.empty_stations = empty_st;
            best_solution_breakdown.penalty = pen;

            best_playbook.clear();
            best_playbook.reserve(depth);
            FastState cur = make_initial_fast_state();
            for (int t = 0; t < depth; ++t) {
                best_playbook.push_back(materialize_move(cur, t, move_stack[t]));
                cur = apply_fast_move(cur, t, move_stack[t]);
            }
        }
    }

    // Ultra-fast O(R) child delta ceiling + O(1) TT pre-probe (~40ns) for move ordering & pre-pruning
    int compute_quick_child_delta_ub(const FastState& nxt, int next_turn) const noexcept {
        if (next_turn >= num_turns) {
            return get_empty_stations_penalty(map.total_stations - (int)nxt.marked_count);
        }

        // O(1) TT pre-probe: if child was already evaluated, reuse its tighter learned bound immediately!
        int tt_ub = INF_SCORE;
        if (!tt_table.empty()) {
            const uint64_t h = nxt.hash ^ zob_turn[next_turn & 127];
            const size_t base = (size_t)(h & TT_MASK) * 2;
            if (tt_table[base].gen == tt_gen && tt_table[base].hash == h && tt_table[base].turn == (uint8_t)next_turn &&
                tt_table[base].completed_mask == nxt.completed_mask && tt_table[base].marked == nxt.marked) {
                uint64_t wl, wh, bp;
                pack_state_key(nxt, num_routes, wl, wh, bp);
                if (tt_table[base].win_lo == wl && tt_table[base].win_hi == wh && tt_table[base].branches == bp) {
                    return tt_table[base].delta_ub;
                }
            } else if (tt_table[base + 1].gen == tt_gen && tt_table[base + 1].hash == h && tt_table[base + 1].turn == (uint8_t)next_turn &&
                       tt_table[base + 1].completed_mask == nxt.completed_mask && tt_table[base + 1].marked == nxt.marked) {
                uint64_t wl, wh, bp;
                pack_state_key(nxt, num_routes, wl, wh, bp);
                if (tt_table[base + 1].win_lo == wl && tt_table[base + 1].win_hi == wh && tt_table[base + 1].branches == bp) {
                    return tt_table[base + 1].delta_ub;
                }
            }
        }

        const IntervalStats& iv = get_interval(next_turn, num_turns);
        const Bit128 unmarked = all_stations_mask.and_not(nxt.marked);
        Bit128 open1;
        int open_wins = 0;
        for (int r = 0; r < num_routes; ++r) {
            int w = rmeta[r].max_windows - (int)nxt.windows_used[r];
            if (w > 0) {
                open_wins += w;
                open1 |= (rmeta[r].is_branching && nxt.branch_choices[r] >= 0)
                    ? rmeta[r].branches[nxt.branch_choices[r]].mask
                    : rmeta[r].mask;
            }
        }

        const int w_use = std::min<int>(iv.non_free, open_wins);
        const int m_cap = (int)iv.top_non_free_sum[std::min(w_use, 35)] + (int)iv.free_cnt;
        const int dead_u = unmarked.and_not(open1).popcount();
        const int e_now = map.total_stations - (int)nxt.marked_count;
        const int min_emp = std::max({0, e_now - m_cap, dead_u - (int)iv.free_cnt});

        int r_ub = 0;
        const int t1 = next_turn + 1;
        for (int r = 0; r < num_routes; ++r) {
            if (nxt.completed_mask & (1U << r)) continue;
            const auto& rm = rmeta[r];
            bool is_gold = (t1 <= rm.opp_turn);
            if (rm.is_branching) {
                int chosen = nxt.branch_choices[r];
                int best_b = 0;
                for (int b = 0; b < (int)rm.branches.size(); ++b) {
                    if (chosen >= 0 && b != chosen) continue;
                    if (nxt.windows_used[r] >= rm.max_windows) {
                        if ((unmarked & rm.branches[b].mask.and_not(open1)).popcount() > (int)iv.free_cnt) continue;
                    }
                    int bv = is_gold ? rm.branches[b].gold : rm.branches[b].silver;
                    if (bv > best_b) best_b = bv;
                }
                r_ub += best_b;
            } else {
                if (nxt.windows_used[r] >= rm.max_windows) {
                    if ((unmarked & rm.mask.and_not(open1)).popcount() > (int)iv.free_cnt) continue;
                }
                r_ub += is_gold ? rm.gold_bonus : rm.silver_bonus;
            }
        }

        int tr_ub = 0;
        int k_tr = std::min(remaining_transfers[next_turn], w_use);
        if (k_tr > 0) {
            for (int sid : multi_hubs_sorted) {
                if (unmarked.test(sid) && open1.test(sid)) {
                    tr_ub += map.station_transfer_pts[sid];
                    if (--k_tr == 0) break;
                }
            }
            if (k_tr > 0) tr_ub += 2 * k_tr;
        }

        return std::min(tt_ub, r_ub + tr_ub + get_empty_stations_penalty(min_emp));
    }

    int dfbnb_node(const FastState& state, int turn, int upper_delta_hint) {
        if (active_slice_limit > 0 && states_evaluated >= active_slice_limit) {
            slice_aborted = true;
            return (int)state.route_score + (int)state.transfer_score + upper_delta_hint;
        }
        states_evaluated++;

        const int acc = (int)state.route_score + (int)state.transfer_score;
        if (turn == num_turns) {
            record_best_solution(state, move_stack_pool.data(), turn);
            int pen = get_empty_stations_penalty(map.total_stations - (int)state.marked_count);
            return acc + pen;
        }

        if (acc + upper_delta_hint <= best_score) {
            return acc + upper_delta_hint;
        }

        const uint64_t h = state.hash ^ zob_turn[turn & 127];
        const size_t base = (size_t)(h & TT_MASK) * 2;
        uint64_t win_lo = 0, win_hi = 0, br_packed = 0;
        pack_state_key(state, num_routes, win_lo, win_hi, br_packed);

        int tight_delta_ub = upper_delta_hint;
        int match_way = -1;
        for (int way = 0; way < 2; ++way) {
            const TTEntry& e = tt_table[base + way];
            if (e.gen == tt_gen && e.hash == h && e.turn == (uint8_t)turn &&
                e.completed_mask == state.completed_mask &&
                e.win_lo == win_lo && e.win_hi == win_hi &&
                e.branches == br_packed && e.marked == state.marked) {
                match_way = way;
                if (e.delta_ub < tight_delta_ub) tight_delta_ub = e.delta_ub;
                if (acc + tight_delta_ub <= best_score) {
                    return acc + tight_delta_ub;
                }
                break;
            }
        }

        auto store_tt = [&](int delta_val) {
            int write_way = match_way;
            if (write_way < 0) {
                if (tt_table[base].gen != tt_gen) write_way = 0;
                else if (tt_table[base + 1].gen != tt_gen) write_way = 1;
                else write_way = (tt_table[base].turn <= tt_table[base + 1].turn) ? 1 : 0;
            }
            TTEntry& dst = tt_table[base + write_way];
            dst.hash = h;
            dst.marked = state.marked;
            dst.win_lo = win_lo;
            dst.win_hi = win_hi;
            dst.branches = br_packed;
            dst.completed_mask = state.completed_mask;
            dst.delta_ub = (int16_t)std::clamp(delta_val, -INF_SCORE, INF_SCORE);
            dst.turn = (uint8_t)turn;
            dst.gen = tt_gen;
        };

        // Compute razor-sharp coupled bound ONCE for this non-TT-pruned node (turn > 1; turn == 1 precomputed at root)
        if (turn > 1) {
            int exact_d_ub = compute_fast_delta_ub(state, turn);
            if (exact_d_ub < tight_delta_ub) tight_delta_ub = exact_d_ub;
            if (acc + tight_delta_ub <= best_score) {
                store_tt(tight_delta_ub);
                return acc + tight_delta_ub;
            }
        }

        FastMove* raw_moves = &raw_moves_pool[(size_t)turn * MAX_MOVES_BUF];
        ChildCandidate* children = &children_pool[(size_t)turn * MAX_MOVES_BUF];

        int nmoves = generate_fast_moves(state, turn, raw_moves, /*canonical_prune=*/true);
        if (nmoves == 0) {
            store_tt(-INF_SCORE);
            return -INF_SCORE;
        }

        int nsurv = 0;
        int max_pruned_total_ub = -INF_SCORE;
        const IntervalStats& next_iv = get_interval(turn + 1, num_turns);
        const int next_tr_ceil = remaining_transfers[turn + 1] * top_hub_pts;

        for (int i = 0; i < nmoves; ++i) {
            FastState nxt = apply_fast_move(state, turn, raw_moves[i]);
            int nxt_acc = (int)nxt.route_score + (int)nxt.transfer_score;

            if (turn + 1 == num_turns) {
                int c_delta_ub = get_empty_stations_penalty(map.total_stations - (int)nxt.marked_count);
                int c_tot_ub = nxt_acc + c_delta_ub;
                if (c_tot_ub <= best_score) {
                    if (c_tot_ub > max_pruned_total_ub) max_pruned_total_ub = c_tot_ub;
                    continue;
                }
                int gain = nxt_acc - acc;
                int ord = c_tot_ub * 16 + gain * 8 + (int)(nxt.marked_count - state.marked_count);
                children[nsurv++] = {raw_moves[i], nxt, c_delta_ub, c_tot_ub, ord};
                continue;
            }

            // 1. O(1) ceiling check
            int rem_route_ceil = std::max(0, max_route_gold_sum - (int)nxt.route_score);
            int min_emp_q = std::max(0, (map.total_stations - (int)nxt.marked_count) - (int)next_iv.max_total_marks);
            int ceil_tot = nxt_acc + rem_route_ceil + next_tr_ceil + get_empty_stations_penalty(min_emp_q);
            if (ceil_tot <= best_score) {
                if (ceil_tot > max_pruned_total_ub) max_pruned_total_ub = ceil_tot;
                continue;
            }

            // 2. O(1) TT pre-probe on child (reuses exact learned bound if already visited!)
            int c_delta_ub = INF_SCORE;
            {
                const uint64_t ch = nxt.hash ^ zob_turn[(turn + 1) & 127];
                const size_t cbase = (size_t)(ch & TT_MASK) * 2;
                for (int w = 0; w < 2; ++w) {
                    const TTEntry& ce = tt_table[cbase + w];
                    if (ce.gen == tt_gen && ce.hash == ch && ce.turn == (uint8_t)(turn + 1) &&
                        ce.completed_mask == nxt.completed_mask && ce.marked == nxt.marked) {
                        uint64_t wl, wh, bp;
                        pack_state_key(nxt, num_routes, wl, wh, bp);
                        if (ce.win_lo == wl && ce.win_hi == wh && ce.branches == bp) {
                            c_delta_ub = ce.delta_ub;
                            break;
                        }
                    }
                }
            }

            // 3. Fast O(R) interval-stabbing + matroid-transfer child UB (no 0-1 subset recursion)
            if (c_delta_ub == INF_SCORE) {
                c_delta_ub = compute_fast_delta_ub(nxt, turn + 1, /*exact_subset_bnb=*/false);
            }
            int c_tot_ub = nxt_acc + c_delta_ub;

            if (c_tot_ub <= best_score) {
                if (c_tot_ub > max_pruned_total_ub) max_pruned_total_ub = c_tot_ub;
                continue;
            }

            int gain = nxt_acc - acc;
            int ord = c_tot_ub * 16 + gain * 8 + (int)(nxt.marked_count - state.marked_count);
            children[nsurv++] = {raw_moves[i], nxt, c_delta_ub, c_tot_ub, ord};
        }

        if (nsurv > 1) {
            std::sort(children, children + nsurv, [](const ChildCandidate& a, const ChildCandidate& b) {
                return a.order_score > b.order_score;
            });
        }

        int best_subtree_total_ub = max_pruned_total_ub;
        for (int i = 0; i < nsurv; ++i) {
            if (children[i].child_total_ub <= best_score) {
                if (children[i].child_total_ub > best_subtree_total_ub) {
                    best_subtree_total_ub = children[i].child_total_ub;
                }
                continue;
            }

            if (active_slice_limit > 0 && states_evaluated >= active_slice_limit) {
                slice_aborted = true;
                for (int j = i; j < nsurv; ++j) {
                    if (children[j].child_total_ub > best_subtree_total_ub) {
                        best_subtree_total_ub = children[j].child_total_ub;
                    }
                }
                break;
            }

            move_stack_pool[turn] = children[i].move;
            int sub_ub = dfbnb_node(children[i].next_state, turn + 1, children[i].child_delta_ub);
            if (sub_ub > best_subtree_total_ub) best_subtree_total_ub = sub_ub;

            if (slice_aborted) {
                for (int j = i + 1; j < nsurv; ++j) {
                    if (children[j].child_total_ub > best_subtree_total_ub) {
                        best_subtree_total_ub = children[j].child_total_ub;
                    }
                }
                break;
            }
        }

        int learned_delta_ub = (best_subtree_total_ub <= -INF_SCORE / 2)
            ? -INF_SCORE
            : std::min(tight_delta_ub, best_subtree_total_ub - acc);

        if (!slice_aborted) {
            store_tt(learned_delta_ub);
        }

        return acc + learned_delta_ub;
    }

    int run_root_search(const FastState& root, int worker_id = 0, int num_workers = 1, bool count_root_node = true) {
        if (count_root_node) states_evaluated++;
        FastMove* raw_moves = &raw_moves_pool[0];
        int nmoves = generate_fast_moves(root, 0, raw_moves, /*canonical_prune=*/true);
        if (nmoves == 0) return best_score;

        struct RootBranch {
            FastMove move;
            FastState state;
            int delta_ub;
            int total_ub;
            int order_score;
            bool done;
        };
        std::vector<RootBranch> branches;
        branches.reserve(nmoves);

        for (int i = 0; i < nmoves; ++i) {
            FastState nxt = apply_fast_move(root, 0, raw_moves[i]);
            int nxt_acc = (int)nxt.route_score + (int)nxt.transfer_score;
            int d_ub = (num_turns == 1)
                ? get_empty_stations_penalty(map.total_stations - (int)nxt.marked_count)
                : compute_fast_delta_ub(nxt, 1);
            int t_ub = nxt_acc + d_ub;
            if (t_ub <= best_score) continue;
            int ord = t_ub * 16 + nxt_acc * 8 + (int)nxt.marked_count;
            branches.push_back({raw_moves[i], nxt, d_ub, t_ub, ord, false});
        }

        if (branches.empty()) return best_score;

        std::stable_sort(branches.begin(), branches.end(), [](const RootBranch& a, const RootBranch& b) {
            return a.order_score > b.order_score;
        });

        if (num_workers > 1) {
            std::vector<RootBranch> shard;
            shard.reserve((branches.size() + (size_t)num_workers - 1) / (size_t)num_workers);
            for (size_t idx = 0; idx < branches.size(); ++idx) {
                if ((int)(idx % (size_t)num_workers) == worker_id) {
                    shard.push_back(branches[idx]);
                }
            }
            branches.swap(shard);
            if (branches.empty()) return best_score;
        }

        uint64_t slice_size = (max_states_budget > 0 && max_states_budget < 8192)
            ? std::max<uint64_t>(64, max_states_budget / std::max<size_t>(1, branches.size()))
            : 4096;

        while (true) {
            bool any_open = false;
            for (auto& br : branches) {
                if (br.done) continue;
                if (br.total_ub <= best_score) {
                    br.done = true;
                    continue;
                }
                if (max_states_budget > 0 && states_evaluated >= max_states_budget) {
                    any_open = true;
                    break;
                }

                uint64_t target_limit = states_evaluated + slice_size;
                if (max_states_budget > 0 && target_limit > max_states_budget) {
                    target_limit = max_states_budget;
                }
                active_slice_limit = (max_states_budget == 0 && slice_size >= (1ULL << 40)) ? 0 : target_limit;
                slice_aborted = false;

                move_stack_pool[0] = br.move;
                int sub_ub = dfbnb_node(br.state, 1, br.delta_ub);
                if (sub_ub < br.total_ub) {
                    br.total_ub = sub_ub;
                    br.delta_ub = sub_ub - ((int)br.state.route_score + (int)br.state.transfer_score);
                }

                if (!slice_aborted || br.total_ub <= best_score) {
                    br.done = true;
                } else {
                    any_open = true;
                }
            }

            if (!any_open) break;
            if (max_states_budget > 0 && states_evaluated >= max_states_budget) break;

            std::sort(branches.begin(), branches.end(), [](const RootBranch& a, const RootBranch& b) {
                if (a.done != b.done) return !a.done;
                return a.total_ub > b.total_ub;
            });

            slice_size = (slice_size >= (1ULL << 40)) ? slice_size : (slice_size * 4);
        }

        int final_ub = best_score;
        for (const auto& br : branches) {
            if (!br.done && br.total_ub > final_ub) {
                final_ub = br.total_ub;
            }
        }
        return final_ub;
    }

    void run_beam_search(int beam_width) {
        struct BeamEntry {
            FastState state;
            int parent_idx;
            FastMove move;
            int pot_score;
            int real_score;
        };

        const int T = num_turns;
        std::vector<std::vector<FastMove>> layers_moves(T);
        std::vector<std::vector<int>> layers_parent(T);

        std::vector<FastState> cur_states;
        cur_states.push_back(make_initial_fast_state());

        const size_t dedup_cap = (size_t)std::bit_ceil((uint64_t)std::max(1024, beam_width * 8));
        const size_t dedup_mask = dedup_cap - 1;
        struct DedupSlot {
            uint64_t hash = 0;
            int idx = -1;
            int gen = 0;
        };
        std::vector<DedupSlot> dedup(dedup_cap);
        int dedup_gen = 1;

        std::vector<BeamEntry> next_candidates;
        next_candidates.reserve((size_t)beam_width * 12);

        FastMove* raw_moves = &raw_moves_pool[0];
        const size_t prefilter_cap = (size_t)beam_width * 2 + 256;

        for (int t = 0; t < T; ++t) {
            next_candidates.clear();
            dedup_gen++;

            // Step A: Expand and Zobrist-deduplicate
            for (int p_idx = 0; p_idx < (int)cur_states.size(); ++p_idx) {
                const FastState& st = cur_states[p_idx];
                int nm = generate_fast_moves(st, t, raw_moves, /*canonical_prune=*/true);
                for (int i = 0; i < nm; ++i) {
                    FastState nxt = apply_fast_move(st, t, raw_moves[i]);
                    int acc = (int)nxt.route_score + (int)nxt.transfer_score;

                    size_t slot = (size_t)(nxt.hash & dedup_mask);
                    bool merged = false;
                    for (size_t probe = 0; probe < 8; ++probe) {
                        DedupSlot& ds = dedup[(slot + probe) & dedup_mask];
                        if (ds.gen != dedup_gen) {
                            ds.gen = dedup_gen;
                            ds.hash = nxt.hash;
                            ds.idx = (int)next_candidates.size();
                            break;
                        }
                        if (ds.hash == nxt.hash) {
                            BeamEntry& existing = next_candidates[ds.idx];
                            if (existing.state.marked == nxt.marked &&
                                existing.state.completed_mask == nxt.completed_mask &&
                                std::memcmp(existing.state.windows_used, nxt.windows_used, num_routes) == 0 &&
                                std::memcmp(existing.state.branch_choices, nxt.branch_choices, num_routes) == 0) {
                                int ex_acc = (int)existing.state.route_score + (int)existing.state.transfer_score;
                                if (acc > ex_acc) {
                                    existing.state = nxt;
                                    existing.parent_idx = p_idx;
                                    existing.move = raw_moves[i];
                                }
                                merged = true;
                                break;
                            }
                        }
                    }

                    if (!merged) {
                        next_candidates.push_back({nxt, p_idx, raw_moves[i], 0, 0});
                    }
                }
            }

            if (next_candidates.empty()) return;

            // Step B: Fast matroid-transfer + interval-stabbing UB on ALL unique candidates + dual-criterion beam
            size_t write_idx = 0;
            for (size_t i = 0; i < next_candidates.size(); ++i) {
                const FastState& nxt = next_candidates[i].state;
                int acc = (int)nxt.route_score + (int)nxt.transfer_score;
                int cur_pen = get_empty_stations_penalty(map.total_stations - (int)nxt.marked_count);
                int d_ub = (t + 1 == T)
                    ? cur_pen
                    : compute_fast_delta_ub(nxt, t + 1, /*exact_subset_bnb=*/false);
                int tot_ub = acc + d_ub;
                if (tot_ub <= best_score) continue;

                // Criterion 1 (60% of beam): Balanced UB + Realized Progress (excels across all maps)
                next_candidates[i].real_score = tot_ub * 10 + (acc + cur_pen) * 6 + acc * 4 + (int)nxt.marked_count;
                // Criterion 2 (40% of beam): Pure Potential (protects patient multi-turn transfer/route setups)
                next_candidates[i].pot_score = tot_ub * 32 + (int)nxt.marked_count * 3 + acc * 2;

                if (write_idx != i) next_candidates[write_idx] = next_candidates[i];
                write_idx++;
            }
            next_candidates.resize(write_idx);
            if (next_candidates.empty()) return;

            if ((int)next_candidates.size() > beam_width) {
                const int real_quota = (beam_width * 6) / 10;
                std::partial_sort(
                    next_candidates.begin(),
                    next_candidates.begin() + real_quota,
                    next_candidates.end(),
                    [](const BeamEntry& a, const BeamEntry& b) {
                        if (a.real_score != b.real_score) return a.real_score > b.real_score;
                        if (a.pot_score != b.pot_score) return a.pot_score > b.pot_score;
                        return (a.state.hash & 0xFFFFULL) > (b.state.hash & 0xFFFFULL);
                    }
                );
                if (beam_width > real_quota && (int)next_candidates.size() > real_quota) {
                    std::partial_sort(
                        next_candidates.begin() + real_quota,
                        next_candidates.begin() + beam_width,
                        next_candidates.end(),
                        [](const BeamEntry& a, const BeamEntry& b) {
                            if (a.pot_score != b.pot_score) return a.pot_score > b.pot_score;
                            if (a.real_score != b.real_score) return a.real_score > b.real_score;
                            return (a.state.hash & 0xFFFFULL) > (b.state.hash & 0xFFFFULL);
                        }
                    );
                }
                next_candidates.resize(beam_width);
            }

            layers_moves[t].resize(next_candidates.size());
            layers_parent[t].resize(next_candidates.size());
            cur_states.resize(next_candidates.size());
            for (size_t i = 0; i < next_candidates.size(); ++i) {
                cur_states[i] = next_candidates[i].state;
                layers_moves[t][i] = next_candidates[i].move;
                layers_parent[t][i] = next_candidates[i].parent_idx;
            }
        }

        int best_idx = -1;
        int best_leaf_total = best_score;
        for (int i = 0; i < (int)cur_states.size(); ++i) {
            int emp = map.total_stations - (int)cur_states[i].marked_count;
            int tot = (int)cur_states[i].route_score + (int)cur_states[i].transfer_score + get_empty_stations_penalty(emp);
            if (tot > best_leaf_total) {
                best_leaf_total = tot;
                best_idx = i;
            }
        }

        if (best_idx >= 0) {
            std::vector<FastMove> seq(T);
            int cur_i = best_idx;
            for (int t = T - 1; t >= 0; --t) {
                seq[t] = layers_moves[t][cur_i];
                cur_i = layers_parent[t][cur_i];
            }
            record_best_solution(cur_states[best_idx], seq.data(), T);
        }
    }
};
