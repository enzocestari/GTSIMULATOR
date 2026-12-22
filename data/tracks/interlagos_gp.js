// data/tracks/interlagos_gp.js — Circuito San Pablo GP (Estilo Interlagos • ONK — 4.798 m, 15 curvas, antihorario)
// - Incluye la S de Senna en bajada, Curva do Sol, Reta Oposta, Descida do Lago, Ferradura, Pinheirinho, Bico de Pato, Junção y Subida dos Boxes
// - 100% marcas propias ONOKI Games / ONK
(function (GT) {
    "use strict";

    GT.TrackSpecs = GT.TrackSpecs || {};

    GT.TrackSpecs.interlagos_gp = {
        id: "interlagos_gp",
        name: "Circuito San Pablo GP",
        shortName: "SAN PABLO GP",
        country: "Estilo Interlagos · Sudamérica",
        tag: "ESTILO INTERLAGOS",
        style: "Antihorario · S de Senna y Subida a Meta",
        difficulty: "EXIGENTE",
        elevationM: 15,
        topSpeedKmh: 318,
        pitLabel: "Boxes Activos",
        accentColor: "#22c55e",
        description: "Trazado antihorario clásico con bajada frenética en la S de Senna, larga Reta Oposta, sector interior técnico (Ferradura, Pinheirinho, Junção) y subida a fondo a meta.",
        svgPath: "M 160.6,124.4 L 168.8,124.4 L 176.9,124.4 L 185,124.5 L 193,124.5 L 200.9,124.5 L 208.5,124.4 L 216.2,124.5 L 224,124.8 L 231.7,125 L 239,125 L 245.4,124.5 L 250.8,123.3 L 255.1,121 L 258.9,117.9 L 261.8,114.3 L 263.8,110.6 L 264.9,107.2 L 264.8,104.7 L 263,103.2 L 259.2,102.4 L 254.5,102 L 249.7,101.6 L 245.6,100.7 L 243.2,99.1 L 242.9,96.7 L 243.9,93.8 L 245.7,90.6 L 247.7,87 L 249.3,82.9 L 249.8,78.4 L 249.6,73.1 L 249.1,67 L 248.2,60.4 L 246.8,53.9 L 244.5,47.9 L 241.4,42.7 L 237.4,38.4 L 232.8,34.6 L 227.5,31.3 L 221.2,28.5 L 214,26 L 205.7,23.9 L 195.9,22.4 L 184.5,21.5 L 172.2,20.9 L 159.4,20.7 L 146.6,20.5 L 134.3,20.2 L 121.9,19.7 L 109,19.1 L 96.1,18.7 L 83.7,18.4 L 72.5,18.6 L 63,19.2 L 55.2,20.5 L 48.6,22.2 L 43.2,24.3 L 38.8,26.7 L 35.4,29.4 L 32.9,32.4 L 31.3,35.9 L 30.6,40.2 L 30.9,44.7 L 32.1,49.1 L 34.4,53 L 37.6,55.9 L 42.2,57.7 L 48.3,58.9 L 55.3,59.6 L 62.9,59.8 L 70.6,59.8 L 78,59.6 L 85.3,58.9 L 93.1,57.5 L 100.9,55.9 L 108.6,54.4 L 115.7,53.6 L 122.1,54 L 128,55.6 L 133.6,58.2 L 138.7,61.5 L 143.1,65.2 L 146.4,69 L 148.4,72.8 L 148.9,76.7 L 148,81.2 L 146.1,85.8 L 143.4,90.3 L 140.3,94.2 L 137.1,97.2 L 133.5,99.4 L 129.1,101.1 L 124.3,102.2 L 119.5,102.8 L 114.9,102.7 L 110.8,101.9 L 107.6,99.8 L 104.8,96.5 L 102.3,92.5 L 99.9,88.5 L 97.1,85.1 L 93.9,83.1 L 90,82.3 L 85.6,82.3 L 80.9,82.9 L 76.3,84 L 72.1,85.7 L 68.6,87.8 L 66.1,90.9 L 64.3,95.2 L 63,100.1 L 61.6,104.7 L 59.9,108.3 L 57.3,110.3 L 53.8,110.1 L 49.6,108.1 L 45,105.1 L 40.3,102 L 35.9,99.7 L 32,99.1 L 28.2,100.1 L 24.2,102.3 L 20.5,105.2 L 17.4,108.5 L 15.5,111.9 L 15.1,115 L 16.5,118.1 L 19.5,121.6 L 23.5,125.1 L 28.3,128.4 L 33.5,131.1 L 38.5,132.9 L 43.8,133.6 L 49.5,133.4 L 55.6,132.7 L 61.8,131.7 L 68.1,130.6 L 74.2,129.7 L 80.1,128.8 L 85.9,127.9 L 91.7,126.8 L 97.6,125.8 L 104,125 L 110.8,124.4 L 118.4,124.1 L 126.5,124 L 135,124.1 L 143.7,124.2 L 152.3,124.3 Z",
        svgStart: [160.6, 124.4],
        svgNext: [194.3, 124.5],
        lengthM: 4798,
        corners: 15,
        defaultRoadWidthM: 12.6,
        kerbWidthM: 1.50,
        barrierMarginM: 8.6,
        spawnOffsetStations: -12,
        splineSubdivisions: 36,
        bankingScale: 0.52,
        kerbColors: ["#16a34a", "#facc15"], // Pianos verde/amarillo icónicos estilo Interlagos

        modelAsset: null,

        environment: {
            horizonTheme: "tropical",
            fogColor: [0.56, 0.70, 0.84],
            fogDensity: 0.00017,
            groundColor: "#2f5726"
        },

        // Zonas de pianos 3D [distInicioM, distFinM, lado (-1=izq, +1=der)]
        kerbZones: [
            [555,  665,  -1], [630,  710,   1], // T1 S de Senna (izq)
            [690,  785,   1], [765,  845,  -1], // T2 S de Senna (der)
            [820,  1120, -1],                   // T3 Curva do Sol (larga izq)
            [2165, 2405, -1], [2340, 2465,  1], // T4-T5 Descida do Lago (doble izq)
            [2760, 3055,  1], [3010, 3110, -1], // T6-T7 Ferradura (der)
            [3235, 3345,  1],                   // T8 Laranjinha (der)
            [3365, 3475, -1], [3520, 3625, -1], // T9 Pinheirinho (izq)
            [3650, 3755,  1], [3725, 3810, -1], // T10 Bico de Pato (horquilla der)
            [3805, 4040, -1], [4010, 4125,  1]  // T11 Mergulho & T12 Junção (izq a fondo)
        ],

        brakingPoints: [
            { s: 590,  side:  1 }, // S de Senna (T1)
            { s: 2200, side:  1 }, // Descida do Lago (fin Reta Oposta)
            { s: 3395, side:  1 }, // Pinheirinho
            { s: 3960, side:  1 }  // Junção
        ],

        apexCones: [
            { s: 615,  side: -1 },
            { s: 736,  side:  1 },
            { s: 2219, side: -1 },
            { s: 2990, side:  1 },
            { s: 3413, side: -1 },
            { s: 3699, side:  1 },
            { s: 3979, side: -1 }
        ],

        chevronZones: [
            { distStart: 580,  distEnd: 645,  side:  1, dir: -1 },
            { distStart: 705,  distEnd: 765,  side: -1, dir:  1 },
            { distStart: 2180, distEnd: 2265, side:  1, dir: -1 },
            { distStart: 2955, distEnd: 3035, side: -1, dir:  1 },
            { distStart: 3665, distEnd: 3735, side: -1, dir:  1 },
            { distStart: 3945, distEnd: 4025, side:  1, dir: -1 }
        ],

        bridges: [
            { distM: 345,  title: "SAN PABLO GP",  sub: "S DE SENNA • ONK",    bg: "#14532d", accent: "#facc15" },
            { distM: 1650, title: "RETA OPOSTA",   sub: "PIRTON TIRES • PRO",  bg: "#111827", accent: "#22c55e" },
            { distM: 4380, title: "ONOKI GAMES",   sub: "SUBIDA DOS BOXES",    bg: "#0b1324", accent: "#facc15" }
        ],

        grandstands: [
            { distM: -80,  side: -1, widthM: 48, depthM: 12, label: "ARQUIBANCADA PRINCIPAL • ONK" },
            { distM: 30,   side: -1, widthM: 52, depthM: 12, label: "SAN PABLO GP • RECTA META" },
            { distM: 610,  side:  1, widthM: 40, depthM: 10, label: "SECTOR S DE SENNA • PIRTON" },
            { distM: 2240, side:  1, widthM: 42, depthM: 10, label: "DESCIDA DO LAGO • KRONOS" },
            { distM: 4020, side:  1, widthM: 44, depthM: 11, label: "JUNÇÃO • VELOX OIL" }
        ],

        gravelZones: [
            { distStart: 575,  distEnd: 660,  side:  1, widthM: 7.5 },
            { distStart: 920,  distEnd: 1090, side:  1, widthM: 7.2 },
            { distStart: 2170, distEnd: 2295, side:  1, widthM: 7.8 },
            { distStart: 2945, distEnd: 3055, side: -1, widthM: 7.0 },
            { distStart: 3655, distEnd: 3755, side: -1, widthM: 7.2 },
            { distStart: 3935, distEnd: 4045, side:  1, widthM: 7.6 }
        ],

        fallbackWaypoints: [
            [0,    14.0,    0],
            [0,    15.0,  255],
            [-6,   14.2,  480],
            [-105,  9.0,  555],
            [-135,  5.5,  440],
            [-245,  2.5,  475],
            [-435,  1.0,  430],
            [-535,  1.5,  240],
            [-555,  3.5, -140],
            [-560,  5.0, -520],
            [-490,  3.5, -680],
            [-365,  3.0, -655],
            [-345,  6.5, -440],
            [-375,  9.5, -205],
            [-275,  9.0,  -65],
            [-145,  7.5, -125],
            [-120,  5.0, -265],
            [-220,  3.5, -355],
            [-195,  2.0, -490],
            [-75,   1.0, -550],
            [-135,  0.5, -685],
            [-50,   2.0, -775],
            [45,    6.5, -650],
            [28,   10.5, -460],
            [0,    13.0, -265]
        ]
    };
})(window.GT = window.GT || {});
