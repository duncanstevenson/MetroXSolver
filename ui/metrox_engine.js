/**
 * Metro X Optimizer Engine (Pure JavaScript / ES Module & Browser)
 * Zero external dependencies. Uses BigInt for high-performance bitboard search.
 */

(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MetroXEngine = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {

  // Official Empty Stations Penalty Table
  function getEmptyStationsPenalty(emptyCount) {
    if (emptyCount <= 4) return 0;
    if (emptyCount === 5) return -1;
    if (emptyCount === 6) return -2;
    if (emptyCount === 7) return -3;
    if (emptyCount <= 9) return -4;
    if (emptyCount <= 11) return -5;
    if (emptyCount <= 13) return -6;
    if (emptyCount <= 15) return -7;
    if (emptyCount <= 17) return -8;
    if (emptyCount <= 19) return -9;
    return -10;
  }

  function parseCardToken(token) {
    const upper = token.trim().toUpperCase();
    if (upper === 'T' || upper === 'TRANSFER' || upper === 'X') {
      return { type: 'TRANSFER', value: 0 };
    }
    if (upper === 'FREE' || upper === 'F') {
      return { type: 'FREE', value: 0 };
    }
    if (upper.startsWith('S') || upper.startsWith('SKIP')) {
      const valStr = upper.startsWith('SKIP') ? upper.slice(4) : upper.slice(1);
      return { type: 'SKIP', value: parseInt(valStr, 10) || 0 };
    }
    return { type: 'NUMBER', value: parseInt(upper, 10) || 0 };
  }

  function cardToString(card) {
    if (card.type === 'NUMBER') return String(card.value);
    if (card.type === 'SKIP') return 'S' + card.value;
    if (card.type === 'TRANSFER') return 'TRANSFER';
    if (card.type === 'FREE') return 'FREE';
    return '?';
  }

  // Official OKAZU Brand 20-card Transit Deck composition
  const TRANSIT_DECK_COUNTS = Object.freeze({
    '2': 2,
    '3': 4,
    '4': 4,
    '5': 2,
    '6': 1,
    'S2': 2,
    'S3': 1,
    'TRANSFER': 3,
    'FREE': 1
  });

  function validateTurnSequence(turns) {
    const remaining = Object.assign({}, TRANSIT_DECK_COUNTS);
    const errors = [];
    let shuffleCycles = 1;

    for (let i = 0; i < turns.length; ++i) {
      const raw = turns[i];
      const card = (typeof raw === 'string') ? parseCardToken(raw) : raw;
      const turnNum = i + 1;
      const key = cardToString(card);

      if (!Object.prototype.hasOwnProperty.call(TRANSIT_DECK_COUNTS, key)) {
        errors.push({
          turn: turnNum,
          index: i,
          card: key,
          message: `Turn ${turnNum}: Card '${key}' is not in the official 20-card Metro X Transit deck.`
        });
        continue;
      }

      if (remaining[key] <= 0) {
        errors.push({
          turn: turnNum,
          index: i,
          card: key,
          message: `Turn ${turnNum}: Card '${key}' exceeds available deck count (${TRANSIT_DECK_COUNTS[key]}x per shuffle cycle; cycle ${shuffleCycles} already used all copies before a '6' reshuffle).`
        });
        continue;
      }

      remaining[key]--;

      // Drawing '6' (Re-Shuffle) resets the full 20-card Transit deck at end of turn
      if (card.type === 'NUMBER' && card.value === 6) {
        Object.assign(remaining, TRANSIT_DECK_COUNTS);
        shuffleCycles++;
      }
    }

    const valid = errors.length === 0;
    let summary = '';
    if (!valid) {
      summary = `Invalid Transit deck sequence (${errors.length} ${errors.length === 1 ? 'error' : 'errors'}): ${errors[0].message}`;
      if (errors.length > 1) {
        summary += ` (+${errors.length - 1} more)`;
      }
    }

    return {
      valid,
      errors,
      shuffle_cycles: shuffleCycles,
      remaining_counts: remaining,
      summary
    };
  }

  function parseScenario(scenarioText) {
    const lines = scenarioText.split('\n');
    let currentSection = '';

    const rawRoutes = [];
    const oppFinishMap = {};
    const turns = [];
    let allowShortUse = true;
    let maxStatesBudget = 250000;
    let validateDeck = true;

    for (let rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) continue;

      if (line.startsWith('[') && line.endsWith(']')) {
        currentSection = line.slice(1, -1).trim().toUpperCase();
        continue;
      }

      if (currentSection === 'MAP') {
        const parts = line.split('|').map(s => s.trim());
        if (parts.length >= 5) {
          const rr = {
            name: parts[0],
            windows: parseInt(parts[1], 10),
            gold: parseInt(parts[2], 10),
            silver: parseInt(parts[3], 10),
            stations: parts[4].split(/\s+/).filter(Boolean),
            is_loop: false,
            is_branching: false,
            branches: []
          };

          if (parts.length >= 6 && parts[5]) {
            const mod = parts[5].trim();
            const modUpper = mod.toUpperCase();
            if (modUpper === 'LOOP' || modUpper === 'BIDIRECTIONAL') {
              rr.is_loop = true;
            } else if (modUpper.startsWith('BRANCH')) {
              const rest = mod.slice(6).trim();
              const specs = rest.split(';').map(s => s.trim()).filter(Boolean);
              for (const bspec of specs) {
                const bparts = bspec.split(':').map(s => s.trim());
                if (bparts.length >= 3) {
                  const gs = bparts[1].split('/').map(s => s.trim());
                  const gold = gs.length >= 2 ? parseInt(gs[0], 10) : rr.gold;
                  const silver = gs.length >= 2 ? parseInt(gs[1], 10) : rr.silver;
                  rr.branches.push({
                    label: bparts[0],
                    gold,
                    silver,
                    stations: bparts[2].split(/\s+/).filter(Boolean)
                  });
                }
              }
              if (rr.branches.length > 0) {
                rr.is_branching = true;
              }
            }
          }
          rawRoutes.push(rr);
        }
      } else if (currentSection === 'OPPONENTS') {
        const parts = line.split(':').map(s => s.trim());
        if (parts.length >= 2) {
          oppFinishMap[parts[0]] = parseInt(parts[1], 10);
        }
      } else if (currentSection === 'SETTINGS') {
        let parts = line.split(':');
        if (parts.length < 2) parts = line.split('=');
        if (parts.length >= 2) {
          const k = parts[0].trim().toLowerCase();
          const v = parts[1].trim().toLowerCase();
          if (k === 'allow_short_use' || k === 'allow_underfill') {
            allowShortUse = (v === 'true' || v === '1' || v === 'yes');
          } else if (k === 'disable_short_use' || k === 'strict_fill' || k === 'force_full_fill') {
            allowShortUse = !(v === 'true' || v === '1' || v === 'yes');
          } else if (k === 'max_states' || k === 'max_states_budget' || k === 'budget' || k === 'states_budget') {
            maxStatesBudget = parseInt(v, 10);
          } else if (k === 'validate_deck' || k === 'deck_validation' || k === 'validate_turns') {
            validateDeck = (v === 'true' || v === '1' || v === 'yes');
          } else if (k === 'skip_deck_validation' || k === 'disable_deck_validation' || k === 'no_deck_validation') {
            validateDeck = !(v === 'true' || v === '1' || v === 'yes');
          }
        }
      } else if (currentSection === 'TURNS') {
        const tokens = line.split(/\s+/);
        for (const tok of tokens) {
          if (tok) turns.push(parseCardToken(tok));
        }
      }
    }

    // Index unique stations (trunk + all branch stations)
    const stationNameToId = new Map();
    const stationNames = [];
    const ensureStation = (sname) => {
      if (!stationNameToId.has(sname)) {
        const id = stationNames.length;
        stationNameToId.set(sname, id);
        stationNames.push(sname);
      }
    };
    for (const rr of rawRoutes) {
      for (const sname of rr.stations) ensureStation(sname);
      for (const br of rr.branches) {
        for (const sname of br.stations) ensureStation(sname);
      }
    }

    const totalStations = stationNames.length;
    const stationDegrees = new Array(totalStations).fill(0);
    const routes = [];
    const routeNameToIdx = new Map();

    for (let i = 0; i < rawRoutes.length; ++i) {
      const rr = rawRoutes[i];
      let mask = 0n;
      let trunkMask = 0n;
      const sIds = [];
      const trunkIds = [];

      for (const sname of rr.stations) {
        const sid = stationNameToId.get(sname);
        const bit = 1n << BigInt(sid);
        trunkIds.push(sid);
        trunkMask |= bit;
        if ((mask & bit) === 0n) {
          sIds.push(sid);
          mask |= bit;
          stationDegrees[sid]++;
        }
      }

      const reverseStations = [];
      if (rr.is_loop && sIds.length >= 2) {
        reverseStations.push(sIds[0]);
        for (let k = sIds.length - 1; k >= 1; --k) {
          reverseStations.push(sIds[k]);
        }
      }

      const branches = [];
      let goldBonus = rr.gold;
      let silverBonus = rr.silver;
      if (rr.is_branching) {
        let maxG = 0, maxS = 0;
        for (const br of rr.branches) {
          const bStations = trunkIds.slice();
          let bMask = trunkMask;
          let exclMask = 0n;
          for (const sname of br.stations) {
            const sid = stationNameToId.get(sname);
            const bit = 1n << BigInt(sid);
            bStations.push(sid);
            bMask |= bit;
            if ((trunkMask & bit) === 0n) {
              exclMask |= bit;
            }
            if ((mask & bit) === 0n) {
              sIds.push(sid);
              mask |= bit;
              stationDegrees[sid]++;
            }
          }
          maxG = Math.max(maxG, br.gold);
          maxS = Math.max(maxS, br.silver);
          branches.push({
            label: br.label,
            gold_bonus: br.gold,
            silver_bonus: br.silver,
            stations: bStations,
            mask: bMask,
            exclusive_mask: exclMask
          });
        }
        if (maxG > 0) goldBonus = maxG;
        if (maxS > 0) silverBonus = maxS;
      }

      routes.push({
        id: i,
        name: rr.name,
        max_windows: rr.windows,
        gold_bonus: goldBonus,
        silver_bonus: silverBonus,
        stations: sIds,
        mask: mask,
        is_loop: rr.is_loop,
        reverse_stations: reverseStations,
        is_branching: rr.is_branching,
        branches: branches
      });
      routeNameToIdx.set(rr.name, i);
    }

    const stationTransferPts = stationDegrees.map(deg => 2 * deg);
    const opponentFinishTurns = new Array(routes.length).fill(999999);
    for (const [rname, turnVal] of Object.entries(oppFinishMap)) {
      if (routeNameToIdx.has(rname)) {
        opponentFinishTurns[routeNameToIdx.get(rname)] = turnVal;
      }
    }

    return {
      map: {
        routes,
        total_stations: totalStations,
        station_names: stationNames,
        station_degrees: stationDegrees,
        station_transfer_pts: stationTransferPts
      },
      turns,
      opponent_finish_turns: opponentFinishTurns,
      settings: {
        allow_short_use: allowShortUse,
        max_states: maxStatesBudget,
        validate_deck: validateDeck
      }
    };
  }

  class MetroXSolver {
    constructor(scenario) {
      this.scenario = scenario;
      this.map = scenario.map;
      this.settings = scenario.settings;
      this.maxStatesBudget = (this.settings && this.settings.max_states !== undefined) 
        ? this.settings.max_states 
        : 250000;

      const T = this.scenario.turns.length;
      this.remainingTransfers = new Array(T + 1).fill(0);
      this.remainingFreeCards = new Array(T + 1).fill(0);
      for (let i = T - 1; i >= 0; --i) {
        this.remainingTransfers[i] = this.remainingTransfers[i + 1] + 
          (this.scenario.turns[i].type === 'TRANSFER' ? 1 : 0);
        this.remainingFreeCards[i] = this.remainingFreeCards[i + 1] + 
          (this.scenario.turns[i].type === 'FREE' ? 1 : 0);
      }

      this.bestScore = -9999;
      this.bestPlaybook = [];
      this.bestBreakdown = {
        route_score: 0,
        transfer_score: 0,
        empty_stations: 0,
        penalty: 0
      };
      this.statesEvaluated = 0;
      this.transpositionTable = new Map();
    }

    countBits(n) {
      let count = 0;
      let temp = n;
      while (temp > 0n) {
        temp &= (temp - 1n);
        count++;
      }
      return count;
    }

    canCompletePathWithoutWindows(state, routeIdx, path, turn) {
      let freeNeeded = 0;
      for (const sid of path) {
        if (!((state.stations_marked >> BigInt(sid)) & 1n)) {
          let hasOpen = false;
          for (let o = 0; o < this.map.routes.length; ++o) {
            if (o !== routeIdx && ((this.map.routes[o].mask >> BigInt(sid)) & 1n) &&
                state.windows_used[o] < this.map.routes[o].max_windows) {
              hasOpen = true;
              break;
            }
          }
          if (!hasOpen) {
            freeNeeded++;
          }
        }
      }
      return freeNeeded <= this.remainingFreeCards[turn];
    }

    computeUpperBound(state, turn) {
      let ub = state.route_score + state.transfer_score;
      const turn1Based = turn + 1;

      // 1. Incomplete route bonuses (pruning impossible routes, accounting for free cards & branching)
      for (let i = 0; i < this.map.routes.length; ++i) {
        if (!(state.completed_routes_mask & (1 << i))) {
          const r = this.map.routes[i];
          const isGold = (turn1Based <= this.scenario.opponent_finish_turns[i]);

          if (r.is_branching) {
            const chosen = state.branch_choices ? state.branch_choices[i] : -1;
            let bestBranchBonus = 0;
            for (let b = 0; b < r.branches.length; ++b) {
              if (chosen >= 0 && b !== chosen) continue;
              if (state.windows_used[i] >= r.max_windows &&
                  !this.canCompletePathWithoutWindows(state, i, r.branches[b].stations, turn)) {
                continue;
              }
              const bonus = isGold ? r.branches[b].gold_bonus : r.branches[b].silver_bonus;
              if (bonus > bestBranchBonus) bestBranchBonus = bonus;
            }
            ub += bestBranchBonus;
          } else {
            if (state.windows_used[i] >= r.max_windows &&
                !this.canCompletePathWithoutWindows(state, i, r.stations, turn)) {
              continue;
            }
            ub += isGold ? r.gold_bonus : r.silver_bonus;
          }
        }
      }

      // 2. Remaining transfers on top available hubs
      const transfersLeft = this.remainingTransfers[turn];
      if (transfersLeft > 0) {
        const emptyVals = [];
        for (let s = 0; s < this.map.total_stations; ++s) {
          if (!((state.stations_marked >> BigInt(s)) & 1n)) {
            emptyVals.push(this.map.station_transfer_pts[s]);
          }
        }
        emptyVals.sort((a, b) => b - a);
        const count = Math.min(emptyVals.length, transfersLeft);
        for (let i = 0; i < count; ++i) {
          ub += emptyVals[i];
        }
      }

      return ub;
    }

    appendMovesForPath(state, routeIdx, path, card, allowShortUse, futureTransfersExist, out) {
      if (card.type === 'TRANSFER') {
        let firstEmpty = -1;
        for (const sid of path) {
          if (!((state.stations_marked >> BigInt(sid)) & 1n)) {
            firstEmpty = sid;
            break;
          }
        }
        out.push({
          route_idx: routeIdx,
          marked_stations: firstEmpty !== -1 ? [firstEmpty] : [],
          is_transfer: firstEmpty !== -1,
          transfer_station: firstEmpty,
          transfer_points: firstEmpty !== -1 ? this.map.station_transfer_pts[firstEmpty] : 0,
          branch_choice: -1
        });
      }
      else if (card.type === 'NUMBER') {
        let firstEmptyIdx = path.length;
        for (let i = 0; i < path.length; ++i) {
          if (!((state.stations_marked >> BigInt(path[i])) & 1n)) {
            firstEmptyIdx = i;
            break;
          }
        }

        if (firstEmptyIdx === path.length) {
          out.push({
            route_idx: routeIdx,
            marked_stations: [],
            is_transfer: false,
            transfer_station: -1,
            transfer_points: 0,
            branch_choice: -1
          });
        } else {
          const candidates = [];
          for (let i = firstEmptyIdx; i < path.length && candidates.length < card.value; ++i) {
            if ((state.stations_marked >> BigInt(path[i])) & 1n) {
              break;
            }
            candidates.push(path[i]);
          }

          out.push({
            route_idx: routeIdx,
            marked_stations: candidates,
            is_transfer: false,
            transfer_station: -1,
            transfer_points: 0,
            branch_choice: -1
          });

          if (allowShortUse && futureTransfersExist && candidates.length > 1) {
            for (let len = 1; len < candidates.length; ++len) {
              const nextStation = candidates[len];
              if (this.map.station_degrees[nextStation] >= 2) {
                out.push({
                  route_idx: routeIdx,
                  marked_stations: candidates.slice(0, len),
                  is_transfer: false,
                  transfer_station: -1,
                  transfer_points: 0,
                  branch_choice: -1
                });
              }
            }
          }
        }
      }
      else if (card.type === 'SKIP') {
        const candidates = [];
        for (let i = 0; i < path.length && candidates.length < card.value; ++i) {
          if (!((state.stations_marked >> BigInt(path[i])) & 1n)) {
            candidates.push(path[i]);
          }
        }

        if (candidates.length === 0) {
          out.push({
            route_idx: routeIdx,
            marked_stations: [],
            is_transfer: false,
            transfer_station: -1,
            transfer_points: 0,
            branch_choice: -1
          });
        } else {
          out.push({
            route_idx: routeIdx,
            marked_stations: candidates,
            is_transfer: false,
            transfer_station: -1,
            transfer_points: 0,
            branch_choice: -1
          });

          if (allowShortUse && futureTransfersExist && candidates.length > 1) {
            for (let len = 1; len < candidates.length; ++len) {
              const nextStation = candidates[len];
              if (this.map.station_degrees[nextStation] >= 2) {
                out.push({
                  route_idx: routeIdx,
                  marked_stations: candidates.slice(0, len),
                  is_transfer: false,
                  transfer_station: -1,
                  transfer_points: 0,
                  branch_choice: -1
                });
              }
            }
          }
        }
      }
    }

    isDuplicateMove(existing, startIdx, cand) {
      const candKey = cand.marked_stations.slice().sort((a, b) => a - b).join(',');
      for (let i = startIdx; i < existing.length; ++i) {
        const e = existing[i];
        if (e.is_transfer !== cand.is_transfer ||
            e.transfer_station !== cand.transfer_station ||
            e.branch_choice !== cand.branch_choice ||
            e.marked_stations.length !== cand.marked_stations.length) {
          continue;
        }
        const eKey = e.marked_stations.slice().sort((a, b) => a - b).join(',');
        if (eKey === candKey) return true;
      }
      return false;
    }

    generateMoves(state, turn) {
      const moves = [];
      const card = this.scenario.turns[turn];
      const futureTransfersExist = (this.remainingTransfers[turn + 1] > 0);
      const allowShortUse = this.settings.allow_short_use;

      if (card.type === 'FREE') {
        let foundIncomplete = false;
        for (let s = 0; s < this.map.total_stations; ++s) {
          if (!((state.stations_marked >> BigInt(s)) & 1n)) {
            let inIncomplete = false;
            for (let rIdx = 0; rIdx < this.map.routes.length; ++rIdx) {
              if (!(state.completed_routes_mask & (1 << rIdx))) {
                const rt = this.map.routes[rIdx];
                const chosen = state.branch_choices ? state.branch_choices[rIdx] : -1;
                const checkMask = (rt.is_branching && chosen >= 0) ? rt.branches[chosen].mask : rt.mask;
                if ((checkMask >> BigInt(s)) & 1n) {
                  inIncomplete = true;
                  break;
                }
              }
            }
            if (inIncomplete) {
              foundIncomplete = true;
              moves.push({
                route_idx: -1,
                marked_stations: [s],
                is_transfer: false,
                transfer_station: -1,
                transfer_points: 0,
                branch_choice: -1
              });
            }
          }
        }
        if (!foundIncomplete) {
          for (let s = 0; s < this.map.total_stations; ++s) {
            if (!((state.stations_marked >> BigInt(s)) & 1n)) {
              moves.push({
                route_idx: -1,
                marked_stations: [s],
                is_transfer: false,
                transfer_station: -1,
                transfer_points: 0,
                branch_choice: -1
              });
            }
          }
        }
        return moves;
      }

      for (const r of this.map.routes) {
        if (state.windows_used[r.id] >= r.max_windows) continue;

        if (r.is_branching) {
          const chosen = state.branch_choices ? state.branch_choices[r.id] : -1;
          const routeStart = moves.length;
          for (let b = 0; b < r.branches.length; ++b) {
            if (chosen >= 0 && b !== chosen) continue;
            const branchMoves = [];
            this.appendMovesForPath(state, r.id, r.branches[b].stations, card, allowShortUse, futureTransfersExist, branchMoves);
            for (const m of branchMoves) {
              if (chosen >= 0) {
                m.branch_choice = chosen;
              } else {
                let entersBranch = false;
                for (const sid of m.marked_stations) {
                  if ((r.branches[b].exclusive_mask >> BigInt(sid)) & 1n) {
                    entersBranch = true;
                    break;
                  }
                }
                m.branch_choice = entersBranch ? b : -1;
              }
              if (!this.isDuplicateMove(moves, routeStart, m)) {
                moves.push(m);
              }
            }
          }
        } else if (r.is_loop && r.reverse_stations && r.reverse_stations.length > 0) {
          const routeStart = moves.length;
          this.appendMovesForPath(state, r.id, r.stations, card, allowShortUse, futureTransfersExist, moves);
          const revMoves = [];
          this.appendMovesForPath(state, r.id, r.reverse_stations, card, allowShortUse, futureTransfersExist, revMoves);
          for (const m of revMoves) {
            if (!this.isDuplicateMove(moves, routeStart, m)) {
              moves.push(m);
            }
          }
        } else {
          this.appendMovesForPath(state, r.id, r.stations, card, allowShortUse, futureTransfersExist, moves);
        }
      }

      return moves;
    }

    applyMove(state, turn, move) {
      const next = {
        stations_marked: state.stations_marked,
        completed_routes_mask: state.completed_routes_mask,
        windows_used: new Uint8Array(state.windows_used),
        branch_choices: state.branch_choices
          ? new Int8Array(state.branch_choices)
          : new Int8Array(this.map.routes.length).fill(-1),
        transfer_score: state.transfer_score,
        route_score: state.route_score
      };

      const turn1Based = turn + 1;

      if (move.route_idx !== -1) {
        next.windows_used[move.route_idx]++;
        if (move.branch_choice >= 0) {
          next.branch_choices[move.route_idx] = move.branch_choice;
        }
      }

      for (const sid of move.marked_stations) {
        next.stations_marked |= (1n << BigInt(sid));
      }

      if (move.is_transfer) {
        next.transfer_score += move.transfer_points;
      }

      move.completed_routes = [];
      move.completion_bonuses = [];
      move.is_gold_bonus = [];

      for (let i = 0; i < this.map.routes.length; ++i) {
        if (!(next.completed_routes_mask & (1 << i))) {
          const r = this.map.routes[i];
          const isGold = (turn1Based <= this.scenario.opponent_finish_turns[i]);
          if (r.is_branching) {
            const chosen = next.branch_choices[i];
            let bestB = -1;
            let bestBonus = -1;
            for (let b = 0; b < r.branches.length; ++b) {
              if (chosen >= 0 && b !== chosen) continue;
              if ((next.stations_marked & r.branches[b].mask) === r.branches[b].mask) {
                const bonus = isGold ? r.branches[b].gold_bonus : r.branches[b].silver_bonus;
                if (bonus > bestBonus) {
                  bestBonus = bonus;
                  bestB = b;
                }
              }
            }
            if (bestB >= 0) {
              next.completed_routes_mask |= (1 << i);
              next.branch_choices[i] = bestB;
              next.route_score += bestBonus;

              move.completed_routes.push(i);
              move.completion_bonuses.push(bestBonus);
              move.is_gold_bonus.push(isGold);
            }
          } else if ((next.stations_marked & r.mask) === r.mask) {
            next.completed_routes_mask |= (1 << i);
            const bonus = isGold ? r.gold_bonus : r.silver_bonus;
            next.route_score += bonus;

            move.completed_routes.push(i);
            move.completion_bonuses.push(bonus);
            move.is_gold_bonus.push(isGold);
          }
        }
      }

      return next;
    }

    runBeamSearch(beamWidth = 2000) {
      let beam = [{
        state: {
          stations_marked: 0n,
          completed_routes_mask: 0,
          windows_used: new Uint8Array(this.map.routes.length),
          branch_choices: new Int8Array(this.map.routes.length).fill(-1),
          transfer_score: 0,
          route_score: 0
        },
        path: [],
        h: 0
      }];

      const totalTurns = this.scenario.turns.length;

      for (let t = 0; t < totalTurns; ++t) {
        const nextBeam = [];

        for (const node of beam) {
          const moves = this.generateMoves(node.state, t);
          for (const m of moves) {
            const nextState = this.applyMove(node.state, t, m);
            const markedCount = this.countBits(nextState.stations_marked);
            const h = (nextState.route_score * 3) + (nextState.transfer_score * 2) + markedCount;

            nextBeam.push({
              state: nextState,
              path: node.path.concat([m]),
              h: h
            });
          }
        }

        if (nextBeam.length === 0) break;

        nextBeam.sort((a, b) => b.h - a.h);
        beam = nextBeam.slice(0, beamWidth);
      }

      for (const node of beam) {
        const emptyCount = this.map.total_stations - this.countBits(node.state.stations_marked);
        const penalty = getEmptyStationsPenalty(emptyCount);
        const total = node.state.route_score + node.state.transfer_score + penalty;

        if (total > this.bestScore) {
          this.bestScore = total;
          this.bestPlaybook = node.path;
          this.bestBreakdown = {
            route_score: node.state.route_score,
            transfer_score: node.state.transfer_score,
            empty_stations: emptyCount,
            penalty: penalty
          };
        }
      }
    }

    dfbnb(state, turn, currentPath) {
      if (this.maxStatesBudget > 0 && this.statesEvaluated >= this.maxStatesBudget) return;
      this.statesEvaluated++;

      if (turn === this.scenario.turns.length) {
        const emptyCount = this.map.total_stations - this.countBits(state.stations_marked);
        const penalty = getEmptyStationsPenalty(emptyCount);
        const total = state.route_score + state.transfer_score + penalty;

        if (total > this.bestScore) {
          this.bestScore = total;
          this.bestPlaybook = currentPath.slice();
          this.bestBreakdown = {
            route_score: state.route_score,
            transfer_score: state.transfer_score,
            empty_stations: emptyCount,
            penalty: penalty
          };
        }
        return;
      }

      // Upper bound pruning
      const ub = this.computeUpperBound(state, turn);
      if (ub <= this.bestScore) return;

      // Transposition key
      const bKey = state.branch_choices ? state.branch_choices.join(',') : '';
      const key = `${turn}_${state.stations_marked.toString(36)}_${state.windows_used.join(',')}_${bKey}`;
      const curScore = state.route_score + state.transfer_score;
      if (this.transpositionTable.has(key) && this.transpositionTable.get(key) >= curScore) {
        return;
      }
      this.transpositionTable.set(key, curScore);

      const moves = this.generateMoves(state, turn);
      const scoredMoves = [];

      for (const m of moves) {
        const nextState = this.applyMove(state, turn, m);
        let priority = 0;
        if (m.completed_routes.length > 0) {
          priority += 100 * m.completed_routes.length;
          for (const b of m.completion_bonuses) priority += b * 10;
        }
        priority += m.transfer_points * 5;
        priority += m.marked_stations.length;

        scoredMoves.push({ move: m, nextState, priority });
      }

      scoredMoves.sort((a, b) => b.priority - a.priority);

      for (const sm of scoredMoves) {
        currentPath.push(sm.move);
        this.dfbnb(sm.nextState, turn + 1, currentPath);
        currentPath.pop();
      }
    }

    solve() {
      if (!this.settings || this.settings.validate_deck !== false) {
        const validation = validateTurnSequence(this.scenario.turns);
        if (!validation.valid) {
          throw new Error(validation.summary);
        }
      }

      const startTime = performance.now();

      // Phase 1: Fast Beam Search warm-start
      this.runBeamSearch(2500);

      // Phase 2: DFBnB
      const initialState = {
        stations_marked: 0n,
        completed_routes_mask: 0,
        windows_used: new Uint8Array(this.map.routes.length),
        branch_choices: new Int8Array(this.map.routes.length).fill(-1),
        transfer_score: 0,
        route_score: 0
      };

      this.transpositionTable.clear();
      this.statesEvaluated = 0;
      this.dfbnb(initialState, 0, []);

      const elapsed = performance.now() - startTime;

      // Format output format matching C++ solver JSON
      const formattedPlaybook = [];
      for (let t = 0; t < this.bestPlaybook.length; ++t) {
        const move = this.bestPlaybook[t];
        const card = this.scenario.turns[t];

        const compRoutes = [];
        if (move.completed_routes) {
          for (let i = 0; i < move.completed_routes.length; ++i) {
            compRoutes.push({
              route: this.map.routes[move.completed_routes[i]].name,
              bonus: move.completion_bonuses[i],
              is_gold: move.is_gold_bonus[i]
            });
          }
        }

        formattedPlaybook.push({
          turn: t + 1,
          card: cardToString(card),
          route: move.route_idx >= 0 ? this.map.routes[move.route_idx].name : '',
          is_transfer: move.is_transfer,
          transfer_station: move.transfer_station >= 0 ? this.map.station_names[move.transfer_station] : '',
          transfer_points: move.transfer_points,
          marked_stations: move.marked_stations.map(sid => this.map.station_names[sid]),
          completed_routes: compRoutes
        });
      }

      return {
        total_score: this.bestScore,
        route_score: this.bestBreakdown.route_score,
        transfer_score: this.bestBreakdown.transfer_score,
        empty_stations: this.bestBreakdown.empty_stations,
        penalty: this.bestBreakdown.penalty,
        states_evaluated: this.statesEvaluated,
        search_time_ms: elapsed,
        playbook: formattedPlaybook
      };
    }
  }

  // Convenient helper function to solve from raw text
  function solveMetroX(scenarioText, options = {}) {
    const scenario = parseScenario(scenarioText);
    if (options.allow_short_use !== undefined) {
      scenario.settings.allow_short_use = options.allow_short_use;
    }
    if (options.max_states !== undefined) {
      scenario.settings.max_states = options.max_states;
    }
    if (options.validate_deck !== undefined) {
      scenario.settings.validate_deck = options.validate_deck;
    }
    const solver = new MetroXSolver(scenario);
    return solver.solve();
  }

  return {
    TRANSIT_DECK_COUNTS,
    validateTurnSequence,
    parseScenario,
    parseCardToken,
    cardToString,
    MetroXSolver,
    solveMetroX,
    getEmptyStationsPenalty
  };

}));
