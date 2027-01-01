#include "types.hpp"
#include "parser.hpp"
#include "solver.hpp"

#include <cstring>
#include <memory>
#include <string>
#include <vector>

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define MX_EXPORT EMSCRIPTEN_KEEPALIVE
#else
#define MX_EXPORT
#endif

namespace {

struct SolverSlot {
    Scenario scenario;
    std::unique_ptr<MetroXSolver> solver;
};

std::vector<std::unique_ptr<SolverSlot>> g_slots;
std::string g_result_buf;
std::string g_error_buf;

void append_json_escaped(std::string& out, const std::string& s) {
    out.push_back('"');
    for (unsigned char c : s) {
        switch (c) {
            case '"':  out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    static constexpr char HEX[] = "0123456789abcdef";
                    out += "\\u00";
                    out.push_back(HEX[(c >> 4) & 0xF]);
                    out.push_back(HEX[c & 0xF]);
                } else {
                    out.push_back((char)c);
                }
                break;
        }
    }
    out.push_back('"');
}

void format_solution_json(const Scenario& sc, const Solution& sol, int extra_open_branches, bool include_has_playbook) {
    g_result_buf.clear();
    g_result_buf.reserve(4096);
    g_result_buf += "{";
    g_result_buf += "\"total_score\":" + std::to_string(sol.total_score) + ",";
    g_result_buf += "\"upper_bound\":" + std::to_string(sol.upper_bound) + ",";
    g_result_buf += "\"proven_optimal\":" + std::string(sol.proven_optimal ? "true" : "false") + ",";
    g_result_buf += "\"route_score\":" + std::to_string(sol.route_score) + ",";
    g_result_buf += "\"transfer_score\":" + std::to_string(sol.transfer_score) + ",";
    g_result_buf += "\"empty_stations\":" + std::to_string(sol.empty_stations) + ",";
    g_result_buf += "\"penalty\":" + std::to_string(sol.penalty) + ",";
    g_result_buf += "\"states_evaluated\":" + std::to_string(sol.states_evaluated) + ",";

    uint64_t micros = (sol.search_time_ms > 0.0) ? (uint64_t)(sol.search_time_ms * 1000.0 + 0.5) : 0ULL;
    uint64_t ms_whole = micros / 1000ULL;
    uint64_t ms_frac = micros % 1000ULL;
    std::string frac_str = std::to_string(ms_frac);
    while (frac_str.size() < 3) frac_str.insert(frac_str.begin(), '0');
    g_result_buf += "\"search_time_ms\":" + std::to_string(ms_whole) + "." + frac_str + ",";

    if (extra_open_branches >= 0) {
        g_result_buf += "\"open_root_branches\":" + std::to_string(extra_open_branches) + ",";
    }
    if (include_has_playbook) {
        g_result_buf += "\"has_playbook\":" + std::string(!sol.playbook.empty() ? "true" : "false") + ",";
    }

    g_result_buf += "\"playbook\":[";
    for (size_t t = 0; t < sol.playbook.size(); ++t) {
        if (t > 0) g_result_buf.push_back(',');
        const Move& move = sol.playbook[t];
        const Card& card = sc.turns[t];
        g_result_buf += "{";
        g_result_buf += "\"turn\":" + std::to_string(t + 1) + ",";
        g_result_buf += "\"card\":";
        append_json_escaped(g_result_buf, card.to_string());
        g_result_buf += ",\"route\":";
        append_json_escaped(g_result_buf, (move.route_idx >= 0 && move.route_idx < (int)sc.map.routes.size())
            ? sc.map.routes[move.route_idx].name : std::string(""));
        g_result_buf += ",\"is_transfer\":" + std::string(move.is_transfer ? "true" : "false") + ",";
        g_result_buf += "\"transfer_station\":";
        append_json_escaped(g_result_buf, (move.transfer_station >= 0 && move.transfer_station < (int)sc.map.station_names.size())
            ? sc.map.station_names[move.transfer_station] : std::string(""));
        g_result_buf += ",\"transfer_points\":" + std::to_string(move.transfer_points) + ",";

        g_result_buf += "\"marked_stations\":[";
        for (size_t i = 0; i < move.marked_stations.size(); ++i) {
            if (i > 0) g_result_buf.push_back(',');
            int sid = move.marked_stations[i];
            append_json_escaped(g_result_buf, (sid >= 0 && sid < (int)sc.map.station_names.size())
                ? sc.map.station_names[sid] : std::string(""));
        }
        g_result_buf += "],\"completed_routes\":[";
        for (size_t i = 0; i < move.completed_routes.size(); ++i) {
            if (i > 0) g_result_buf.push_back(',');
            int rid = move.completed_routes[i];
            g_result_buf += "{\"route\":";
            append_json_escaped(g_result_buf, (rid >= 0 && rid < (int)sc.map.routes.size())
                ? sc.map.routes[rid].name : std::string(""));
            g_result_buf += ",\"bonus\":" + std::to_string(move.completion_bonuses[i]);
            g_result_buf += ",\"is_gold\":" + std::string(move.is_gold_bonus[i] ? "true" : "false") + "}";
        }
        g_result_buf += "]}";
    }
    g_result_buf += "]}";
}

