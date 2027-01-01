/**
 * Metro X Optimizer Engine v2 (Pure JavaScript / UMD / CommonJS / Browser)
 * Zero external dependencies.
 *
 * Architecture (1-to-1 parity with C++20 src/solver.hpp v2):
 *  - Unboxed 4x32-bit (128-station) & 2x32-bit (64-stop path) bitboards (zero BigInt allocations in search)
 *  - Structure-of-Arrays (SoA) 2-way Zobrist Transposition Table (learned delta-UB bounds)
 *  - 1D Interval-Stabbing per-route feasibility & stranded-station lower bounds
 *  - Per-Transfer-Turn Transversal Matroid Matching for reachable hub upper bounds
 *  - Coupled 0-1 Route-Subset + Opponent Gold-Deadline + Transfer + Empty-Penalty Branch-and-Bound
 *  - Stratified Zobrist-deduplicated Beam Search warm-start + Root-Sliced Anytime DFBnB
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
  'use strict';

  const MAX_STATIONS = 128;
  const MAX_PATHS = 40;
  const INF_SCORE = 30000;

  // Official Empty Stations Penalty Table (Gamewright rulebook)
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

    for (const rawLine of lines) {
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

  // =========================================================================
  // Fast Unboxed 32-bit / 64-bit / 128-bit Bitboard Primitives
  // =========================================================================

  function pop32(v) {
    v = v - ((v >>> 1) & 0x55555555);
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    return (((v + (v >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
  }

  function ctz32(v) {
    return 31 - Math.clz32(v & -v);
  }

  function pop64(lo, hi) {
    return pop32(lo) + pop32(hi);
  }

  function ctz64(lo, hi) {
    return lo !== 0 ? (31 - Math.clz32(lo & -lo)) : (32 + 31 - Math.clz32(hi & -hi));
  }

  function lowMask64Lo(len) {
    if (len <= 0) return 0;
    if (len >= 32) return 0xFFFFFFFF;
    return ((1 << len) - 1) >>> 0;
  }

  function lowMask64Hi(len) {
    if (len <= 32) return 0;
    if (len >= 64) return 0xFFFFFFFF;
    return ((1 << (len - 32)) - 1) >>> 0;
  }

  function contigOnesFrom64(uLo, uHi, pos) {
    if (pos < 32) {
      const invLo = (~uLo) >>> pos;
      if (invLo !== 0) return 31 - Math.clz32(invLo & -invLo);
      const base = 32 - pos;
      const invHi = ~uHi;
      if (invHi === 0) return base + 32;
      return base + (31 - Math.clz32(invHi & -invHi));
    }
    const p = pos - 32;
    const invHi = (~uHi) >>> p;
    if (invHi !== 0) return 31 - Math.clz32(invHi & -invHi);
    return 32 - p;
  }

  function countLinearIntervals64(uLo, uHi, pLo, pHi, vMax) {
    if ((pLo | pHi) === 0) return 0;
    if (vMax <= 1) return pop32(pLo) + pop32(pHi);
    let cnt = 0;
    while ((pLo | pHi) !== 0) {
      const pos = ctz64(pLo, pHi);
      const contig = contigOnesFrom64(uLo, uHi, pos);
      const span = vMax < contig ? vMax : contig;
      const end = pos + span;
      const cLo = (lowMask64Lo(end) ^ lowMask64Lo(pos)) >>> 0;
      const cHi = (lowMask64Hi(end) ^ lowMask64Hi(pos)) >>> 0;
      pLo = (pLo & ~cLo) >>> 0;
      pHi = (pHi & ~cHi) >>> 0;
      cnt++;
    }
    return cnt;
  }

  function testBit64(lo, hi, pos) {
    return pos < 32 ? (((lo >>> pos) & 1) !== 0) : (((hi >>> (pos - 32)) & 1) !== 0);
  }

  function rotateCycle64(xLo, xHi, len, rot) {
    if (rot === 0) return [xLo, xHi];
    if (len <= 32) {
      const full = len === 32 ? 0xFFFFFFFF : (((1 << len) - 1) >>> 0);
      const r = (((xLo >>> rot) | (xLo << (len - rot))) & full) >>> 0;
      return [r, 0];
    }
    let oLo = 0, oHi = 0;
    for (let i = 0; i < len; ++i) {
      const src = (i + rot) % len;
      if (testBit64(xLo, xHi, src)) {
        if (i < 32) oLo = (oLo | (1 << i)) >>> 0;
        else oHi = (oHi | (1 << (i - 32))) >>> 0;
      }
    }
    return [oLo, oHi];
  }

  function countPathIntervals64(uLo, uHi, pLo, pHi, len, isLoop, vMax) {
    if ((pLo | pHi) === 0) return 0;
    if (!isLoop || len <= 1 || len >= 64) {
      return countLinearIntervals64(uLo, uHi, pLo, pHi, vMax);
    }
    if (vMax <= 1) return pop32(pLo) + pop32(pHi);
    if ((uLo & 1) === 0 || !testBit64(uLo, uHi, len - 1)) {
      return countLinearIntervals64(uLo, uHi, pLo, pHi, vMax);
    }
    const fLo = lowMask64Lo(len);
    const fHi = lowMask64Hi(len);
    const mLo = ((~uLo) & fLo) >>> 0;
    const mHi = ((~uHi) & fHi) >>> 0;
    if ((mLo | mHi) !== 0) {
      const m = ctz64(mLo, mHi);
      const rot = (m + 1) % len;
      const [urLo, urHi] = rotateCycle64(uLo, uHi, len, rot);
      const [prLo, prHi] = rotateCycle64(pLo, pHi, len, rot);
      return countLinearIntervals64(urLo, urHi, prLo, prHi, vMax);
    }
    if (vMax >= len) return 1;
    let best = countLinearIntervals64(uLo, uHi, pLo, pHi, vMax);
    if (best <= 1) return best;
    let sLo = pLo, sHi = pHi;
    while ((sLo | sHi) !== 0) {
      let rot;
      if (sLo !== 0) {
        rot = ctz32(sLo);
        sLo = (sLo & (sLo - 1)) >>> 0;
      } else {
        rot = 32 + ctz32(sHi);
        sHi = (sHi & (sHi - 1)) >>> 0;
      }
      if (rot === 0) continue;
      const [prLo, prHi] = rotateCycle64(pLo, pHi, len, rot);
      const c = countLinearIntervals64(fLo, fHi, prLo, prHi, vMax);
      if (c < best) {
        best = c;
        if (best <= 1) break;
      }
    }
    return best;
  }

  // 128-bit station mask as 4-element [m0, m1, m2, m3] uint32 tuple
  function mask128Empty() {
    return [0, 0, 0, 0];
  }

  function mask128FromBigInt(bi, totalStations) {
    const m = [0, 0, 0, 0];
    const lim = Math.min(totalStations, MAX_STATIONS);
    for (let s = 0; s < lim; ++s) {
      if ((bi >> BigInt(s)) & 1n) {
        m[s >>> 5] = (m[s >>> 5] | (1 << (s & 31))) >>> 0;
      }
    }
    return m;
  }

  function mask128Test(m, s) {
    return ((m[s >>> 5] >>> (s & 31)) & 1) !== 0;
  }

  function mask128Set(m, s) {
    m[s >>> 5] = (m[s >>> 5] | (1 << (s & 31))) >>> 0;
  }

  function mask128Pop(m) {
    return pop32(m[0]) + pop32(m[1]) + pop32(m[2]) + pop32(m[3]);
  }

  function mask128ContainsAll(a0, a1, a2, a3, b) {
    return ((a0 & b[0]) >>> 0) === b[0] &&
           ((a1 & b[1]) >>> 0) === b[1] &&
           ((a2 & b[2]) >>> 0) === b[2] &&
           ((a3 & b[3]) >>> 0) === b[3];
  }

  function mask128Eq(a, b) {
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
  }

  function mask128IsZero(m) {
    return (m[0] | m[1] | m[2] | m[3]) === 0;
  }

  // Exact integer-safe fractional 0-1 knapsack upper bound (zero heap allocation using idxScratch)
  const _fkIdxScratch = new Int32Array(32);
  function solveFractionalKnapsack(vals, wts, n, cap) {
    if (n <= 0 || cap < 0) return 0;
    let baseVal = 0;
    let m = 0;
    for (let i = 0; i < n; ++i) {
      if (vals[i] <= 0) continue;
      if (wts[i] <= 0) baseVal += vals[i];
      else _fkIdxScratch[m++] = i;
    }
    if (m === 0 || cap === 0) return baseVal;

    for (let i = 1; i < m; ++i) {
      const key = _fkIdxScratch[i];
      let j = i - 1;
      while (j >= 0 && vals[key] * wts[_fkIdxScratch[j]] > vals[_fkIdxScratch[j]] * wts[key]) {
        _fkIdxScratch[j + 1] = _fkIdxScratch[j];
        j--;
      }
      _fkIdxScratch[j + 1] = key;
    }

    let rem = cap;
    let acc = baseVal;
    for (let i = 0; i < m && rem > 0; ++i) {
      const k = _fkIdxScratch[i];
      if (wts[k] <= rem) {
        acc += vals[k];
        rem -= wts[k];
      } else {
        acc += ((vals[k] * rem) / wts[k]) | 0;
        break;
      }
    }
    return acc;
  }

  // LCM(1..6)=60 station-share weights across masks[0..n-1]
  function computeUnionW60(u0, u1, u2, u3, masks, n, outW60) {
    let d1_0 = 0, d1_1 = 0, d1_2 = 0, d1_3 = 0;
    let d2_0 = 0, d2_1 = 0, d2_2 = 0, d2_3 = 0;
    let d3_0 = 0, d3_1 = 0, d3_2 = 0, d3_3 = 0;
    let d4_0 = 0, d4_1 = 0, d4_2 = 0, d4_3 = 0;
    let d5_0 = 0, d5_1 = 0, d5_2 = 0, d5_3 = 0;
    let d6_0 = 0, d6_1 = 0, d6_2 = 0, d6_3 = 0;
    let d7_0 = 0, d7_1 = 0, d7_2 = 0, d7_3 = 0;

    for (let i = 0; i < n; ++i) {
      const mk = masks[i];
      const m0 = u0 & mk[0], m1 = u1 & mk[1], m2 = u2 & mk[2], m3 = u3 & mk[3];
      d7_0 |= (d6_0 & m0); d7_1 |= (d6_1 & m1); d7_2 |= (d6_2 & m2); d7_3 |= (d6_3 & m3);
      d6_0 |= (d5_0 & m0); d6_1 |= (d5_1 & m1); d6_2 |= (d5_2 & m2); d6_3 |= (d5_3 & m3);
      d5_0 |= (d4_0 & m0); d5_1 |= (d4_1 & m1); d5_2 |= (d4_2 & m2); d5_3 |= (d4_3 & m3);
      d4_0 |= (d3_0 & m0); d4_1 |= (d3_1 & m1); d4_2 |= (d3_2 & m2); d4_3 |= (d3_3 & m3);
      d3_0 |= (d2_0 & m0); d3_1 |= (d2_1 & m1); d3_2 |= (d2_2 & m2); d3_3 |= (d2_3 & m3);
      d2_0 |= (d1_0 & m0); d2_1 |= (d1_1 & m1); d2_2 |= (d1_2 & m2); d2_3 |= (d1_3 & m3);
      d1_0 |= m0; d1_1 |= m1; d1_2 |= m2; d1_3 |= m3;
    }

    const e1_0 = d1_0 & ~d2_0, e1_1 = d1_1 & ~d2_1, e1_2 = d1_2 & ~d2_2, e1_3 = d1_3 & ~d2_3;
    const e2_0 = d2_0 & ~d3_0, e2_1 = d2_1 & ~d3_1, e2_2 = d2_2 & ~d3_2, e2_3 = d2_3 & ~d3_3;
    const e3_0 = d3_0 & ~d4_0, e3_1 = d3_1 & ~d4_1, e3_2 = d3_2 & ~d4_2, e3_3 = d3_3 & ~d4_3;
    const e4_0 = d4_0 & ~d5_0, e4_1 = d4_1 & ~d5_1, e4_2 = d4_2 & ~d5_2, e4_3 = d4_3 & ~d5_3;
    const e5_0 = d5_0 & ~d6_0, e5_1 = d5_1 & ~d6_1, e5_2 = d5_2 & ~d6_2, e5_3 = d5_3 & ~d6_3;
    const e6_0 = d6_0 & ~d7_0, e6_1 = d6_1 & ~d7_1, e6_2 = d6_2 & ~d7_2, e6_3 = d6_3 & ~d7_3;

    for (let i = 0; i < n; ++i) {
      const mk = masks[i];
      const m0 = u0 & mk[0], m1 = u1 & mk[1], m2 = u2 & mk[2], m3 = u3 & mk[3];
      const c1 = pop32(m0 & e1_0) + pop32(m1 & e1_1) + pop32(m2 & e1_2) + pop32(m3 & e1_3);
      const c2 = pop32(m0 & e2_0) + pop32(m1 & e2_1) + pop32(m2 & e2_2) + pop32(m3 & e2_3);
      const c3 = pop32(m0 & e3_0) + pop32(m1 & e3_1) + pop32(m2 & e3_2) + pop32(m3 & e3_3);
      const c4 = pop32(m0 & e4_0) + pop32(m1 & e4_1) + pop32(m2 & e4_2) + pop32(m3 & e4_3);
      const c5 = pop32(m0 & e5_0) + pop32(m1 & e5_1) + pop32(m2 & e5_2) + pop32(m3 & e5_3);
      const c6 = pop32(m0 & e6_0) + pop32(m1 & e6_1) + pop32(m2 & e6_2) + pop32(m3 & e6_3);
      outW60[i] = 60 * c1 + 30 * c2 + 20 * c3 + 15 * c4 + 12 * c5 + 10 * c6;
    }
  }

  // Exact C++ splitmix64(0x4d4554524f585f32ULL) Zobrist generator (runs once at constructor init)
  function makeSplitMix64() {
    const MASK64 = 0xFFFFFFFFFFFFFFFFn;
    let seed = 0x4d4554524f585f32n;
    return function nextPair() {
      seed = (seed + 0x9e3779b97f4a7c15n) & MASK64;
      let z = seed;
      z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
      z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
      z = (z ^ (z >> 31n)) & MASK64;
      return [Number(z & 0xFFFFFFFFn) >>> 0, Number((z >> 32n) & 0xFFFFFFFFn) >>> 0];
    };
  }

  // =========================================================================
  // MetroXSolver v2
  // =========================================================================

  class MetroXSolver {
    constructor(scenario) {
      this.scenario = scenario;
      this.map = scenario.map;
      this.settings = scenario.settings || { allow_short_use: true, max_states: 250000, validate_deck: true };
      this.maxStatesBudget = (this.settings.max_states !== undefined) ? this.settings.max_states : 250000;

      this.bestScore = -99999;
      this.bestPlaybook = [];
      this.bestBreakdown = {
        route_score: 0,
        transfer_score: 0,
        empty_stations: 0,
        penalty: 0
      };
      this.statesEvaluated = 0;

      this._precalculate();
    }

    setMaxStates(budget) {
      this.maxStatesBudget = budget;
    }

    getMaxStates() {
      return this.maxStatesBudget;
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

    _precalculate() {
      const map = this.map;
      this.numRoutes = map.routes.length;
      this.numTurns = this.scenario.turns.length;

      this.stationBit = new Array(map.total_stations);
      this.allStationsMask = mask128Empty();
      this.staticDeg1Mask = mask128Empty();
      this.multiHubsSorted = [];
      this.topHubPts = 2;

      for (let s = 0; s < map.total_stations; ++s) {
        const sb = mask128Empty();
        mask128Set(sb, s);
        this.stationBit[s] = sb;
        mask128Set(this.allStationsMask, s);
        if (map.station_degrees[s] === 1) {
          mask128Set(this.staticDeg1Mask, s);
        } else if (map.station_degrees[s] >= 2) {
          this.multiHubsSorted.push(s);
          if (map.station_transfer_pts[s] > this.topHubPts) {
            this.topHubPts = map.station_transfer_pts[s];
          }
        }
      }

      this.multiHubsSorted.sort((a, b) => map.station_transfer_pts[b] - map.station_transfer_pts[a]);

      this.paths = [];
      this.rmeta = new Array(this.numRoutes);
      this.stationIncidences = Array.from({ length: map.total_stations }, () => []);
      this.maxRouteGoldSum = 0;

      const addPath = (rid, bidx, isRev, stList, exclMask128) => {
        const pid = this.paths.length;
        const len = stList.length;
        const useBit64 = (len <= 64 && pid < MAX_PATHS);
        const prefixMasks = new Array(len + 1);
        const seen = mask128Empty();
        prefixMasks[0] = [0, 0, 0, 0];
        let hasDup = false;
        let hubLo = 0, hubHi = 0;
        let deg1Lo = 0, deg1Hi = 0;

        for (let i = 0; i < len; ++i) {
          const sid = stList[i];
          if (mask128Test(seen, sid)) hasDup = true;
          mask128Set(seen, sid);
          prefixMasks[i + 1] = [seen[0], seen[1], seen[2], seen[3]];
          if (useBit64) {
            if (map.station_degrees[sid] >= 2) {
              if (i < 32) hubLo = (hubLo | (1 << i)) >>> 0;
              else hubHi = (hubHi | (1 << (i - 32))) >>> 0;
            } else if (map.station_degrees[sid] === 1) {
              if (i < 32) deg1Lo = (deg1Lo | (1 << i)) >>> 0;
              else deg1Hi = (deg1Hi | (1 << (i - 32))) >>> 0;
            }
          }
        }

        const fullLo = useBit64 ? lowMask64Lo(len) : 0;
        const fullHi = useBit64 ? lowMask64Hi(len) : 0;
        if (useBit64) {
          for (let i = 0; i < len; ++i) {
            const sid = stList[i];
            const cLo = i < 32 ? ((1 << i) >>> 0) : 0;
            const cHi = i >= 32 ? ((1 << (i - 32)) >>> 0) : 0;
            let merged = false;
            const incList = this.stationIncidences[sid];
            for (let k = 0; k < incList.length; ++k) {
              if (incList[k].pathId === pid) {
                incList[k].cLo = (incList[k].cLo | cLo) >>> 0;
                incList[k].cHi = (incList[k].cHi | cHi) >>> 0;
                merged = true;
                break;
              }
            }
            if (!merged) {
              incList.push({ pathId: pid, cLo, cHi, firstPos: i });
            }
          }
        }

        this.paths.push({
          routeId: rid,
          branchIdx: bidx,
          isReverseLoop: isRev,
          stations: stList,
          len,
          useBit64,
          prefixMasks,
          hasDupStation: hasDup,
          fullLo,
          fullHi,
          hubLo,
          hubHi,
          deg1Lo,
          deg1Hi,
          exclMask: exclMask128
        });
        return pid;
      };

      for (let r = 0; r < this.numRoutes; ++r) {
        const rt = map.routes[r];
        const oppTurn = (r < this.scenario.opponent_finish_turns.length)
          ? this.scenario.opponent_finish_turns[r]
          : 999999;
        const rMask = mask128FromBigInt(rt.mask, map.total_stations);
        this.maxRouteGoldSum += rt.gold_bonus;

        const rm = {
          id: r,
          maxWindows: rt.max_windows,
          goldBonus: rt.gold_bonus,
          silverBonus: rt.silver_bonus,
          oppTurn,
          isLoop: !!rt.is_loop,
          isBranching: !!rt.is_branching,
          mask: rMask,
          primaryPath: -1,
          reversePath: -1,
          branches: []
        };

        if (rm.isBranching) {
          for (let b = 0; b < rt.branches.length; ++b) {
            const br = rt.branches[b];
            const bMask = mask128FromBigInt(br.mask, map.total_stations);
            const excl = mask128FromBigInt(br.exclusive_mask, map.total_stations);
            const pid = addPath(r, b, false, br.stations, excl);
            rm.branches.push({
              pathId: pid,
              gold: br.gold_bonus,
              silver: br.silver_bonus,
              mask: bMask,
              exclMask: excl,
              otherExclUnion: mask128Empty()
            });
          }
          for (let b = 0; b < rm.branches.length; ++b) {
            const ou = [0, 0, 0, 0];
            for (let b2 = 0; b2 < rm.branches.length; ++b2) {
              if (b2 !== b) {
                ou[0] = (ou[0] | rm.branches[b2].exclMask[0]) >>> 0;
                ou[1] = (ou[1] | rm.branches[b2].exclMask[1]) >>> 0;
                ou[2] = (ou[2] | rm.branches[b2].exclMask[2]) >>> 0;
                ou[3] = (ou[3] | rm.branches[b2].exclMask[3]) >>> 0;
              }
            }
            const bm = rm.branches[b].mask;
            rm.branches[b].otherExclUnion = [
              (ou[0] & ~bm[0]) >>> 0,
              (ou[1] & ~bm[1]) >>> 0,
              (ou[2] & ~bm[2]) >>> 0,
              (ou[3] & ~bm[3]) >>> 0
            ];
          }
        } else if (rm.isLoop && rt.reverse_stations && rt.reverse_stations.length > 0) {
          rm.primaryPath = addPath(r, -1, false, rt.stations, mask128Empty());
          rm.reversePath = addPath(r, -1, true, rt.reverse_stations, mask128Empty());
        } else {
          rm.primaryPath = addPath(r, -1, false, rt.stations, mask128Empty());
        }
        this.rmeta[r] = rm;
      }
      this.numPaths = this.paths.length;

      const T = this.numTurns;
      this.remainingTransfers = new Int32Array(T + 1);
      this.remainingFreeCards = new Int32Array(T + 1);
      this.transferTurnIndices = [];
      for (let i = 0; i < T; ++i) {
        if (this.scenario.turns[i].type === 'TRANSFER') {
          this.transferTurnIndices.push(i);
        }
      }
      for (let i = T - 1; i >= 0; --i) {
        this.remainingTransfers[i] = this.remainingTransfers[i + 1] +
          (this.scenario.turns[i].type === 'TRANSFER' ? 1 : 0);
        this.remainingFreeCards[i] = this.remainingFreeCards[i + 1] +
          (this.scenario.turns[i].type === 'FREE' ? 1 : 0);
      }

      // Precompute interval card capacity tables for every [t, h)
      this.intervalStats = new Array((T + 1) * (T + 1));
      for (let t = 0; t <= T; ++t) {
        for (let h = t; h <= T; ++h) {
          let nonFree = 0, nonTransNf = 0, freeCnt = 0, skipCnt = 0, transCnt = 0, numCnt = 0;
          let maxNumVal = 0, skipExtraBridges = 0;
          const nfCaps = [], ntCaps = [], numCaps = [], skipCaps = [];
          for (let i = t; i < h; ++i) {
            const c = this.scenario.turns[i];
            if (c.type === 'FREE') {
              freeCnt++;
            } else if (c.type === 'TRANSFER') {
              nonFree++;
              transCnt++;
              if (maxNumVal < 1) maxNumVal = 1;
              nfCaps.push(1);
            } else if (c.type === 'SKIP') {
              nonFree++;
              nonTransNf++;
              skipCnt++;
              if (c.value > 1) skipExtraBridges += (c.value - 1);
              nfCaps.push(c.value);
              ntCaps.push(c.value);
              skipCaps.push(c.value);
            } else {
              nonFree++;
              nonTransNf++;
              numCnt++;
              if (c.value > maxNumVal) maxNumVal = c.value;
              nfCaps.push(c.value);
              ntCaps.push(c.value);
              numCaps.push(c.value);
            }
          }
          nfCaps.sort((a, b) => b - a);
          ntCaps.sort((a, b) => b - a);
          numCaps.sort((a, b) => b - a);
          skipCaps.sort((a, b) => b - a);

          const topNonFreeSum = new Uint16Array(36);
          const topNonTransSum = new Uint16Array(36);
          const topNumSum = new Uint16Array(36);
          const topSkipSum = new Uint16Array(16);
          for (let k = 1; k < 36; ++k) {
            topNonFreeSum[k] = topNonFreeSum[k - 1] + (k <= nfCaps.length ? nfCaps[k - 1] : 0);
            topNonTransSum[k] = topNonTransSum[k - 1] + (k <= ntCaps.length ? ntCaps[k - 1] : 0);
            topNumSum[k] = topNumSum[k - 1] + (k <= numCaps.length ? numCaps[k - 1] : 0);
          }
          for (let k = 1; k < 16; ++k) {
            topSkipSum[k] = topSkipSum[k - 1] + (k <= skipCaps.length ? skipCaps[k - 1] : 0);
          }
          const maxTotalMarks = topNonFreeSum[Math.min(nonFree, 35)] + freeCnt;
          this.intervalStats[t * (T + 1) + h] = {
            nonFree,
            nonTransNf,
            freeCnt,
            skipCnt,
            transCnt,
            numCnt,
            maxNumVal,
            skipExtraBridges,
            maxTotalMarks,
            topNonFreeSum,
            topNonTransSum,
            topNumSum,
            topSkipSum
          };
        }
      }

      // Zobrist tables (exact bit-for-bit match with C++ splitmix64)
      const nextZob = makeSplitMix64();
      this.zobStLo = new Uint32Array(MAX_STATIONS);
      this.zobStHi = new Uint32Array(MAX_STATIONS);
      for (let s = 0; s < MAX_STATIONS; ++s) {
        const [lo, hi] = nextZob();
        this.zobStLo[s] = lo;
        this.zobStHi[s] = hi;
      }
      this.zobWinLo = new Uint32Array(32 * 32);
      this.zobWinHi = new Uint32Array(32 * 32);
      this.zobBrLo = new Uint32Array(32 * 8);
      this.zobBrHi = new Uint32Array(32 * 8);
      this.zobCompLo = new Uint32Array(32);
      this.zobCompHi = new Uint32Array(32);
      for (let r = 0; r < 32; ++r) {
        for (let w = 0; w < 32; ++w) {
          const [lo, hi] = nextZob();
          this.zobWinLo[r * 32 + w] = lo;
          this.zobWinHi[r * 32 + w] = hi;
        }
        for (let b = 0; b < 8; ++b) {
          const [lo, hi] = nextZob();
          this.zobBrLo[r * 8 + b] = lo;
          this.zobBrHi[r * 8 + b] = hi;
        }
        const [clo, chi] = nextZob();
        this.zobCompLo[r] = clo;
        this.zobCompHi[r] = chi;
      }
      this.zobTurnLo = new Uint32Array(128);
      this.zobTurnHi = new Uint32Array(128);
      for (let t = 0; t < 128; ++t) {
        const [lo, hi] = nextZob();
        this.zobTurnLo[t] = lo;
        this.zobTurnHi[t] = hi;
      }

      this.ttBuckets = (1 << 17);
      this.ttMask = this.ttBuckets - 1;
      this.ttAllocated = false;
      this.ttGen = 1;

      // Pre-allocated zero-GC scratch buffers for _analyzePathRuns, _computeFastDeltaUb, and _packWinBr
      this._pkW0 = 0; this._pkW1 = 0; this._pkW2 = 0; this._pkW3 = 0; this._pkB0 = 0; this._pkB1 = 0;
      this._scOutLpLo = 0;
      this._scOutLpHi = 0;
      this._scRunStarts = new Int32Array(64);
      this._scRunLens = new Int32Array(64);
      this._scRunHasPriv = new Uint8Array(64);

      this._scOpen1 = new Uint32Array(4);
      this._scOpen2 = new Uint32Array(4);
      this._scPmask = new Uint32Array(4);
      this._scUnmarked = new Uint32Array(4);
      this._scWRem = new Int32Array(32);
      this._scRunHist = new Int32Array(65);
      this._scRouteTopRuns = new Int32Array(32 * 6);
      this._scBranchTopRuns = new Int32Array(32 * 4 * 6);
      this._scRoutePrivRuns = new Int32Array(32);
      this._scBranchPrivRuns = new Int32Array(32 * 4);
      this._scRouteLpLo = new Uint32Array(32);
      this._scRouteLpHi = new Uint32Array(32);
      this._scBranchLpLo = new Uint32Array(32 * 4);
      this._scBranchLpHi = new Uint32Array(32 * 4);
      this._scTrTmp = new Int32Array(6);
      this._scMaxRunSlot = new Int32Array(6);
      this._scTopRunsGlobal = new Int32Array(36);
      this._scTrGain = new Int32Array(36);
      this._scTrTurns = new Int32Array(36);
      this._scPathActive = new Uint8Array(MAX_PATHS);
      this._scPPrivLo = new Uint32Array(MAX_PATHS);
      this._scPPrivHi = new Uint32Array(MAX_PATHS);
      this._scSlotVals = new Int32Array(36);
      this._scMCapKtr = new Int32Array(36);
      this._scEffMCapKtr = new Int32Array(36);
      this._scTrPlusPen = new Int32Array(36);
      this._scMCapCache = new Int32Array(Math.max(128, this.numTurns + 2));

      this._scFeasCards = 0;
      this._scFeasFree = 0;
      this._scFeasEf = 0;
      this._scFeasPcnt = 0;
      this._scFeasCdeg1 = 0;

      this._scAlivePool = Array.from({ length: 32 }, () => ({
        rid: 0, bestBonus: 0, silverBonus: 0, goldUpgrade: 0, oppTurn: 0,
        minCardsT: 0, minFreeT: 0, minExtraFreeT: 0, openPcntT: 0, closedDeg1T: 0,
        wRem: 0, minCardsG: 0, openPcntG: 0, uPop: 0,
        unionMask: new Uint32Array(4),
        uMask: new Uint32Array(4)
      }));
      this._scAlivePtrs = new Array(32);
      this._scAliveUMasks = new Array(32);
      this._scDeadMasks = Array.from({ length: 32 }, () => new Uint32Array(4));
      this._scSufBonus = new Int32Array(33);
      this._scW60 = new Int32Array(32);
      this._scFVals = new Int32Array(32);
      this._scFCWts = new Int32Array(32);
      this._scFFrVals = new Int32Array(32);
      this._scFFrWts = new Int32Array(32);
      this._scFEfVals = new Int32Array(32);
      this._scFEfWts = new Int32Array(32);
      this._scGIdxs = new Int32Array(32);
      this._scSufUpg = new Int32Array(33);
    }

    _initTT() {
      const sz = this.ttBuckets * 2;
      if (!this.ttAllocated) {
        this.ttAllocated = true;
        this.ttGenArr = new Uint8Array(sz);
        this.ttTurnArr = new Uint8Array(sz);
        this.ttDeltaArr = new Int16Array(sz);
        this.ttHLoArr = new Uint32Array(sz);
        this.ttHHiArr = new Uint32Array(sz);
        this.ttM0Arr = new Uint32Array(sz);
        this.ttM1Arr = new Uint32Array(sz);
        this.ttM2Arr = new Uint32Array(sz);
        this.ttM3Arr = new Uint32Array(sz);
        this.ttW0Arr = new Uint32Array(sz);
        this.ttW1Arr = new Uint32Array(sz);
        this.ttW2Arr = new Uint32Array(sz);
        this.ttW3Arr = new Uint32Array(sz);
        this.ttB0Arr = new Uint32Array(sz);
        this.ttB1Arr = new Uint32Array(sz);
        this.ttCompArr = new Uint32Array(sz);
      }
      this.ttGen = (this.ttGen + 1) & 0xFF;
      if (this.ttGen === 0) {
        this.ttGenArr.fill(0);
        this.ttGen = 1;
      }
    }

    _getInterval(t, h) {
      return this.intervalStats[t * (this.numTurns + 1) + h];
    }

    _makeInitialFastState() {
      const wu = new Uint8Array(this.numRoutes);
      const bc = new Int8Array(this.numRoutes);
      bc.fill(-1);
      let hLo = 0, hHi = 0;
      for (let r = 0; r < this.numRoutes; ++r) {
        hLo = (hLo ^ this.zobWinLo[r * 32] ^ this.zobBrLo[r * 8]) >>> 0;
        hHi = (hHi ^ this.zobWinHi[r * 32] ^ this.zobBrHi[r * 8]) >>> 0;
      }
      const pCap = Math.min(this.numPaths, MAX_PATHS);
      const pLo = new Uint32Array(pCap);
      const pHi = new Uint32Array(pCap);
      for (let p = 0; p < pCap; ++p) {
        pLo[p] = this.paths[p].fullLo;
        pHi[p] = this.paths[p].fullHi;
      }
      return {
        m0: 0, m1: 0, m2: 0, m3: 0,
        hLo, hHi,
        completedMask: 0,
        route_score: 0,
        transfer_score: 0,
        markedCount: 0,
        windowsUsed: wu,
        branchChoices: bc,
        pLo, pHi
      };
    }

    _toFastState(extState) {
      const fs = this._makeInitialFastState();
      fs.completedMask = (extState.completed_routes_mask || 0) >>> 0;
      fs.route_score = extState.route_score || 0;
      fs.transfer_score = extState.transfer_score || 0;

      let hLo = 0, hHi = 0;
      const bi = extState.stations_marked || 0n;
      for (let s = 0; s < this.map.total_stations; ++s) {
        if ((bi >> BigInt(s)) & 1n) {
          if ((s >>> 5) === 0) fs.m0 = (fs.m0 | (1 << (s & 31))) >>> 0;
          else if ((s >>> 5) === 1) fs.m1 = (fs.m1 | (1 << (s & 31))) >>> 0;
          else if ((s >>> 5) === 2) fs.m2 = (fs.m2 | (1 << (s & 31))) >>> 0;
          else fs.m3 = (fs.m3 | (1 << (s & 31))) >>> 0;
          fs.markedCount++;
          hLo = (hLo ^ this.zobStLo[s]) >>> 0;
          hHi = (hHi ^ this.zobStHi[s]) >>> 0;
          const incs = this.stationIncidences[s];
          for (let k = 0; k < incs.length; ++k) {
            const pid = incs[k].pathId;
            fs.pLo[pid] = (fs.pLo[pid] & ~incs[k].cLo) >>> 0;
            fs.pHi[pid] = (fs.pHi[pid] & ~incs[k].cHi) >>> 0;
          }
        }
      }

      for (let r = 0; r < this.numRoutes; ++r) {
        const w = (extState.windows_used && extState.windows_used[r] !== undefined) ? extState.windows_used[r] : 0;
        const b = (extState.branch_choices && extState.branch_choices[r] !== undefined) ? extState.branch_choices[r] : -1;
        fs.windowsUsed[r] = w;
        fs.branchChoices[r] = b;
        const wKey = r * 32 + Math.min(w, 31);
        const bKey = r * 8 + ((b + 1) & 7);
        hLo = (hLo ^ this.zobWinLo[wKey] ^ this.zobBrLo[bKey]) >>> 0;
        hHi = (hHi ^ this.zobWinHi[wKey] ^ this.zobBrHi[bKey]) >>> 0;
        if (fs.completedMask & (1 << r)) {
          hLo = (hLo ^ this.zobCompLo[r]) >>> 0;
          hHi = (hHi ^ this.zobCompHi[r]) >>> 0;
        }
      }
      fs.hLo = hLo;
      fs.hHi = hHi;
      return fs;
    }

    _packWinBr(fs) {
      let w0 = 0, w1 = 0, w2 = 0, w3 = 0, b0 = 0, b1 = 0;
      const wu = fs.windowsUsed;
      const bc = fs.branchChoices;
      for (let r = 0; r < this.numRoutes; ++r) {
        const w = wu[r] & 0xF;
        if (r < 8) w0 = (w0 | (w << (r * 4))) >>> 0;
        else if (r < 16) w1 = (w1 | (w << ((r - 8) * 4))) >>> 0;
        else if (r < 24) w2 = (w2 | (w << ((r - 16) * 4))) >>> 0;
        else w3 = (w3 | (w << ((r - 24) * 4))) >>> 0;
        const b = (bc[r] + 1) & 0x3;
        if (r < 16) b0 = (b0 | (b << (r * 2))) >>> 0;
        else b1 = (b1 | (b << ((r - 16) * 2))) >>> 0;
      }
      this._pkW0 = w0; this._pkW1 = w1; this._pkW2 = w2; this._pkW3 = w3;
      this._pkB0 = b0; this._pkB1 = b1;
    }

    _stateTestMarked(st, sid) {
      const limb = sid >>> 5;
      const bit = 1 << (sid & 31);
      if (limb === 0) return (st.m0 & bit) !== 0;
      if (limb === 1) return (st.m1 & bit) !== 0;
      if (limb === 2) return (st.m2 & bit) !== 0;
      return (st.m3 & bit) !== 0;
    }

    _rangeMaskForPath(ep, start, len) {
      if (!ep.hasDupStation) {
        const a = ep.prefixMasks[start + len];
        const b = ep.prefixMasks[start];
        return [(a[0] ^ b[0]) >>> 0, (a[1] ^ b[1]) >>> 0, (a[2] ^ b[2]) >>> 0, (a[3] ^ b[3]) >>> 0];
      }
      const m = [0, 0, 0, 0];
      for (let i = start; i < start + len; ++i) {
        mask128Set(m, ep.stations[i]);
      }
      return m;
    }

    _appendFastMovesForPath(state, pid, card, allowShort, futureTransfers, open2, isLastWin, out, routeStartIdx, fixedBranch, canonicalPrune) {
      const ep = this.paths[pid];
      const rid = ep.routeId;

      const pushUnique = (cand) => {
        for (let i = routeStartIdx; i < out.length; ++i) {
          const e = out[i];
          if (e.isTransfer === cand.isTransfer &&
              e.transferStation === cand.transferStation &&
              e.branchChoice === cand.branchChoice &&
              mask128Eq(e.delta, cand.delta)) {
            return;
          }
        }
        out.push(cand);
      };

      const resolveBranch = (delta) => {
        if (ep.branchIdx < 0) return -1;
        if (fixedBranch >= 0) return fixedBranch;
        const ex = ep.exclMask;
        const hitsExcl = ((delta[0] & ex[0]) | (delta[1] & ex[1]) | (delta[2] & ex[2]) | (delta[3] & ex[3])) !== 0;
        return hitsExcl ? ep.branchIdx : -1;
      };

      if (ep.useBit64) {
        const uLo = state.pLo[pid];
        const uHi = state.pHi[pid];

        if (card.type === 'TRANSFER') {
          let d = [0, 0, 0, 0];
          let isTr = false;
          let trSid = -1;
          let trPts = 0;
          if ((uLo | uHi) !== 0) {
            const pos = ctz64(uLo, uHi);
            trSid = ep.stations[pos];
            const sb = this.stationBit[trSid];
            d = [sb[0], sb[1], sb[2], sb[3]];
            isTr = true;
            trPts = this.map.station_transfer_pts[trSid];
          }
          pushUnique({
            delta: d,
            routeIdx: rid,
            pathIdx: pid,
            branchChoice: resolveBranch(d),
            isTransfer: isTr,
            transferStation: trSid,
            transferPoints: trPts
          });
          return;
        }

        if (card.type === 'NUMBER') {
          if ((uLo | uHi) === 0) {
            pushUnique({
              delta: [0, 0, 0, 0],
              routeIdx: rid,
              pathIdx: pid,
              branchChoice: fixedBranch,
              isTransfer: false,
              transferStation: -1,
              transferPoints: 0
            });
            return;
          }

          const first = ctz64(uLo, uHi);
          const contig = contigOnesFrom64(uLo, uHi, first);
          const take = Math.min(card.value, contig);
          const fullD = this._rangeMaskForPath(ep, first, take);
          pushUnique({
            delta: fullD,
            routeIdx: rid,
            pathIdx: pid,
            branchChoice: resolveBranch(fullD),
            isTransfer: false,
            transferStation: -1,
            transferPoints: 0
          });

          if (allowShort && futureTransfers && take > 1) {
            for (let len = 1; len < take; ++len) {
              const nextPos = first + len;
              if (testBit64(ep.hubLo, ep.hubHi, nextPos)) {
                const nextSid = ep.stations[nextPos];
                if (canonicalPrune && isLastWin && !mask128Test(open2, nextSid)) continue;
                const sd = this._rangeMaskForPath(ep, first, len);
                pushUnique({
                  delta: sd,
                  routeIdx: rid,
                  pathIdx: pid,
                  branchChoice: resolveBranch(sd),
                  isTransfer: false,
                  transferStation: -1,
                  transferPoints: 0
                });
              }
            }
          }
          return;
        }

        if (card.type === 'SKIP') {
          if ((uLo | uHi) === 0) {
            pushUnique({
              delta: [0, 0, 0, 0],
              routeIdx: rid,
              pathIdx: pid,
              branchChoice: fixedBranch,
              isTransfer: false,
              transferStation: -1,
              transferPoints: 0
            });
            return;
          }

          const pickedPos = [];
          const prefD = [[0, 0, 0, 0]];
          let tLo = uLo, tHi = uHi;
          while ((tLo | tHi) !== 0 && pickedPos.length < card.value) {
            let pos;
            if (tLo !== 0) {
              pos = ctz32(tLo);
              tLo = (tLo & (tLo - 1)) >>> 0;
            } else {
              pos = 32 + ctz32(tHi);
              tHi = (tHi & (tHi - 1)) >>> 0;
            }
            const prev = prefD[pickedPos.length];
            const sb = this.stationBit[ep.stations[pos]];
            prefD.push([(prev[0] | sb[0]) >>> 0, (prev[1] | sb[1]) >>> 0, (prev[2] | sb[2]) >>> 0, (prev[3] | sb[3]) >>> 0]);
            pickedPos.push(pos);
          }

          const take = pickedPos.length;
          const fullD = prefD[take];
          pushUnique({
            delta: fullD,
            routeIdx: rid,
            pathIdx: pid,
            branchChoice: resolveBranch(fullD),
            isTransfer: false,
            transferStation: -1,
            transferPoints: 0
          });

          if (allowShort && futureTransfers && take > 1) {
            for (let len = 1; len < take; ++len) {
              const nextSid = ep.stations[pickedPos[len]];
              if (this.map.station_degrees[nextSid] >= 2) {
                if (canonicalPrune && isLastWin && !mask128Test(open2, nextSid)) continue;
                const sd = prefD[len];
                pushUnique({
                  delta: sd,
                  routeIdx: rid,
                  pathIdx: pid,
                  branchChoice: resolveBranch(sd),
                  isTransfer: false,
                  transferStation: -1,
                  transferPoints: 0
                });
              }
            }
          }
          return;
        }
      }

      // Fallback for synthetic paths > 64 stops
      if (card.type === 'TRANSFER') {
        let firstSid = -1;
        for (const sid of ep.stations) {
          if (!this._stateTestMarked(state, sid)) { firstSid = sid; break; }
        }
        const d = firstSid >= 0 ? this.stationBit[firstSid].slice() : [0, 0, 0, 0];
        pushUnique({
          delta: d,
          routeIdx: rid,
          pathIdx: pid,
          branchChoice: resolveBranch(d),
          isTransfer: firstSid >= 0,
          transferStation: firstSid,
          transferPoints: firstSid >= 0 ? this.map.station_transfer_pts[firstSid] : 0
        });
      } else if (card.type === 'NUMBER') {
        let firstIdx = ep.len;
        for (let i = 0; i < ep.len; ++i) {
          if (!this._stateTestMarked(state, ep.stations[i])) { firstIdx = i; break; }
        }
        if (firstIdx === ep.len) {
          pushUnique({ delta: [0, 0, 0, 0], routeIdx: rid, pathIdx: pid, branchChoice: fixedBranch, isTransfer: false, transferStation: -1, transferPoints: 0 });
        } else {
          const cands = [];
          const pref = [[0, 0, 0, 0]];
          for (let i = firstIdx; i < ep.len && cands.length < card.value; ++i) {
            if (this._stateTestMarked(state, ep.stations[i])) break;
            const prev = pref[cands.length];
            const sb = this.stationBit[ep.stations[i]];
            pref.push([(prev[0] | sb[0]) >>> 0, (prev[1] | sb[1]) >>> 0, (prev[2] | sb[2]) >>> 0, (prev[3] | sb[3]) >>> 0]);
            cands.push(ep.stations[i]);
          }
          const fmD = pref[cands.length];
          pushUnique({ delta: fmD, routeIdx: rid, pathIdx: pid, branchChoice: resolveBranch(fmD), isTransfer: false, transferStation: -1, transferPoints: 0 });
          if (allowShort && futureTransfers && cands.length > 1) {
            for (let len = 1; len < cands.length; ++len) {
              if (this.map.station_degrees[cands[len]] >= 2) {
                const sd = pref[len];
                pushUnique({ delta: sd, routeIdx: rid, pathIdx: pid, branchChoice: resolveBranch(sd), isTransfer: false, transferStation: -1, transferPoints: 0 });
              }
            }
          }
        }
      } else if (card.type === 'SKIP') {
        const cands = [];
        const pref = [[0, 0, 0, 0]];
        for (let i = 0; i < ep.len && cands.length < card.value; ++i) {
          if (!this._stateTestMarked(state, ep.stations[i])) {
            const prev = pref[cands.length];
            const sb = this.stationBit[ep.stations[i]];
            pref.push([(prev[0] | sb[0]) >>> 0, (prev[1] | sb[1]) >>> 0, (prev[2] | sb[2]) >>> 0, (prev[3] | sb[3]) >>> 0]);
            cands.push(ep.stations[i]);
          }
        }
        const fmD = pref[cands.length];
        pushUnique({
          delta: fmD,
          routeIdx: rid,
          pathIdx: pid,
          branchChoice: cands.length === 0 ? fixedBranch : resolveBranch(fmD),
          isTransfer: false,
          transferStation: -1,
          transferPoints: 0
        });
        if (allowShort && futureTransfers && cands.length > 1) {
          for (let len = 1; len < cands.length; ++len) {
            if (this.map.station_degrees[cands[len]] >= 2) {
              const sd = pref[len];
              pushUnique({ delta: sd, routeIdx: rid, pathIdx: pid, branchChoice: resolveBranch(sd), isTransfer: false, transferStation: -1, transferPoints: 0 });
            }
          }
        }
      }
    }

    _generateFastMoves(state, turn, canonicalPrune) {
      const out = [];
      const card = this.scenario.turns[turn];
      const futureTransfers = (this.remainingTransfers[turn + 1] > 0);
      const allowShort = this.settings.allow_short_use;

      const u0 = (this.allStationsMask[0] & ~state.m0) >>> 0;
      const u1 = (this.allStationsMask[1] & ~state.m1) >>> 0;
      const u2 = (this.allStationsMask[2] & ~state.m2) >>> 0;
      const u3 = (this.allStationsMask[3] & ~state.m3) >>> 0;

      const open1 = [0, 0, 0, 0];
      const open2 = [0, 0, 0, 0];
      for (let r = 0; r < this.numRoutes; ++r) {
        if (state.windowsUsed[r] < this.rmeta[r].maxWindows) {
          const rm = this.rmeta[r];
          const rmk = (rm.isBranching && state.branchChoices[r] >= 0)
            ? rm.branches[state.branchChoices[r]].mask
            : rm.mask;
          open2[0] = (open2[0] | (open1[0] & rmk[0])) >>> 0;
          open2[1] = (open2[1] | (open1[1] & rmk[1])) >>> 0;
          open2[2] = (open2[2] | (open1[2] & rmk[2])) >>> 0;
          open2[3] = (open2[3] | (open1[3] & rmk[3])) >>> 0;
          open1[0] = (open1[0] | rmk[0]) >>> 0;
          open1[1] = (open1[1] | rmk[1]) >>> 0;
          open1[2] = (open1[2] | rmk[2]) >>> 0;
          open1[3] = (open1[3] | rmk[3]) >>> 0;
        }
      }

      if (card.type === 'FREE') {
        if (!canonicalPrune) {
          let foundInc = false;
          for (let s = 0; s < this.map.total_stations; ++s) {
            if (!this._stateTestMarked(state, s)) {
              let inInc = false;
              for (let r = 0; r < this.numRoutes; ++r) {
                if (!(state.completedMask & (1 << r))) {
                  const rm = this.rmeta[r];
                  const cm = (rm.isBranching && state.branchChoices[r] >= 0)
                    ? rm.branches[state.branchChoices[r]].mask
                    : rm.mask;
                  if (mask128Test(cm, s)) { inInc = true; break; }
                }
              }
              if (inInc) {
                foundInc = true;
                const sb = this.stationBit[s];
                out.push({ delta: [sb[0], sb[1], sb[2], sb[3]], routeIdx: -1, pathIdx: -1, branchChoice: -1, isTransfer: false, transferStation: -1, transferPoints: 0 });
              }
            }
          }
          if (!foundInc) {
            for (let s = 0; s < this.map.total_stations; ++s) {
              if (!this._stateTestMarked(state, s)) {
                const sb = this.stationBit[s];
                out.push({ delta: [sb[0], sb[1], sb[2], sb[3]], routeIdx: -1, pathIdx: -1, branchChoice: -1, isTransfer: false, transferStation: -1, transferPoints: 0 });
              }
            }
          }
          return out;
        }

        const remFreeNow = this.remainingFreeCards[turn];
        const compClosedRouteBit = new Uint32Array(MAX_STATIONS);
        let closedBitIdx = 0;
        const deadCompUnion = [0, 0, 0, 0];

        for (let r = 0; r < this.numRoutes; ++r) {
          const rm = this.rmeta[r];
          if ((state.completedMask & (1 << r)) || state.windowsUsed[r] < rm.maxWindows) continue;
          if (rm.isBranching) {
            const chosen = state.branchChoices[r];
            for (let b = 0; b < rm.branches.length; ++b) {
              if (chosen >= 0 && b !== chosen) continue;
              const bm = rm.branches[b].mask;
              const need = pop32(u0 & bm[0] & ~open1[0]) + pop32(u1 & bm[1] & ~open1[1]) +
                           pop32(u2 & bm[2] & ~open1[2]) + pop32(u3 & bm[3] & ~open1[3]);
              if (need <= remFreeNow && closedBitIdx < 31) {
                const tag = (1 << closedBitIdx++) >>> 0;
                deadCompUnion[0] = (deadCompUnion[0] | (u0 & bm[0])) >>> 0;
                deadCompUnion[1] = (deadCompUnion[1] | (u1 & bm[1])) >>> 0;
                deadCompUnion[2] = (deadCompUnion[2] | (u2 & bm[2])) >>> 0;
                deadCompUnion[3] = (deadCompUnion[3] | (u3 & bm[3])) >>> 0;
                for (const s of this.paths[rm.branches[b].pathId].stations) {
                  if (!this._stateTestMarked(state, s)) compClosedRouteBit[s] = (compClosedRouteBit[s] | tag) >>> 0;
                }
              }
            }
          } else {
            const bm = rm.mask;
            const need = pop32(u0 & bm[0] & ~open1[0]) + pop32(u1 & bm[1] & ~open1[1]) +
                         pop32(u2 & bm[2] & ~open1[2]) + pop32(u3 & bm[3] & ~open1[3]);
            if (need <= remFreeNow && closedBitIdx < 31) {
              const tag = (1 << closedBitIdx++) >>> 0;
              deadCompUnion[0] = (deadCompUnion[0] | (u0 & bm[0])) >>> 0;
              deadCompUnion[1] = (deadCompUnion[1] | (u1 & bm[1])) >>> 0;
              deadCompUnion[2] = (deadCompUnion[2] | (u2 & bm[2])) >>> 0;
              deadCompUnion[3] = (deadCompUnion[3] | (u3 & bm[3])) >>> 0;
              for (const s of this.paths[rm.primaryPath].stations) {
                if (!this._stateTestMarked(state, s)) compClosedRouteBit[s] = (compClosedRouteBit[s] | tag) >>> 0;
              }
            }
          }
        }

        const emitted = [0, 0, 0, 0];
        const emitFree = (s) => {
          if (!mask128Test(emitted, s)) {
            mask128Set(emitted, s);
            const sb = this.stationBit[s];
            out.push({ delta: [sb[0], sb[1], sb[2], sb[3]], routeIdx: -1, pathIdx: -1, branchChoice: -1, isTransfer: false, transferStation: -1, transferPoints: 0 });
          }
        };

        const sp = [
          (u0 & (open2[0] | (open1[0] & deadCompUnion[0]))) >>> 0,
          (u1 & (open2[1] | (open1[1] & deadCompUnion[1]))) >>> 0,
          (u2 & (open2[2] | (open1[2] & deadCompUnion[2]))) >>> 0,
          (u3 & (open2[3] | (open1[3] & deadCompUnion[3]))) >>> 0
        ];
        for (let limb = 0; limb < 4; ++limb) {
          let w = sp[limb];
          while (w !== 0) {
            const b = ctz32(w);
            w = (w & (w - 1)) >>> 0;
            emitFree(limb * 32 + b);
          }
        }

        const purePriv = [
          (u0 & open1[0] & ~open2[0] & ~deadCompUnion[0]) >>> 0,
          (u1 & open1[1] & ~open2[1] & ~deadCompUnion[1]) >>> 0,
          (u2 & open1[2] & ~open2[2] & ~deadCompUnion[2]) >>> 0,
          (u3 & open1[3] & ~open2[3] & ~deadCompUnion[3]) >>> 0
        ];

        for (let r = 0; r < this.numRoutes; ++r) {
          const rm = this.rmeta[r];
          if (state.windowsUsed[r] >= rm.maxWindows) continue;
          const isLp = rm.isLoop;
          const scanEndpoints = (pid) => {
            const ep = this.paths[pid];
            const uhLo = ep.useBit64 ? ((state.pLo[pid] & ep.hubLo) >>> 0) : 0;
            const uhHi = ep.useBit64 ? ((state.pHi[pid] & ep.hubHi) >>> 0) : 0;
            let i = 0;
            while (i < ep.len) {
              if (!mask128Test(purePriv, ep.stations[i])) { i++; continue; }
              let j = i;
              while (j + 1 < ep.len && mask128Test(purePriv, ep.stations[j + 1])) j++;
              let keepInterior = false;
              if (futureTransfers && j > i + 1) {
                if (ep.useBit64) {
                  if (isLp) {
                    keepInterior = ((uhLo | uhHi) !== 0);
                  } else {
                    const mLo = lowMask64Lo(j + 1);
                    const mHi = lowMask64Hi(j + 1);
                    keepInterior = (((uhLo & ~mLo) | (uhHi & ~mHi)) !== 0);
                  }
                } else {
                  keepInterior = true;
                }
              }
              if (keepInterior) {
                for (let k = i; k <= j; ++k) emitFree(ep.stations[k]);
              } else {
                emitFree(ep.stations[i]);
                if (j > i) emitFree(ep.stations[j]);
              }
              i = j + 1;
            }
          };

          if (rm.isBranching) {
            const chosen = state.branchChoices[r];
            for (let b = 0; b < rm.branches.length; ++b) {
              if (chosen >= 0 && b !== chosen) continue;
              scanEndpoints(rm.branches[b].pathId);
              for (const sid of this.paths[rm.branches[b].pathId].stations) {
                if (mask128Test(purePriv, sid) && mask128Test(rm.branches[b].exclMask, sid)) {
                  emitFree(sid);
                  break;
                }
              }
            }
          } else {
            scanEndpoints(rm.primaryPath);
          }
        }

        const closedU = [
          (u0 & ~open1[0]) >>> 0,
          (u1 & ~open1[1]) >>> 0,
          (u2 & ~open1[2]) >>> 0,
          (u3 & ~open1[3]) >>> 0
        ];
        const seenSigs = [];
        for (let limb = 0; limb < 4; ++limb) {
          let w = closedU[limb];
          while (w !== 0) {
            const b = ctz32(w);
            w = (w & (w - 1)) >>> 0;
            const s = limb * 32 + b;
            const sig = compClosedRouteBit[s];
            if (seenSigs.indexOf(sig) === -1) {
              seenSigs.push(sig);
              emitFree(s);
            }
          }
        }
        return out;
      }

      let emittedCompletedNoop = false;
      for (let r = 0; r < this.numRoutes; ++r) {
        const rm = this.rmeta[r];
        if (state.windowsUsed[r] >= rm.maxWindows) continue;
        const isLastWin = (state.windowsUsed[r] + 1 === rm.maxWindows);
        const routeStart = out.length;

        if (rm.isBranching) {
          const chosen = state.branchChoices[r];
          for (let b = 0; b < rm.branches.length; ++b) {
            if (chosen >= 0 && b !== chosen) continue;
            this._appendFastMovesForPath(state, rm.branches[b].pathId, card, allowShort, futureTransfers, open2, isLastWin, out, routeStart, chosen, canonicalPrune);
          }
        } else if (rm.isLoop && rm.reversePath >= 0) {
          this._appendFastMovesForPath(state, rm.primaryPath, card, allowShort, futureTransfers, open2, isLastWin, out, routeStart, -1, canonicalPrune);
          this._appendFastMovesForPath(state, rm.reversePath, card, allowShort, futureTransfers, open2, isLastWin, out, routeStart, -1, canonicalPrune);
        } else {
          this._appendFastMovesForPath(state, rm.primaryPath, card, allowShort, futureTransfers, open2, isLastWin, out, routeStart, -1, canonicalPrune);
        }

        if (canonicalPrune && (state.completedMask & (1 << r)) && out.length === routeStart + 1 &&
            mask128IsZero(out[routeStart].delta) && !out[routeStart].isTransfer) {
          if (emittedCompletedNoop) {
            out.pop();
          } else {
            emittedCompletedNoop = true;
          }
        }
      }

      return out;
    }

    _applyFastMove(state, turn, move) {
      let m0 = state.m0, m1 = state.m1, m2 = state.m2, m3 = state.m3;
      let hLo = state.hLo, hHi = state.hHi;
      let compMask = state.completedMask;
      let rScore = state.route_score;
      let tScore = state.transfer_score;
      let mCount = state.markedCount;
      const wu = state.windowsUsed.slice();
      const bc = state.branchChoices.slice();
      const pLo = state.pLo.slice();
      const pHi = state.pHi.slice();
      const turn1Based = turn + 1;

      if (move.routeIdx >= 0) {
        const r = move.routeIdx;
        const oldWKey = r * 32 + Math.min(wu[r], 31);
        wu[r]++;
        const newWKey = r * 32 + Math.min(wu[r], 31);
        hLo = (hLo ^ this.zobWinLo[oldWKey] ^ this.zobWinLo[newWKey]) >>> 0;
        hHi = (hHi ^ this.zobWinHi[oldWKey] ^ this.zobWinHi[newWKey]) >>> 0;

        if (move.branchChoice >= 0 && bc[r] !== move.branchChoice) {
          const oldBKey = r * 8 + ((bc[r] + 1) & 7);
          bc[r] = move.branchChoice;
          const newBKey = r * 8 + ((bc[r] + 1) & 7);
          hLo = (hLo ^ this.zobBrLo[oldBKey] ^ this.zobBrLo[newBKey]) >>> 0;
          hHi = (hHi ^ this.zobBrHi[oldBKey] ^ this.zobBrHi[newBKey]) >>> 0;
        }
      }

      const d = move.delta;
      const n0 = (d[0] & ~m0) >>> 0;
      const n1 = (d[1] & ~m1) >>> 0;
      const n2 = (d[2] & ~m2) >>> 0;
      const n3 = (d[3] & ~m3) >>> 0;

      if ((n0 | n1 | n2 | n3) !== 0) {
        m0 = (m0 | n0) >>> 0;
        m1 = (m1 | n1) >>> 0;
        m2 = (m2 | n2) >>> 0;
        m3 = (m3 | n3) >>> 0;
        const limbs = [n0, n1, n2, n3];
        for (let limb = 0; limb < 4; ++limb) {
          let w = limbs[limb];
          while (w !== 0) {
            const b = ctz32(w);
            w = (w & (w - 1)) >>> 0;
            const sid = limb * 32 + b;
            mCount++;
            hLo = (hLo ^ this.zobStLo[sid]) >>> 0;
            hHi = (hHi ^ this.zobStHi[sid]) >>> 0;
            const incs = this.stationIncidences[sid];
            for (let k = 0; k < incs.length; ++k) {
              const pid = incs[k].pathId;
              pLo[pid] = (pLo[pid] & ~incs[k].cLo) >>> 0;
              pHi[pid] = (pHi[pid] & ~incs[k].cHi) >>> 0;
            }
          }
        }
      }

      if (move.isTransfer) {
        tScore += move.transferPoints;
      }

      for (let r = 0; r < this.numRoutes; ++r) {
        if (!(compMask & (1 << r))) {
          const rm = this.rmeta[r];
          const isGold = (turn1Based <= rm.oppTurn);
          if (rm.isBranching) {
            const chosen = bc[r];
            let bestB = -1;
            let bestBonus = -1;
            for (let b = 0; b < rm.branches.length; ++b) {
              if (chosen >= 0 && b !== chosen) continue;
              if (mask128ContainsAll(m0, m1, m2, m3, rm.branches[b].mask)) {
                const bonus = isGold ? rm.branches[b].gold : rm.branches[b].silver;
                if (bonus > bestBonus) {
                  bestBonus = bonus;
                  bestB = b;
                }
              }
            }
            if (bestB >= 0) {
              compMask = (compMask | (1 << r)) >>> 0;
              hLo = (hLo ^ this.zobCompLo[r]) >>> 0;
              hHi = (hHi ^ this.zobCompHi[r]) >>> 0;
              if (bc[r] !== bestB) {
                const oldBKey = r * 8 + ((bc[r] + 1) & 7);
                bc[r] = bestB;
                const newBKey = r * 8 + ((bc[r] + 1) & 7);
                hLo = (hLo ^ this.zobBrLo[oldBKey] ^ this.zobBrLo[newBKey]) >>> 0;
                hHi = (hHi ^ this.zobBrHi[oldBKey] ^ this.zobBrHi[newBKey]) >>> 0;
              }
              rScore += bestBonus;
            }
          } else if (mask128ContainsAll(m0, m1, m2, m3, rm.mask)) {
            compMask = (compMask | (1 << r)) >>> 0;
            hLo = (hLo ^ this.zobCompLo[r]) >>> 0;
            hHi = (hHi ^ this.zobCompHi[r]) >>> 0;
            rScore += (isGold ? rm.goldBonus : rm.silverBonus);
          }
        }
      }

      return {
        m0, m1, m2, m3,
        hLo, hHi,
        completedMask: compMask,
        route_score: rScore,
        transfer_score: tScore,
        markedCount: mCount,
        windowsUsed: wu,
        branchChoices: bc,
        pLo, pHi
      };
    }

    _materializeMove(beforeState, turn, fm) {
      const markedStations = [];
      if (!mask128IsZero(fm.delta)) {
        if (fm.pathIdx >= 0) {
          for (const sid of this.paths[fm.pathIdx].stations) {
            if (mask128Test(fm.delta, sid) && !this._stateTestMarked(beforeState, sid)) {
              markedStations.push(sid);
            }
          }
        } else {
          for (let s = 0; s < this.map.total_stations; ++s) {
            if (mask128Test(fm.delta, s) && !this._stateTestMarked(beforeState, s)) {
              markedStations.push(s);
            }
          }
        }
      }

      const after = this._applyFastMove(beforeState, turn, fm);
      let newlyComp = (after.completedMask & ~beforeState.completedMask) >>> 0;
      const completedRoutes = [];
      const completionBonuses = [];
      const isGoldBonus = [];
      const turn1Based = turn + 1;

      while (newlyComp !== 0) {
        const r = ctz32(newlyComp);
        newlyComp = (newlyComp & (newlyComp - 1)) >>> 0;
        const rm = this.rmeta[r];
        const isGold = (turn1Based <= rm.oppTurn);
        let bonus = 0;
        if (rm.isBranching) {
          const b = after.branchChoices[r];
          bonus = isGold ? rm.branches[b].gold : rm.branches[b].silver;
        } else {
          bonus = isGold ? rm.goldBonus : rm.silverBonus;
        }
        completedRoutes.push(r);
        completionBonuses.push(bonus);
        isGoldBonus.push(isGold);
      }

      return {
        route_idx: fm.routeIdx,
        marked_stations: markedStations,
        is_transfer: !!fm.isTransfer,
        transfer_station: fm.transferStation,
        transfer_points: fm.transferPoints,
        branch_choice: fm.branchChoice,
        completed_routes: completedRoutes,
        completion_bonuses: completionBonuses,
        is_gold_bonus: isGoldBonus
      };
    }

    _analyzePathRuns(state, pid, isLoop, open2, privMask, topRunsOut, maxK) {
      for (let i = 0; i < maxK; ++i) topRunsOut[i] = 0;
      this._scOutLpLo = 0;
      this._scOutLpHi = 0;
      const ep = this.paths[pid];
      const runStarts = this._scRunStarts;
      const runLens = this._scRunLens;
      const runHasPriv = this._scRunHasPriv;

      if (!ep.useBit64) {
        let nr = 0;
        let i = 0;
        while (i < ep.len) {
          if (this._stateTestMarked(state, ep.stations[i])) { i++; continue; }
          let j = i;
          let hp = 0;
          while (j < ep.len && !this._stateTestMarked(state, ep.stations[j])) {
            if (mask128Test(privMask, ep.stations[j])) hp = 1;
            j++;
          }
          if (nr < 64) { runLens[nr] = j - i; runHasPriv[nr] = hp; nr++; }
          i = j;
        }
        if (isLoop && nr >= 2 &&
            !this._stateTestMarked(state, ep.stations[0]) &&
            !this._stateTestMarked(state, ep.stations[ep.len - 1])) {
          runLens[0] += runLens[nr - 1];
          runHasPriv[0] = runHasPriv[0] | runHasPriv[nr - 1];
          nr--;
        }
        let privRuns = 0;
        for (let q = 0; q < nr; ++q) {
          if (runHasPriv[q]) privRuns++;
          let v = runLens[q];
          for (let k = 0; k < maxK; ++k) {
            if (v > topRunsOut[k]) {
              const tmp = topRunsOut[k];
              topRunsOut[k] = v;
              v = tmp;
            }
          }
        }
        return privRuns;
      }

      const uLo = state.pLo[pid];
      const uHi = state.pHi[pid];
      if ((uLo | uHi) === 0) return 0;

      let lpLo = (uLo & ep.deg1Lo) >>> 0;
      let lpHi = (uHi & ep.deg1Hi) >>> 0;
      let huLo = (uLo & ep.hubLo) >>> 0;
      let huHi = (uHi & ep.hubHi) >>> 0;
      while (huLo !== 0) {
        const pos = ctz32(huLo);
        huLo = (huLo & (huLo - 1)) >>> 0;
        if (!mask128Test(open2, ep.stations[pos])) lpLo = (lpLo | (1 << pos)) >>> 0;
      }
      while (huHi !== 0) {
        const b = ctz32(huHi);
        huHi = (huHi & (huHi - 1)) >>> 0;
        const pos = 32 + b;
        if (!mask128Test(open2, ep.stations[pos])) lpHi = (lpHi | (1 << b)) >>> 0;
      }
      this._scOutLpLo = lpLo;
      this._scOutLpHi = lpHi;

      let nr = 0;
      let pos = 0;
      while (pos < ep.len && nr < 64) {
        let nextOne = -1;
        if (pos < 32) {
          const maskedLo = (uLo & ~lowMask64Lo(pos)) >>> 0;
          if (maskedLo !== 0) nextOne = ctz32(maskedLo);
          else if (uHi !== 0) nextOne = 32 + ctz32(uHi);
        } else {
          const maskedHi = (uHi & ~lowMask64Hi(pos)) >>> 0;
          if (maskedHi !== 0) nextOne = 32 + ctz32(maskedHi);
        }
        if (nextOne < 0) break;
        const len = contigOnesFrom64(uLo, uHi, nextOne);
        const end = nextOne + len;
        const rmLo = (lowMask64Lo(end) ^ lowMask64Lo(nextOne)) >>> 0;
        const rmHi = (lowMask64Hi(end) ^ lowMask64Hi(nextOne)) >>> 0;
        runStarts[nr] = nextOne;
        runLens[nr] = len;
        runHasPriv[nr] = (((lpLo & rmLo) | (lpHi & rmHi)) !== 0) ? 1 : 0;
        nr++;
        pos = end;
      }

      if (isLoop && nr >= 2 && runStarts[0] === 0 && (runStarts[nr - 1] + runLens[nr - 1] === ep.len)) {
        runLens[0] += runLens[nr - 1];
        runHasPriv[0] = runHasPriv[0] | runHasPriv[nr - 1];
        nr--;
      }

      let privRuns = 0;
      for (let q = 0; q < nr; ++q) {
        if (runHasPriv[q]) privRuns++;
        let v = runLens[q];
        for (let k = 0; k < maxK; ++k) {
          if (v > topRunsOut[k]) {
            const tmp = topRunsOut[k];
            topRunsOut[k] = v;
            v = tmp;
          }
        }
      }

      return privRuns;
    }

    _computeFastDeltaUb(state, turn, exactSubsetBnb) {
      const T = this.numTurns;
      const fullIv = this._getInterval(turn, T);
      const u0 = (this.allStationsMask[0] & ~state.m0) >>> 0;
      const u1 = (this.allStationsMask[1] & ~state.m1) >>> 0;
      const u2 = (this.allStationsMask[2] & ~state.m2) >>> 0;
      const u3 = (this.allStationsMask[3] & ~state.m3) >>> 0;
      const eNow = this.map.total_stations - state.markedCount;

      const open1 = this._scOpen1;
      const open2 = this._scOpen2;
      open1[0] = 0; open1[1] = 0; open1[2] = 0; open1[3] = 0;
      open2[0] = 0; open2[1] = 0; open2[2] = 0; open2[3] = 0;

      let totalOpenWindows = 0;
      const wRem = this._scWRem;
      for (let r = 0; r < this.numRoutes; ++r) {
        const w = this.rmeta[r].maxWindows - state.windowsUsed[r];
        wRem[r] = w > 0 ? w : 0;
        if (w > 0) {
          totalOpenWindows += w;
          const rm = this.rmeta[r];
          const rmk = (rm.isBranching && state.branchChoices[r] >= 0)
            ? rm.branches[state.branchChoices[r]].mask
            : rm.mask;
          open2[0] = (open2[0] | (open1[0] & rmk[0])) >>> 0;
          open2[1] = (open2[1] | (open1[1] & rmk[1])) >>> 0;
          open2[2] = (open2[2] | (open1[2] & rmk[2])) >>> 0;
          open2[3] = (open2[3] | (open1[3] & rmk[3])) >>> 0;
          open1[0] = (open1[0] | rmk[0]) >>> 0;
          open1[1] = (open1[1] | rmk[1]) >>> 0;
          open1[2] = (open1[2] | rmk[2]) >>> 0;
          open1[3] = (open1[3] | rmk[3]) >>> 0;
        }
      }

      const wUsable = Math.min(fullIv.nonFree, totalOpenWindows);
      const fRem = fullIv.freeCnt;

      const runHist = this._scRunHist;
      runHist.fill(0);
      const routeTopRuns = this._scRouteTopRuns;
      const branchTopRuns = this._scBranchTopRuns;
      const routePrivRuns = this._scRoutePrivRuns;
      const branchPrivRuns = this._scBranchPrivRuns;
      const routeLpLo = this._scRouteLpLo;
      const routeLpHi = this._scRouteLpHi;
      const branchLpLo = this._scBranchLpLo;
      const branchLpHi = this._scBranchLpHi;
      const pmask = this._scPmask;
      const trTmp = this._scTrTmp;
      const maxRunSlot = this._scMaxRunSlot;

      const deadUnmarked = pop32(u0 & ~open1[0]) + pop32(u1 & ~open1[1]) +
                           pop32(u2 & ~open1[2]) + pop32(u3 & ~open1[3]);
      let strandedOpenPriv = 0;

      for (let r = 0; r < this.numRoutes; ++r) {
        const w = wRem[r];
        if (w <= 0) continue;
        const rm = this.rmeta[r];
        const kCap = w < 5 ? w : 5;

        if (rm.isBranching) {
          const chosen = state.branchChoices[r];
          for (let j = 0; j < kCap; ++j) maxRunSlot[j] = 0;
          let minBranchStrand = INF_SCORE;

          for (let b = 0; b < rm.branches.length; ++b) {
            if (chosen >= 0 && b !== chosen) continue;
            const pid = rm.branches[b].pathId;
            const ep = this.paths[pid];
            const bm = rm.branches[b].mask;
            pmask[0] = (u0 & bm[0] & ~open2[0]) >>> 0;
            pmask[1] = (u1 & bm[1] & ~open2[1]) >>> 0;
            pmask[2] = (u2 & bm[2] & ~open2[2]) >>> 0;
            pmask[3] = (u3 & bm[3] & ~open2[3]) >>> 0;
            const pr = this._analyzePathRuns(state, pid, false, open2, pmask, trTmp, kCap);
            const lpLo = this._scOutLpLo;
            const lpHi = this._scOutLpHi;
            const bFlat = r * 4 + b;
            branchPrivRuns[bFlat] = pr;
            branchLpLo[bFlat] = lpLo;
            branchLpHi[bFlat] = lpHi;
            const btBase = bFlat * 6;
            branchTopRuns[btBase] = 0;
            for (let j = 0; j < kCap; ++j) {
              branchTopRuns[btBase + j + 1] = branchTopRuns[btBase + j] + trTmp[j];
              if (trTmp[j] > maxRunSlot[j]) maxRunSlot[j] = trTmp[j];
            }

            const pCnt = ep.useBit64 ? pop64(lpLo, lpHi) : mask128Pop(pmask);
            const minIvT = ep.useBit64
              ? countPathIntervals64(state.pLo[pid], state.pHi[pid], lpLo, lpHi, ep.len, false, fullIv.maxNumVal)
              : pr;
            const wEff = w < fullIv.nonFree ? w : fullIv.nonFree;
            const kEff = wEff < kCap ? wEff : kCap;
            const maxS = kEff < fullIv.skipCnt ? kEff : fullIv.skipCnt;
            let minUncov = INF_SCORE;
            const wTopSum = fullIv.topNonFreeSum[wEff < 35 ? wEff : 35];
            for (let s = 0; s <= maxS; ++s) {
              const c2 = fullIv.topSkipSum[s] + branchTopRuns[btBase + kEff - s];
              const capS = wTopSum < c2 ? wTopSum : c2;
              const u1c = pCnt - capS;
              const u2c = minIvT - (wEff - s) - fullIv.topSkipSum[s];
              let uS = u1c > u2c ? u1c : u2c;
              if (uS < 0) uS = 0;
              if (uS < minUncov) minUncov = uS;
            }
            let aband = 0;
            if (chosen < 0) {
              const oeu = rm.branches[b].otherExclUnion;
              aband = pop32(u0 & oeu[0] & ~open2[0]) + pop32(u1 & oeu[1] & ~open2[1]) +
                      pop32(u2 & oeu[2] & ~open2[2]) + pop32(u3 & oeu[3] & ~open2[3]);
            }
            const bStrand = minUncov + aband;
            if (bStrand < minBranchStrand) minBranchStrand = bStrand;
          }
          for (let j = 0; j < kCap; ++j) {
            const rl = maxRunSlot[j] < 64 ? maxRunSlot[j] : 64;
            if (rl > 0) runHist[rl]++;
          }
          if (minBranchStrand < INF_SCORE) strandedOpenPriv += minBranchStrand;
        } else {
          const pid = rm.primaryPath;
          const ep = this.paths[pid];
          const bm = rm.mask;
          pmask[0] = (u0 & bm[0] & ~open2[0]) >>> 0;
          pmask[1] = (u1 & bm[1] & ~open2[1]) >>> 0;
          pmask[2] = (u2 & bm[2] & ~open2[2]) >>> 0;
          pmask[3] = (u3 & bm[3] & ~open2[3]) >>> 0;
          const pr = this._analyzePathRuns(state, pid, rm.isLoop, open2, pmask, trTmp, kCap);
          const lpLo = this._scOutLpLo;
          const lpHi = this._scOutLpHi;
          routePrivRuns[r] = pr;
          routeLpLo[r] = lpLo;
          routeLpHi[r] = lpHi;
          const rtBase = r * 6;
          routeTopRuns[rtBase] = 0;
          for (let j = 0; j < kCap; ++j) {
            routeTopRuns[rtBase + j + 1] = routeTopRuns[rtBase + j] + trTmp[j];
            const rl = trTmp[j] < 64 ? trTmp[j] : 64;
            if (rl > 0) runHist[rl]++;
          }

          const pCnt = ep.useBit64 ? pop64(lpLo, lpHi) : mask128Pop(pmask);
          const minIvT = ep.useBit64
            ? countPathIntervals64(state.pLo[pid], state.pHi[pid], lpLo, lpHi, ep.len, rm.isLoop, fullIv.maxNumVal)
            : pr;
          const wEff = w < fullIv.nonFree ? w : fullIv.nonFree;
          const kEff = wEff < kCap ? wEff : kCap;
          const maxS = kEff < fullIv.skipCnt ? kEff : fullIv.skipCnt;
          let minUncov = INF_SCORE;
          const wTopSum = fullIv.topNonFreeSum[wEff < 35 ? wEff : 35];
          for (let s = 0; s <= maxS; ++s) {
            const c2 = fullIv.topSkipSum[s] + routeTopRuns[rtBase + kEff - s];
            const capS = wTopSum < c2 ? wTopSum : c2;
            const u1c = pCnt - capS;
            const u2c = minIvT - (wEff - s) - fullIv.topSkipSum[s];
            let uS = u1c > u2c ? u1c : u2c;
            if (uS < 0) uS = 0;
            if (uS < minUncov) minUncov = uS;
          }
          strandedOpenPriv += minUncov;
        }
      }

      const topRunsGlobalPrefix = this._scTopRunsGlobal;
      topRunsGlobalPrefix[0] = 0;
      {
        let filled = 0;
        for (let len = 64; len >= 1 && filled < 35; --len) {
          let cnt = runHist[len];
          while (cnt > 0 && filled < 35) {
            topRunsGlobalPrefix[filled + 1] = topRunsGlobalPrefix[filled] + len;
            filled++;
            cnt--;
          }
        }
        while (filled < 35) {
          topRunsGlobalPrefix[filled + 1] = topRunsGlobalPrefix[filled];
          filled++;
        }
      }

      const minEmptyM3 = Math.max(0, deadUnmarked + strandedOpenPriv - fRem);
      const mCapCache = this._scMCapCache;
      for (let i = turn; i <= T; ++i) mCapCache[i] = -1;

      const getMCapH = (H) => {
        if (H <= turn) return 0;
        if (mCapCache[H] >= 0) return mCapCache[H];
        const iv = this._getInterval(turn, H);
        const wUse = iv.nonFree < totalOpenWindows ? iv.nonFree : totalOpenWindows;
        const m1 = iv.topNonFreeSum[wUse < 35 ? wUse : 35] + iv.freeCnt;
        const kNum = iv.numCnt < wUse ? iv.numCnt : wUse;
        const kNum35 = kNum < 35 ? kNum : 35;
        const numC = Math.min(iv.topNumSum[kNum35], topRunsGlobalPrefix[kNum35]);
        const skipC = iv.topSkipSum[Math.min(iv.skipCnt, wUse < 15 ? wUse : 15)];
        const m2 = numC + skipC + (iv.transCnt < wUse ? iv.transCnt : wUse) + iv.freeCnt;
        let res = Math.min(eNow, m1, m2);
        if (H === T) res = Math.min(res, Math.max(0, eNow - minEmptyM3));
        mCapCache[H] = res;
        return res;
      };

      const mCapT = getMCapH(T);

      // Per-transfer-slot transversal matroid matching
      const kTr = this.remainingTransfers[turn];
      const actualTr = (kTr > 0 && wUsable > 0) ? (kTr < wUsable ? kTr : wUsable) : 0;
      const trGain = this._scTrGain;
      trGain[0] = 0;
      const openUnmarkedPop = pop32(u0 & open1[0]) + pop32(u1 & open1[1]) +
                              pop32(u2 & open1[2]) + pop32(u3 & open1[3]);

      if (actualTr > 0 && openUnmarkedPop > 0) {
        const trTurns = this._scTrTurns;
        let nSlots = 0;
        for (let i = 0; i < this.transferTurnIndices.length; ++i) {
          if (this.transferTurnIndices[i] >= turn && nSlots < 35) {
            trTurns[nSlots++] = this.transferTurnIndices[i];
          }
        }

        const pathActive = this._scPathActive;
        pathActive.fill(0);
        const pPrivLo = this._scPPrivLo;
        const pPrivHi = this._scPPrivHi;

        for (let r = 0; r < this.numRoutes; ++r) {
          if (wRem[r] <= 0) continue;
          const rm = this.rmeta[r];
          if (rm.isBranching) {
            const chosen = state.branchChoices[r];
            for (let b = 0; b < rm.branches.length; ++b) {
              if (chosen >= 0 && b !== chosen) continue;
              const pid = rm.branches[b].pathId;
              if (pid < MAX_PATHS) {
                pathActive[pid] = 1;
                pPrivLo[pid] = branchLpLo[r * 4 + b];
                pPrivHi[pid] = branchLpHi[r * 4 + b];
              }
            }
          } else {
            if (rm.primaryPath < MAX_PATHS) {
              pathActive[rm.primaryPath] = 1;
              pPrivLo[rm.primaryPath] = routeLpLo[r];
              pPrivHi[rm.primaryPath] = routeLpHi[r];
            }
            if (rm.isLoop && rm.reversePath >= 0 && rm.reversePath < MAX_PATHS) {
              const rpid = rm.reversePath;
              pathActive[rpid] = 1;
              const rep = this.paths[rpid];
              if (rep.useBit64) {
                const ruLo = state.pLo[rpid], ruHi = state.pHi[rpid];
                let rlpLo = (ruLo & rep.deg1Lo) >>> 0;
                let rlpHi = (ruHi & rep.deg1Hi) >>> 0;
                let rhuLo = (ruLo & rep.hubLo) >>> 0;
                let rhuHi = (ruHi & rep.hubHi) >>> 0;
                while (rhuLo !== 0) {
                  const p = ctz32(rhuLo);
                  rhuLo = (rhuLo & (rhuLo - 1)) >>> 0;
                  if (!mask128Test(open2, rep.stations[p])) rlpLo = (rlpLo | (1 << p)) >>> 0;
                }
                while (rhuHi !== 0) {
                  const b = ctz32(rhuHi);
                  rhuHi = (rhuHi & (rhuHi - 1)) >>> 0;
                  if (!mask128Test(open2, rep.stations[32 + b])) rlpHi = (rlpHi | (1 << b)) >>> 0;
                }
                pPrivLo[rpid] = rlpLo;
                pPrivHi[rpid] = rlpHi;
              } else {
                pPrivLo[rpid] = 0;
                pPrivHi[rpid] = 0;
              }
            }
          }
        }

        const canReachHubBySlot = (sid, slotIdx) => {
          const tTr = trTurns[slotIdx];
          const pre = this._getInterval(turn, tTr);
          const mPre = pre.maxTotalMarks;
          const incs = this.stationIncidences[sid];
          for (let k = 0; k < incs.length; ++k) {
            const pid = incs[k].pathId;
            if (!pathActive[pid]) continue;
            const ep = this.paths[pid];
            const pos = incs[k].firstPos;
            const prefLo = lowMask64Lo(pos);
            const prefHi = lowMask64Hi(pos);
            const upLo = (state.pLo[pid] & prefLo) >>> 0;
            const upHi = (state.pHi[pid] & prefHi) >>> 0;
            const dist = pop64(upLo, upHi);
            if (dist > mPre) continue;
            if (dist === 0) return true;

            const wr = wRem[ep.routeId];
            const sw0 = wr > 1 ? wr - 1 : 0;
            const setupWins = sw0 < pre.nonFree ? sw0 : pre.nonFree;
            const ppLo = (pPrivLo[pid] & prefLo) >>> 0;
            const ppHi = (pPrivHi[pid] & prefHi) >>> 0;
            const privBefore = pop64(ppLo, ppHi);
            if (privBefore > pre.topNonFreeSum[setupWins < 35 ? setupWins : 35] + pre.freeCnt) continue;

            const ivBefore = countLinearIntervals64(upLo, upHi, ppLo, ppHi, pre.maxNumVal);
            const sMax = Math.min(setupWins, pre.skipCnt < 15 ? pre.skipCnt : 15);
            if (ivBefore <= (setupWins - sMax) + pre.topSkipSum[sMax] + pre.freeCnt) return true;
          }
          for (let pid = 0; pid < this.numPaths; ++pid) {
            if (this.paths[pid].useBit64) continue;
            if (wRem[this.paths[pid].routeId] <= 0) continue;
            let dist = 0;
            for (const s2 of this.paths[pid].stations) {
              if (s2 === sid) {
                if (dist <= mPre) return true;
                break;
              }
              if (!this._stateTestMarked(state, s2)) dist++;
            }
          }
          return false;
        };

        const slotVals = this._scSlotVals;
        for (let s = 0; s < nSlots; ++s) slotVals[s] = 0;
        let matchedHubs = 0;
        let freeSlots = nSlots;
        const unmarkedArr = this._scUnmarked;
        unmarkedArr[0] = u0; unmarkedArr[1] = u1; unmarkedArr[2] = u2; unmarkedArr[3] = u3;

        for (let h = 0; h < this.multiHubsSorted.length; ++h) {
          if (freeSlots === 0) break;
          const sid = this.multiHubsSorted[h];
          if (!mask128Test(unmarkedArr, sid) || !mask128Test(open1, sid)) continue;

          let latestFree = -1;
          for (let s = nSlots - 1; s >= 0; --s) {
            if (slotVals[s] === 0) { latestFree = s; break; }
          }
          if (latestFree < 0 || !canReachHubBySlot(sid, latestFree)) continue;

          let chosenSlot = latestFree;
          for (let s = 0; s < latestFree; ++s) {
            if (slotVals[s] === 0 && canReachHubBySlot(sid, s)) {
              chosenSlot = s;
              break;
            }
          }
          slotVals[chosenSlot] = this.map.station_transfer_pts[sid];
          matchedHubs++;
          freeSlots--;
        }

        let remOpenStops = openUnmarkedPop - matchedHubs;
        for (let s = 0; s < nSlots && remOpenStops > 0; ++s) {
          if (slotVals[s] === 0) {
            slotVals[s] = 2;
            remOpenStops--;
          }
        }

        for (let i = 1; i < nSlots; ++i) {
          const v = slotVals[i];
          let j = i - 1;
          while (j >= 0 && v > slotVals[j]) {
            slotVals[j + 1] = slotVals[j];
            j--;
          }
          slotVals[j + 1] = v;
        }

        const limTr = actualTr < 35 ? actualTr : 35;
        for (let k = 1; k <= limTr; ++k) {
          trGain[k] = trGain[k - 1] + (k <= nSlots ? slotVals[k - 1] : 0);
        }
      }

      const maxKtr = actualTr < 35 ? actualTr : 35;
      const mCapKtr = this._scMCapKtr;
      const effMCapKtr = this._scEffMCapKtr;
      const trPlusPen = this._scTrPlusPen;
      let bestTrPlusPenAll = -INF_SCORE;
      const maxMarkableByM3 = eNow > minEmptyM3 ? eNow - minEmptyM3 : 0;

      for (let k = 0; k <= maxKtr; ++k) {
        const remOpenK = totalOpenWindows > k ? totalOpenWindows - k : 0;
        const wNt = fullIv.nonTransNf < remOpenK ? fullIv.nonTransNf : remOpenK;
        const m1 = fullIv.topNonTransSum[wNt < 35 ? wNt : 35] + k + fRem;
        const kNum = fullIv.numCnt < wNt ? fullIv.numCnt : wNt;
        const kNum35 = kNum < 35 ? kNum : 35;
        const numC = Math.min(fullIv.topNumSum[kNum35], topRunsGlobalPrefix[kNum35]);
        const skipC = fullIv.topSkipSum[Math.min(fullIv.skipCnt, wNt < 15 ? wNt : 15)];
        const m2 = numC + skipC + k + fRem;
        const mc = Math.min(eNow, m1, m2);
        mCapKtr[k] = mc;
        effMCapKtr[k] = mc < maxMarkableByM3 ? mc : maxMarkableByM3;
        const empK = Math.max(0, eNow - mc, minEmptyM3);
        trPlusPen[k] = trGain[k] + getEmptyStationsPenalty(empK);
        if (trPlusPen[k] > bestTrPlusPenAll) bestTrPlusPenAll = trPlusPen[k];
      }

      const checkBranchFeas = (r, bIdx, bmask, H, mCapH) => {
        if (H <= turn) return false;
        const iv = this._getInterval(turn, H);
        const uAll = pop32(u0 & bmask[0]) + pop32(u1 & bmask[1]) + pop32(u2 & bmask[2]) + pop32(u3 & bmask[3]);
        if (uAll > mCapH) return false;

        const w = wRem[r];
        if (w === 0) {
          const needF = pop32(u0 & bmask[0] & ~open1[0]) + pop32(u1 & bmask[1] & ~open1[1]) +
                        pop32(u2 & bmask[2] & ~open1[2]) + pop32(u3 & bmask[3] & ~open1[3]);
          if (needF > iv.freeCnt) return false;
          const d1 = pop32(u0 & bmask[0] & this.staticDeg1Mask[0]) +
                     pop32(u1 & bmask[1] & this.staticDeg1Mask[1]) +
                     pop32(u2 & bmask[2] & this.staticDeg1Mask[2]) +
                     pop32(u3 & bmask[3] & this.staticDeg1Mask[3]);
          this._scFeasCards = d1;
          this._scFeasFree = needF;
          this._scFeasEf = d1;
          this._scFeasPcnt = 0;
          this._scFeasCdeg1 = d1;
          return true;
        }

        const rm = this.rmeta[r];
        const pid = bIdx >= 0 ? rm.branches[bIdx].pathId : rm.primaryPath;
        const ep = this.paths[pid];
        const bFlat = r * 4 + bIdx;
        const lpLo = bIdx >= 0 ? branchLpLo[bFlat] : routeLpLo[r];
        const lpHi = bIdx >= 0 ? branchLpHi[bFlat] : routeLpHi[r];
        const pCnt = ep.useBit64
          ? pop64(lpLo, lpHi)
          : (pop32(u0 & bmask[0] & ~open2[0]) + pop32(u1 & bmask[1] & ~open2[1]) +
             pop32(u2 & bmask[2] & ~open2[2]) + pop32(u3 & bmask[3] & ~open2[3]));
        if (pCnt > mCapH) return false;

        const pr = bIdx >= 0 ? branchPrivRuns[bFlat] : routePrivRuns[r];
        const minIv = ep.useBit64
          ? countPathIntervals64(state.pLo[pid], state.pHi[pid], lpLo, lpHi, ep.len, rm.isLoop, iv.maxNumVal)
          : pr;
        const prefArr = bIdx >= 0 ? branchTopRuns : routeTopRuns;
        const prefBase = bIdx >= 0 ? (bFlat * 6) : (r * 6);
        const wMax = w < iv.nonFree ? w : iv.nonFree;

        let bestCards = INF_SCORE, bestF = INF_SCORE, bestEf = INF_SCORE;
        for (let k = 0; k <= wMax; ++k) {
          const kPref = k < 5 ? k : 5;
          const maxS = kPref < iv.skipCnt ? kPref : iv.skipCnt;
          let fReq = INF_SCORE;
          const kTop = iv.topNonFreeSum[k < 35 ? k : 35];
          for (let s = 0; s <= maxS; ++s) {
            const c2 = iv.topSkipSum[s] + prefArr[prefBase + kPref - s];
            const rCap = kTop < c2 ? kTop : c2;
            const u1c = pCnt - rCap;
            const u2c = minIv - (k - s) - iv.topSkipSum[s];
            let uS = u1c > u2c ? u1c : u2c;
            if (uS < 0) uS = 0;
            if (uS < fReq) fReq = uS;
          }
          if (fReq <= iv.freeCnt) {
            if (k + fReq < bestCards) bestCards = k + fReq;
            if (fReq < bestF) bestF = fReq;
            const ivDef = minIv > k ? minIv - k : 0;
            const ef = fReq > ivDef ? fReq : ivDef;
            if (ef < bestEf) bestEf = ef;
          }
        }
        if (bestF > iv.freeCnt || bestEf > iv.skipExtraBridges + iv.freeCnt) return false;
        this._scFeasCards = bestCards;
        this._scFeasFree = bestF;
        this._scFeasEf = bestEf;
        this._scFeasPcnt = pCnt;
        this._scFeasCdeg1 = 0;
        return true;
      };

      const alivePool = this._scAlivePool;
      const alive = this._scAlivePtrs;
      const deadUncompMasks = this._scDeadMasks;
      let nAlive = 0;
      let nDeadUncomp = 0;

      for (let r = 0; r < this.numRoutes; ++r) {
        if (state.completedMask & (1 << r)) continue;
        const rm = this.rmeta[r];
        const hGold = rm.oppTurn < T ? rm.oppTurn : T;
        const tryGold = (turn + 1 <= rm.oppTurn);
        const mCapGold = (tryGold && hGold < T) ? getMCapH(hGold) : mCapT;

        if (rm.isBranching) {
          const chosen = state.branchChoices[r];
          let bestBVal = 0, bestSilvVal = 0;
          let minCT = INF_SCORE, minFT = INF_SCORE, minEfT = INF_SCORE, minPcT = INF_SCORE, minCd1T = INF_SCORE;
          let minCG = INF_SCORE, minPcG = INF_SCORE;
          let cm0 = this.allStationsMask[0], cm1 = this.allStationsMask[1], cm2 = this.allStationsMask[2], cm3 = this.allStationsMask[3];
          let anyOk = false;

          for (let b = 0; b < rm.branches.length; ++b) {
            if (chosen >= 0 && b !== chosen) continue;
            const bm = rm.branches[b].mask;
            if (checkBranchFeas(r, b, bm, T, mCapT)) {
              anyOk = true;
              const cT = this._scFeasCards, fT = this._scFeasFree, efT = this._scFeasEf, pcT = this._scFeasPcnt, cd1T = this._scFeasCdeg1;
              cm0 = (cm0 & bm[0]) >>> 0; cm1 = (cm1 & bm[1]) >>> 0; cm2 = (cm2 & bm[2]) >>> 0; cm3 = (cm3 & bm[3]) >>> 0;
              if (cT < minCT) minCT = cT;
              if (fT < minFT) minFT = fT;
              if (efT < minEfT) minEfT = efT;
              if (pcT < minPcT) minPcT = pcT;
              if (cd1T < minCd1T) minCd1T = cd1T;

              const silv = rm.branches[b].silver;
              if (silv > bestSilvVal) bestSilvVal = silv;
              let bval = silv;
              if (tryGold) {
                if (hGold === T) {
                  bval = rm.branches[b].gold;
                  if (cT < minCG) minCG = cT;
                  if (pcT < minPcG) minPcG = pcT;
                } else if (checkBranchFeas(r, b, bm, hGold, mCapGold)) {
                  bval = rm.branches[b].gold;
                  if (this._scFeasCards < minCG) minCG = this._scFeasCards;
                  if (this._scFeasPcnt < minPcG) minPcG = this._scFeasPcnt;
                }
              }
              if (bval > bestBVal) bestBVal = bval;
            }
          }
          if (anyOk) {
            const upg = (hGold < T && bestBVal > bestSilvVal) ? (bestBVal - bestSilvVal) : 0;
            const slot = alivePool[nAlive];
            slot.rid = r; slot.bestBonus = bestBVal; slot.silverBonus = bestSilvVal; slot.goldUpgrade = upg; slot.oppTurn = rm.oppTurn;
            slot.minCardsT = minCT; slot.minFreeT = minFT; slot.minExtraFreeT = minEfT; slot.openPcntT = minPcT; slot.closedDeg1T = minCd1T;
            slot.wRem = wRem[r];
            slot.minCardsG = minCG < INF_SCORE ? minCG : minCT;
            slot.openPcntG = minPcG < INF_SCORE ? minPcG : minPcT;
            slot.unionMask[0] = cm0; slot.unionMask[1] = cm1; slot.unionMask[2] = cm2; slot.unionMask[3] = cm3;
            slot.uMask[0] = (u0 & cm0) >>> 0; slot.uMask[1] = (u1 & cm1) >>> 0; slot.uMask[2] = (u2 & cm2) >>> 0; slot.uMask[3] = (u3 & cm3) >>> 0;
            slot.uPop = pop32(slot.uMask[0]) + pop32(slot.uMask[1]) + pop32(slot.uMask[2]) + pop32(slot.uMask[3]);
            alive[nAlive++] = slot;
          } else if (chosen >= 0) {
            const dm = deadUncompMasks[nDeadUncomp++];
            const bm = rm.branches[chosen].mask;
            dm[0] = bm[0]; dm[1] = bm[1]; dm[2] = bm[2]; dm[3] = bm[3];
          } else if (rm.branches.length > 0) {
            let i0 = this.allStationsMask[0], i1 = this.allStationsMask[1], i2 = this.allStationsMask[2], i3 = this.allStationsMask[3];
            for (let b = 0; b < rm.branches.length; ++b) {
              const bm = rm.branches[b].mask;
              i0 = (i0 & bm[0]) >>> 0; i1 = (i1 & bm[1]) >>> 0; i2 = (i2 & bm[2]) >>> 0; i3 = (i3 & bm[3]) >>> 0;
            }
            if (((u0 & i0) | (u1 & i1) | (u2 & i2) | (u3 & i3)) !== 0) {
              const dm = deadUncompMasks[nDeadUncomp++];
              dm[0] = i0; dm[1] = i1; dm[2] = i2; dm[3] = i3;
            }
          }
        } else {
          const bm = rm.mask;
          if (checkBranchFeas(r, -1, bm, T, mCapT)) {
            const cT = this._scFeasCards, fT = this._scFeasFree, efT = this._scFeasEf, pcT = this._scFeasPcnt, cd1T = this._scFeasCdeg1;
            let bval = rm.silverBonus;
            let cG = cT, pcG = pcT;
            if (tryGold) {
              if (hGold === T) {
                bval = rm.goldBonus;
              } else if (checkBranchFeas(r, -1, bm, hGold, mCapGold)) {
                bval = rm.goldBonus;
                cG = this._scFeasCards;
                pcG = this._scFeasPcnt;
              }
            }
            const upg = (hGold < T && bval > rm.silverBonus) ? (bval - rm.silverBonus) : 0;
            const slot = alivePool[nAlive];
            slot.rid = r; slot.bestBonus = bval; slot.silverBonus = rm.silverBonus; slot.goldUpgrade = upg; slot.oppTurn = rm.oppTurn;
            slot.minCardsT = cT; slot.minFreeT = fT; slot.minExtraFreeT = efT; slot.openPcntT = pcT; slot.closedDeg1T = cd1T;
            slot.wRem = wRem[r]; slot.minCardsG = cG; slot.openPcntG = pcG;
            slot.unionMask[0] = bm[0]; slot.unionMask[1] = bm[1]; slot.unionMask[2] = bm[2]; slot.unionMask[3] = bm[3];
            slot.uMask[0] = (u0 & bm[0]) >>> 0; slot.uMask[1] = (u1 & bm[1]) >>> 0; slot.uMask[2] = (u2 & bm[2]) >>> 0; slot.uMask[3] = (u3 & bm[3]) >>> 0;
            slot.uPop = pop32(slot.uMask[0]) + pop32(slot.uMask[1]) + pop32(slot.uMask[2]) + pop32(slot.uMask[3]);
            alive[nAlive++] = slot;
          } else {
            const dm = deadUncompMasks[nDeadUncomp++];
            dm[0] = bm[0]; dm[1] = bm[1]; dm[2] = bm[2]; dm[3] = bm[3];
          }
        }
      }

      if (nAlive === 0) {
        let p0 = 0, p1 = 0, p2 = 0, p3 = 0, disj = 0;
        for (let d = 0; d < nDeadUncomp; ++d) {
          const dm = deadUncompMasks[d];
          const r0 = u0 & dm[0], r1 = u1 & dm[1], r2 = u2 & dm[2], r3 = u3 & dm[3];
          if ((r0 | r1 | r2 | r3) !== 0 && ((r0 & p0) | (r1 & p1) | (r2 & p2) | (r3 & p3)) === 0) {
            p0 |= r0; p1 |= r1; p2 |= r2; p3 |= r3;
            disj++;
          }
        }
        let bestTot = -INF_SCORE;
        for (let k = 0; k <= maxKtr; ++k) {
          const emp = Math.max(0, eNow - mCapKtr[k], minEmptyM3, disj);
          const val = trGain[k] + getEmptyStationsPenalty(emp);
          if (val > bestTot) bestTot = val;
        }
        return bestTot;
      }

      // Insertion sort alive[0..nAlive-1] descending by bestBonus, then uPop
      for (let i = 1; i < nAlive; ++i) {
        const key = alive[i];
        let j = i - 1;
        while (j >= 0 && (key.bestBonus > alive[j].bestBonus ||
              (key.bestBonus === alive[j].bestBonus && key.uPop > alive[j].uPop))) {
          alive[j + 1] = alive[j];
          j--;
        }
        alive[j + 1] = key;
      }

      const aliveUMasks = this._scAliveUMasks;
      const suffixBestBonus = this._scSufBonus;
      for (let i = 0; i < nAlive; ++i) aliveUMasks[i] = alive[i].uMask;
      suffixBestBonus[nAlive] = 0;
      for (let i = nAlive - 1; i >= 0; --i) {
        suffixBestBonus[i] = suffixBestBonus[i + 1] + alive[i].bestBonus;
      }

      const w60All = this._scW60;
      computeUnionW60(u0, u1, u2, u3, aliveUMasks, nAlive, w60All);

      const maxEffMCap = effMCapKtr[0];
      const maxCardsT = wUsable + fRem;
      const maxEfT = fullIv.skipExtraBridges + fRem;

      if (!exactSubsetBnb) {
        const fVals = this._scFVals;
        const fCWts = this._scFCWts;
        const fFrVals = this._scFFrVals, fFrWts = this._scFFrWts;
        const fEfVals = this._scFEfVals, fEfWts = this._scFEfWts;
        let nFr = 0, nEf = 0, frIndep = 0, efIndep = 0;
        for (let i = 0; i < nAlive; ++i) {
          const ar = alive[i];
          const bv = ar.bestBonus;
          fVals[i] = bv;
          fCWts[i] = ar.minCardsT;
          if (ar.minFreeT > 0) { fFrVals[nFr] = bv; fFrWts[nFr] = ar.minFreeT; nFr++; }
          else frIndep += bv;
          if (ar.minExtraFreeT > 0) { fEfVals[nEf] = bv; fEfWts[nEf] = ar.minExtraFreeT; nEf++; }
          else efIndep += bv;
        }
        const rC = solveFractionalKnapsack(fVals, fCWts, nAlive, maxCardsT);
        const rFr = frIndep + solveFractionalKnapsack(fFrVals, fFrWts, nFr, fRem);
        const rEf = efIndep + solveFractionalKnapsack(fEfVals, fEfWts, nEf, maxEfT);
        const rCapNonU = Math.min(rC, rFr, rEf);

        let bestFast = -INF_SCORE;
        for (let k = 0; k <= maxKtr; ++k) {
          const rU = solveFractionalKnapsack(fVals, w60All, nAlive, 60 * effMCapKtr[k]);
          const val = (rU < rCapNonU ? rU : rCapNonU) + trPlusPen[k];
          if (val > bestFast) bestFast = val;
        }
        return bestFast;
      }

      const capForOpenWindows = (sumWrem, kTrSlot) => {
        const wc = wUsable < sumWrem ? wUsable : sumWrem;
        const remW = wUsable > kTrSlot ? wUsable - kTrSlot : 0;
        const wcNt = Math.min(fullIv.nonTransNf, wc < remW ? wc : remW);
        return fullIv.topNonTransSum[wcNt < 35 ? wcNt : 35] + (wc - wcNt);
      };

      const gIdxs = this._scGIdxs;
      const sufUpg = this._scSufUpg;

      const evalMaxGoldUpgrade = (chosenMask) => {
        let ng = 0;
        for (let i = 0; i < nAlive; ++i) {
          if ((chosenMask & (1 << i)) && alive[i].goldUpgrade > 0) gIdxs[ng++] = i;
        }
        if (ng === 0) return 0;
        for (let i = 1; i < ng; ++i) {
          const key = gIdxs[i];
          let j = i - 1;
          while (j >= 0 && alive[key].oppTurn < alive[gIdxs[j]].oppTurn) {
            gIdxs[j + 1] = gIdxs[j];
            j--;
          }
          gIdxs[j + 1] = key;
        }
        sufUpg[ng] = 0;
        for (let i = ng - 1; i >= 0; --i) {
          sufUpg[i] = sufUpg[i + 1] + alive[gIdxs[i]].goldUpgrade;
        }
        let bestUpg = 0;
        const dfsGold = (idx, curUpg, g0, g1, g2, g3, gCards, gPcnt, gWrem) => {
          if (curUpg > bestUpg) bestUpg = curUpg;
          if (idx === ng || curUpg + sufUpg[idx] <= bestUpg) return;
          const ai = gIdxs[idx];
          const ar = alive[ai];
          const H = ar.oppTurn;
          const ivH = this._getInterval(turn, H);
          const mH = getMCapH(H);
          const wH = ivH.nonFree < totalOpenWindows ? ivH.nonFree : totalOpenWindows;
          const am = aliveUMasks[ai];
          const n0 = (g0 | am[0]) >>> 0, n1 = (g1 | am[1]) >>> 0, n2 = (g2 | am[2]) >>> 0, n3 = (g3 | am[3]) >>> 0;
          const nc = gCards + ar.minCardsG;
          const npc = gPcnt + ar.openPcntG;
          const nw = gWrem + ar.wRem;
          const wCapH = ivH.topNonFreeSum[Math.min(wH, nw, 35)] + ivH.freeCnt;
          const nPop = pop32(n0) + pop32(n1) + pop32(n2) + pop32(n3);
          if (nPop <= mH && nc <= wH + ivH.freeCnt && npc <= wCapH) {
            dfsGold(idx + 1, curUpg + ar.goldUpgrade, n0, n1, n2, n3, nc, npc, nw);
          }
          if (curUpg + sufUpg[idx + 1] > bestUpg) {
            dfsGold(idx + 1, curUpg, g0, g1, g2, g3, gCards, gPcnt, gWrem);
          }
        };
        dfsGold(0, 0, 0, 0, 0, 0, 0, 0, 0);
        return bestUpg;
      };

      let bestCoupledDelta = -INF_SCORE;
      let microSteps = 0;
      const MAX_MICRO_STEPS = 192;
      const fVals = this._scFVals;
      const fUWts = this._scFFrWts;
      const fCWts = this._scFCWts;

      const evalSubsetLeaf = (chosenMask, c0, c1, c2, c3, uPop, baseScore, maxUpg, openPcnt, closedD1, openWrem) => {
        if (baseScore + maxUpg + bestTrPlusPenAll <= bestCoupledDelta) return;
        let p0 = 0, p1 = 0, p2 = 0, p3 = 0, disjEmpty = 0;
        for (let d = 0; d < nDeadUncomp; ++d) {
          const dm = deadUncompMasks[d];
          const r0 = u0 & dm[0] & ~c0, r1 = u1 & dm[1] & ~c1, r2 = u2 & dm[2] & ~c2, r3 = u3 & dm[3] & ~c3;
          if ((r0 | r1 | r2 | r3) === 0) return;
          if (((r0 & p0) | (r1 & p1) | (r2 & p2) | (r3 & p3)) === 0) {
            p0 |= r0; p1 |= r1; p2 |= r2; p3 |= r3;
            disjEmpty++;
          }
        }
        for (let i = 0; i < nAlive; ++i) {
          if (!(chosenMask & (1 << i))) {
            const rm = this.rmeta[alive[i].rid];
            if (!rm.isBranching || state.branchChoices[alive[i].rid] >= 0) {
              const am = aliveUMasks[i];
              const r0 = am[0] & ~c0, r1 = am[1] & ~c1, r2 = am[2] & ~c2, r3 = am[3] & ~c3;
              if ((r0 | r1 | r2 | r3) === 0) return;
              if (((r0 & p0) | (r1 & p1) | (r2 & p2) | (r3 & p3)) === 0) {
                p0 |= r0; p1 |= r1; p2 |= r2; p3 |= r3;
                disjEmpty++;
              }
            }
          }
        }
        if (uPop > eNow - disjEmpty) return;

        let bestTp = -INF_SCORE;
        for (let k = 0; k <= maxKtr; ++k) {
          if (uPop > effMCapKtr[k]) continue;
          if (openPcnt > capForOpenWindows(openWrem, k) + fRem - closedD1) continue;
          const emp = Math.max(0, eNow - mCapKtr[k], minEmptyM3, disjEmpty);
          const tp = trGain[k] + getEmptyStationsPenalty(emp);
          if (tp > bestTp) bestTp = tp;
        }
        if (bestTp <= -INF_SCORE / 2) return;
        if (baseScore + maxUpg + bestTp <= bestCoupledDelta) return;

        const actualUpg = maxUpg > 0 ? evalMaxGoldUpgrade(chosenMask) : 0;
        const tot = baseScore + actualUpg + bestTp;
        if (tot > bestCoupledDelta) bestCoupledDelta = tot;
      };

      const dfsRoutes = (idx, chosenMask, c0, c1, c2, c3, uPop, baseScore, upgPot, sumCards, sumFree, sumEf, openPcnt, closedD1, openWrem) => {
        if (baseScore + upgPot + suffixBestBonus[idx] + bestTrPlusPenAll <= bestCoupledDelta) return;
        if (idx === nAlive) {
          evalSubsetLeaf(chosenMask, c0, c1, c2, c3, uPop, baseScore, upgPot, openPcnt, closedD1, openWrem);
          return;
        }
        if (++microSteps > MAX_MICRO_STEPS) {
          const remM = maxEffMCap > uPop ? maxEffMCap - uPop : 0;
          const remC = maxCardsT > sumCards ? maxCardsT - sumCards : 0;
          let nf = 0;
          for (let j = idx; j < nAlive; ++j) {
            const am = aliveUMasks[j];
            const addPop = pop32(am[0] & ~c0) + pop32(am[1] & ~c1) + pop32(am[2] & ~c2) + pop32(am[3] & ~c3);
            if (addPop > remM || alive[j].minCardsT > remC) continue;
            fVals[nf] = alive[j].bestBonus;
            const wCap60 = 60 * addPop;
            fUWts[nf] = w60All[j] < wCap60 ? w60All[j] : wCap60;
            fCWts[nf] = alive[j].minCardsT;
            nf++;
          }
          const sufUb = Math.min(solveFractionalKnapsack(fVals, fUWts, nf, 60 * remM),
                                 solveFractionalKnapsack(fVals, fCWts, nf, remC));
          const relaxTot = baseScore + upgPot + sufUb + bestTrPlusPenAll;
          if (relaxTot > bestCoupledDelta) bestCoupledDelta = relaxTot;
          return;
        }

        const ar = alive[idx];
        const nCards = sumCards + ar.minCardsT;
        const nFree = sumFree + ar.minFreeT;
        const nEf = sumEf + ar.minExtraFreeT;
        if (nCards <= maxCardsT && nFree <= fRem && nEf <= maxEfT) {
          const nOpcnt = openPcnt + ar.openPcntT;
          const nCd1 = closedD1 + ar.closedDeg1T;
          const nOwrem = openWrem + ar.wRem;
          if (nOpcnt <= capForOpenWindows(nOwrem, 0) + fRem - nCd1) {
            const am = aliveUMasks[idx];
            const n0 = (c0 | am[0]) >>> 0, n1 = (c1 | am[1]) >>> 0, n2 = (c2 | am[2]) >>> 0, n3 = (c3 | am[3]) >>> 0;
            const nUpop = pop32(n0) + pop32(n1) + pop32(n2) + pop32(n3);
            if (nUpop <= maxEffMCap) {
              const bAdd = ar.goldUpgrade > 0 ? ar.silverBonus : ar.bestBonus;
              dfsRoutes(idx + 1, chosenMask | (1 << idx), n0, n1, n2, n3, nUpop,
                        baseScore + bAdd, upgPot + ar.goldUpgrade, nCards, nFree, nEf, nOpcnt, nCd1, nOwrem);
            }
          }
        }
        dfsRoutes(idx + 1, chosenMask, c0, c1, c2, c3, uPop, baseScore, upgPot, sumCards, sumFree, sumEf, openPcnt, closedD1, openWrem);
      };

      evalSubsetLeaf(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
      dfsRoutes(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
      return bestCoupledDelta;
    }

    _recordBestSolution(leafState, moveSeq, depth) {
      const emptySt = this.map.total_stations - leafState.markedCount;
      const pen = getEmptyStationsPenalty(emptySt);
      const total = leafState.route_score + leafState.transfer_score + pen;
      if (total > this.bestScore) {
        this.bestScore = total;
        this.bestBreakdown = {
          route_score: leafState.route_score,
          transfer_score: leafState.transfer_score,
          empty_stations: emptySt,
          penalty: pen
        };
        const pb = new Array(depth);
        let cur = this._makeInitialFastState();
        for (let t = 0; t < depth; ++t) {
          pb[t] = this._materializeMove(cur, t, moveSeq[t]);
          cur = this._applyFastMove(cur, t, moveSeq[t]);
        }
        this.bestPlaybook = pb;
      }
    }

    runBeamSearch(beamWidth = 2800) {
      const T = this.numTurns;
      const layersMoves = new Array(T);
      const layersParent = new Array(T);

      let curStates = [this._makeInitialFastState()];

      let dedupCap = 1024;
      while (dedupCap < beamWidth * 8) dedupCap <<= 1;
      const dedupMask = dedupCap - 1;
      const dedupGenArr = new Int32Array(dedupCap);
      const dedupHLoArr = new Uint32Array(dedupCap);
      const dedupHHiArr = new Uint32Array(dedupCap);
      const dedupIdxArr = new Int32Array(dedupCap);
      let dedupGen = 1;

      for (let t = 0; t < T; ++t) {
        const nextCandidates = [];
        dedupGen++;

        for (let pIdx = 0; pIdx < curStates.length; ++pIdx) {
          const st = curStates[pIdx];
          const moves = this._generateFastMoves(st, t, /*canonicalPrune=*/true);
          for (let i = 0; i < moves.length; ++i) {
            const nxt = this._applyFastMove(st, t, moves[i]);
            const acc = nxt.route_score + nxt.transfer_score;
            const slot = nxt.hLo & dedupMask;
            let merged = false;
            for (let probe = 0; probe < 8; ++probe) {
              const sIdx = (slot + probe) & dedupMask;
              if (dedupGenArr[sIdx] !== dedupGen) {
                dedupGenArr[sIdx] = dedupGen;
                dedupHLoArr[sIdx] = nxt.hLo;
                dedupHHiArr[sIdx] = nxt.hHi;
                dedupIdxArr[sIdx] = nextCandidates.length;
                break;
              }
              if (dedupHLoArr[sIdx] === nxt.hLo && dedupHHiArr[sIdx] === nxt.hHi) {
                const exEntry = nextCandidates[dedupIdxArr[sIdx]];
                const ex = exEntry.state;
                if (ex.m0 === nxt.m0 && ex.m1 === nxt.m1 && ex.m2 === nxt.m2 && ex.m3 === nxt.m3 &&
                    ex.completedMask === nxt.completedMask) {
                  let sameWB = true;
                  for (let r = 0; r < this.numRoutes; ++r) {
                    if (ex.windowsUsed[r] !== nxt.windowsUsed[r] || ex.branchChoices[r] !== nxt.branchChoices[r]) {
                      sameWB = false;
                      break;
                    }
                  }
                  if (sameWB) {
                    if (acc > ex.route_score + ex.transfer_score) {
                      exEntry.state = nxt;
                      exEntry.parentIdx = pIdx;
                      exEntry.move = moves[i];
                    }
                    merged = true;
                    break;
                  }
                }
              }
            }
            if (!merged) {
              nextCandidates.push({ state: nxt, parentIdx: pIdx, move: moves[i], realScore: 0, potScore: 0 });
            }
          }
        }

        if (nextCandidates.length === 0) return;

        let writeIdx = 0;
        for (let i = 0; i < nextCandidates.length; ++i) {
          const nxt = nextCandidates[i].state;
          const acc = nxt.route_score + nxt.transfer_score;
          const curPen = getEmptyStationsPenalty(this.map.total_stations - nxt.markedCount);
          const dUb = (t + 1 === T) ? curPen : this._computeFastDeltaUb(nxt, t + 1, /*exactSubsetBnb=*/false);
          const totUb = acc + dUb;
          if (totUb <= this.bestScore) continue;

          nextCandidates[i].realScore = totUb * 10 + (acc + curPen) * 6 + acc * 4 + nxt.markedCount;
          nextCandidates[i].potScore = totUb * 32 + nxt.markedCount * 3 + acc * 2;
          if (writeIdx !== i) nextCandidates[writeIdx] = nextCandidates[i];
          writeIdx++;
        }
        nextCandidates.length = writeIdx;
        if (nextCandidates.length === 0) return;

        if (nextCandidates.length > beamWidth) {
          const realQuota = Math.floor((beamWidth * 6) / 10);
          nextCandidates.sort((a, b) => {
            if (b.realScore !== a.realScore) return b.realScore - a.realScore;
            if (b.potScore !== a.potScore) return b.potScore - a.potScore;
            return (b.state.hLo & 0xFFFF) - (a.state.hLo & 0xFFFF);
          });
          const selected = nextCandidates.slice(0, realQuota);
          const rest = nextCandidates.slice(realQuota);
          rest.sort((a, b) => {
            if (b.potScore !== a.potScore) return b.potScore - a.potScore;
            if (b.realScore !== a.realScore) return b.realScore - a.realScore;
            return (b.state.hLo & 0xFFFF) - (a.state.hLo & 0xFFFF);
          });
          const needMore = beamWidth - realQuota;
          for (let i = 0; i < needMore && i < rest.length; ++i) {
            selected.push(rest[i]);
          }
          nextCandidates.length = 0;
          for (let i = 0; i < selected.length; ++i) nextCandidates.push(selected[i]);
        }

        const lm = new Array(nextCandidates.length);
        const lp = new Int32Array(nextCandidates.length);
        const ns = new Array(nextCandidates.length);
        for (let i = 0; i < nextCandidates.length; ++i) {
          ns[i] = nextCandidates[i].state;
          lm[i] = nextCandidates[i].move;
          lp[i] = nextCandidates[i].parentIdx;
        }
        layersMoves[t] = lm;
        layersParent[t] = lp;
        curStates = ns;
      }

      let bestIdx = -1;
      let bestLeafTotal = this.bestScore;
      for (let i = 0; i < curStates.length; ++i) {
        const emp = this.map.total_stations - curStates[i].markedCount;
        const tot = curStates[i].route_score + curStates[i].transfer_score + getEmptyStationsPenalty(emp);
        if (tot > bestLeafTotal) {
          bestLeafTotal = tot;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        const seq = new Array(T);
        let curI = bestIdx;
        for (let t = T - 1; t >= 0; --t) {
          seq[t] = layersMoves[t][curI];
          curI = layersParent[t][curI];
        }
        this._recordBestSolution(curStates[bestIdx], seq, T);
      }
    }

    _dfbnbNode(state, turn, upperDeltaHint) {
      if (this.activeSliceLimit > 0 && this.statesEvaluated >= this.activeSliceLimit) {
        this.sliceAborted = true;
        return state.route_score + state.transfer_score + upperDeltaHint;
      }
      this.statesEvaluated++;

      const acc = state.route_score + state.transfer_score;
      if (turn === this.numTurns) {
        this._recordBestSolution(state, this.moveStack, turn);
        return acc + getEmptyStationsPenalty(this.map.total_stations - state.markedCount);
      }

      if (acc + upperDeltaHint <= this.bestScore) {
        return acc + upperDeltaHint;
      }

      const hLo = (state.hLo ^ this.zobTurnLo[turn & 127]) >>> 0;
      const hHi = (state.hHi ^ this.zobTurnHi[turn & 127]) >>> 0;
      const base = (hLo & this.ttMask) * 2;
      this._packWinBr(state);
      const w0 = this._pkW0, w1 = this._pkW1, w2 = this._pkW2, w3 = this._pkW3, b0 = this._pkB0, b1 = this._pkB1;

      let tightDeltaUb = upperDeltaHint;
      let matchWay = -1;
      for (let way = 0; way < 2; ++way) {
        const idx = base + way;
        if (this.ttGenArr[idx] === this.ttGen &&
            this.ttTurnArr[idx] === turn &&
            this.ttHLoArr[idx] === hLo &&
            this.ttHHiArr[idx] === hHi &&
            this.ttCompArr[idx] === state.completedMask &&
            this.ttM0Arr[idx] === state.m0 &&
            this.ttM1Arr[idx] === state.m1 &&
            this.ttM2Arr[idx] === state.m2 &&
            this.ttM3Arr[idx] === state.m3 &&
            this.ttW0Arr[idx] === w0 &&
            this.ttW1Arr[idx] === w1 &&
            this.ttW2Arr[idx] === w2 &&
            this.ttW3Arr[idx] === w3 &&
            this.ttB0Arr[idx] === b0 &&
            this.ttB1Arr[idx] === b1) {
          matchWay = way;
          if (this.ttDeltaArr[idx] < tightDeltaUb) tightDeltaUb = this.ttDeltaArr[idx];
          if (acc + tightDeltaUb <= this.bestScore) return acc + tightDeltaUb;
          break;
        }
      }

      const storeTT = (deltaVal) => {
        let writeWay = matchWay;
        if (writeWay < 0) {
          if (this.ttGenArr[base] !== this.ttGen) writeWay = 0;
          else if (this.ttGenArr[base + 1] !== this.ttGen) writeWay = 1;
          else writeWay = (this.ttTurnArr[base] <= this.ttTurnArr[base + 1]) ? 1 : 0;
        }
        const dst = base + writeWay;
        this.ttGenArr[dst] = this.ttGen;
        this.ttTurnArr[dst] = turn;
        this.ttDeltaArr[dst] = Math.max(-INF_SCORE, Math.min(INF_SCORE, deltaVal));
        this.ttHLoArr[dst] = hLo;
        this.ttHHiArr[dst] = hHi;
        this.ttCompArr[dst] = state.completedMask;
        this.ttM0Arr[dst] = state.m0;
        this.ttM1Arr[dst] = state.m1;
        this.ttM2Arr[dst] = state.m2;
        this.ttM3Arr[dst] = state.m3;
        this.ttW0Arr[dst] = w0;
        this.ttW1Arr[dst] = w1;
        this.ttW2Arr[dst] = w2;
        this.ttW3Arr[dst] = w3;
        this.ttB0Arr[dst] = b0;
        this.ttB1Arr[dst] = b1;
      };

      if (turn > 1) {
        const exactDUb = this._computeFastDeltaUb(state, turn, /*exactSubsetBnb=*/true);
        if (exactDUb < tightDeltaUb) tightDeltaUb = exactDUb;
        if (acc + tightDeltaUb <= this.bestScore) {
          storeTT(tightDeltaUb);
          return acc + tightDeltaUb;
        }
      }

      const rawMoves = this._generateFastMoves(state, turn, /*canonicalPrune=*/true);
      if (rawMoves.length === 0) {
        storeTT(-INF_SCORE);
        return -INF_SCORE;
      }

      const children = [];
      let maxPrunedTotalUb = -INF_SCORE;
      const nextIv = this._getInterval(turn + 1, this.numTurns);
      const nextTrCeil = this.remainingTransfers[turn + 1] * this.topHubPts;

      for (let i = 0; i < rawMoves.length; ++i) {
        const nxt = this._applyFastMove(state, turn, rawMoves[i]);
        const nxtAcc = nxt.route_score + nxt.transfer_score;

        if (turn + 1 === this.numTurns) {
          const cDeltaUb = getEmptyStationsPenalty(this.map.total_stations - nxt.markedCount);
          const cTotUb = nxtAcc + cDeltaUb;
          if (cTotUb <= this.bestScore) {
            if (cTotUb > maxPrunedTotalUb) maxPrunedTotalUb = cTotUb;
            continue;
          }
          const ord = cTotUb * 16 + (nxtAcc - acc) * 8 + (nxt.markedCount - state.markedCount);
          children.push({ move: rawMoves[i], nextState: nxt, childDeltaUb: cDeltaUb, childTotalUb: cTotUb, orderScore: ord });
          continue;
        }

        const remRouteCeil = Math.max(0, this.maxRouteGoldSum - nxt.route_score);
        const minEmpQ = Math.max(0, (this.map.total_stations - nxt.markedCount) - nextIv.maxTotalMarks);
        const ceilTot = nxtAcc + remRouteCeil + nextTrCeil + getEmptyStationsPenalty(minEmpQ);
        if (ceilTot <= this.bestScore) {
          if (ceilTot > maxPrunedTotalUb) maxPrunedTotalUb = ceilTot;
          continue;
        }

        let cDeltaUb = INF_SCORE;
        const chLo = (nxt.hLo ^ this.zobTurnLo[(turn + 1) & 127]) >>> 0;
        const chHi = (nxt.hHi ^ this.zobTurnHi[(turn + 1) & 127]) >>> 0;
        const cbase = (chLo & this.ttMask) * 2;
        for (let w = 0; w < 2; ++w) {
          const cidx = cbase + w;
          if (this.ttGenArr[cidx] === this.ttGen &&
              this.ttTurnArr[cidx] === (turn + 1) &&
              this.ttHLoArr[cidx] === chLo &&
              this.ttHHiArr[cidx] === chHi &&
              this.ttCompArr[cidx] === nxt.completedMask &&
              this.ttM0Arr[cidx] === nxt.m0 &&
              this.ttM1Arr[cidx] === nxt.m1 &&
              this.ttM2Arr[cidx] === nxt.m2 &&
              this.ttM3Arr[cidx] === nxt.m3) {
            this._packWinBr(nxt);
            if (this.ttW0Arr[cidx] === this._pkW0 && this.ttW1Arr[cidx] === this._pkW1 &&
                this.ttW2Arr[cidx] === this._pkW2 && this.ttW3Arr[cidx] === this._pkW3 &&
                this.ttB0Arr[cidx] === this._pkB0 && this.ttB1Arr[cidx] === this._pkB1) {
              cDeltaUb = this.ttDeltaArr[cidx];
              break;
            }
          }
        }

        if (cDeltaUb === INF_SCORE) {
          cDeltaUb = this._computeFastDeltaUb(nxt, turn + 1, /*exactSubsetBnb=*/false);
        }
        const cTotUb = nxtAcc + cDeltaUb;
        if (cTotUb <= this.bestScore) {
          if (cTotUb > maxPrunedTotalUb) maxPrunedTotalUb = cTotUb;
          continue;
        }

        const ord = cTotUb * 16 + (nxtAcc - acc) * 8 + (nxt.markedCount - state.markedCount);
        children.push({ move: rawMoves[i], nextState: nxt, childDeltaUb: cDeltaUb, childTotalUb: cTotUb, orderScore: ord });
      }

      if (children.length > 1) {
        children.sort((a, b) => b.orderScore - a.orderScore);
      }

      let bestSubtreeTotalUb = maxPrunedTotalUb;
      for (let i = 0; i < children.length; ++i) {
        const ch = children[i];
        if (ch.childTotalUb <= this.bestScore) {
          if (ch.childTotalUb > bestSubtreeTotalUb) bestSubtreeTotalUb = ch.childTotalUb;
          continue;
        }
        if (this.activeSliceLimit > 0 && this.statesEvaluated >= this.activeSliceLimit) {
          this.sliceAborted = true;
          for (let j = i; j < children.length; ++j) {
            if (children[j].childTotalUb > bestSubtreeTotalUb) bestSubtreeTotalUb = children[j].childTotalUb;
          }
          break;
        }

        this.moveStack[turn] = ch.move;
        const subUb = this._dfbnbNode(ch.nextState, turn + 1, ch.childDeltaUb);
        if (subUb > bestSubtreeTotalUb) bestSubtreeTotalUb = subUb;

        if (this.sliceAborted) {
          for (let j = i + 1; j < children.length; ++j) {
            if (children[j].childTotalUb > bestSubtreeTotalUb) bestSubtreeTotalUb = children[j].childTotalUb;
          }
          break;
        }
      }

      const learnedDeltaUb = (bestSubtreeTotalUb <= -INF_SCORE / 2)
        ? -INF_SCORE
        : Math.min(tightDeltaUb, bestSubtreeTotalUb - acc);

      if (!this.sliceAborted) {
        storeTT(learnedDeltaUb);
      }

      return acc + learnedDeltaUb;
    }

    _runRootSearch(rootState) {
      this.statesEvaluated++;
      const rawMoves = this._generateFastMoves(rootState, 0, /*canonicalPrune=*/true);
      if (rawMoves.length === 0) return this.bestScore;

      const branches = [];
      for (let i = 0; i < rawMoves.length; ++i) {
        const nxt = this._applyFastMove(rootState, 0, rawMoves[i]);
        const nxtAcc = nxt.route_score + nxt.transfer_score;
        const dUb = (this.numTurns === 1)
          ? getEmptyStationsPenalty(this.map.total_stations - nxt.markedCount)
          : this._computeFastDeltaUb(nxt, 1, /*exactSubsetBnb=*/true);
        const tUb = nxtAcc + dUb;
        if (tUb <= this.bestScore) continue;
        const ord = tUb * 16 + nxtAcc * 8 + nxt.markedCount;
        branches.push({ move: rawMoves[i], state: nxt, deltaUb: dUb, totalUb: tUb, orderScore: ord, done: false });
      }

      if (branches.length === 0) return this.bestScore;
      branches.sort((a, b) => b.orderScore - a.orderScore);

      let sliceSize = (this.maxStatesBudget > 0 && this.maxStatesBudget < 8192)
        ? Math.max(64, Math.floor(this.maxStatesBudget / Math.max(1, branches.length)))
        : 4096;
      const MAX_SLICE = 1099511627776; // 2^40

      while (true) {
        let anyOpen = false;
        for (let i = 0; i < branches.length; ++i) {
          const br = branches[i];
          if (br.done) continue;
          if (br.totalUb <= this.bestScore) {
            br.done = true;
            continue;
          }
          if (this.maxStatesBudget > 0 && this.statesEvaluated >= this.maxStatesBudget) {
            anyOpen = true;
            break;
          }

          let targetLimit = this.statesEvaluated + sliceSize;
          if (this.maxStatesBudget > 0 && targetLimit > this.maxStatesBudget) {
            targetLimit = this.maxStatesBudget;
          }
          this.activeSliceLimit = (this.maxStatesBudget === 0 && sliceSize >= MAX_SLICE) ? 0 : targetLimit;
          this.sliceAborted = false;

          this.moveStack[0] = br.move;
          const subUb = this._dfbnbNode(br.state, 1, br.deltaUb);
          if (subUb < br.totalUb) {
            br.totalUb = subUb;
            br.deltaUb = subUb - (br.state.route_score + br.state.transfer_score);
          }

          if (!this.sliceAborted || br.totalUb <= this.bestScore) {
            br.done = true;
          } else {
            anyOpen = true;
          }
        }

        if (!anyOpen) break;
        if (this.maxStatesBudget > 0 && this.statesEvaluated >= this.maxStatesBudget) break;

        branches.sort((a, b) => {
          if (a.done !== b.done) return a.done ? 1 : -1;
          return b.totalUb - a.totalUb;
        });

        sliceSize = sliceSize >= MAX_SLICE ? sliceSize : sliceSize * 4;
      }

      let finalUb = this.bestScore;
      for (let i = 0; i < branches.length; ++i) {
        if (!branches[i].done && branches[i].totalUb > finalUb) {
          finalUb = branches[i].totalUb;
        }
      }
      return finalUb;
    }

    computeUpperBound(state, turn) {
      if (turn >= this.numTurns) {
        const emp = this.map.total_stations - this.countBits(state.stations_marked || 0n);
        return (state.route_score || 0) + (state.transfer_score || 0) + getEmptyStationsPenalty(emp);
      }
      const fs = this._toFastState(state);
      return fs.route_score + fs.transfer_score + this._computeFastDeltaUb(fs, turn, /*exactSubsetBnb=*/true);
    }

    generateMoves(state, turn) {
      const fs = this._toFastState(state);
      const raw = this._generateFastMoves(fs, turn, /*canonicalPrune=*/false);
      const out = new Array(raw.length);
      for (let i = 0; i < raw.length; ++i) {
        out[i] = this._materializeMove(fs, turn, raw[i]);
      }
      return out;
    }

    solve() {
      if (!this.settings || this.settings.validate_deck !== false) {
        const validation = validateTurnSequence(this.scenario.turns);
        if (!validation.valid) {
          throw new Error(validation.summary);
        }
      }

      const nowFn = (typeof performance !== 'undefined' && performance.now) ? () => performance.now() : () => Date.now();
      const startTime = nowFn();

      this.bestScore = -99999;
      this.bestPlaybook = [];
      this.bestBreakdown = { route_score: 0, transfer_score: 0, empty_stations: 0, penalty: 0 };
      this.statesEvaluated = 0;

      const T = this.numTurns;
      if (T === 0) {
        const emp = this.map.total_stations;
        const pen = getEmptyStationsPenalty(emp);
        return {
          total_score: pen,
          upper_bound: pen,
          proven_optimal: true,
          route_score: 0,
          transfer_score: 0,
          empty_stations: emp,
          penalty: pen,
          states_evaluated: 1,
          search_time_ms: nowFn() - startTime,
          playbook: []
        };
      }

      this.moveStack = new Array(T + 2);

      // Phase 1: Zobrist-deduplicated, stratified UB Beam Search warm-start
      let beamW = 3500;
      if (this.maxStatesBudget > 0 && this.maxStatesBudget < 12000) {
        beamW = Math.max(16, Math.floor(this.maxStatesBudget / 4));
      }
      this.runBeamSearch(beamW);

      // Phase 2: Root-sliced Anytime DFBnB
      const initState = this._makeInitialFastState();
      const rootDeltaUb = this._computeFastDeltaUb(initState, 0, /*exactSubsetBnb=*/true);
      let globalUb = Math.max(this.bestScore, rootDeltaUb);

      if (globalUb > this.bestScore && (this.maxStatesBudget === 0 || this.statesEvaluated < this.maxStatesBudget)) {
        this._initTT();
        globalUb = this._runRootSearch(initState);
      } else if (globalUb <= this.bestScore) {
        this.statesEvaluated = Math.max(this.statesEvaluated, 1);
        globalUb = this.bestScore;
      }

      const elapsed = nowFn() - startTime;
      const finalUb = Math.max(this.bestScore, globalUb);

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
        upper_bound: finalUb,
        proven_optimal: (finalUb === this.bestScore),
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
