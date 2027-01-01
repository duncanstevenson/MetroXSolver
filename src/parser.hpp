#pragma once
#include "types.hpp"
#ifndef __EMSCRIPTEN__
#include <fstream>
#include <iostream>
#include <iterator>
#endif
#include <cstdlib>
#include <map>

inline int safe_stoi(const std::string& s, int fallback = 0) noexcept {
    if (s.empty()) return fallback;
    char* end = nullptr;
    long v = std::strtol(s.c_str(), &end, 10);
    return (end != s.c_str()) ? static_cast<int>(v) : fallback;
}

inline uint64_t safe_stoull(const std::string& s, uint64_t fallback = 0) noexcept {
    if (s.empty()) return fallback;
    char* end = nullptr;
    unsigned long long v = std::strtoull(s.c_str(), &end, 10);
    return (end != s.c_str()) ? static_cast<uint64_t>(v) : fallback;
}

struct Scenario {
    GameMap map;
    std::vector<Card> turns;
    std::vector<int> opponent_finish_turns; // Index aligned with map.routes, 1-based turn (or 999999 if none)
    ScenarioSettings settings;
};

inline std::string trim(const std::string& str) {
    size_t first = str.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) return "";
    size_t last = str.find_last_not_of(" \t\r\n");
    return str.substr(first, (last - first + 1));
}

inline std::vector<std::string> split(const std::string& str, char delimiter) {
    std::vector<std::string> tokens;
    size_t start = 0;
    while (start <= str.size()) {
        size_t pos = str.find(delimiter, start);
        if (pos == std::string::npos) {
            tokens.push_back(trim(str.substr(start)));
            break;
        }
        tokens.push_back(trim(str.substr(start, pos - start)));
        start = pos + 1;
    }
    return tokens;
}

inline std::vector<std::string> split_ws(const std::string& str) {
    std::vector<std::string> tokens;
    size_t i = 0;
    const size_t n = str.size();
    while (i < n) {
        while (i < n && (str[i] == ' ' || str[i] == '\t' || str[i] == '\r' || str[i] == '\n')) ++i;
        if (i >= n) break;
        size_t j = i;
        while (j < n && str[j] != ' ' && str[j] != '\t' && str[j] != '\r' && str[j] != '\n') ++j;
        tokens.push_back(str.substr(i, j - i));
        i = j;
    }
    return tokens;
}

inline Card parse_card_token(const std::string& token) {
    std::string upper = token;
    for (auto& c : upper) c = toupper(c);

    if (upper == "T" || upper == "TRANSFER" || upper == "X") {
        return Card{CardType::TRANSFER, 0};
    }
    if (upper == "FREE" || upper == "F") {
        return Card{CardType::FREE, 0};
    }
    if (upper.rfind("S", 0) == 0 || upper.rfind("SKIP", 0) == 0) {
        int val = 0;
        if (upper.rfind("SKIP", 0) == 0) {
            val = safe_stoi(upper.substr(4));
        } else {
            val = safe_stoi(upper.substr(1));
        }
        return Card{CardType::SKIP, val};
    }
    // Number card
    int val = safe_stoi(upper);
    return Card{CardType::NUMBER, val};
}

