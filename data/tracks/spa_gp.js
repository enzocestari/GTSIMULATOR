// data/tracks/spa_gp.js — Circuito Ardenas GP (Estilo Spa-Francorchamps • ONK — 4.559 m, 18 curvas, +34 m)
// - Incluye La Source, bajada y trepada brutal de EAU ROUGE / RAIDILLON (+34 m), Recta Kemmel, Les Combes, Bruxelles, Pouhon, Blanchimont y Bus Stop
// - 100% marcas propias ONOKI Games / ONK
(function (GT) {
    "use strict";

    GT.TrackSpecs = GT.TrackSpecs || {};

    GT.TrackSpecs.spa_gp = {
        id: "spa_gp",
        name: "Circuito Ardenas GP",
        shortName: "ARDENAS GP",
        country: "Estilo Spa · Bosque Ardenas",
        tag: "ESTILO SPA +34M",
        style: "Eau Rouge / Raidillon · Alta velocidad",
        difficulty: "LEYENDA",
        elevationM: 34,
        topSpeedKmh: 330,
        pitLabel: "Boxes Activos",
        accentColor: "#38bdf8",
        description: "El reto definitivo entre bosques: horquilla La Source, la trepada a fondo de Eau Rouge / Raidillon (+34 m), Recta Kemmel, Pouhon, Blanchimont y Chicana Final.",
        svgPath: "M 184.1,49.1 L 190.2,49.1 L 196.7,49 L 203,49 L 209,49 L 214.2,49.1 L 218.8,49.2 L 222.9,49.3 L 226.5,49.5 L 229.4,50 L 231.6,50.9 L 233,52.4 L 233.7,54.5 L 233.7,57 L 233,59.5 L 231.7,61.9 L 229.7,63.8 L 226.7,65.6 L 223,67.2 L 219,68.7 L 215.1,70.2 L 211.7,71.7 L 208.6,73.4 L 205.6,75 L 202.6,76.5 L 199.5,77.6 L 196.2,78.3 L 192.7,78.2 L 189.2,77.7 L 185.6,77.1 L 181.9,76.7 L 178.2,77.1 L 174.8,78.2 L 171.5,79.9 L 168.1,81.8 L 164.1,83.7 L 159.2,85.3 L 153.1,86.6 L 146.1,87.8 L 138.6,89 L 130.9,90 L 123.4,91.1 L 116,92 L 108.1,92.7 L 100.3,93.4 L 93.1,94.3 L 87.1,95.5 L 82.5,97.3 L 79,99.4 L 76.4,101.9 L 74.6,104.4 L 73.5,106.9 L 73.1,109.1 L 74.2,111.1 L 76.1,113.1 L 78.1,115.1 L 79.5,117.2 L 79.6,119.5 L 79,122.2 L 77.8,125 L 76.2,127.7 L 74.2,130.2 L 71.9,132.1 L 68.7,133.9 L 64.9,135.5 L 61.1,136.7 L 57.6,137 L 55.1,136.1 L 53.2,133.7 L 51.9,130.1 L 51,125.8 L 50.5,121.4 L 50.6,117.3 L 51.7,113.5 L 53.8,109.7 L 56.2,105.9 L 58.1,102 L 59,98.3 L 58.1,94.6 L 56.1,91 L 53.4,87.5 L 50.7,84 L 48.6,80.4 L 47.5,76.7 L 46.7,73 L 46.3,69.2 L 46.3,65.5 L 46.7,61.9 L 47.7,58.4 L 49.4,54.9 L 51.5,51.5 L 53.9,48.3 L 56.4,45.3 L 58.8,42.8 L 61.4,40.8 L 64.2,39.2 L 67,37.7 L 69.4,35.9 L 71.2,33.5 L 72.2,30.4 L 72.6,26.9 L 73,23.4 L 73.9,20.3 L 75.9,18 L 79.1,16.5 L 83,15.6 L 87.4,15.1 L 92.2,15 L 96.9,15.3 L 101.9,16.1 L 107.4,17.4 L 112.9,19 L 118.3,20.9 L 123,22.8 L 127.1,24.7 L 130.9,27 L 134.3,29.3 L 137.1,31.6 L 139.2,33.7 L 140.1,35.6 L 139.8,37.4 L 138.8,39.1 L 137.7,40.7 L 137.1,42.1 L 137.6,43.3 L 138.6,44.3 L 140,45.2 L 141.7,45.9 L 143.4,46.6 L 145,47.2 L 146.2,47.8 L 147.4,48.3 L 149,48.6 L 151.4,49 L 155,49.2 L 159.9,49.3 L 165.8,49.3 L 172.2,49.2 L 178.8,49.1 Z",
        svgStart: [184.1, 49.1],
        svgNext: [208.1, 49.0],
        lengthM: 4559,
        corners: 18,
        defaultRoadWidthM: 12.8,
        kerbWidthM: 1.50,
        barrierMarginM: 8.8,
        spawnOffsetStations: -12,
        splineSubdivisions: 36,
        bankingScale: 0.72,
        kerbColors: ["#dc2626", "#facc15"], // Pianos rojo/amarillo icónicos estilo Spa-Ardenas

        modelAsset: null,

        environment: {
            horizonTheme: "alpine",
            fogColor: [0.54, 0.66, 0.80],
            fogDensity: 0.00018,
            groundColor: "#234024" // Bosque profundo de las Ardenas
        },

        // Zonas de pianos 3D [distInicioM, distFinM, lado (-1=izq, +1=der)]
        kerbZones: [
            [365,  545,   1], [485,  585,  -1], // T1 La Source (horquilla derecha)
            [795,  905,   1], [935,  1060, -1], // T2-T4 EAU ROUGE / RAIDILLON (trepada brutal!)
            [1890, 2005, -1], [1995, 2110,  1], // T5-T7 Les Combes (chicana fin Kemmel)
            [2280, 2565,  1], [2505, 2605, -1], // T8 Bruxelles (larga horquilla der)
            [2645, 2750, -1],                   // T9 Speaker's Corner (izq)
            [2815, 3110,  1], [3065, 3180, -1], // T10-T11 Pouhon (doble rapidísima)
            [3295, 3400, -1], [3425, 3530,  1], // T12-T14 Fagnes / Stavelot
            [4035, 4120,  1], [4105, 4215, -1]  // T17-T18 Bus Stop Chicane
        ],

        brakingPoints: [
            { s: 395,  side: -1 }, // T1 La Source
            { s: 1925, side:  1 }, // T5 Les Combes (fin Recta Kemmel)
            { s: 2315, side: -1 }, // T8 Bruxelles
            { s: 4065, side: -1 }  // T17 Bus Stop Chicane
        ],

        apexCones: [
            { s: 410,  side:  1 },
            { s: 838,  side:  1 },
            { s: 982,  side: -1 },
            { s: 1953, side: -1 },
            { s: 2049, side:  1 },
            { s: 2337, side:  1 },
            { s: 4081, side:  1 },
            { s: 4145, side: -1 }
        ],

        chevronZones: [
            { distStart: 385,  distEnd: 465,  side: -1, dir:  1 },
            { distStart: 1915, distEnd: 1995, side:  1, dir: -1 },
            { distStart: 2295, distEnd: 2390, side: -1, dir:  1 },
            { distStart: 2660, distEnd: 2735, side:  1, dir: -1 },
            { distStart: 4050, distEnd: 4110, side: -1, dir:  1 },
            { distStart: 4115, distEnd: 4185, side:  1, dir: -1 }
        ],

        bridges: [
            { distM: 710,  title: "EAU ROUGE",    sub: "RAIDILLON +34M • ONK", bg: "#0b1324", accent: "#ef4444" },
            { distM: 1480, title: "RECTA KEMMEL", sub: "VELOX OIL • 330 KM/H", bg: "#082f49", accent: "#38bdf8" },
            { distM: 3780, title: "BLANCHIMONT",  sub: "PIRTON TIRES • PRO",   bg: "#111827", accent: "#facc15" }
        ],

        grandstands: [
            { distM: -75,  side: -1, widthM: 48, depthM: 12, label: "TRIBUNA ARDENAS • ONOKI" },
            { distM: 30,   side: -1, widthM: 52, depthM: 12, label: "ARDENAS GP • RECTA META" },
            { distM: 415,  side: -1, widthM: 42, depthM: 10, label: "HORQUILLA LA SOURCE • ONK" },
            { distM: 940,  side: -1, widthM: 44, depthM: 11, label: "TRIBUNA RAIDILLON • +34M" },
            { distM: 4110, side: -1, widthM: 44, depthM: 11, label: "CHICANA FINAL • KRONOS" }
        ],

        gravelZones: [
            { distStart: 375,  distEnd: 475,  side: -1, widthM: 8.0 },
            { distStart: 1905, distEnd: 2020, side:  1, widthM: 7.8 },
            { distStart: 2290, distEnd: 2425, side: -1, widthM: 7.8 },
            { distStart: 2845, distEnd: 3020, side: -1, widthM: 7.5 },
            { distStart: 3425, distEnd: 3530, side: -1, widthM: 7.2 },
            { distStart: 4040, distEnd: 4190, side: -1, widthM: 7.5 }
        ],

        fallbackWaypoints: [
            [0,     8.0,    0],
            [0,     7.5,  260],
            [18,    7.0,  405],
            [115,   6.0,  395],
            [185,   1.0,  245],
            [245,   4.0,  110],
            [235,  17.5,  -45],
            [305,  30.0, -210],
            [355,  34.0, -520],
            [395,  34.5, -830],
            [495,  33.0, -935],
            [585,  31.5, -880],
            [695,  29.5, -940],
            [735,  24.0, -1085],
            [575,  21.0, -1125],
            [410,  17.0, -1055],
            [255,  12.0, -1145],
            [95,    9.5, -1155],
            [-45,   8.5, -1065],
            [-125,  7.5, -955],
            [-260,  7.0, -915],
            [-285,  8.5, -735],
            [-220,  9.5, -510],
            [-125,  9.0, -375],
            [-55,   8.5, -395],
            [-18,   8.2, -335],
            [0,     8.0, -255]
        ]
    };
})(window.GT = window.GT || {});
