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
        country: "Circuito ONK · Italia",
        tag: "ALTA VELOCIDAD",
        style: "Templo de velocidad · Chicanas fuertes",
        difficulty: "INTERMEDIO",
        elevationM: 11,
        topSpeedKmh: 332,
        pitLabel: "Boxes Activos",
        accentColor: "#ef4444",
        description: "Rectas interminables de máxima velocidad punta combinadas con frenadas al límite en chicanas técnicas y el icónico Curvón Final.",
        svgPath: "M 49.5,16.6 L 56.3,16.1 L 64.5,16 L 73.7,16.1 L 83.4,16.3 L 93.2,16.5 L 102.4,16.6 L 111.7,16.5 L 121.7,16.4 L 131.7,16.3 L 141.1,16.2 L 149.2,16.3 L 155.3,16.6 L 159.1,17.2 L 160.9,18.2 L 161.4,19.3 L 161.2,20.4 L 161.2,21.3 L 161.9,21.9 L 163.1,21.9 L 164.2,21.5 L 165.3,20.9 L 166.7,20.4 L 168.6,20.2 L 171,20.6 L 174.2,21.5 L 178.1,22.8 L 182.3,24.5 L 186.9,26.4 L 191.4,28.7 L 195.8,31.1 L 200.3,33.9 L 204.9,37 L 209.6,40.4 L 214.1,44 L 218.4,47.7 L 222.3,51.6 L 225.8,56 L 229.3,60.9 L 232.4,66 L 235.1,70.9 L 237.3,75.2 L 238.8,78.6 L 239.3,80.9 L 238.8,82.4 L 237.7,83.3 L 236.5,84 L 235.6,84.7 L 235.5,85.7 L 236.2,86.9 L 237.4,87.9 L 238.9,89 L 240.5,90.2 L 242.2,91.9 L 243.8,94 L 245.5,96.8 L 247.5,100.2 L 249.5,103.9 L 251.2,107.8 L 252.5,111.6 L 252.9,115 L 252.5,118.3 L 251.7,121.6 L 250.2,124.8 L 248.3,127.7 L 245.9,130.3 L 243,132.4 L 239.3,133.9 L 234.9,135 L 229.9,135.7 L 224.8,136 L 219.6,136 L 214.8,135.7 L 210.2,135 L 205.6,133.9 L 200.9,132.5 L 196.5,130.8 L 192.2,128.8 L 188.4,126.6 L 185,123.7 L 182,120 L 179.2,116 L 176.5,112.3 L 173.9,109.2 L 171,107.2 L 168,106.7 L 164.8,107.4 L 161.6,108.8 L 158.4,110.3 L 155.5,111.4 L 152.8,111.7 L 150.8,111.1 L 149.3,110.1 L 148,108.8 L 146.5,107.2 L 144.3,105.4 L 141.2,103.4 L 137,101.3 L 132,98.8 L 126.3,96.2 L 120.3,93.4 L 114.2,90.7 L 108.2,88 L 102.1,85.5 L 95.8,82.9 L 89.4,80.4 L 83,77.8 L 76.8,75.3 L 71,72.8 L 65.4,70.4 L 59.9,68 L 54.6,65.7 L 49.6,63.3 L 45.1,60.9 L 41.2,58.3 L 37.8,55.5 L 34.8,52.5 L 32.3,49.5 L 30.3,46.5 L 28.7,43.5 L 27.6,40.6 L 27.1,37.7 L 27.1,34.8 L 27.7,31.9 L 28.6,29.2 L 29.9,26.7 L 31.6,24.5 L 33.4,22.6 L 35.2,21 L 37.5,19.6 L 40.4,18.3 L 44.3,17.4 Z",
        svgStart: [102.4, 16.6],
        svgNext: [130.0, 16.3],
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
            horizonTheme: "park",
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