inline Scenario parse_scenario_string(const std::string& text) {
    Scenario scenario;
    std::string line;
    std::string current_section = "";

    std::map<std::string, int> station_name_to_id;
    std::map<std::string, int> route_name_to_idx;
    std::map<std::string, int> opp_finish_map;

    struct RawBranch {
        std::string label;
        int gold = 0;
        int silver = 0;
        std::vector<std::string> station_names;
    };

    struct RawRoute {
        std::string name;
        int windows;
        int gold;
        int silver;
        std::vector<std::string> station_names;
        bool is_loop = false;
        bool is_branching = false;
        std::vector<RawBranch> branches;
    };
    std::vector<RawRoute> raw_routes;

    size_t line_start = 0;
    const size_t text_len = text.size();
    while (line_start <= text_len) {
        size_t nl = text.find('\n', line_start);
        if (nl == std::string::npos) {
            line = trim(text.substr(line_start));
            line_start = text_len + 1;
        } else {
            line = trim(text.substr(line_start, nl - line_start));
            line_start = nl + 1;
        }
        if (line.empty() || line[0] == '#' || (line.size() >= 2 && line.substr(0, 2) == "//")) {
            continue;
        }

        if (line[0] == '[' && line.back() == ']') {
            current_section = line.substr(1, line.size() - 2);
            for (auto& c : current_section) c = toupper(c);
            continue;
        }

        if (current_section == "MAP") {
            auto parts = split(line, '|');
            if (parts.size() >= 5) {
                RawRoute rr;
                rr.name = parts[0];
                rr.windows = safe_stoi(parts[1]);
                rr.gold = safe_stoi(parts[2]);
                rr.silver = safe_stoi(parts[3]);
                rr.station_names = split_ws(parts[4]);

                // Optional 6th field: LOOP or BRANCH a:5/3:S1 S2 ; b:3/2:S3 S4
                if (parts.size() >= 6 && !parts[5].empty()) {
                    std::string mod = trim(parts[5]);
                    std::string mod_upper = mod;
                    for (auto& c : mod_upper) c = toupper(c);

                    if (mod_upper == "LOOP" || mod_upper == "BIDIRECTIONAL") {
                        rr.is_loop = true;
                    } else if (mod_upper.rfind("BRANCH", 0) == 0) {
                        std::string rest = trim(mod.substr(6));
                        auto branch_specs = split(rest, ';');
                        for (const auto& bspec : branch_specs) {
                            if (bspec.empty()) continue;
                            auto bparts = split(bspec, ':');
                            if (bparts.size() >= 3) {
                                RawBranch rb;
                                rb.label = bparts[0];
                                auto gs = split(bparts[1], '/');
                                if (gs.size() >= 2) {
                                    rb.gold = safe_stoi(gs[0]);
                                    rb.silver = safe_stoi(gs[1]);
                                } else {
                                    rb.gold = rr.gold;
                                    rb.silver = rr.silver;
                                }
                                rb.station_names = split_ws(bparts[2]);
                                rr.branches.push_back(rb);
                            }
                        }
                        if (!rr.branches.empty()) {
                            rr.is_branching = true;
                        }
                    }
                }
                raw_routes.push_back(rr);
            }
        } else if (current_section == "OPPONENTS") {
            auto parts = split(line, ':');
            if (parts.size() >= 2) {
                std::string r_name = parts[0];
                int turn_num = safe_stoi(parts[1]);
                opp_finish_map[r_name] = turn_num;
            }
        } else if (current_section == "SETTINGS") {
            auto parts = split(line, ':');
            if (parts.size() < 2) parts = split(line, '=');
            if (parts.size() >= 2) {
                std::string key = parts[0];
                for (auto& c : key) c = tolower(c);
                std::string val = parts[1];
                for (auto& c : val) c = tolower(c);

                if (key == "allow_short_use" || key == "allow_underfill") {
                    scenario.settings.allow_short_use = (val == "true" || val == "1" || val == "yes");
                } else if (key == "disable_short_use" || key == "strict_fill" || key == "force_full_fill") {
                    scenario.settings.allow_short_use = !(val == "true" || val == "1" || val == "yes");
                } else if (key == "max_states" || key == "max_states_budget" || key == "budget" || key == "states_budget") {
                    scenario.settings.max_states = safe_stoull(val);
                } else if (key == "validate_deck" || key == "deck_validation" || key == "validate_turns") {
                    scenario.settings.validate_deck = (val == "true" || val == "1" || val == "yes");
                } else if (key == "skip_deck_validation" || key == "disable_deck_validation" || key == "no_deck_validation") {
                    scenario.settings.validate_deck = !(val == "true" || val == "1" || val == "yes");
                }
            }
        } else if (current_section == "TURNS") {
            for (const auto& token : split_ws(line)) {
                scenario.turns.push_back(parse_card_token(token));
            }
        }
    }

    // Build unique stations (include trunk + all branch stations)
    auto ensure_station = [&](const std::string& sname) {
        if (station_name_to_id.find(sname) == station_name_to_id.end()) {
            int new_id = (int)scenario.map.station_names.size();
            station_name_to_id[sname] = new_id;
            scenario.map.station_names.push_back(sname);
        }
    };
    for (const auto& rr : raw_routes) {
        for (const auto& sname : rr.station_names) ensure_station(sname);
        for (const auto& br : rr.branches) {
            for (const auto& sname : br.station_names) ensure_station(sname);
        }
    }
    scenario.map.total_stations = (int)scenario.map.station_names.size();
    scenario.map.station_degrees.assign(scenario.map.total_stations, 0);

    // Build routes
    for (size_t i = 0; i < raw_routes.size(); ++i) {
        const auto& rr = raw_routes[i];
        Route route;
        route.id = (int)i;
        route.name = rr.name;
        route.max_windows = rr.windows;
        route.gold_bonus = rr.gold;
        route.silver_bonus = rr.silver;
        route.is_loop = rr.is_loop;
        route.is_branching = rr.is_branching;

        StationMask trunk_mask;
        std::vector<int> trunk_ids;
        for (const auto& sname : rr.station_names) {
            int sid = station_name_to_id[sname];
            trunk_ids.push_back(sid);
            trunk_mask.set(sid);
            if (!route.mask.test(sid)) {
                route.stations.push_back(sid);
                route.mask.set(sid);
                scenario.map.station_degrees[sid]++;
            }
        }

        if (route.is_loop && route.stations.size() >= 2) {
            route.reverse_stations.push_back(route.stations[0]);
            for (int k = (int)route.stations.size() - 1; k >= 1; --k) {
                route.reverse_stations.push_back(route.stations[k]);
            }
        }

        if (route.is_branching) {
            int max_g = 0, max_s = 0;
            for (const auto& br : rr.branches) {
                RouteBranch rb;
                rb.label = br.label;
                rb.gold_bonus = br.gold;
                rb.silver_bonus = br.silver;
                rb.stations = trunk_ids;
                rb.mask = trunk_mask;
                for (const auto& sname : br.station_names) {
                    int sid = station_name_to_id[sname];
                    rb.stations.push_back(sid);
                    rb.mask.set(sid);
                    if (!trunk_mask.test(sid)) {
                        rb.exclusive_mask.set(sid);
                    }
                    if (!route.mask.test(sid)) {
                        route.stations.push_back(sid);
                        route.mask.set(sid);
                        scenario.map.station_degrees[sid]++;
                    }
                }
                max_g = std::max(max_g, rb.gold_bonus);
                max_s = std::max(max_s, rb.silver_bonus);
                route.branches.push_back(rb);
            }
            if (max_g > 0) route.gold_bonus = max_g;
            if (max_s > 0) route.silver_bonus = max_s;
        }

        route_name_to_idx[route.name] = (int)i;
        scenario.map.routes.push_back(route);
    }

    // Transfer points = 2 * degree
    scenario.map.station_transfer_pts.resize(scenario.map.total_stations);
    for (int s = 0; s < scenario.map.total_stations; ++s) {
        scenario.map.station_transfer_pts[s] = 2 * scenario.map.station_degrees[s];
    }

    // Opponent finish turns aligned to route IDs
    scenario.opponent_finish_turns.assign(scenario.map.routes.size(), 999999);
    for (const auto& [rname, turn_val] : opp_finish_map) {
        if (route_name_to_idx.find(rname) != route_name_to_idx.end()) {
            scenario.opponent_finish_turns[route_name_to_idx[rname]] = turn_val;
        }
    }

    return scenario;
}

#ifndef __EMSCRIPTEN__
inline Scenario parse_scenario_stream(std::istream& is) {
    std::string content((std::istreambuf_iterator<char>(is)), std::istreambuf_iterator<char>());
    return parse_scenario_string(content);
}

inline Scenario load_scenario(const std::string& filepath) {
    std::ifstream file(filepath);
    if (!file.is_open()) {
        throw std::runtime_error("Could not open scenario file: " + filepath);
    }
    return parse_scenario_stream(file);
}
#endif
