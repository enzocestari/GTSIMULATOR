// data/tracks/laguna_seca.js — Circuito Laguna Canyon (Estilo Laguna Seca • ONK — 3.505 m, 11 curvas, +32 m)
// - Incluye Horquilla Andretti, subida Rahal hasta +31.5 m, el legendario SACACORCHOS (Corkscrew) en caída ciega, Rainey Curve y horquilla T11
// - 100% marcas propias ONOKI Games / ONK
(function (GT) {
    "use strict";

    GT.TrackSpecs = GT.TrackSpecs || {};

    GT.TrackSpecs.laguna_seca = {
        id: "laguna_seca",
        name: "Circuito Laguna Canyon",
        shortName: "LAGUNA CANYON",
        country: "Estilo Laguna Seca · California",
        tag: "ESTILO LAGUNA SECA",
        style: "Sacacorchos (+32 m) · Técnico en sierra",
        difficulty: "PRO",
        elevationM: 32,
        topSpeedKmh: 282,
        pitLabel: "Boxes Activos",
        accentColor: "#f59e0b",
        description: "Circuito californiano de montaña con 32 m de desnivel real: horquilla Andretti, trepada al límite y el legendario Sacacorchos en caída ciega.",
        svgPath: "M 167.6,132.4 L 174.8,132.5 L 181.8,132.5 L 188.8,132.6 L 195.5,132.6 L 202.1,132.6 L 208.5,132.5 L 214.7,132.4 L 220.8,132.4 L 226.9,132.4 L 232.8,132.4 L 238.4,132.2 L 243.5,131.7 L 248,130.7 L 251.9,129.1 L 255.5,126.9 L 258.7,124.3 L 261.4,121.4 L 263.4,118.5 L 264.6,115.7 L 265,113.1 L 264.3,110.7 L 262.6,108.3 L 260.2,105.9 L 257.1,103.6 L 253.6,101.7 L 250,100.1 L 246.3,99.1 L 242,98.9 L 237.3,99.3 L 232.2,100 L 227.1,100.7 L 222.2,101 L 217.7,100.6 L 213.6,99.4 L 209.8,97.6 L 206.1,95.3 L 202.6,92.7 L 199.4,89.9 L 196.6,86.8 L 194.2,83.7 L 192.6,80.4 L 191.7,76.7 L 191.3,72.8 L 190.9,68.8 L 190.3,64.9 L 189.1,61.2 L 187,57.8 L 184.3,54.4 L 181.1,50.9 L 177.5,47.6 L 173.7,44.5 L 169.6,42 L 165.3,40.1 L 160.9,38.9 L 156.1,38.3 L 150.9,38.2 L 145.6,38.5 L 140.3,39.4 L 135.3,40.7 L 130.8,42.4 L 126.9,45 L 123.5,48.6 L 120.4,52.7 L 117.3,57 L 114.1,60.9 L 110.5,64 L 106.4,65.9 L 101.7,67 L 96.6,67.5 L 91.3,67.5 L 86,66.9 L 80.9,65.8 L 76.2,64.2 L 72,61.9 L 68,58.6 L 64.3,54.6 L 60.7,50.2 L 57.5,45.7 L 54.5,41.5 L 51.8,37.8 L 49.7,34.4 L 48.1,30.9 L 46.9,27.5 L 45.7,24.5 L 44.5,22 L 43,20.1 L 41,19.2 L 38.4,19.2 L 35.5,19.9 L 32.4,21.1 L 29.4,22.8 L 26.5,24.8 L 24,27 L 22,29.2 L 20.2,31.7 L 18.6,34.5 L 17.3,37.6 L 16.2,40.9 L 15.5,44.3 L 15.1,47.9 L 15,51.8 L 15.2,56.1 L 15.8,60.6 L 16.6,65.2 L 17.8,69.6 L 19.3,73.8 L 21.3,77.6 L 23.7,81.1 L 26.4,84.4 L 29.5,87.5 L 33,90.4 L 36.6,93.2 L 40.4,95.8 L 44.5,98.2 L 49.3,100.2 L 54.5,102.1 L 59.7,103.8 L 64.8,105.6 L 69.3,107.4 L 73,109.5 L 75.5,111.8 L 77.1,114.5 L 78.1,117.2 L 79,119.9 L 80.2,122.5 L 82.1,124.7 L 85.1,126.6 L 88.8,128 L 92.9,129.3 L 97.5,130.2 L 102.6,131.1 L 108.1,131.7 L 114.1,132.3 L 120.5,132.7 L 127.8,132.9 L 135.6,132.9 L 143.8,132.8 L 152,132.6 L 160,132.5 Z",
        svgStart: [167.6, 132.4],
        svgNext: [194.4, 132.6],
        lengthM: 3505,
        corners: 11,
        defaultRoadWidthM: 12.0,
        kerbWidthM: 1.45,
        barrierMarginM: 8.2,
        spawnOffsetStations: -12,
        splineSubdivisions: 40,
        bankingScale: 0.65,
        kerbColors: ["#dc2626", "#f8fafc"], // Pianos rojo/blanco clásicos de Laguna

        modelAsset: null,

        environment: {
            horizonTheme: "canyon",
            fogColor: [0.68, 0.72, 0.78],
            fogDensity: 0.00016,
            groundColor: "#78643e" // Pradera californiana dorada/ocre
        },

        // Zonas de pianos 3D [distInicioM, distFinM, lado (-1=izq, +1=der)]
        kerbZones: [
            [525,  745,  -1], [690,  785,   1], // T2 Horquilla Andretti (doble izq)
            [825,  920,   1], [990,  1090,  1], // T3-T4 derechas rápidas
            [1115, 1215, -1], [1480, 1595, -1], // T5 subida izquierda
            [1645, 1765,  1], [1840, 1960,  1], // T6 trepada hacia Rahal Straight
            [2050, 2155,  1],                   // T7 cima ciega
            [2145, 2245, -1], [2235, 2345,  1], // T8a-T8b EL SACACORCHOS (caída izq-der)
            [2360, 2545, -1],                   // T9 Rainey Curve (bajada izquierda)
            [2895, 2995,  1], [2985, 3100, -1]  // T10-T11 Horquilla Final
        ],

        brakingPoints: [
            { s: 555,  side:  1 }, // T2 Horquilla Andretti
            { s: 1510, side:  1 }, // T5 Subida Izquierda
            { s: 2170, side:  1 }, // T8 EL SACACORCHOS (frenada en cima ciega!)
            { s: 3010, side:  1 }  // T11 Horquilla Final
        ],

        apexCones: [
            { s: 581,  side: -1 },
            { s: 1039, side:  1 },
            { s: 1532, side: -1 },
            { s: 1695, side:  1 },
            { s: 2189, side: -1 },
            { s: 2295, side:  1 },
            { s: 3033, side: -1 }
        ],

        chevronZones: [
            { distStart: 545,  distEnd: 625,  side:  1, dir: -1 },
            { distStart: 1005, distEnd: 1075, side: -1, dir:  1 },
            { distStart: 1500, distEnd: 1575, side:  1, dir: -1 },
            { distStart: 2155, distEnd: 2225, side:  1, dir: -1 },
            { distStart: 2250, distEnd: 2325, side: -1, dir:  1 },
            { distStart: 2995, distEnd: 3075, side:  1, dir: -1 }
        ],

        bridges: [
            { distM: 335,  title: "LAGUNA CANYON", sub: "CALIFORNIA GP • ONK", bg: "#451a03", accent: "#f59e0b" },
            { distM: 1790, title: "SACACORCHOS",   sub: "DESNIVEL +32M • PRO", bg: "#111827", accent: "#ef4444" },
            { distM: 2660, title: "PIRTON TIRES",  sub: "CANYON GRIP SPEC",    bg: "#0b1324", accent: "#facc15" }
        ],

        grandstands: [
            { distM: -65,  side: -1, widthM: 44, depthM: 11, label: "TRIBUNA CANYON • LAGUNA" },
            { distM: 35,   side: -1, widthM: 48, depthM: 11, label: "LAGUNA CANYON • META" },
            { distM: 585,  side:  1, widthM: 40, depthM: 10, label: "HORQUILLA ANDRETTI • ONK" },
            { distM: 2210, side:  1, widthM: 38, depthM: 10, label: "MIRADOR SACACORCHOS • +32M" },
            { distM: 3040, side:  1, widthM: 40, depthM: 10, label: "CURVA FINAL T11 • KRONOS" }
        ],

        gravelZones: [
            { distStart: 540,  distEnd: 660,  side:  1, widthM: 8.0 },
            { distStart: 1000, distEnd: 1095, side: -1, widthM: 7.2 },
            { distStart: 1495, distEnd: 1595, side:  1, widthM: 7.5 },
            { distStart: 2150, distEnd: 2240, side:  1, widthM: 7.5 },
            { distStart: 2375, distEnd: 2515, side:  1, widthM: 7.5 },
            { distStart: 2985, distEnd: 3095, side:  1, widthM: 7.8 }
        ],

        fallbackWaypoints: [
            [0,     2.0,    0],
            [0,     2.4,  245],
            [-12,   1.5,  445],
            [-105,  0.0,  530],
            [-180,  0.5,  435],
            [-175,  1.5,  265],
            [-265,  2.5,  145],
            [-400,  4.0,  110],
            [-505,  6.5,  -20],
            [-490, 11.5, -200],
            [-365, 18.0, -325],
            [-375, 25.5, -505],
            [-515, 31.5, -630],
            [-615, 29.0, -685],
            [-570, 20.0, -785],
            [-460, 12.5, -830],
            [-305,  7.5, -800],
            [-195,  4.5, -685],
            [-125,  2.5, -515],
            [-35,   2.0, -455],
            [0,     2.0, -280]
        ]
    };
})(window.GT = window.GT || {});
