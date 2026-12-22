// data/tracks/monza_gp.js — Configuración Independiente de Circuito (Autódromo Veloz GP • ONK — v2.1)
// - v2.1 (Sincronía AAA con GraphicsManager v2.9 y TrackSceneryBuilder v1.1):
//   * Empareja `fogColor: [0.58, 0.70, 0.84]` y `fogDensity: 0.00018` con el horizonte del skyDome para eliminar el lavado blanco
//   * 100% marcas propias ONOKI Games (VELOZ GP, ONK, PIRTON TIRES, VELOX OIL, KRONOS TIMING, APEX FUEL)
//   * Conserva el id interno (`monza_gp`) y rutas de malla (`monza_circuit.glb`) para compatibilidad directa
(function (GT) {
    "use strict";

    GT.TrackSpecs = GT.TrackSpecs || {};

    GT.TrackSpecs.monza_gp = {
        id: "monza_gp",
        name: "Autódromo Veloz GP",
        shortName: "VELOZ GP",
        country: "Circuito ONK",
        lengthM: 5793,
        corners: 11,
        defaultRoadWidthM: 12.5,
        kerbWidthM: 1.45,
        barrierMarginM: 8.5,
        spawnOffsetStations: -12,

        modelAsset: {
            folder: "./assets/tracks/",
            fallbackFolder: "./assets/models/",
            file: "monza_circuit.glb",
            asphaltMeshName: "monza_asphalt",
            driveableMeshNames: ["monza_asphalt", "monza_kerbs", "monza_runoff"]
        },

        environment: {
            fogColor: [0.58, 0.70, 0.84],
            fogDensity: 0.00018,
            groundColor: "#2b4924"
        },

        // Zonas de pianos 3D [distInicioM, distFinM, lado (-1=izq, +1=der)]
        kerbZones: [
            [800, 862,  1], [835, 920, -1], [885, 955,  1],
            [975, 1125, 1], [1090, 1185, -1],
            [1880, 1948, -1], [1925, 2005,  1], [1965, 2035, -1],
            [2175, 2225, -1], [2205, 2315,  1], [2285, 2375, -1],
            [2485, 2535, -1], [2515, 2615,  1], [2585, 2685, -1],
            [3140, 3295, -1],
            [3920, 4000, -1], [3975, 4065,  1], [4040, 4125, -1], [4095, 4175,  1],
            [4990, 5055, -1], [5020, 5385,  1], [5340, 5470, -1]
        ],

        // Puntos de frenada principal (carteles 200 / 150 / 100 / 50 m y marcas de goma)
        brakingPoints: [
            { s: 820,  side: -1 }, // Chicana 1 (T1)
            { s: 1896, side:  1 }, // Chicana Norte (T4)
            { s: 3943, side:  1 }, // Chicana Rápida (T8)
            { s: 5023, side: -1 }  // Curvón Final (T11)
        ],

        apexCones: [
            { s: 836, side:  1 }, { s: 878, side: -1 },
            { s: 1912, side: -1 }, { s: 1952, side:  1 },
            { s: 2255, side:  1 }, { s: 2562, side:  1 },
            { s: 3960, side: -1 }, { s: 4018, side:  1 }, { s: 4072, side: -1 }
        ],

        // Puentes publicitarios aéreos 100% marcas propias
        bridges: [
            { distM: 455,  title: "PIRTON TIRES", sub: "PRO GRIP COMPOUND", bg: "#111827", accent: "#facc15" },
            { distM: 1475, title: "ONOKI GAMES",  sub: "VELOZ GP • ONK",    bg: "#0b1324", accent: "#dc2626" },
            { distM: 3255, title: "VELOX OIL",    sub: "SYNTHETIC RACING",  bg: "#082f49", accent: "#38bdf8" }
        ],

        // Tribunas cubiertas con público multicolor en recta principal y curvas clave
        grandstands: [
            { distM: -72,  side: -1, widthM: 46, depthM: 12, label: "TRIBUNA PRINCIPAL • ONOKI" },
            { distM: 22,   side: -1, widthM: 52, depthM: 12, label: "VELOZ GP • RECTA META" },
            { distM: 112,  side: -1, widthM: 44, depthM: 12, label: "PIRTON TIRES • SECTOR 1" },
            { distM: 845,  side: -1, widthM: 40, depthM: 10, label: "CURVA 1 • VELOX OIL" },
            { distM: 1915, side:  1, widthM: 38, depthM: 10, label: "CHICANA NORTE • KRONOS" },
            { distM: 3985, side:  1, widthM: 42, depthM: 10, label: "CURVA RAPIDA • APEX FUEL" },
            { distM: 5220, side: -1, widthM: 46, depthM: 11, label: "CURVON FINAL • ONK" }
        ],

        // Camas visuales de grava / leca en escapatorias exteriores
        gravelZones: [
            { distStart: 790,  distEnd: 880,  side: -1, widthM: 7.5 },
            { distStart: 1870, distEnd: 1965, side:  1, widthM: 7.2 },
            { distStart: 2195, distEnd: 2320, side: -1, widthM: 7.2 },
            { distStart: 2505, distEnd: 2630, side: -1, widthM: 7.5 },
            { distStart: 3925, distEnd: 4050, side:  1, widthM: 7.5 },
            { distStart: 5015, distEnd: 5340, side: -1, widthM: 8.5 }
        ],

        fallbackWaypoints: [
            [0, 0, 0], [0, 0, 820], [45, 0.5, 895], [645, 5.5, 1650],
            [920, 10.5, 1870], [1050, 11.0, 1650], [230, 3.0, 640],
            [205, 0.2, -430], [0, 0, -395]
        ]
    };
})(window.GT = window.GT || {});
