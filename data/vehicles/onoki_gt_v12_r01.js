// data/vehicles/onoki_gt_v12_r01.js — Ficha Técnica y Física Independiente (ONOKI GT V12 R01 — v1.1 Calibración F40 + RPM V10)
// - Mismas físicas de cubiertas (PIRTON Sport), frenado (15.600 N), amortiguación/suspensión (46k/66k),
//   peso (1.140 kg), dirección, aerodinámica y empuje a la rueda que el Ferrari F40
// - Geometría anti-squat calibrada (`accelPitchGain: 0.006`) para que NO se levante de trompa al acelerar
// - Motor escalado a régimen V10 (1.550–10.500 RPM, corte 10.800 RPM) manteniendo idéntica fuerza a la rueda del F40
//   y usando el banco real `.ogg` del F40 afinado a revoluciones V10 en AudioEngine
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
        pp: 648.5,
        description: "Prototipo oficial ONOKI Games • Dinámica calibrada F40, régimen V10 a 10.500 RPM y neumáticos Pirton Sport",

        modelAsset: {
            folder: "./assets/vehicles/",
            file: "onoki_gt_v12_r01_gt7.glb",
            defaultPaintId: "factory_livery"
        },

        chassis: {
            massKg: 1140,
            lengthM: 4.70,
            widthM: 2.06,
            heightM: 1.05,
            halfExtents: { x: 1.00, y: 0.24, z: 2.30 },
            weightDistributionFront: 0.49,
            comHeightM: 0.44,
            rollCenterOffsetY: -0.16,
            pitchCenterOffsetY: -0.14,
            accelPitchGain: 0.006,
            brakePitchGain: 0.018
        },

        fuel: {
            capacityL: 120
        },

        engine: {
            name: "V10 High-Rev Twin-Turbo ONK-R01",
            displacementCc: 4998,
            powerHp: 478,
            powerRpm: 9450,
            maxTorqueNm: 427,
            torqueRpm: 6750,
            idleRpm: 1550,
            redlineRpm: 10500,
            revLimiterRpm: 10800,
            engineBrakingNm: 83,
            turbo: {
                enabled: true,
                maxBoostBar: 1.10,
                spoolRpmStart: 3780,
                spoolUpRate: 2.85,
                spoolDownRate: 6.0,
                boostTorqueGain: 0.38
            },
            // Curva de par idéntica en fuerza a la rueda a la del F40 (RPM × 1.35, Nm ÷ 1.35 con finalDrive × 1.35)
            torqueCurve: [
                [1350,  144],
                [2700,  189],
                [4050,  250],
                [5400,  310],
                [6750,  314],
                [8100,  295],
                [9450,  273],
                [10460, 241],
                [10800,  85]
            ]
        },

        drivetrain: {
            type: "RWD",
            frontTorqueSplit: 0.0,
            // Mismas relaciones y velocidades por marcha que el F40 (3.45 × 1.35 = 4.66 para régimen V10 a 10.500 RPM)
            finalDrive: 4.66,
            efficiency: 0.88,
            shiftTimeSec: 0.085,
            downshiftTimeSec: 0.095,
            shiftCooldownSec: 0.14,
            brakeDownshiftCooldownSec: 0.095,
            lsdLockFactor: 0.48,
            gearRatios: [2.769, 1.722, 1.227, 0.964, 0.767],
            reverseRatio: -2.95,
            autoShiftUpRpm: 10020,
            autoShiftUpMinRpm: 5330,
            autoShiftDownRpm: 4520,
            autoShiftDownBrakeRpm: 7900,
            brakeDownshiftMaxLandRpm: 8980,
            revMatchBlipRpm: 300
        },

        suspension: {
            front: {
                restLengthM: 0.36,
                maxTravelM: 0.16,
                stiffnessNPerM: 46000,
                dampingBump: 3350,
                dampingRebound: 5050,
                antiRollStiffness: 16200
            },
            rear: {
                restLengthM: 0.36,
                maxTravelM: 0.16,
                stiffnessNPerM: 66000,
                dampingBump: 4650,
                dampingRebound: 7050,
                antiRollStiffness: 20800
            }
        },

        steering: {
            // Dirección directa calibrada para batalla de 2.74 m y brazo 1.288/1.451: entrada ágil en chicanas y precisión a alta velocidad
            minAngleDeg: 6.2,
            baseAngleDeg: 29.0,
            speedScaleKmh: 78.0,
            speedExponent: 1.36,
            maxAngleDeg: 32.5,
            highSpeedAngleDeg: 7.4,
            speedSensitivityStartKmh: 52,
            speedSensitivityFullKmh: 285,
            ackermannFactor: 0.22,
            steerRateRadPerSec: 8.8,
            selfAlignTorqueFactor: 0.30
        },

        wheels: [
            { id: "FL", axle: "front", side: -1, pos: { x: -0.845, y: -0.06, z:  1.288 }, radiusM: 0.328, widthM: 0.305, steerable: true,  driven: false },
            { id: "FR", axle: "front", side:  1, pos: { x:  0.845, y: -0.06, z:  1.288 }, radiusM: 0.328, widthM: 0.305, steerable: true,  driven: false },
            { id: "RL", axle: "rear",  side: -1, pos: { x: -0.845, y: -0.06, z: -1.451 }, radiusM: 0.338, widthM: 0.335, steerable: false, driven: true  },
            { id: "RR", axle: "rear",  side:  1, pos: { x:  0.845, y: -0.06, z: -1.451 }, radiusM: 0.338, widthM: 0.335, steerable: false, driven: true  }
        ],

        tires: {
            compound: "PIRTON Sport",
            front: {
                peakGripMu: 1.28,
                B: 11.2,
                C: 1.43,
                E: -0.27,
                loadSensitivity: 0.078,
                rollingResistance: 0.015
            },
            rear: {
                peakGripMu: 1.18,
                B: 10.1,
                C: 1.40,
                E: -0.26,
                loadSensitivity: 0.080,
                rollingResistance: 0.016
            },
            optimalTempC: 85,
            ambientTempC: 32
        },

        brakes: {
            maxBrakeForceN: 15600,
            frontBias: 0.65,
            handbrakeForceN: 6800,
            maxTempC: 880,
            coolingRate: 0.22
        },

        aero: {
            dragCoeff: 0.34,
            frontalAreaM2: 1.88,
            downforceFrontCoeff: 0.30,
            downforceRearCoeff: 0.38,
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
