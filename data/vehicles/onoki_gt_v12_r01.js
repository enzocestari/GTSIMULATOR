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
            weightDistributionFront: 0.47,
            comHeightM: 0.39,
            rollCenterOffsetY: -0.17,
            pitchCenterOffsetY: -0.15,
            accelPitchGain: 0.005,
            brakePitchGain: 0.015,
            minTcsAssist: 48,
            minAsmAssist: 55,
            extraYawDamp: 0.28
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
            lsdLockFactor: 0.56,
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
                restLengthM: 0.35,
                maxTravelM: 0.15,
                stiffnessNPerM: 54000,
                dampingBump: 3850,
                dampingRebound: 5750,
                antiRollStiffness: 20500
            },
            rear: {
                restLengthM: 0.35,
                maxTravelM: 0.15,
                stiffnessNPerM: 68000,
                dampingBump: 4850,
                dampingRebound: 7250,
                antiRollStiffness: 18500
            }
        },

        steering: {
            // Dirección GT3 progresiva, noble y predecible: entra limpia a las curvas sin latigazos traseros
            minAngleDeg: 5.0,
            baseAngleDeg: 24.0,
            speedScaleKmh: 66.0,
            speedExponent: 1.44,
            maxAngleDeg: 27.5,
            highSpeedAngleDeg: 6.0,
            speedSensitivityStartKmh: 48,
            speedSensitivityFullKmh: 270,
            ackermannFactor: 0.19,
            steerRateRadPerSec: 6.4,
            selfAlignTorqueFactor: 0.38
        },

        wheels: [
            { id: "FL", axle: "front", side: -1, pos: { x: -0.845, y: -0.06, z:  1.288 }, radiusM: 0.328, widthM: 0.305, steerable: true,  driven: false },
            { id: "FR", axle: "front", side:  1, pos: { x:  0.845, y: -0.06, z:  1.288 }, radiusM: 0.328, widthM: 0.305, steerable: true,  driven: false },
            { id: "RL", axle: "rear",  side: -1, pos: { x: -0.845, y: -0.06, z: -1.451 }, radiusM: 0.338, widthM: 0.335, steerable: false, driven: true  },
            { id: "RR", axle: "rear",  side:  1, pos: { x:  0.845, y: -0.06, z: -1.451 }, radiusM: 0.338, widthM: 0.335, steerable: false, driven: true  }
        ],

        tires: {
            compound: "PIRTON GT3 Medium",
            front: {
                peakGripMu: 1.42,
                B: 10.2,
                C: 1.38,
                E: -0.34,
                loadSensitivity: 0.075,
                rollingResistance: 0.015
            },
            rear: {
                peakGripMu: 1.54,
                B: 10.6,
                C: 1.42,
                E: -0.30,
                loadSensitivity: 0.070,
                rollingResistance: 0.016
            },
            optimalTempC: 88,
            ambientTempC: 32
        },

        brakes: {
            maxBrakeForceN: 18800,
            frontBias: 0.63,
            handbrakeForceN: 7000,
            maxTempC: 900,
            coolingRate: 0.25
        },

        aero: {
            // Alerón trasero GT3 de alta carga: se siente pegado al asfalto en curvas rápidas y al acelerar
            dragCoeff: 0.36,
            frontalAreaM2: 1.94,
            downforceFrontCoeff: 0.56,
            downforceRearCoeff: 0.96,
            maxSpeedKmhTarget: 324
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
