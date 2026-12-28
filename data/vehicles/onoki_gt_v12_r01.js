// data/vehicles/onoki_gt_v12_r01.js — Ficha Técnica y Física Independiente (ONOKI GT V12 R01 — v1.0)
// - Prototipo oficial ONOKI Games (ONK GT3 Endurance) con motor 6.5L V12 atmosférico de 740 CV @ 8.500 RPM (corte 9.250 RPM)
// - Chasis monocasco de carbono motor central-trasero (44/56), tracción RWD, caja secuencial de 6 marchas cerradas y neumáticos Pirton Slick
// - Geometría, ruedas (FL/FR/RL/RR), centro de masa y sockets calibrados 1:1 a onoki_gt_v12_r01_gt7.glb (apoyo exacto en Y = 0)
(function (GT) {
    "use strict";

    GT.VehicleSpecs = GT.VehicleSpecs || {};

    GT.VehicleSpecs.onoki_gt_v12_r01 = {
        id: "onoki_gt_v12_r01",
        maker: "ONOKI",
        model: "GT V12 R01",
        year: 2026,
        country: "ONK",
        category: "Gr.3 • ONK GT Endurance",
        pp: 778.5,
        description: "Prototipo oficial ONOKI Games • 6.5L V12 atmosférico a 9.000 RPM, aerodinámica GT3 y neumáticos Pirton Slick",

        modelAsset: {
            folder: "./assets/vehicles/",
            file: "onoki_gt_v12_r01_gt7.glb",
            defaultPaintId: "factory_livery"
        },

        chassis: {
            massKg: 1215,
            lengthM: 4.70,
            widthM: 2.06,
            heightM: 1.05,
            halfExtents: { x: 1.00, y: 0.24, z: 2.30 },
            weightDistributionFront: 0.44,
            comHeightM: 0.36,
            rollCenterOffsetY: -0.16,
            pitchCenterOffsetY: -0.14
        },

        fuel: {
            capacityL: 105
        },

        engine: {
            name: "6.5L V12 Atmosférico ONK-R01",
            displacementCc: 6498,
            powerHp: 740,
            powerRpm: 8500,
            maxTorqueNm: 675,
            torqueRpm: 6500,
            idleRpm: 1350,
            redlineRpm: 9000,
            revLimiterRpm: 9250,
            engineBrakingNm: 155,
            turbo: {
                enabled: false,
                maxBoostBar: 0.0,
                spoolRpmStart: 4000,
                spoolUpRate: 4.5,
                spoolDownRate: 7.0,
                boostTorqueGain: 0.0
            },
            torqueCurve: [
                [1200, 345],
                [2500, 465],
                [4000, 565],
                [5500, 640],
                [6500, 675],
                [7500, 660],
                [8500, 620],
                [9000, 565],
                [9350, 180]
            ]
        },

        drivetrain: {
            type: "RWD",
            frontTorqueSplit: 0.0,
            // 6 marchas secuenciales cerradas calibradas 1:1 (1ª 102, 2ª 138, 3ª 176, 4ª 218, 5ª 266, 6ª 325 km/h @ 9.000 RPM)
            finalDrive: 3.92,
            efficiency: 0.92,
            shiftTimeSec: 0.044,
            downshiftTimeSec: 0.054,
            shiftCooldownSec: 0.095,
            brakeDownshiftCooldownSec: 0.076,
            lsdLockFactor: 0.58,
            gearRatios: [2.860, 2.120, 1.660, 1.340, 1.100, 0.900],
            reverseRatio: -2.95,
            autoShiftUpRpm: 8780,
            autoShiftUpMinRpm: 4600,
            autoShiftDownRpm: 4100,
            autoShiftDownBrakeRpm: 6950,
            brakeDownshiftMaxLandRpm: 7950,
            revMatchBlipRpm: 420
        },

        suspension: {
            front: {
                restLengthM: 0.32,
                maxTravelM: 0.125,
                stiffnessNPerM: 76000,
                dampingBump: 4850,
                dampingRebound: 7100,
                antiRollStiffness: 25500
            },
            rear: {
                restLengthM: 0.32,
                maxTravelM: 0.125,
                stiffnessNPerM: 86000,
                dampingBump: 5350,
                dampingRebound: 7850,
                antiRollStiffness: 26500
            }
        },

        steering: {
            minAngleDeg: 4.5,
            baseAngleDeg: 22.8,
            speedScaleKmh: 62.0,
            speedExponent: 1.45,
            maxAngleDeg: 27.0,
            highSpeedAngleDeg: 5.5,
            speedSensitivityStartKmh: 48,
            speedSensitivityFullKmh: 280,
            ackermannFactor: 0.18,
            steerRateRadPerSec: 7.4,
            selfAlignTorqueFactor: 0.31
        },

        wheels: [
            { id: "FL", axle: "front", side: -1, pos: { x: -0.845, y: -0.06, z:  1.288 }, radiusM: 0.328, widthM: 0.305, steerable: true,  driven: false },
            { id: "FR", axle: "front", side:  1, pos: { x:  0.845, y: -0.06, z:  1.288 }, radiusM: 0.328, widthM: 0.305, steerable: true,  driven: false },
            { id: "RL", axle: "rear",  side: -1, pos: { x: -0.845, y: -0.06, z: -1.451 }, radiusM: 0.338, widthM: 0.335, steerable: false, driven: true  },
            { id: "RR", axle: "rear",  side:  1, pos: { x:  0.845, y: -0.06, z: -1.451 }, radiusM: 0.338, widthM: 0.335, steerable: false, driven: true  }
        ],

        tires: {
            compound: "Pirton Racing Slick Medium",
            front: {
                peakGripMu: 1.50,
                B: 11.4,
                C: 1.45,
                E: -0.26,
                loadSensitivity: 0.070,
                rollingResistance: 0.015
            },
            rear: {
                peakGripMu: 1.58,
                B: 12.0,
                C: 1.47,
                E: -0.22,
                loadSensitivity: 0.066,
                rollingResistance: 0.016
            },
            optimalTempC: 92,
            ambientTempC: 32
        },

        brakes: {
            maxBrakeForceN: 23500,
            frontBias: 0.61,
            handbrakeForceN: 7600,
            maxTempC: 960,
            coolingRate: 0.31
        },

        aero: {
            dragCoeff: 0.40,
            frontalAreaM2: 1.88,
            downforceFrontCoeff: 0.56,
            downforceRearCoeff: 0.88,
            maxSpeedKmhTarget: 326
        },

        cameras: {
            chase:   { distance: 5.55, height: 1.66, lookAhead: 9.6, lookHeight: 0.80, baseFov: 0.86, maxFovBoost: 0.19 },
            cockpit: {
                offset: { x: 0.0, y: 0.42, z: 0.36 },
                lookAhead: 17.0,
                lookDown: -0.15,
                baseFov: 0.94,
                seatAdjust: { upM: 0.04, forwardM: 0.06, pitchExtraRad: -0.014 }
            },
            hood:    { offset: { x: 0.0, y: 0.36, z: 0.72 }, lookAhead: 18.0, baseFov: 0.92 },
            bumper:  { offset: { x: 0.0, y: -0.35, z: 2.36 }, lookAhead: 20.0, baseFov: 0.96 }
        }
    };
})(window.GT = window.GT || {});