BoardState decode_board_state(
    uint32_t m0, uint32_t m1, uint32_t m2, uint32_t m3,
    uint32_t completed_mask, int route_score, int transfer_score,
    const uint8_t* windows_used, int num_windows,
    const int8_t* branch_choices, int num_branches
) {
    BoardState st;
    const uint32_t limbs[4] = {m0, m1, m2, m3};
    for (int limb = 0; limb < 4; ++limb) {
        uint32_t v = limbs[limb];
        while (v != 0) {
            int bit = std::countr_zero(v);
            st.stations_marked.set(limb * 32 + bit);
            v &= (v - 1);
        }
    }
    st.completed_routes_mask = completed_mask;
    st.route_score = (int16_t)route_score;
    st.transfer_score = (int16_t)transfer_score;
    if (windows_used && num_windows > 0) {
        int lim = std::min(num_windows, MAX_LINES);
        for (int i = 0; i < lim; ++i) st.windows_used[i] = windows_used[i];
    }
    if (branch_choices && num_branches > 0) {
        int lim = std::min(num_branches, MAX_LINES);
        for (int i = 0; i < lim; ++i) st.branch_choices[i] = branch_choices[i];
    }
    return st;
}

SolverSlot* get_slot(int handle) {
    int idx = handle - 1;
    if (idx < 0 || idx >= (int)g_slots.size() || !g_slots[idx]) {
        g_error_buf = "Invalid MetroXSolver WASM handle.";
        return nullptr;
    }
    return g_slots[idx].get();
}

bool check_deck_valid(const Scenario& sc) {
    if (!sc.settings.validate_deck) return true;
    DeckValidationResult validation = validate_turn_sequence(sc.turns);
    if (!validation.valid) {
        g_error_buf = validation.summary();
        return false;
    }
    return true;
}

} // namespace

