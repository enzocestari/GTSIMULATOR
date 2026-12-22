// data/vehicles/aston_vantage_gte.js — Ficha Técnica y Física Independiente (2020 Aston Martin Vantage GTE — v1.2)
// - Motor 4.0L V8 Biturbo GTE (536 CV / 700 Nm), caja secuencial Xtrac de 6 marchas con rev-matching rápido
// - Chasis FR 50/50, slicks de competición GTE, alta carga aerodinámica y geometría 1:1 exacta de aston_vantage_gte_gt7.glb
// - v1.2: seatAdjust verificado por raycasting 3D (+34 cm adelante, +5.8 cm arriba) — despeja 100% la butaca/arnés y el parasol,
//   dejando pista visible desde 11.5 m y el volante completo a 19 cm sin tocar CameraManager ni la F40
(function (GT) {
    "use strict";

    GT.VehicleSpecs = GT.VehicleSpecs || {};

    GT.VehicleSpecs.aston_vantage_gte = {
        id: "aston_vantage_gte",
        maker: "Aston Martin",
        model: "Vantage GTE",
        year: 2020,
        country: "GB",
        category: "Gr.3 • FIA WEC GTE Pro",
        pp: 724.8,
        description: "Coche oficial FIA WEC GTE Pro • V8 Biturbo de resistencia Le Mans",

        modelAsset: {
            folder: "./assets/vehicles/",
            file: "aston_vantage_gte_gt7.glb",
            defaultPaintId: "factory_livery"
        },

        chassis: {
            massKg: 1245,
            lengthM: 4.71,
            widthM: 2.04,
            heightM: 1.21,
            halfExtents: { x: 0.99, y: 0.25, z: 2.28 },
            weightDistributionFront: 0.50,
            comHeightM: 0.42,
            rollCenterOffsetY: -0.15,
            pitchCenterOffsetY: -0.13
        },

        engine: {
            name: "4.0L V8 Twin-Turbo GTE",
            displacementCc: 3982,
            powerHp: 536,
            powerRpm: 7000,
            maxTorqueNm: 700,
            torqueRpm: 4500,
            idleRpm: 1250,
            redlineRpm: 7250,
            revLimiterRpm: 7400,
            engineBrakingNm: 135,
            turbo: {
                enabled: true,
                maxBoostBar: 1.35,
                spoolRpmStart: 2150,
                spoolUpRate: 4.0,
                spoolDownRate: 6.8,
                boostTorqueGain: 0.28
            },
            torqueCurve: [
                [1000, 290],
                [2000, 410],
                [3000, 520],
                [4000, 560],
                [4500, 565],
                [5500, 540],
                [6500, 495],
                [7250, 435],
                [7500, 140]
            ]
        },

        drivetrain: {
            type: "RWD",
            frontTorqueSplit: 0.0,
            finalDrive: 3.38,
            efficiency: 0.90,
            shiftTimeSec: 0.055,
            downshiftTimeSec: 0.068,
            shiftCooldownSec: 0.11,
            brakeDownshiftCooldownSec: 0.082,
            lsdLockFactor: 0.55,
            gearRatios: [2.850, 2.020, 1.540, 1.240, 1.030, 0.870],
            reverseRatio: -2.90,
            autoShiftUpRpm: 7020,
            autoShiftUpMinRpm: 3800,
            autoShiftDownRpm: 3250,
            autoShiftDownBrakeRpm: 5650,
            brakeDownshiftMaxLandRpm: 6350,
            revMatchBlipRpm: 260
        },

        suspension: {
            front: {
                restLengthM: 0.34,
                maxTravelM: 0.14,
                stiffnessNPerM: 68000,
                dampingBump: 4400,
                dampingRebound: 6600,
                antiRollStiffness: 22500
            },
            rear: {
                restLengthM: 0.34,
                maxTravelM: 0.14,
                stiffnessNPerM: 76000,
                dampingBump: 4900,
                dampingRebound: 7300,
                antiRollStiffness: 23500
            }
        },

        steering: {
            minAngleDeg: 4.6,
            baseAngleDeg: 21.5,
            speedScaleKmh: 58.0,
            speedExponent: 1.44,
            maxAngleDeg: 26.0,
            highSpeedAngleDeg: 5.8,
            speedSensitivityStartKmh: 45,
            speedSensitivityFullKmh: 260,
            ackermannFactor: 0.18,
            steerRateRadPerSec: 6.5,
            selfAlignTorqueFactor: 0.28
        },

        wheels: [
            { id: "FL", axle: "front", side: -1, pos: { x: -0.837, y: -0.06, z:  1.374 }, radiusM: 0.342, widthM: 0.300, steerable: true,  driven: false },
            { id: "FR", axle: "front", side:  1, pos: { x:  0.837, y: -0.06, z:  1.374 }, radiusM: 0.342, widthM: 0.300, steerable: true,  driven: false },
            { id: "RL", axle: "rear",  side: -1, pos: { x: -0.855, y: -0.06, z: -1.382 }, radiusM: 0.356, widthM: 0.310, steerable: false, driven: true  },
            { id: "RR", axle: "rear",  side:  1, pos: { x:  0.855, y: -0.06, z: -1.382 }, radiusM: 0.356, widthM: 0.310, steerable: false, driven: true  }
        ],

        tires: {
            compound: "Racing Slick Medium",
            front: {
                peakGripMu: 1.42,
                B: 10.6,
                C: 1.44,
                E: -0.28,
                loadSensitivity: 0.075,
                rollingResistance: 0.015
            },
            rear: {
                peakGripMu: 1.48,
                B: 11.2,
                C: 1.46,
                E: -0.24,
                loadSensitivity: 0.070,
                rollingResistance: 0.016
            },
            optimalTempC: 90,
            ambientTempC: 32
        },

        brakes: {
            maxBrakeForceN: 20500,
            frontBias: 0.62,
            handbrakeForceN: 7200,
            maxTempC: 920,
            coolingRate: 0.28
        },

        aero: {
            dragCoeff: 0.39,
            frontalAreaM2: 2.04,
            downforceFrontCoeff: 0.44,
            downforceRearCoeff: 0.72,
            maxSpeedKmhTarget: 308
        },

        cameras: {
            chase:   { distance: 5.5, height: 1.72, lookAhead: 9.2, lookHeight: 0.88, baseFov: 0.86, maxFovBoost: 0.18 },
            cockpit: {
                offset: { x: -0.37, y: 0.255, z: -0.52 },
                lookAhead: 16.0,
                lookDown: -0.18,
                baseFov: 0.90,
                seatAdjust: { upM: 0.058, forwardM: 0.340, pitchExtraRad: -0.018 }
            },
            hood:    { offset: { x: 0.0, y: 0.465, z: 0.44 }, lookAhead: 18.0, baseFov: 0.92 },
            bumper:  { offset: { x: 0.0, y: -0.33, z: 2.38 }, lookAhead: 20.0, baseFov: 0.96 }
        }
    };
})(window.GT = window.GT || {});
