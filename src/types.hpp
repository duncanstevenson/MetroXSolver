#pragma once
#ifndef __EMSCRIPTEN__
#include <iostream>
#endif
#include <vector>
#include <string>
#include <bitset>
#include <unordered_map>
#include <cstdint>
#include <algorithm>

constexpr int MAX_STATIONS = 128;
constexpr int MAX_LINES = 32;

// 128-bit station bitmask using std::bitset
using StationMask = std::bitset<MAX_STATIONS>;

enum class CardType {
    NUMBER,
    SKIP,
    TRANSFER,
    FREE
};

struct Card {
    CardType type;
    int value; // Used for NUMBER and SKIP (e.g. 2, 3, 4, 5, 6)

    std::string to_string() const {
        switch (type) {
            case CardType::NUMBER:   return std::to_string(value);
            case CardType::SKIP:     return "S" + std::to_string(value);
            case CardType::TRANSFER: return "TRANSFER";
            case CardType::FREE:     return "FREE";
        }
        return "?";
    }
};

struct RouteBranch {
    std::string label;
    int gold_bonus = 0;
    int silver_bonus = 0;
    std::vector<int> stations; // Full path: trunk + branch stations
    StationMask mask;          // All stations in this branch path
    StationMask exclusive_mask;// Stations unique to this branch (past fork)
};

struct Route {
    int id;
    std::string name;
    int max_windows;
    int gold_bonus;
    int silver_bonus;
    std::vector<int> stations;         // Station IDs in order from Start to End (all stations for branching)
    StationMask mask;                  // Bitmask of all stations in this route
    bool is_loop = false;              // Bidirectional loop (can expand either way from stations[0])
    std::vector<int> reverse_stations; // [s_0, s_{k-1}, ..., s_1] for loop routes
    bool is_branching = false;         // Exclusive branching route (choose at most one branch)
    std::vector<RouteBranch> branches;
};

struct GameMap {
    std::vector<Route> routes;
    int total_stations = 0;
    std::vector<std::string> station_names;
    std::vector<int> station_degrees;       // How many routes pass through each station
    std::vector<int> station_transfer_pts;  // 2 * degree
};

struct ScenarioSettings {
    bool allow_short_use = true; // If false, forces using all available squares (no voluntary underfilling)
    uint64_t max_states = 1500000; // Search state budget (0 = unlimited search)
    bool validate_deck = true; // Enforce OKAZU Brand 20-card Transit deck + 6 reshuffle rules
};

struct DeckValidationError {
    int turn = 0; // 1-indexed turn number
    std::string card;
    std::string message;
};

struct DeckValidationResult {
    bool valid = true;
    std::vector<DeckValidationError> errors;
    int shuffle_cycles = 1;
    std::unordered_map<std::string, int> remaining_counts;

    std::string summary() const {
        if (valid || errors.empty()) return "";
        std::string out = "Invalid Transit deck sequence (" + std::to_string(errors.size()) +
                          (errors.size() == 1 ? " error): " : " errors): ") + errors[0].message;
        if (errors.size() > 1) {
            out += " (+" + std::to_string(errors.size() - 1) + " more)";
        }
        return out;
    }
};

// Official OKAZU Brand 20-card Transit deck composition
inline std::unordered_map<std::string, int> get_transit_deck_counts() {
    return {
        {"2", 2},
        {"3", 4},
        {"4", 4},
        {"5", 2},
        {"6", 1},
        {"S2", 2},
        {"S3", 1},
        {"TRANSFER", 3},
        {"FREE", 1}
    };
}

inline DeckValidationResult validate_turn_sequence(const std::vector<Card>& turns) {
    DeckValidationResult result;
    const auto deck_counts = get_transit_deck_counts();
    result.remaining_counts = deck_counts;
    result.shuffle_cycles = 1;

    for (size_t i = 0; i < turns.size(); ++i) {
        const Card& card = turns[i];
        int turn_num = static_cast<int>(i) + 1;
        std::string key = card.to_string();

        auto it = deck_counts.find(key);
        if (it == deck_counts.end()) {
            result.valid = false;
            result.errors.push_back({
                turn_num,
                key,
                "Turn " + std::to_string(turn_num) + ": Card '" + key +
                    "' is not in the official 20-card Metro X Transit deck."
            });
            continue;
        }

        if (result.remaining_counts[key] <= 0) {
            result.valid = false;
            result.errors.push_back({
                turn_num,
                key,
                "Turn " + std::to_string(turn_num) + ": Card '" + key +
                    "' exceeds available deck count (" + std::to_string(it->second) +
                    "x per shuffle cycle; cycle " + std::to_string(result.shuffle_cycles) +
                    " already used all copies before a '6' reshuffle)."
            });
            continue;
        }

        result.remaining_counts[key]--;

        // Drawing '6' (Re-Shuffle) resets the full 20-card Transit deck at end of turn
        if (card.type == CardType::NUMBER && card.value == 6) {
            result.remaining_counts = deck_counts;
            result.shuffle_cycles++;
        }
    }

    return result;
}

// Represents a step taken in the game
struct Move {
    int route_idx = -1;              // -1 for FREE card
    std::vector<int> marked_stations;
    bool is_transfer = false;
    int transfer_station = -1;
    int transfer_points = 0;
    int branch_choice = -1;          // Committed branch index for branching routes (-1 = none/undecided)
    
    // Line completion events triggered by this move
    std::vector<int> completed_routes;
    std::vector<int> completion_bonuses;
    std::vector<bool> is_gold_bonus;
};

// Represents a board state during search
struct BoardState {
    StationMask stations_marked;
    uint32_t completed_routes_mask = 0; // bitmask of completed routes
    uint8_t windows_used[MAX_LINES] = {0};
    int8_t branch_choices[MAX_LINES];
    int16_t transfer_score = 0;
    int16_t route_score = 0;

    BoardState() {
        for (int i = 0; i < MAX_LINES; ++i) {
            branch_choices[i] = -1;
        }
    }

    bool operator==(const BoardState& other) const {
        if (stations_marked != other.stations_marked) return false;
        if (completed_routes_mask != other.completed_routes_mask) return false;
        if (transfer_score != other.transfer_score) return false;
        if (route_score != other.route_score) return false;
        for (int i = 0; i < MAX_LINES; ++i) {
            if (windows_used[i] != other.windows_used[i]) return false;
            if (branch_choices[i] != other.branch_choices[i]) return false;
        }
        return true;
    }
};

// Penalty table for empty stations according to official rules
inline int get_empty_stations_penalty(int empty_count) {
    if (empty_count <= 4) return 0;
    if (empty_count == 5) return -1;
    if (empty_count == 6) return -2;
    if (empty_count == 7) return -3;
    if (empty_count <= 9) return -4;
    if (empty_count <= 11) return -5;
    if (empty_count <= 13) return -6;
    if (empty_count <= 15) return -7;
    if (empty_count <= 17) return -8;
    if (empty_count <= 19) return -9;
    return -10;
}