extern "C" {

MX_EXPORT const char* mx_last_error() {
    return g_error_buf.c_str();
}

MX_EXPORT int mx_create_solver(
    const char* scenario_text,
    int allow_short_override,
    double max_states_override,
    int validate_deck_override
) {
    g_error_buf.clear();
    auto slot = std::make_unique<SolverSlot>();
    slot->scenario = parse_scenario_string(scenario_text ? scenario_text : "");
    if (allow_short_override >= 0) {
        slot->scenario.settings.allow_short_use = (allow_short_override != 0);
    }
    if (max_states_override >= 0.0) {
        slot->scenario.settings.max_states = (uint64_t)max_states_override;
    }
    if (validate_deck_override >= 0) {
        slot->scenario.settings.validate_deck = (validate_deck_override != 0);
    }
    slot->solver = std::make_unique<MetroXSolver>(slot->scenario);

    for (size_t i = 0; i < g_slots.size(); ++i) {
        if (!g_slots[i]) {
            g_slots[i] = std::move(slot);
            return (int)i + 1;
        }
    }
    g_slots.push_back(std::move(slot));
    return (int)g_slots.size();
}

MX_EXPORT void mx_destroy_solver(int handle) {
    int idx = handle - 1;
    if (idx >= 0 && idx < (int)g_slots.size()) {
        g_slots[idx].reset();
    }
}

MX_EXPORT void mx_set_max_states(int handle, double budget) {
    SolverSlot* slot = get_slot(handle);
    if (slot) slot->solver->set_max_states(budget <= 0.0 ? 0ULL : (uint64_t)budget);
}

MX_EXPORT double mx_get_max_states(int handle) {
    SolverSlot* slot = get_slot(handle);
    return slot ? (double)slot->solver->get_max_states() : 0.0;
}

MX_EXPORT const char* mx_solve(int handle) {
    SolverSlot* slot = get_slot(handle);
    if (!slot) return nullptr;
    g_error_buf.clear();
    if (!check_deck_valid(slot->scenario)) return nullptr;
    Solution sol = slot->solver->solve(false);
    format_solution_json(slot->scenario, sol, -1, false);
    return g_result_buf.c_str();
}

MX_EXPORT const char* mx_solve_warm_start(int handle) {
    SolverSlot* slot = get_slot(handle);
    if (!slot) return nullptr;
    g_error_buf.clear();
    if (!check_deck_valid(slot->scenario)) return nullptr;
    int open_branches = 0;
    Solution sol = slot->solver->solve_warm_start(open_branches);
    format_solution_json(slot->scenario, sol, open_branches, true);
    return g_result_buf.c_str();
}

MX_EXPORT const char* mx_solve_root_shard(int handle, int worker_id, int num_workers, int initial_lb) {
    SolverSlot* slot = get_slot(handle);
    if (!slot) return nullptr;
    g_error_buf.clear();
    if (!check_deck_valid(slot->scenario)) return nullptr;
    Solution sol = slot->solver->solve_root_shard(worker_id, num_workers, initial_lb);
    format_solution_json(slot->scenario, sol, -1, true);
    return g_result_buf.c_str();
}

MX_EXPORT int mx_compute_upper_bound(
    int handle,
    uint32_t m0, uint32_t m1, uint32_t m2, uint32_t m3,
    uint32_t completed_mask, int route_score, int transfer_score,
    const uint8_t* windows_used, int num_windows,
    const int8_t* branch_choices, int num_branches,
    int turn
) {
    SolverSlot* slot = get_slot(handle);
    if (!slot) return -99999;
    BoardState st = decode_board_state(
        m0, m1, m2, m3, completed_mask, route_score, transfer_score,
        windows_used, num_windows, branch_choices, num_branches
    );
    return slot->solver->compute_upper_bound(st, turn);
}

MX_EXPORT const char* mx_generate_moves(
    int handle,
    uint32_t m0, uint32_t m1, uint32_t m2, uint32_t m3,
    uint32_t completed_mask, int route_score, int transfer_score,
    const uint8_t* windows_used, int num_windows,
    const int8_t* branch_choices, int num_branches,
    int turn
) {
    SolverSlot* slot = get_slot(handle);
    if (!slot) return nullptr;
    g_error_buf.clear();
    BoardState st = decode_board_state(
        m0, m1, m2, m3, completed_mask, route_score, transfer_score,
        windows_used, num_windows, branch_choices, num_branches
    );
    std::vector<Move> moves = slot->solver->generate_moves(st, turn);
    g_result_buf.clear();
    g_result_buf.reserve(moves.size() * 128 + 16);
    g_result_buf.push_back('[');
    for (size_t i = 0; i < moves.size(); ++i) {
        if (i > 0) g_result_buf.push_back(',');
        const Move& mv = moves[i];
        g_result_buf += "{\"route_idx\":" + std::to_string(mv.route_idx) + ",\"marked_stations\":[";
        for (size_t j = 0; j < mv.marked_stations.size(); ++j) {
            if (j > 0) g_result_buf.push_back(',');
            g_result_buf += std::to_string(mv.marked_stations[j]);
        }
        g_result_buf += "],\"is_transfer\":" + std::string(mv.is_transfer ? "true" : "false");
        g_result_buf += ",\"transfer_station\":" + std::to_string(mv.transfer_station);
        g_result_buf += ",\"transfer_points\":" + std::to_string(mv.transfer_points);
        g_result_buf += ",\"branch_choice\":" + std::to_string(mv.branch_choice);
        g_result_buf += ",\"completed_routes\":[";
        for (size_t j = 0; j < mv.completed_routes.size(); ++j) {
            if (j > 0) g_result_buf.push_back(',');
            g_result_buf += std::to_string(mv.completed_routes[j]);
        }
        g_result_buf += "],\"completion_bonuses\":[";
        for (size_t j = 0; j < mv.completion_bonuses.size(); ++j) {
            if (j > 0) g_result_buf.push_back(',');
            g_result_buf += std::to_string(mv.completion_bonuses[j]);
        }
        g_result_buf += "],\"is_gold_bonus\":[";
        for (size_t j = 0; j < mv.is_gold_bonus.size(); ++j) {
            if (j > 0) g_result_buf.push_back(',');
            g_result_buf += (mv.is_gold_bonus[j] ? "true" : "false");
        }
        g_result_buf += "]}";
    }
    g_result_buf.push_back(']');
    return g_result_buf.c_str();
}

} // extern "C"
