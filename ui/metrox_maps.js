/**
 * Metro X Official Maps & Interactive SVG Board Layouts
 * Zero-dependency UMD/Browser/CommonJS module.
 * Includes Base Maps (Tokyo, Osaka) + Extension Pack 1 (Sendai, Hakata, Nagoya)
 * + Extension Pack 2 (Sapporo, Kobe, Kyoto) + Sample Test Map.
 */

(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MetroXMaps = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {

  const MAP_PRESETS = {
  "tokyo": {
    "name": "Tokyo / Metro City (OKAZU)",
    "raw": "Fukutoshin (F) | 2 | 2 | 1 | S_FY1 S_FY2 S_FY3 S_FY4 S_FY5 S_FYM F7 F8 S_FM S_FC S_FZG\nYurakucho (Y) | 2 | 4 | 2 | S_FY1 S_FY2 S_FY3 S_FY4 S_FY5 S_FYM Y7 S_YTN S_YN S_YMNZG S_YCH Y12 Y13 Y14\nTozai (T) | 3 | 7 | 5 | T1 T2 T3 S_YTN S_TZ S_MCTZ S_TG S_TH T9 T10 T11 T12 T13 T14\nMarunouchi (M) | 3 | 5 | 3 | M1 M2 M3 M4 S_FM S_MN S_YMNZG S_MCGN S_MCH S_MGH S_MCTZ S_MC M13 S_MN2 M15 S_FYM\nChiyoda (C) | 3 | 4 | 2 | C1 S_FC S_CZG C4 S_MCGN S_MCH S_YCH S_MCTZ S_MC C10 C11 C12 S_CH C14\nHanzomon (Z) | 2 | 4 | 2 | S_FZG S_CZG S_ZG S_YMNZG S_TZ Z6 S_MCTZ S_ZG2 Z9 Z10 Z11\nGinza (G) | 2 | 5 | 3 | S_FZG S_CZG S_ZG S_YMNZG S_MCGN G6 S_MGH S_TG S_ZG2 S_GH1 S_GH2 G12 G13\nHibiya (H) | 3 | 6 | 4 | H1 H2 H3 S_MCH S_YCH S_MGH H7 H8 S_TH H10 S_GH1 S_GH2 H13 S_CH\nNamboku (N) | 3 | 4 | 2 | N1 N2 N3 S_MCGN S_YMNZG S_MN S_YN S_YTN S_MN2 N10 N11 N12 N13",
    "opponents": {
      "Fukutoshin (F)": 6,
      "Tozai (T)": 10
    }
  },
  "osaka": {
    "name": "Osaka / Tube Town (OKAZU)",
    "raw": "Midosuji (M) | 3 | 6 | 4 | M1 M2 M3 M4 S_MYC S_MYN S_MYS S_MY S_MK S_MT M11 M12 M13 M14\nYotsubashi (Y) | 2 | 3 | 2 | Y1 Y2 S_MYC S_MYN S_MYS S_MY Y7 Y8 S_YP\nSennichimae (S) | 3 | 3 | 2 | S1 S_SC S_SN S4 S_MYS S_KS S_TS S8 S_IS S10 S11\nChuo (C) | 2 | 5 | 3 | S_CP C2 C3 S_SC S_MYC S_KC S_TC S_NC S_IC C10 C11\nNew tram (P) | 2 | 2 | 1 | S_CP P2 P3 P4 P5 S_YP\nNagahori Tsurumi-ryokuchi (N) | 3 | 4 | 2 | N1 S_SN N3 S_MYN S_KN N6 S_TN N8 S_NC N10 S_IN N12 N13\nSakaisuji (K) | 2 | 4 | 2 | S_KT1 K2 S_KT2 K4 S_KC S_KN S_KS K8 S_MK K10\nImazatosuji (I) | 2 | 4 | 2 | I1 I2 S_IT I4 I5 S_IN I7 S_IC S_IS\nTanimachi (T) | 4 | 7 | 5 | T1 S_IT T3 T4 S_KT1 T6 S_KT2 T8 S_TC S_TN S_TS T12 S_MT T14 T15 T16 T17 T18",
    "opponents": {
      "Tanimachi (T)": 10,
      "Midosuji (M)": 8
    }
  },
  "kobe": {
    "name": "Kobe (OKAZU Extension)",
    "raw": "JR Kobe (A)               | 3 | 5 | 3 | S_ASY1 S_ASY2 S_ASY3 S_ASY4 S_ASY5 S_ASY6 A7 S_ASK A9 S_AQHSK S_AHS S_ASQHSP A13 A14 A15 S_AR A17\nSanyo (SY)                | 2 | 3 | 2 | S_ASY1 S_ASY2 S_ASY3 S_ASY4 S_ASY5 S_ASY6 SY7 S_SYS S_SYHS\nSeishin-Yamate (S)        | 3 | 6 | 4 | S1 S2 S3 S4 S_SYS S_ASK S_SHS S8 S_KAKSS S10 S11 S_ASQHSP S13 S_SKS\nShintetsu Ao (KA)         | 2 | 3 | 2 | KA1 KA2 KA3 KA4 KA5 S_KAKS1 S_KAKS2 S_KAKS3 S_KAKSS S_KAKSHSQ\nShintetsu Koen-toshi (KK) | 1 | 2 | 1 | S_KKKS1 S_KKKS2 KK3 KK4\nShintetsu Sanda (KS)      | 3 | 4 | 2 | S_KKKS1 S_KKKS2 KS3 KS4 KS5 KS6 S_SKS KS8 KS9 S_KAKS1 S_KAKS2 S_KAKS3 S_KAKSS S_KAKSHSQ\nHankyu Koyo (QK)          | 1 | 2 | 1 | QK1 QK2 S_QQK\nHankyu Kobe (Q)           | 2 | 3 | 2 | S_QQK Q2 Q3 Q4 Q5 S_ASQHSP Q7 S_AQHSK S_KAKSHSQ\nHanshin (HS)              | 2 | 5 | 3 | HS1 S_HSR HS3 HS4 HS5 HS6 S_ASQHSP S_AHS S_AQHSK S_KAKSHSQ S_SHS S_SYHS\nRokko Liner (R)           | 1 | 2 | 1 | R1 R2 R3 S_HSR S_AR\nPort Liner (P)            | 2 | 3 | 2 | P1 P2 P3 P4 P5 P6 S_ASQHSP\nKaigan (K)                | 2 | 3 | 2 | K1 K2 S_AQHSK K4 K5 K6 K7 S_ASK",
    "opponents": {
      "Seishin-Yamate (S)": 10,
      "JR Kobe (A)": 14
    }
  },
  "kyoto": {
    "name": "Kyoto (OKAZU Extension)",
    "raw": "Sagano (E)              | 2 | 4 | 2 | S_EST1 S_EST2 S_EST3 S_ESTFA S_EFB E6 E7 S_ET E9 E10 S_KYOTO\nSagano Torokko (ST)     | 1 | 2 | 1 | S_EST1 S_EST2 S_EST3 S_ESTFA\nKeifuku Kitano (FB)     | 1 | 3 | 2 | FB1 FB2 FB3 FB4 S_EFB S_FBFA\nEizan Kurama (EK)       | 2 | 4 | 2 | EK1 EK2 EK3 EK4 EK5 S_EKEL1 S_EKEL2 S_EKELKH\nEizan Main (EL)         | 1 | 2 | 1 | EL1 EL2 S_EKEL1 S_EKEL2 S_EKELKH\nKarasuma (K)            | 3 | 5 | 3 | K1 K2 K3 K4 K5 S_KT S_KHK K8 S_KYOTO K10 K11 S_KKB\nKeifuku Arashiyama (FA) | 2 | 3 | 2 | FA1 S_ESTFA S_FBFA FA4 FA5 S_FAT S_FAHK1 S_FAHK2\nTozai (T)               | 3 | 6 | 4 | S_FAT T2 S_ET T4 S_KT T6 S_KHT T8 T9 S_AT T11 T12 T13 S_TKUD\nHankyu Arashiyama (HA)  | 1 | 2 | 1 | HA1 HA2 HA3 S_HAHK\nJR Kyoto (A)            | 2 | 3 | 2 | S_AHK A2 A3 A4 A5 S_KYOTO S_AT\nHankyu Kyoto (HK)       | 2 | 4 | 2 | S_AHK HK2 HK3 HK4 S_HAHK HK6 S_FAHK1 S_FAHK2 S_KHK S_KHHK\nKeihan Main (KH)        | 2 | 6 | 4 | KH1 KH2 S_KHKU S_KHKB1 S_KHKB2 KH6 S_KHD2 S_KHD1 KH9 S_KHHK S_KHT S_EKELKH\nKeihan Uji (KU)         | 1 | 3 | 2 | S_KHKU KU2 KU3 S_TKUD S_KUD1 S_KUD2 S_KUD3\nKintetsu Kyoto (KB)     | 2 | 3 | 2 | S_KBD KB2 S_KHKB1 S_KHKB2 S_KKB KB6 KB7 S_KYOTO\nJR Nara (D)             | 2 | 3 | 2 | S_KBD S_KUD3 S_KUD2 S_KUD1 S_TKUD D6 D7 S_KHD2 S_KHD1 S_KYOTO",
    "opponents": {
      "Karasuma (K)": 8,
      "Tozai (T)": 11
    }
  },
  "sapporo": {
    "name": "Sapporo (OKAZU Extension)",
    "raw": "Line S (S)       | 2 | 4 | 2 | S1 S2 S3 S4 S5 S6 S7 S_GS S_SAPPORO\nGakuen-Toshi (G) | 2 | 4 | 2 | G1 G2 G3 G4 G5 G6 G7 S_GS S_SAPPORO\nNamboku (N)      | 2 | 4 | 2 | N1 N2 N3 S_SAPPORO S_ODORI S_NSC1 S_NSC2 S_NSC3 N9 N10\nToho (H)         | 2 | 4 | 2 | H1 H2 H3 S_SAPPORO S_ODORI H6 H7 H8 H9\nMuroran (M)      | 2 | 4 | 2 | S_AM M2 M3 M4 M5 M6 M7 S_CM2 S_CM1\nLine A (A)       | 2 | 3 | 2 | S_AM A2 A3 A4 A5 S_AC2 S_AC1 S_SAPPORO\nTozai (T)        | 3 | 5 | 3 | T1 T2 T3 T4 S_TSC1 S_TSC2 S_ODORI T8 T9 T10 T11 T12 S_TC\nStreetcar (SC)   | 3 | 5 | 3 | SC1 SC2 SC3 SC4 SC5 S_TSC1 S_TSC2 S_ODORI S_NSC1 S_NSC2 S_NSC3 SC12 SC13 SC14 | LOOP\nAirport (AP)     | 1 | 2 | 1 | AP1 S_APC\nChitose (C)      | 3 | 5 | 3 | S_CM1 S_CM2 S_APC C4 C5 C6 C7 C8 S_TC C10 S_AC2 S_AC1 S_SAPPORO",
    "opponents": {
      "Namboku (N)": 8,
      "Tozai (T)": 11
    }
  },
  "hakata": {
    "name": "Hakata (OKAZU Extension)",
    "raw": "Kuko (K)             | 3 | 4 | 2 | S_KJK K2 K3 K4 K5 K6 S_KTN S_KH K9 S_KJAM K11 K12\nHakozaki (H)         | 1 | 3 | 2 | S_HNK H2 H3 H4 S_KH\nKaizuka (NK)         | 2 | 4 | 2 | NK1 NK2 S_NKJD NK4 NK5 NK6 NK7 S_NKJA S_HNK\nKagoshima (JA)       | 3 | 7 | 5 | JA1 JA2 S_JAJD S_NKJA JA5 S_JAJC S_KJAM JA8 JA9 JA10 JA11 JA12 JA13 JA14\nFukuhoku Yutaka (JC) | 2 | 3 | 2 | JC1 JC2 S_JCJD JC4 JC5 S_JAJC\nKashii (JD)          | 3 | 4 | 2 | JD1 JD2 JD3 S_JCJD JD5 JD6 JD7 S_JAJD S_NKJD JD10 JD11 JD12\nDazaifu (D)          | 1 | 2 | 1 | D1 D2 S_TD\nTenjin Omuta (T)     | 3 | 4 | 2 | T1 S_TD T3 T4 T5 T6 T7 S_TM T9 T10 S_NT S_KTN\nHakata-Minami (M)    | 1 | 2 | 1 | S_TM M2 S_KJAM\nNanakuma (N)         | 3 | 4 | 2 | N1 N2 N3 N4 N5 N6 N7 N8 N9 S_NT N11 S_KTN\nChikuhi (JK)         | 1 | 4 | 2 | JK1 JK2 JK3 JK4 JK5 S_KJK",
    "opponents": {
      "Kuko (K)": 8,
      "Kagoshima (JA)": 10
    }
  },
  "nagoya": {
    "name": "Nagoya (OKAZU Extension)",
    "raw": "Tsurumai (T)    | 3 | 6 | 4 | T1 T2 T3 S_ST S_HT T6 S_MT T8 S_ST2 T10 S_MT2 T12 T13 T14\nAonami (AN)     | 2 | 4 | 2 | S_ANHS AN2 AN3 AN4 AN5 AN6 AN7 AN8\nHigashiyama (H) | 3 | 7 | 5 | H1 H2 H3 H4 S_ANHS S_HT S_HM H8 S_HS H10 S_HM2 H12 H13 H14 S_HL\nSakura-dori (S) | 4 | 6 | 4 | S1 S_ANHS S3 S_ST S_SM S6 S_HS S8 S_ST2 S10 S11 S_SM2 S13 S14 S15 S16\nMeijo (M)       | 4 | 8 | 6 | M1 S_MT M3 S_HM S_SM M6 M7 S_KM S_MY1 S_MY2 S_MY3 M12 S_HM2 M14 M15 S_MT2 M17 M18 S_SM2 M20 M21 S_EM | LOOP\nMeiko (E)       | 2 | 3 | 2 | S_EM E2 E3 E4 E5 E6 E7\nKamiiida (K)    | 1 | 2 | 1 | K1 S_KM\nYutorito (Y)    | 2 | 3 | 2 | S_MY1 S_MY2 S_MY3 Y4 Y5 Y6 Y7\nLinimo (L)      | 2 | 2 | 1 | S_HL L2 L3 L4 L5 L6",
    "opponents": {
      "Higashiyama (H)": 8,
      "Meijo (M)": 11
    }
  },
  "sendai": {
    "name": "Sendai (OKAZU Extension)",
    "raw": "Namboku (N)         | 4 | 7 | 5 | N1 N2 N3 N4 N5 S_NSZ N7 N8 N9 S_NTSS N11 N12 N13 N14 S_NTHJBAA N16 N17\nSenzan (SZ)         | 2 | 4 | 2 | SZ1 SZ2 SZ3 SZ4 SZ5 SZ6 S_NSZ SZ8 S_SEND\nTozai (T)           | 4 | 6 | 4 | T1 T2 T3 T4 T5 T6 S_NTSS T8 T9 T10 T11 T12 T13\nSenseki (SS)        | 4 | 7 | 5 | S_SSST1 S_SSST2 SS3 SS4 SS5 SS6 SS7 SS8 SS9 SS10 SS11 SS12 SS13 SS14 SS15 S_SEND S_NTSS\nSenseki-Tohoku (ST) | 1 | 2 | 1 | S_SSST1 S_SSST2 S_THST3 S_THST4 S_THST5 S_THST_FORK S_THST_WEST S_SEND\nTohoku (TH)         | 3 | 5 | 3 | TH1 TH2 S_THJB_BOT S_THJB_MID S_THJBAA3 S_THJBAA2 S_THJBAA1 S_NTHJBAA S_SEND S_THST_WEST S_THST_FORK | BRANCH a:5/3:S_THST5 S_THST4 S_THST3 TH_A4 TH_A5 ; b:3/2:TH_B1 TH_B2\nAirport Access (AA) | 1 | 3 | 2 | AA1 AA2 AA3 S_THJBAA3 S_THJBAA2 S_THJBAA1 S_NTHJBAA S_SEND\nJoban (JB)          | 2 | 3 | 2 | JB1 JB2 S_THJB_BOT S_THJB_MID S_THJBAA3 S_THJBAA2 S_THJBAA1 S_NTHJBAA S_SEND",
    "opponents": {
      "Namboku (N)": 8,
      "Senseki (SS)": 11
    }
  },
  "sample": {
    "name": "Sample Test Map",
    "raw": "LineA | 2 | 6 | 3 | S1 S2 S3 S4 S10 S5\nLineB | 3 | 8 | 4 | S6 S3 S7 S8 S9\nLineC | 2 | 7 | 3 | S11 S12 S7 S10 S13\nLineD | 2 | 6 | 3 | S14 S15 S7 S16 S17\nLineE | 3 | 8 | 4 | S18 S14 S19 S20 S21\nLineF | 2 | 7 | 3 | S22 S23 S20 S10 S24\nLineG | 2 | 6 | 3 | S25 S26 S20 S27 S28\nLineH | 3 | 9 | 4 | S29 S28 S10 S30 S31 S32",
    "opponents": {
      "LineA": 8,
      "LineC": 11,
      "LineE": 14
    }
  }
};

  const BOARD_LAYOUTS = {
  "tokyo": {
    "title": "TOKYO",
    "watermark": {
      "x": 705,
      "y": 54
    },
    "width": 945,
    "height": 528,
    "originX": 125,
    "originY": 36,
    "gridX": 52,
    "gridY": 50,
    "stations": {
      "S_FY1": [
        2,
        0
      ],
      "S_FY2": [
        3,
        0
      ],
      "S_FY3": [
        3,
        1
      ],
      "S_FY4": [
        4,
        1
      ],
      "S_FY5": [
        5,
        1
      ],
      "S_FYM": [
        6,
        1
      ],
      "F7": [
        6,
        2
      ],
      "F8": [
        6,
        4
      ],
      "S_FM": [
        6,
        5
      ],
      "S_FC": [
        6,
        6
      ],
      "S_FZG": [
        5,
        7
      ],
      "Y7": [
        7,
        2
      ],
      "S_YTN": [
        8,
        3
      ],
      "S_YN": [
        8,
        4
      ],
      "S_YMNZG": [
        8,
        6
      ],
      "S_YCH": [
        10,
        7
      ],
      "Y12": [
        12,
        7
      ],
      "Y13": [
        14,
        7
      ],
      "Y14": [
        15,
        7
      ],
      "T1": [
        4,
        3
      ],
      "T2": [
        5,
        3
      ],
      "T3": [
        7,
        3
      ],
      "S_TZ": [
        9,
        5
      ],
      "S_MCTZ": [
        11,
        6
      ],
      "S_TG": [
        12,
        6
      ],
      "S_TH": [
        13,
        6
      ],
      "T9": [
        14,
        6
      ],
      "T10": [
        15,
        6
      ],
      "T11": [
        15,
        5
      ],
      "T12": [
        15,
        4
      ],
      "T13": [
        15,
        3
      ],
      "T14": [
        15,
        2
      ],
      "M1": [
        3,
        4
      ],
      "M2": [
        3,
        5
      ],
      "M3": [
        4,
        5
      ],
      "M4": [
        5,
        5
      ],
      "S_MN": [
        7,
        5
      ],
      "S_MCGN": [
        8,
        7
      ],
      "S_MCH": [
        9,
        8
      ],
      "S_MGH": [
        11,
        8
      ],
      "S_MC": [
        11,
        5
      ],
      "M13": [
        9,
        2
      ],
      "S_MN2": [
        8,
        1
      ],
      "M15": [
        7,
        1
      ],
      "C1": [
        4,
        6
      ],
      "S_CZG": [
        6,
        7
      ],
      "C4": [
        7,
        7
      ],
      "C10": [
        11,
        2
      ],
      "C11": [
        11,
        1
      ],
      "C12": [
        11,
        0
      ],
      "S_CH": [
        12,
        0
      ],
      "C14": [
        14,
        0
      ],
      "S_ZG": [
        7,
        6
      ],
      "Z6": [
        10,
        5
      ],
      "S_ZG2": [
        12,
        5
      ],
      "Z9": [
        14,
        5
      ],
      "Z10": [
        14,
        4
      ],
      "Z11": [
        14,
        2
      ],
      "G6": [
        9,
        9
      ],
      "S_GH1": [
        12,
        3
      ],
      "S_GH2": [
        12,
        2
      ],
      "G12": [
        13,
        2
      ],
      "G13": [
        13,
        1
      ],
      "H1": [
        4,
        8
      ],
      "H2": [
        5,
        8
      ],
      "H3": [
        6,
        8
      ],
      "H7": [
        12,
        8
      ],
      "H8": [
        13,
        8
      ],
      "H10": [
        13,
        4
      ],
      "H13": [
        12,
        1
      ],
      "N1": [
        5,
        9
      ],
      "N2": [
        6,
        9
      ],
      "N3": [
        7,
        9
      ],
      "N10": [
        8,
        0
      ],
      "N11": [
        7,
        0
      ],
      "N12": [
        6,
        0
      ],
      "N13": [
        5,
        0
      ]
    },
    "headers": {
      "Fukutoshin (F)": {
        "label": "Fukutoshin",
        "bx": 28,
        "by": 36,
        "labelPos": "top",
        "winX": [
          144,
          167
        ],
        "winY": 36,
        "connect": [
          177,
          36
        ]
      },
      "Yurakucho (Y)": {
        "label": "Yurakucho",
        "bx": 28,
        "by": 86,
        "labelPos": "top",
        "winX": [
          144,
          167
        ],
        "winY": 86,
        "connect": [
          177,
          86
        ]
      },
      "Tozai (T)": {
        "label": "Tozai",
        "bx": 28,
        "by": 186,
        "labelPos": "top",
        "winX": [
          121,
          144,
          167
        ],
        "winY": 186,
        "connect": [
          177,
          186
        ]
      },
      "Marunouchi (M)": {
        "label": "Marunouchi",
        "bx": 28,
        "by": 236,
        "labelPos": "top",
        "winX": [
          121,
          144,
          167
        ],
        "winY": 236,
        "connect": [
          177,
          236
        ]
      },
      "Chiyoda (C)": {
        "label": "Chiyoda",
        "bx": 28,
        "by": 294,
        "labelPos": "top",
        "winX": [
          121,
          144,
          167
        ],
        "winY": 294,
        "connect": [
          177,
          294
        ]
      },
      "Hanzomon (Z)": {
        "label": "Hanzomon",
        "bx": 28,
        "by": 344,
        "labelPos": "top",
        "winX": [
          144,
          167
        ],
        "winY": 344,
        "connect": [
          177,
          344
        ]
      },
      "Ginza (G)": {
        "label": "Ginza",
        "bx": 28,
        "by": 392,
        "labelPos": "top",
        "winX": [
          144,
          167
        ],
        "winY": 392,
        "connect": [
          177,
          392
        ]
      },
      "Hibiya (H)": {
        "label": "Hibiya",
        "bx": 28,
        "by": 440,
        "labelPos": "top",
        "winX": [
          121,
          144,
          167
        ],
        "winY": 440,
        "connect": [
          177,
          440
        ]
      },
      "Namboku (N)": {
        "label": "Namboku",
        "bx": 28,
        "by": 488,
        "labelPos": "top",
        "winX": [
          121,
          144,
          167
        ],
        "winY": 488,
        "connect": [
          177,
          488
        ]
      }
    },
    "colors": {
      "Fukutoshin (F)": "#92400e",
      "Yurakucho (Y)": "#ca8a04",
      "Tozai (T)": "#0ea5e9",
      "Marunouchi (M)": "#dc2626",
      "Chiyoda (C)": "#16a34a",
      "Hanzomon (Z)": "#9333ea",
      "Ginza (G)": "#f97316",
      "Hibiya (H)": "#94a3b8",
      "Namboku (N)": "#14b8a6"
    }
  },
  "osaka": {
    "title": "OSAKA",
    "watermark": {
      "x": 108,
      "y": 66
    },
    "width": 985,
    "height": 576,
    "originX": 100,
    "originY": 40,
    "gridX": 56,
    "gridY": 50,
    "stations": {
      "M1": [
        6,
        1
      ],
      "M2": [
        6,
        2
      ],
      "M3": [
        6,
        3
      ],
      "M4": [
        6,
        4
      ],
      "S_MYC": [
        6,
        5
      ],
      "S_MYN": [
        6,
        6
      ],
      "S_MYS": [
        6,
        7
      ],
      "S_MY": [
        6,
        8
      ],
      "S_MK": [
        7,
        9
      ],
      "S_MT": [
        9,
        9
      ],
      "M11": [
        9,
        10
      ],
      "M12": [
        10,
        10
      ],
      "M13": [
        11,
        10
      ],
      "M14": [
        12,
        10
      ],
      "Y1": [
        5,
        3
      ],
      "Y2": [
        5,
        4
      ],
      "Y7": [
        6,
        9
      ],
      "Y8": [
        5,
        9
      ],
      "S_YP": [
        5,
        10
      ],
      "S1": [
        4,
        4
      ],
      "S_SC": [
        4,
        5
      ],
      "S_SN": [
        4,
        6
      ],
      "S4": [
        5,
        7
      ],
      "S_KS": [
        7,
        7
      ],
      "S_TS": [
        9,
        7
      ],
      "S8": [
        10,
        7
      ],
      "S_IS": [
        11,
        7
      ],
      "S10": [
        12,
        7
      ],
      "S11": [
        13,
        7
      ],
      "S_CP": [
        1,
        7
      ],
      "C2": [
        2,
        6
      ],
      "C3": [
        3,
        5
      ],
      "S_KC": [
        7,
        5
      ],
      "S_TC": [
        9,
        5
      ],
      "S_NC": [
        10,
        5
      ],
      "S_IC": [
        11,
        5
      ],
      "C10": [
        12,
        5
      ],
      "C11": [
        13,
        5
      ],
      "P2": [
        1,
        8
      ],
      "P3": [
        2,
        9
      ],
      "P4": [
        3,
        10
      ],
      "P5": [
        4,
        10
      ],
      "N1": [
        4,
        7
      ],
      "N3": [
        5,
        6
      ],
      "S_KN": [
        7,
        6
      ],
      "N6": [
        8,
        6
      ],
      "S_TN": [
        9,
        6
      ],
      "N8": [
        10,
        6
      ],
      "N10": [
        10,
        4
      ],
      "S_IN": [
        11,
        3
      ],
      "N12": [
        12,
        3
      ],
      "N13": [
        13,
        3
      ],
      "S_KT1": [
        8,
        2
      ],
      "K2": [
        8,
        3
      ],
      "S_KT2": [
        8,
        4
      ],
      "K4": [
        7,
        4
      ],
      "K8": [
        7,
        8
      ],
      "K10": [
        7,
        10
      ],
      "I1": [
        11,
        0
      ],
      "I2": [
        12,
        0
      ],
      "S_IT": [
        12,
        1
      ],
      "I4": [
        12,
        2
      ],
      "I5": [
        11,
        2
      ],
      "I7": [
        11,
        4
      ],
      "T1": [
        13,
        1
      ],
      "T3": [
        11,
        1
      ],
      "T4": [
        10,
        2
      ],
      "T6": [
        7,
        3
      ],
      "T8": [
        9,
        4
      ],
      "T12": [
        9,
        8
      ],
      "T14": [
        10,
        9
      ],
      "T15": [
        11,
        9
      ],
      "T16": [
        12,
        9
      ],
      "T17": [
        13,
        9
      ],
      "T18": [
        13,
        10
      ]
    },
    "headers": {
      "Midosuji (M)": {
        "label": "Midosuji",
        "bx": 238,
        "by": 90,
        "labelPos": "top",
        "winX": [
          320,
          343,
          366
        ],
        "winY": 90,
        "connect": [
          376,
          90
        ]
      },
      "Yotsubashi (Y)": {
        "label": "Yotsubashi",
        "bx": 274,
        "by": 140,
        "labelPos": "top",
        "winX": [
          357,
          380
        ],
        "winY": 140,
        "connect": [
          380,
          150
        ]
      },
      "Sennichimae (S)": {
        "label": "Sennichimae",
        "bx": 196,
        "by": 190,
        "labelPos": "top",
        "winX": [
          278,
          301,
          324
        ],
        "winY": 190,
        "connect": [
          324,
          200
        ]
      },
      "Chuo (C)": {
        "label": "Chuo",
        "bx": 100,
        "by": 300,
        "labelPos": "top",
        "winX": [
          133,
          156
        ],
        "winY": 340,
        "connect": [
          156,
          350
        ]
      },
      "New tram (P)": {
        "label": "New tram",
        "bx": 42,
        "by": 418,
        "labelPos": "top",
        "winX": [
          68,
          91
        ],
        "winY": 458,
        "connect": [
          101,
          452
        ]
      },
      "Nagahori Tsurumi-ryokuchi (N)": {
        "label": "Nagahori",
        "bx": 242,
        "by": 442,
        "labelPos": "top",
        "winX": [
          324,
          347,
          370
        ],
        "winY": 442,
        "connect": [
          324,
          432
        ]
      },
      "Sakaisuji (K)": {
        "label": "Sakaisuji",
        "bx": 586,
        "by": 90,
        "labelPos": "top",
        "winX": [
          525,
          548
        ],
        "winY": 90,
        "connect": [
          548,
          100
        ]
      },
      "Imazatosuji (I)": {
        "label": "Imazatosuji",
        "bx": 552,
        "by": 40,
        "labelPos": "top",
        "winX": [
          634,
          657
        ],
        "winY": 40,
        "connect": [
          667,
          40
        ]
      },
      "Tanimachi (T)": {
        "label": "Tanimachi",
        "bx": 874,
        "by": 90,
        "labelPos": "top",
        "winX": [
          828,
          851,
          874,
          897
        ],
        "winY": 40,
        "connect": [
          828,
          50
        ]
      }
    },
    "colors": {
      "Midosuji (M)": "#dc2626",
      "Yotsubashi (Y)": "#2563eb",
      "Sennichimae (S)": "#db2777",
      "Chuo (C)": "#16a34a",
      "New tram (P)": "#0284c7",
      "Nagahori Tsurumi-ryokuchi (N)": "#84cc16",
      "Sakaisuji (K)": "#92400e",
      "Imazatosuji (I)": "#ea580c",
      "Tanimachi (T)": "#9333ea"
    }
  },
  "kobe": {
    "title": "KOBE",
    "watermark": {
      "x": 540,
      "y": 262
    },
    "width": 920,
    "height": 556,
    "originX": 56,
    "originY": 112,
    "gridX": 52,
    "gridY": 50,
    "stations": {
      "S_ASY1": [
        0,
        2
      ],
      "S_ASY2": [
        0,
        3
      ],
      "S_ASY3": [
        0,
        4
      ],
      "S_ASY4": [
        0,
        5
      ],
      "S_ASY5": [
        0,
        6
      ],
      "S_ASY6": [
        1,
        6
      ],
      "A7": [
        2,
        6
      ],
      "S_ASK": [
        3,
        6
      ],
      "A9": [
        4,
        6
      ],
      "S_AQHSK": [
        6,
        5.5
      ],
      "S_AHS": [
        7,
        5
      ],
      "S_ASQHSP": [
        8,
        4.5
      ],
      "A13": [
        10,
        5
      ],
      "A14": [
        11,
        5
      ],
      "A15": [
        12,
        5
      ],
      "S_AR": [
        13,
        5
      ],
      "A17": [
        14,
        5
      ],
      "SY7": [
        1,
        5
      ],
      "S_SYS": [
        2,
        5
      ],
      "S_SYHS": [
        3,
        5
      ],
      "S1": [
        3,
        1
      ],
      "S2": [
        3,
        2
      ],
      "S3": [
        3,
        3
      ],
      "S4": [
        3,
        4
      ],
      "S_SHS": [
        4,
        5
      ],
      "S8": [
        4,
        4
      ],
      "S_KAKSS": [
        5,
        4
      ],
      "S10": [
        6,
        3
      ],
      "S11": [
        7,
        3
      ],
      "S13": [
        8,
        2
      ],
      "S_SKS": [
        8,
        1
      ],
      "KA1": [
        7,
        0
      ],
      "KA2": [
        6,
        0
      ],
      "KA3": [
        5,
        0
      ],
      "KA4": [
        4,
        0
      ],
      "KA5": [
        4,
        1
      ],
      "S_KAKS1": [
        5,
        1
      ],
      "S_KAKS2": [
        5,
        2
      ],
      "S_KAKS3": [
        5,
        3
      ],
      "S_KAKSHSQ": [
        5,
        5
      ],
      "S_KKKS1": [
        13,
        0
      ],
      "S_KKKS2": [
        12,
        0
      ],
      "KK3": [
        11,
        0
      ],
      "KK4": [
        10,
        0
      ],
      "KS3": [
        12,
        1
      ],
      "KS4": [
        11,
        1
      ],
      "KS5": [
        10,
        1
      ],
      "KS6": [
        9,
        1
      ],
      "KS8": [
        7,
        1
      ],
      "KS9": [
        6,
        1
      ],
      "QK1": [
        14,
        2
      ],
      "QK2": [
        14,
        3
      ],
      "S_QQK": [
        14,
        4
      ],
      "Q2": [
        12,
        4
      ],
      "Q3": [
        11,
        4
      ],
      "Q4": [
        10,
        4
      ],
      "Q5": [
        9,
        4
      ],
      "Q7": [
        7,
        4
      ],
      "HS1": [
        14,
        6
      ],
      "S_HSR": [
        13,
        6
      ],
      "HS3": [
        12,
        6
      ],
      "HS4": [
        11,
        6
      ],
      "HS5": [
        10,
        6
      ],
      "HS6": [
        9,
        6
      ],
      "R1": [
        14,
        8
      ],
      "R2": [
        13,
        8
      ],
      "R3": [
        13,
        7
      ],
      "P1": [
        10,
        7
      ],
      "P2": [
        9,
        7
      ],
      "P3": [
        9,
        8
      ],
      "P4": [
        8,
        8
      ],
      "P5": [
        8,
        7
      ],
      "P6": [
        8,
        6
      ],
      "K1": [
        7,
        7
      ],
      "K2": [
        7,
        6
      ],
      "K4": [
        6,
        7
      ],
      "K5": [
        5,
        7
      ],
      "K6": [
        4,
        7
      ],
      "K7": [
        3,
        7
      ]
    },
    "tallStations": {
      "S_AQHSK": {
        "spanRows": 2
      },
      "S_ASQHSP": {
        "spanRows": 2
      }
    },
    "headers": {
      "JR Kobe (A)": {
        "label": "JR Kobe",
        "bx": 56,
        "by": 68,
        "labelPos": "top",
        "winX": [
          56,
          79,
          102
        ],
        "winY": 112,
        "connect": [
          56,
          122
        ]
      },
      "Sanyo (SY)": {
        "label": "Sanyo",
        "bx": 108,
        "by": 170,
        "labelPos": "top",
        "winX": [
          108,
          131
        ],
        "winY": 212,
        "connect": [
          98,
          212
        ]
      },
      "Seishin-Yamate (S)": {
        "label": "Seishin",
        "bx": 212,
        "by": 34,
        "labelPos": "top",
        "winX": [
          212,
          235,
          258
        ],
        "winY": 68,
        "connect": [
          212,
          78
        ]
      },
      "Shintetsu Ao (KA)": {
        "label": "Shintetsu Ao",
        "bx": 456,
        "by": 68,
        "labelPos": "top",
        "winX": [
          397,
          420
        ],
        "winY": 68,
        "connect": [
          420,
          78
        ]
      },
      "Shintetsu Koen-toshi (KK)": {
        "label": "Koen-toshi",
        "bx": 710,
        "by": 34,
        "labelPos": "top",
        "winX": [
          732
        ],
        "winY": 68,
        "connect": [
          732,
          78
        ]
      },
      "Shintetsu Sanda (KS)": {
        "label": "Sanda",
        "bx": 796,
        "by": 74,
        "labelPos": "top",
        "winX": [
          784,
          807,
          830
        ],
        "winY": 112,
        "connect": [
          774,
          112
        ]
      },
      "Hankyu Koyo (QK)": {
        "label": "Hankyu Koyo",
        "bx": 832,
        "by": 176,
        "labelPos": "top",
        "winX": [
          832
        ],
        "winY": 212,
        "connect": [
          822,
          212
        ]
      },
      "Hankyu Kobe (Q)": {
        "label": "Hankyu Kobe",
        "bx": 832,
        "by": 276,
        "labelPos": "top",
        "winX": [
          832,
          855
        ],
        "winY": 312,
        "connect": [
          822,
          312
        ]
      },
      "Hanshin (HS)": {
        "label": "Hanshin",
        "bx": 832,
        "by": 376,
        "labelPos": "top",
        "winX": [
          832,
          855
        ],
        "winY": 412,
        "connect": [
          822,
          412
        ]
      },
      "Rokko Liner (R)": {
        "label": "Rokko Liner",
        "bx": 832,
        "by": 476,
        "labelPos": "top",
        "winX": [
          832
        ],
        "winY": 512,
        "connect": [
          822,
          512
        ]
      },
      "Port Liner (P)": {
        "label": "Port Liner",
        "bx": 632,
        "by": 476,
        "labelPos": "top",
        "winX": [
          576,
          599
        ],
        "winY": 512,
        "connect": [
          576,
          502
        ]
      },
      "Kaigan (K)": {
        "label": "Kaigan",
        "bx": 318,
        "by": 512,
        "labelPos": "top",
        "winX": [
          397,
          420
        ],
        "winY": 512,
        "connect": [
          420,
          502
        ]
      }
    },
    "colors": {
      "JR Kobe (A)": "#64748b",
      "Sanyo (SY)": "#ea580c",
      "Seishin-Yamate (S)": "#16a34a",
      "Shintetsu Ao (KA)": "#1d4ed8",
      "Shintetsu Koen-toshi (KK)": "#a16207",
      "Shintetsu Sanda (KS)": "#dc2626",
      "Hankyu Koyo (QK)": "#9333ea",
      "Hankyu Kobe (Q)": "#92400e",
      "Hanshin (HS)": "#eab308",
      "Rokko Liner (R)": "#db2777",
      "Port Liner (P)": "#0d9488",
      "Kaigan (K)": "#0284c7"
    }
  },
  "kyoto": {
    "title": "KYOTO",
    "watermark": {
      "x": 505,
      "y": 242
    },
    "width": 820,
    "height": 900,
    "originX": 160,
    "originY": 56,
    "gridX": 56,
    "gridY": 52,
    "stations": {
      "S_EST1": [
        0,
        2
      ],
      "S_EST2": [
        0,
        3
      ],
      "S_EST3": [
        0,
        4
      ],
      "S_ESTFA": [
        1,
        4
      ],
      "S_EFB": [
        2,
        4
      ],
      "E6": [
        4,
        4
      ],
      "E7": [
        5,
        4
      ],
      "S_ET": [
        5,
        5
      ],
      "E9": [
        5,
        7
      ],
      "E10": [
        6,
        7
      ],
      "S_KYOTO": [
        7,
        8
      ],
      "FB1": [
        3,
        1
      ],
      "FB2": [
        3,
        2
      ],
      "FB3": [
        3,
        3
      ],
      "FB4": [
        2,
        3
      ],
      "S_FBFA": [
        1,
        5
      ],
      "EK1": [
        5,
        1
      ],
      "EK2": [
        6,
        1
      ],
      "EK3": [
        7,
        1
      ],
      "EK4": [
        8,
        1
      ],
      "EK5": [
        9,
        1
      ],
      "S_EKEL1": [
        9,
        2
      ],
      "S_EKEL2": [
        9,
        3
      ],
      "S_EKELKH": [
        9,
        4
      ],
      "EL1": [
        10,
        1
      ],
      "EL2": [
        10,
        2
      ],
      "K1": [
        7,
        2
      ],
      "K2": [
        8,
        2
      ],
      "K3": [
        8,
        3
      ],
      "K4": [
        8,
        4
      ],
      "K5": [
        7,
        4
      ],
      "S_KT": [
        7,
        5
      ],
      "S_KHK": [
        7,
        6
      ],
      "K8": [
        7,
        7
      ],
      "K10": [
        7,
        9
      ],
      "K11": [
        7,
        10
      ],
      "S_KKB": [
        7,
        11
      ],
      "FA1": [
        0,
        5
      ],
      "FA4": [
        1,
        6
      ],
      "FA5": [
        2,
        6
      ],
      "S_FAT": [
        3,
        6
      ],
      "S_FAHK1": [
        4,
        6
      ],
      "S_FAHK2": [
        6,
        6
      ],
      "T2": [
        3,
        5
      ],
      "T4": [
        6,
        5
      ],
      "T6": [
        8,
        5
      ],
      "S_KHT": [
        9,
        5
      ],
      "T8": [
        10,
        5
      ],
      "T9": [
        10,
        6
      ],
      "S_AT": [
        10,
        8
      ],
      "T11": [
        10,
        9
      ],
      "T12": [
        10,
        10
      ],
      "T13": [
        10,
        11
      ],
      "S_TKUD": [
        9,
        12
      ],
      "HA1": [
        1,
        8
      ],
      "HA2": [
        2,
        8
      ],
      "HA3": [
        3,
        8
      ],
      "S_HAHK": [
        4,
        8
      ],
      "S_AHK": [
        2,
        11
      ],
      "A2": [
        4,
        11
      ],
      "A3": [
        5,
        11
      ],
      "A4": [
        5,
        9
      ],
      "A5": [
        5,
        8
      ],
      "HK2": [
        2,
        10
      ],
      "HK3": [
        4,
        10
      ],
      "HK4": [
        4,
        9
      ],
      "HK6": [
        4,
        7
      ],
      "S_KHHK": [
        9,
        6
      ],
      "KH1": [
        4,
        13
      ],
      "KH2": [
        5,
        13
      ],
      "S_KHKU": [
        6,
        13
      ],
      "S_KHKB1": [
        7,
        12
      ],
      "S_KHKB2": [
        8,
        12
      ],
      "KH6": [
        8,
        11
      ],
      "S_KHD2": [
        8,
        10
      ],
      "S_KHD1": [
        8,
        9
      ],
      "KH9": [
        8,
        7
      ],
      "KU2": [
        8,
        13
      ],
      "KU3": [
        9,
        13
      ],
      "S_KUD1": [
        10,
        12
      ],
      "S_KUD2": [
        10,
        13
      ],
      "S_KUD3": [
        9,
        14
      ],
      "S_KBD": [
        8,
        14
      ],
      "KB2": [
        7,
        14
      ],
      "KB6": [
        6,
        10
      ],
      "KB7": [
        6,
        9
      ],
      "D6": [
        9,
        11
      ],
      "D7": [
        9,
        10
      ]
    },
    "headers": {
      "Sagano (E)": {
        "label": "Sagano",
        "bx": 44,
        "by": 108,
        "labelPos": "top",
        "winX": [
          137,
          160
        ],
        "winY": 108,
        "connect": [
          160,
          118
        ]
      },
      "Sagano Torokko (ST)": {
        "label": "Torokko",
        "bx": 212,
        "by": 116,
        "labelPos": "top",
        "winX": [
          216
        ],
        "winY": 160,
        "connect": [
          206,
          160
        ]
      },
      "Keifuku Kitano (FB)": {
        "label": "Kitano",
        "bx": 242,
        "by": 56,
        "labelPos": "top",
        "winX": [
          328
        ],
        "winY": 56,
        "connect": [
          328,
          66
        ]
      },
      "Eizan Kurama (EK)": {
        "label": "Kurama",
        "bx": 504,
        "by": 56,
        "labelPos": "top",
        "winX": [
          440,
          463
        ],
        "winY": 56,
        "connect": [
          440,
          66
        ]
      },
      "Eizan Main (EL)": {
        "label": "Eizan",
        "bx": 632,
        "by": 56,
        "labelPos": "top",
        "winX": [
          720
        ],
        "winY": 56,
        "connect": [
          720,
          66
        ]
      },
      "Karasuma (K)": {
        "label": "Karasuma",
        "bx": 422,
        "by": 210,
        "labelPos": "top",
        "winX": [
          452,
          475,
          498
        ],
        "winY": 160,
        "connect": [
          508,
          160
        ]
      },
      "Keifuku Arashiyama (FA)": {
        "label": "Arashiyama",
        "bx": 44,
        "by": 368,
        "labelPos": "top",
        "winX": [
          137,
          160
        ],
        "winY": 368,
        "connect": [
          160,
          358
        ]
      },
      "Tozai (T)": {
        "label": "Tozai",
        "bx": 196,
        "by": 424,
        "labelPos": "top",
        "winX": [
          282,
          305,
          328
        ],
        "winY": 420,
        "connect": [
          328,
          410
        ]
      },
      "Hankyu Arashiyama (HA)": {
        "label": "Hankyu A.",
        "bx": 64,
        "by": 472,
        "labelPos": "top",
        "winX": [
          160
        ],
        "winY": 472,
        "connect": [
          170,
          472
        ]
      },
      "JR Kyoto (A)": {
        "label": "JR Kyoto",
        "bx": 100,
        "by": 628,
        "labelPos": "top",
        "winX": [
          193,
          216
        ],
        "winY": 628,
        "connect": [
          226,
          628
        ]
      },
      "Hankyu Kyoto (HK)": {
        "label": "Hankyu",
        "bx": 156,
        "by": 680,
        "labelPos": "top",
        "winX": [
          249,
          272
        ],
        "winY": 680,
        "connect": [
          272,
          670
        ]
      },
      "Keihan Main (KH)": {
        "label": "Keihan",
        "bx": 212,
        "by": 732,
        "labelPos": "top",
        "winX": [
          305,
          328
        ],
        "winY": 732,
        "connect": [
          338,
          732
        ]
      },
      "Keihan Uji (KU)": {
        "label": "Keihan Uji",
        "bx": 344,
        "by": 792,
        "labelPos": "top",
        "winX": [
          440
        ],
        "winY": 784,
        "connect": [
          448,
          776
        ]
      },
      "Kintetsu Kyoto (KB)": {
        "label": "Kintetsu",
        "bx": 454,
        "by": 848,
        "labelPos": "top",
        "winX": [
          544,
          567
        ],
        "winY": 842,
        "connect": [
          575,
          834
        ]
      },
      "JR Nara (D)": {
        "label": "JR Nara",
        "bx": 714,
        "by": 848,
        "labelPos": "top",
        "winX": [
          648,
          671
        ],
        "winY": 842,
        "connect": [
          640,
          834
        ]
      }
    },
    "colors": {
      "Sagano (E)": "#8b5cf6",
      "Sagano Torokko (ST)": "#ec4899",
      "Keifuku Kitano (FB)": "#84cc16",
      "Eizan Kurama (EK)": "#6366f1",
      "Eizan Main (EL)": "#a3a375",
      "Karasuma (K)": "#0ea5e9",
      "Keifuku Arashiyama (FA)": "#16a34a",
      "Tozai (T)": "#dc2626",
      "Hankyu Arashiyama (HA)": "#eab308",
      "JR Kyoto (A)": "#5b7fa6",
      "Hankyu Kyoto (HK)": "#a21caf",
      "Keihan Main (KH)": "#14b8a6",
      "Keihan Uji (KU)": "#94a3b8",
      "Kintetsu Kyoto (KB)": "#b45309",
      "JR Nara (D)": "#f97316"
    }
  },
  "sapporo": {
    "title": "SAPPORO",
    "watermark": {
      "x": 645,
      "y": 54
    },
    "width": 960,
    "height": 650,
    "originX": 110,
    "originY": 90,
    "gridX": 56,
    "gridY": 52,
    "stations": {
      "S1": [
        0,
        2
      ],
      "S2": [
        1,
        2
      ],
      "S3": [
        2,
        2
      ],
      "S4": [
        2,
        3
      ],
      "S5": [
        2,
        4
      ],
      "S6": [
        3,
        4
      ],
      "S7": [
        4,
        4
      ],
      "S_GS": [
        5,
        4
      ],
      "S_SAPPORO": [
        6,
        4
      ],
      "G1": [
        4,
        0
      ],
      "G2": [
        4,
        1
      ],
      "G3": [
        5,
        1
      ],
      "G4": [
        5,
        2
      ],
      "G5": [
        4,
        2
      ],
      "G6": [
        4,
        3
      ],
      "G7": [
        5,
        3
      ],
      "N1": [
        6,
        1
      ],
      "N2": [
        6,
        2
      ],
      "N3": [
        6,
        3
      ],
      "S_ODORI": [
        6,
        5
      ],
      "S_NSC1": [
        6,
        6
      ],
      "S_NSC2": [
        6,
        7
      ],
      "S_NSC3": [
        6,
        8
      ],
      "N9": [
        6,
        9
      ],
      "N10": [
        5,
        9
      ],
      "H1": [
        7,
        1
      ],
      "H2": [
        7,
        2
      ],
      "H3": [
        7,
        3
      ],
      "H6": [
        7,
        6
      ],
      "H7": [
        7,
        7
      ],
      "H8": [
        7,
        8
      ],
      "H9": [
        7,
        9
      ],
      "S_AM": [
        13,
        2
      ],
      "M2": [
        13,
        4
      ],
      "M3": [
        13,
        6
      ],
      "M4": [
        13,
        7
      ],
      "M5": [
        13,
        8
      ],
      "M6": [
        13,
        9
      ],
      "M7": [
        13,
        10
      ],
      "S_CM2": [
        12,
        10
      ],
      "S_CM1": [
        11,
        10
      ],
      "A2": [
        12,
        2
      ],
      "A3": [
        11,
        2
      ],
      "A4": [
        10,
        2
      ],
      "A5": [
        9,
        3
      ],
      "S_AC2": [
        8,
        4
      ],
      "S_AC1": [
        7,
        4
      ],
      "T1": [
        0,
        5
      ],
      "T2": [
        1,
        5
      ],
      "T3": [
        2,
        5
      ],
      "T4": [
        3,
        5
      ],
      "S_TSC1": [
        4,
        5
      ],
      "S_TSC2": [
        5,
        5
      ],
      "T8": [
        7,
        5
      ],
      "T9": [
        8,
        5
      ],
      "T10": [
        8,
        6
      ],
      "T11": [
        9,
        6
      ],
      "T12": [
        9,
        5
      ],
      "S_TC": [
        10,
        5
      ],
      "SC1": [
        2,
        8
      ],
      "SC2": [
        2,
        7
      ],
      "SC3": [
        2,
        6
      ],
      "SC4": [
        3,
        6
      ],
      "SC5": [
        4,
        6
      ],
      "SC12": [
        5,
        8
      ],
      "SC13": [
        4,
        8
      ],
      "SC14": [
        3,
        8
      ],
      "AP1": [
        11,
        9
      ],
      "S_APC": [
        12,
        9
      ],
      "C4": [
        12,
        8
      ],
      "C5": [
        12,
        7
      ],
      "C6": [
        12,
        6
      ],
      "C7": [
        11,
        6
      ],
      "C8": [
        10,
        6
      ],
      "C10": [
        10,
        4
      ]
    },
    "headers": {
      "Line S (S)": {
        "label": "Line S",
        "bx": 110,
        "by": 116,
        "labelPos": "top",
        "winX": [
          110,
          133
        ],
        "winY": 148,
        "connect": [
          110,
          158
        ]
      },
      "Gakuen-Toshi (G)": {
        "label": "Gakuen-Toshi",
        "bx": 248,
        "by": 56,
        "labelPos": "top",
        "winX": [
          268,
          291
        ],
        "winY": 90,
        "connect": [
          301,
          90
        ]
      },
      "Namboku (N)": {
        "label": "Namboku",
        "bx": 446,
        "by": 56,
        "labelPos": "top",
        "winX": [
          446,
          469
        ],
        "winY": 90,
        "connect": [
          446,
          100
        ]
      },
      "Toho (H)": {
        "label": "Toho",
        "bx": 546,
        "by": 108,
        "labelPos": "top",
        "winX": [
          546,
          569
        ],
        "winY": 142,
        "connect": [
          536,
          142
        ]
      },
      "Muroran (M)": {
        "label": "Muroran",
        "bx": 790,
        "by": 108,
        "labelPos": "top",
        "winX": [
          815,
          838
        ],
        "winY": 142,
        "connect": [
          838,
          152
        ]
      },
      "Line A (A)": {
        "label": "Line A",
        "bx": 882,
        "by": 158,
        "labelPos": "top",
        "winX": [
          882,
          905
        ],
        "winY": 194,
        "connect": [
          872,
          194
        ]
      },
      "Tozai (T)": {
        "label": "Tozai",
        "bx": 110,
        "by": 272,
        "labelPos": "top",
        "winX": [
          110,
          133,
          156
        ],
        "winY": 304,
        "connect": [
          110,
          314
        ]
      },
      "Streetcar (SC)": {
        "label": "Streetcar",
        "bx": 132,
        "by": 472,
        "labelPos": "top",
        "winX": [
          132,
          155,
          178
        ],
        "winY": 506,
        "connect": [
          188,
          506
        ]
      },
      "Airport (AP)": {
        "label": "Airport",
        "bx": 656,
        "by": 524,
        "labelPos": "top",
        "winX": [
          680
        ],
        "winY": 558,
        "connect": [
          690,
          558
        ]
      },
      "Chitose (C)": {
        "label": "Chitose",
        "bx": 592,
        "by": 574,
        "labelPos": "top",
        "winX": [
          634,
          657,
          680
        ],
        "winY": 610,
        "connect": [
          690,
          610
        ]
      }
    },
    "extraEdges": [
      {
        "route": "Streetcar (SC)",
        "from": "SC14",
        "to": "SC1"
      }
    ],
    "colors": {
      "Line S (S)": "#ea580c",
      "Gakuen-Toshi (G)": "#78716c",
      "Namboku (N)": "#16a34a",
      "Toho (H)": "#4f46e5",
      "Muroran (M)": "#0ea5e9",
      "Line A (A)": "#94a3b8",
      "Tozai (T)": "#ca8a04",
      "Streetcar (SC)": "#84cc16",
      "Airport (AP)": "#a855f7",
      "Chitose (C)": "#e11d48"
    },
    "annotations": [
      {
        "x": 244,
        "y": 492,
        "text": "↑→",
        "color": "#84cc16",
        "size": 12,
        "title": "Bidirectional Loop: expand clockwise or counterclockwise each card"
      }
    ]
  },
  "hakata": {
    "title": "HAKATA",
    "watermark": {
      "x": 24,
      "y": 66
    },
    "width": 970,
    "height": 668,
    "originX": 72,
    "originY": 46,
    "gridX": 58,
    "gridY": 52,
    "stations": {
      "S_KJK": [
        1,
        5
      ],
      "K2": [
        1,
        6
      ],
      "K3": [
        2,
        6
      ],
      "K4": [
        2,
        5
      ],
      "K5": [
        3,
        5
      ],
      "K6": [
        3,
        6
      ],
      "S_KTN": [
        4,
        6
      ],
      "S_KH": [
        5,
        6
      ],
      "K9": [
        6,
        6
      ],
      "S_KJAM": [
        7,
        6
      ],
      "K11": [
        8,
        6
      ],
      "K12": [
        9,
        6
      ],
      "S_HNK": [
        6,
        3
      ],
      "H2": [
        6,
        4
      ],
      "H3": [
        6,
        5
      ],
      "H4": [
        5,
        5
      ],
      "NK1": [
        9,
        0
      ],
      "NK2": [
        8,
        0
      ],
      "S_NKJD": [
        7,
        0
      ],
      "NK4": [
        7,
        1
      ],
      "NK5": [
        6,
        1
      ],
      "NK6": [
        6,
        2
      ],
      "NK7": [
        7,
        2
      ],
      "S_NKJA": [
        7,
        3
      ],
      "JA1": [
        10,
        1
      ],
      "JA2": [
        9,
        1
      ],
      "S_JAJD": [
        8,
        2
      ],
      "JA5": [
        7,
        4
      ],
      "S_JAJC": [
        7,
        5
      ],
      "JA8": [
        7,
        7
      ],
      "JA9": [
        8,
        7
      ],
      "JA10": [
        8,
        9
      ],
      "JA11": [
        9,
        9
      ],
      "JA12": [
        10,
        9
      ],
      "JA13": [
        10,
        10
      ],
      "JA14": [
        10,
        11
      ],
      "JC1": [
        12,
        5
      ],
      "JC2": [
        11,
        5
      ],
      "S_JCJD": [
        10,
        5
      ],
      "JC4": [
        9,
        5
      ],
      "JC5": [
        8,
        5
      ],
      "JD1": [
        12,
        6
      ],
      "JD2": [
        11,
        6
      ],
      "JD3": [
        10,
        6
      ],
      "JD5": [
        10,
        4
      ],
      "JD6": [
        9,
        4
      ],
      "JD7": [
        9,
        3
      ],
      "JD10": [
        6,
        0
      ],
      "JD11": [
        5,
        0
      ],
      "JD12": [
        4,
        0
      ],
      "D1": [
        13,
        10
      ],
      "D2": [
        12,
        10
      ],
      "S_TD": [
        11,
        10
      ],
      "T1": [
        11,
        11
      ],
      "T3": [
        11,
        9
      ],
      "T4": [
        11,
        8
      ],
      "T5": [
        10,
        8
      ],
      "T6": [
        9,
        8
      ],
      "T7": [
        7,
        8
      ],
      "S_TM": [
        6,
        8
      ],
      "T9": [
        5,
        8
      ],
      "T10": [
        4,
        8
      ],
      "S_NT": [
        4,
        7
      ],
      "M2": [
        6,
        7
      ],
      "N1": [
        6,
        10
      ],
      "N2": [
        5,
        10
      ],
      "N3": [
        4,
        10
      ],
      "N4": [
        3,
        10
      ],
      "N5": [
        2,
        10
      ],
      "N6": [
        2,
        9
      ],
      "N7": [
        2,
        8
      ],
      "N8": [
        2,
        7
      ],
      "N9": [
        3,
        7
      ],
      "N11": [
        5,
        7
      ],
      "JK1": [
        0,
        9
      ],
      "JK2": [
        0,
        8
      ],
      "JK3": [
        0,
        7
      ],
      "JK4": [
        0,
        6
      ],
      "JK5": [
        0,
        5
      ]
    },
    "headers": {
      "Kuko (K)": {
        "label": "Kuko",
        "bx": 56,
        "by": 254,
        "labelPos": "top",
        "winX": [
          130,
          153,
          176
        ],
        "winY": 254,
        "connect": [
          130,
          264
        ]
      },
      "Hakozaki (H)": {
        "label": "Hakozaki",
        "bx": 286,
        "by": 202,
        "labelPos": "top",
        "winX": [
          362
        ],
        "winY": 202,
        "connect": [
          372,
          202
        ]
      },
      "Kaizuka (NK)": {
        "label": "Kaizuka",
        "bx": 706,
        "by": 46,
        "labelPos": "top",
        "winX": [
          648,
          671
        ],
        "winY": 46,
        "connect": [
          638,
          46
        ]
      },
      "Kagoshima (JA)": {
        "label": "Kagoshima",
        "bx": 706,
        "by": 148,
        "labelPos": "top",
        "winX": [
          706,
          729,
          752
        ],
        "winY": 98,
        "connect": [
          696,
          98
        ]
      },
      "Fukuhoku Yutaka (JC)": {
        "label": "Fukuhoku",
        "bx": 745,
        "by": 206,
        "labelPos": "top",
        "winX": [
          745,
          768
        ],
        "winY": 254,
        "connect": [
          768,
          264
        ]
      },
      "Kashii (JD)": {
        "label": "Kashii",
        "bx": 776,
        "by": 460,
        "labelPos": "top",
        "winX": [
          722,
          745,
          768
        ],
        "winY": 410,
        "connect": [
          768,
          400
        ]
      },
      "Dazaifu (D)": {
        "label": "Dazaifu",
        "bx": 862,
        "by": 514,
        "labelPos": "top",
        "winX": [
          826
        ],
        "winY": 514,
        "connect": [
          826,
          524
        ]
      },
      "Tenjin Omuta (T)": {
        "label": "Tenjin Omuta",
        "bx": 842,
        "by": 618,
        "labelPos": "top",
        "winX": [
          760,
          783,
          806
        ],
        "winY": 618,
        "connect": [
          750,
          618
        ]
      },
      "Hakata-Minami (M)": {
        "label": "Hakata-Minami",
        "bx": 332,
        "by": 514,
        "labelPos": "top",
        "winX": [
          420
        ],
        "winY": 514,
        "connect": [
          420,
          504
        ]
      },
      "Nanakuma (N)": {
        "label": "Nanakuma",
        "bx": 296,
        "by": 618,
        "labelPos": "top",
        "winX": [
          374,
          397,
          420
        ],
        "winY": 618,
        "connect": [
          420,
          608
        ]
      },
      "Chikuhi (JK)": {
        "label": "Chikuhi",
        "bx": 64,
        "by": 618,
        "labelPos": "top",
        "winX": [
          72
        ],
        "winY": 566,
        "connect": [
          72,
          556
        ]
      }
    },
    "colors": {
      "Kuko (K)": "#ea580c",
      "Hakozaki (H)": "#0ea5e9",
      "Kaizuka (NK)": "#0f766e",
      "Kagoshima (JA)": "#dc2626",
      "Fukuhoku Yutaka (JC)": "#ca8a04",
      "Kashii (JD)": "#4f46e5",
      "Dazaifu (D)": "#db2777",
      "Tenjin Omuta (T)": "#64748b",
      "Hakata-Minami (M)": "#92400e",
      "Nanakuma (N)": "#16a34a",
      "Chikuhi (JK)": "#9333ea"
    }
  },
  "nagoya": {
    "title": "NAGOYA",
    "watermark": {
      "x": 42,
      "y": 56
    },
    "width": 964,
    "height": 632,
    "originX": 110,
    "originY": 48,
    "gridX": 56,
    "gridY": 50,
    "stations": {
      "T1": [
        5,
        2
      ],
      "T2": [
        6,
        2
      ],
      "T3": [
        6,
        3
      ],
      "S_ST": [
        6,
        4
      ],
      "S_HT": [
        6,
        5
      ],
      "T6": [
        6,
        7
      ],
      "S_MT": [
        7,
        7
      ],
      "T8": [
        8,
        7
      ],
      "S_ST2": [
        9,
        7
      ],
      "T10": [
        10,
        7
      ],
      "S_MT2": [
        11,
        7
      ],
      "T12": [
        12,
        7
      ],
      "T13": [
        12,
        8
      ],
      "T14": [
        12,
        9
      ],
      "S_ANHS": [
        4,
        4
      ],
      "AN2": [
        4,
        5
      ],
      "AN3": [
        4,
        6
      ],
      "AN4": [
        3,
        7
      ],
      "AN5": [
        2,
        8
      ],
      "AN6": [
        2,
        9
      ],
      "AN7": [
        2,
        10
      ],
      "AN8": [
        2,
        11
      ],
      "H1": [
        1,
        4
      ],
      "H2": [
        1,
        3
      ],
      "H3": [
        2,
        3
      ],
      "H4": [
        3,
        3
      ],
      "S_HM": [
        7,
        5
      ],
      "H8": [
        8,
        5
      ],
      "S_HS": [
        9,
        5
      ],
      "H10": [
        10,
        5
      ],
      "S_HM2": [
        11,
        4
      ],
      "H12": [
        12,
        4
      ],
      "H13": [
        12,
        3
      ],
      "H14": [
        12,
        2
      ],
      "S_HL": [
        13,
        2
      ],
      "S1": [
        3,
        4
      ],
      "S3": [
        5,
        4
      ],
      "S_SM": [
        7,
        4
      ],
      "S6": [
        8,
        4
      ],
      "S8": [
        9,
        6
      ],
      "S10": [
        9,
        8
      ],
      "S11": [
        9,
        9
      ],
      "S_SM2": [
        9,
        10
      ],
      "S13": [
        9,
        11
      ],
      "S14": [
        10,
        11
      ],
      "S15": [
        11,
        11
      ],
      "S16": [
        12,
        11
      ],
      "M1": [
        7,
        8
      ],
      "M3": [
        7,
        6
      ],
      "M6": [
        7,
        3
      ],
      "M7": [
        7,
        2
      ],
      "S_KM": [
        8,
        2
      ],
      "S_MY1": [
        9,
        2
      ],
      "S_MY2": [
        10,
        2
      ],
      "S_MY3": [
        11,
        2
      ],
      "M12": [
        11,
        3
      ],
      "M14": [
        11,
        5
      ],
      "M15": [
        11,
        6
      ],
      "M17": [
        11,
        8
      ],
      "M18": [
        10,
        9
      ],
      "M20": [
        8,
        10
      ],
      "M21": [
        7,
        10
      ],
      "S_EM": [
        7,
        9
      ],
      "E2": [
        6,
        10
      ],
      "E3": [
        5,
        10
      ],
      "E4": [
        4,
        10
      ],
      "E5": [
        4,
        11
      ],
      "E6": [
        5,
        11
      ],
      "E7": [
        6,
        11
      ],
      "K1": [
        8,
        1
      ],
      "Y4": [
        11,
        1
      ],
      "Y5": [
        11,
        0
      ],
      "Y6": [
        12,
        0
      ],
      "Y7": [
        13,
        0
      ],
      "L2": [
        13,
        3
      ],
      "L3": [
        13,
        4
      ],
      "L4": [
        13,
        5
      ],
      "L5": [
        13,
        6
      ],
      "L6": [
        13,
        7
      ]
    },
    "headers": {
      "Tsurumai (T)": {
        "label": "Tsurumai",
        "bx": 264,
        "by": 98,
        "labelPos": "top",
        "winX": [
          344,
          367,
          390
        ],
        "winY": 98,
        "connect": [
          390,
          108
        ]
      },
      "Aonami (AN)": {
        "label": "Aonami",
        "bx": 232,
        "by": 148,
        "labelPos": "top",
        "winX": [
          311,
          334
        ],
        "winY": 148,
        "connect": [
          334,
          158
        ]
      },
      "Higashiyama (H)": {
        "label": "Higashiyama",
        "bx": 82,
        "by": 298,
        "labelPos": "top",
        "winX": [
          166,
          189,
          212
        ],
        "winY": 298,
        "connect": [
          166,
          288
        ]
      },
      "Sakura-dori (S)": {
        "label": "Sakura-dori",
        "bx": 122,
        "by": 348,
        "labelPos": "top",
        "winX": [
          209,
          232,
          255,
          278
        ],
        "winY": 348,
        "connect": [
          278,
          338
        ]
      },
      "Meijo (M)": {
        "label": "Meijo",
        "bx": 310,
        "by": 448,
        "labelPos": "top",
        "winX": [
          392,
          415,
          438,
          461
        ],
        "winY": 448,
        "connect": [
          471,
          448
        ]
      },
      "Meiko (E)": {
        "label": "Meiko",
        "bx": 356,
        "by": 498,
        "labelPos": "top",
        "winX": [
          438,
          461
        ],
        "winY": 498,
        "connect": [
          471,
          498
        ]
      },
      "Kamiiida (K)": {
        "label": "Kamiiida",
        "bx": 478,
        "by": 48,
        "labelPos": "top",
        "winX": [
          558
        ],
        "winY": 48,
        "connect": [
          558,
          58
        ]
      },
      "Yutorito (Y)": {
        "label": "Yutorito",
        "bx": 614,
        "by": 48,
        "labelPos": "top",
        "winX": [
          614,
          637
        ],
        "winY": 98,
        "connect": [
          614,
          108
        ]
      },
      "Linimo (L)": {
        "label": "Linimo",
        "bx": 880,
        "by": 98,
        "labelPos": "top",
        "winX": [
          880,
          903
        ],
        "winY": 148,
        "connect": [
          870,
          148
        ]
      }
    },
    "extraEdges": [
      {
        "route": "Meijo (M)",
        "from": "S_EM",
        "to": "M1"
      }
    ],
    "colors": {
      "Tsurumai (T)": "#0d9488",
      "Aonami (AN)": "#2563eb",
      "Higashiyama (H)": "#f97316",
      "Sakura-dori (S)": "#dc2626",
      "Meijo (M)": "#a855f7",
      "Meiko (E)": "#6366f1",
      "Kamiiida (K)": "#ec4899",
      "Yutorito (Y)": "#94a3b8",
      "Linimo (L)": "#16a34a"
    },
    "annotations": [
      {
        "x": 526,
        "y": 452,
        "text": "↕",
        "color": "#c084fc",
        "size": 15,
        "title": "Bidirectional Loop: expand clockwise or counterclockwise each card"
      }
    ]
  },
  "sendai": {
    "title": "SENDAI",
    "watermark": {
      "x": 36,
      "y": 54
    },
    "width": 700,
    "height": 920,
    "originX": 56,
    "originY": 104,
    "gridX": 54,
    "gridY": 50,
    "stations": {
      "N1": [
        4,
        0
      ],
      "N2": [
        5,
        0
      ],
      "N3": [
        6,
        0
      ],
      "N4": [
        6,
        1
      ],
      "N5": [
        6,
        2
      ],
      "S_NSZ": [
        6,
        3
      ],
      "N7": [
        6,
        4
      ],
      "N8": [
        6,
        5
      ],
      "N9": [
        6,
        6
      ],
      "S_NTSS": [
        6,
        7
      ],
      "N11": [
        6,
        8
      ],
      "N12": [
        5,
        8
      ],
      "N13": [
        5,
        9
      ],
      "N14": [
        6,
        9
      ],
      "S_NTHJBAA": [
        7,
        10
      ],
      "N16": [
        6,
        11
      ],
      "N17": [
        6,
        12
      ],
      "SZ1": [
        0,
        3
      ],
      "SZ2": [
        1,
        3
      ],
      "SZ3": [
        2,
        3
      ],
      "SZ4": [
        3,
        3
      ],
      "SZ5": [
        4,
        3
      ],
      "SZ6": [
        5,
        3
      ],
      "SZ8": [
        7,
        3
      ],
      "S_SEND": [
        7,
        7
      ],
      "T1": [
        2,
        9
      ],
      "T2": [
        2,
        8
      ],
      "T3": [
        2,
        7
      ],
      "T4": [
        3,
        7
      ],
      "T5": [
        4,
        7
      ],
      "T6": [
        5,
        7
      ],
      "T8": [
        8,
        8
      ],
      "T9": [
        9,
        8
      ],
      "T10": [
        10,
        8
      ],
      "T11": [
        11,
        8
      ],
      "T12": [
        11,
        9
      ],
      "T13": [
        11,
        10
      ],
      "S_SSST1": [
        10,
        1
      ],
      "S_SSST2": [
        10,
        2
      ],
      "SS3": [
        11,
        2
      ],
      "SS4": [
        11,
        3
      ],
      "SS5": [
        10,
        3
      ],
      "SS6": [
        10,
        4
      ],
      "SS7": [
        11,
        4
      ],
      "SS8": [
        11,
        5
      ],
      "SS9": [
        10,
        5
      ],
      "SS10": [
        10,
        6
      ],
      "SS11": [
        11,
        6
      ],
      "SS12": [
        11,
        7
      ],
      "SS13": [
        10,
        7
      ],
      "SS14": [
        9,
        7
      ],
      "SS15": [
        8,
        7
      ],
      "S_THST3": [
        9,
        3
      ],
      "S_THST4": [
        9,
        4
      ],
      "S_THST5": [
        9,
        5
      ],
      "S_THST_FORK": [
        9,
        6
      ],
      "S_THST_WEST": [
        8,
        6
      ],
      "TH1": [
        5,
        15
      ],
      "TH2": [
        6,
        15
      ],
      "S_THJB_BOT": [
        7,
        15
      ],
      "S_THJB_MID": [
        7,
        14
      ],
      "S_THJBAA3": [
        7,
        13
      ],
      "S_THJBAA2": [
        7,
        12
      ],
      "S_THJBAA1": [
        7,
        11
      ],
      "TH_A4": [
        9,
        2
      ],
      "TH_A5": [
        9,
        1
      ],
      "TH_B1": [
        8,
        5
      ],
      "TH_B2": [
        8,
        4
      ],
      "AA1": [
        10,
        13
      ],
      "AA2": [
        9,
        13
      ],
      "AA3": [
        8,
        13
      ],
      "JB1": [
        9,
        15
      ],
      "JB2": [
        8,
        15
      ]
    },
    "headers": {
      "Namboku (N)": {
        "label": "Namboku",
        "bx": 180,
        "by": 152,
        "labelPos": "top",
        "winX": [
          167,
          190,
          213,
          236
        ],
        "winY": 104,
        "connect": [
          246,
          104
        ]
      },
      "Senzan (SZ)": {
        "label": "Senzan",
        "bx": 112,
        "by": 204,
        "labelPos": "top",
        "winX": [
          56,
          79
        ],
        "winY": 204,
        "connect": [
          56,
          214
        ]
      },
      "Tozai (T)": {
        "label": "Tozai",
        "bx": 82,
        "by": 604,
        "labelPos": "top",
        "winX": [
          164,
          187,
          210,
          233
        ],
        "winY": 604,
        "connect": [
          164,
          594
        ]
      },
      "Senseki (SS)": {
        "label": "Senseki",
        "bx": 504,
        "by": 42,
        "labelPos": "top",
        "winX": [
          586,
          609,
          632,
          655
        ],
        "winY": 42,
        "connect": [
          655,
          52
        ]
      },
      "Senseki-Tohoku (ST)": {
        "label": "Senseki-Tohoku",
        "bx": 516,
        "by": 96,
        "labelPos": "top",
        "winX": [
          596
        ],
        "winY": 96,
        "connect": [
          596,
          106
        ]
      },
      "Tohoku (TH)": {
        "label": "Tohoku",
        "bx": 158,
        "by": 854,
        "labelPos": "top",
        "winX": [
          242,
          265,
          288
        ],
        "winY": 854,
        "connect": [
          298,
          854
        ]
      },
      "Airport Access (AA)": {
        "label": "Airport Access",
        "bx": 562,
        "by": 702,
        "labelPos": "top",
        "winX": [
          648
        ],
        "winY": 702,
        "connect": [
          640,
          711
        ]
      },
      "Joban (JB)": {
        "label": "Joban",
        "bx": 604,
        "by": 866,
        "labelPos": "top",
        "winX": [
          618,
          641
        ],
        "winY": 814,
        "connect": [
          610,
          823
        ]
      }
    },
    "extraEdges": [
      {
        "route": "Tohoku (TH)",
        "from": "S_THST_FORK",
        "to": "TH_B1"
      }
    ],
    "skipEdges": [
      {
        "route": "Tohoku (TH)",
        "from": "TH_A5",
        "to": "TH_B1"
      }
    ],
    "colors": {
      "Namboku (N)": "#16a34a",
      "Senzan (SZ)": "#84cc16",
      "Tozai (T)": "#4f46e5",
      "Senseki (SS)": "#0ea5e9",
      "Senseki-Tohoku (ST)": "#db2777",
      "Tohoku (TH)": "#f97316",
      "Airport Access (AA)": "#2563eb",
      "Joban (JB)": "#14b8a6"
    },
    "annotations": [
      {
        "x": 542,
        "y": 132,
        "text": "a (5/3)",
        "color": "#fb923c",
        "size": 10,
        "anchor": "middle",
        "title": "Branch a: Gold +5 / Silver +3"
      },
      {
        "x": 488,
        "y": 282,
        "text": "b (3/2)",
        "color": "#fb923c",
        "size": 10,
        "anchor": "middle",
        "title": "Branch b: Gold +3 / Silver +2"
      },
      {
        "x": 518,
        "y": 382,
        "text": "↖↑",
        "color": "#fb923c",
        "size": 12,
        "anchor": "middle",
        "title": "Exclusive Fork: choose branch a or branch b (not both)"
      }
    ]
  }
};

  return {
    MAP_PRESETS,
    BOARD_LAYOUTS
  };

}));
