// data/vehicles/ferrari_f40.js — Ficha Técnica y Física Independiente (1987 Ferrari F40 — v1.7 Calibración Real)
// - v1.7:
//   * Agarre realista de superdeportivo 1987 (front 1.09 / rear 1.15 mu) y Pacejka progresivo: exige dosificar gas en 1ª/2ª doblando
//   * Curva Twin-Turbo IHI auténtica (lag real <2.800 RPM + patada progresiva 3.800–6.500 RPM a 1.10 bar)
//   * Tanque doble real de 120 L, frenos 330 mm calibrados (15.600 N) y neumáticos PIRTON Sport
//   * Conserva intactos: geometría 1:1 de ruedas, relación de 5 marchas verificada y cámaras aprobadas
(function (GT) {
    "use strict";

    GT.VehicleSpecs = GT.VehicleSpecs || {};

    GT.VehicleSpecs.ferrari_f40 = {
        id: "ferrari_f40",
        maker: "Ferrari",
        model: "F40",
        year: 1987,
        category: "Superdeportivo Clásico • RWD",
        pp: 648.5,

        modelAsset: {
            folder: "./assets/vehicles/",
            file: "ferrari_f40_gt7.glb",
            defaultPaintId: "rosso_corsa"
        },

        chassis: {
            massKg: 1140,
            lengthM: 4.38,
            widthM: 1.97,
            heightM: 1.12,
            halfExtents: { x: 0.94, y: 0.24, z: 2.08 },
            weightDistributionFront: 0.42,
            comHeightM: 0.44,
            rollCenterOffsetY: -0.16,
            pitchCenterOffsetY: -0.14
        },

        fuel: {
            capacityL: 120
        },

        engine: {
            name: "2.9L V8 Twin-Turbo",
            powerHp: 478,
            maxTorqueNm: 577,
            idleRpm: 1150,
            redlineRpm: 7750,
            revLimiterRpm: 7900,
            engineBrakingNm: 112,
            turbo: {
                enabled: true,
                maxBoostBar: 1.10,
                spoolRpmStart: 2800,
                spoolUpRate: 2.85,
                spoolDownRate: 6.0,
                boostTorqueGain: 0.38
            },
            torqueCurve: [
                [1000, 195],
                [2000, 255],
                [3000, 338],
                [4000, 418],
                [5000, 424],
                [6000, 398],
                [7000, 368],
                [7750, 326],
                [8000, 115]
            ]
        },

        drivetrain: {
            type: "RWD",
            frontTorqueSplit: 0.0,
            finalDrive: 3.45,
            efficiency: 0.88,
            shiftTimeSec: 0.085,
            downshiftTimeSec: 0.095,
            shiftCooldownSec: 0.14,
            brakeDownshiftCooldownSec: 0.095,
            lsdLockFactor: 0.48,
            gearRatios: [2.769, 1.722, 1.227, 0.964, 0.767],
            reverseRatio: -2.95,
            autoShiftUpRpm: 7420,
            autoShiftUpMinRpm: 3950,
            autoShiftDownRpm: 3350,
            autoShiftDownBrakeRpm: 5850,
            brakeDownshiftMaxLandRpm: 6650,
            revMatchBlipRpm: 220
        },

        suspension: {
            front: {
                restLengthM: 0.36,
                maxTravelM: 0.16,
                stiffnessNPerM: 46000,
                dampingBump: 3350,
                dampingRebound: 5050,
                antiRollStiffness: 17000
            },
            rear: {
                restLengthM: 0.36,
                maxTravelM: 0.16,
                stiffnessNPerM: 66000,
                dampingBump: 4650,
                dampingRebound: 7050,
                antiRollStiffness: 19000
            }
        },

        steering: {
            minAngleDeg: 4.5,
            baseAngleDeg: 22.0,
            speedScaleKmh: 56.0,
            speedExponent: 1.42,
            maxAngleDeg: 26.5,
            highSpeedAngleDeg: 6.0,
            speedSensitivityStartKmh: 45,
            speedSensitivityFullKmh: 260,
            ackermannFactor: 0.18,
            steerRateRadPerSec: 6.2,
            selfAlignTorqueFactor: 0.25
        },

        wheels: [
            { id: "FL", axle: "front", side: -1, pos: { x: -0.80, y: -0.06, z:  1.42 }, radiusM: 0.320, widthM: 0.245, steerable: true,  driven: false },
            { id: "FR", axle: "front", side:  1, pos: { x:  0.80, y: -0.06, z:  1.42 }, radiusM: 0.320, widthM: 0.245, steerable: true,  driven: false },
            { id: "RL", axle: "rear",  side: -1, pos: { x: -0.81, y: -0.06, z: -1.03 }, radiusM: 0.335, widthM: 0.335, steerable: false, driven: true  },
            { id: "RR", axle: "rear",  side:  1, pos: { x:  0.81, y: -0.06, z: -1.03 }, radiusM: 0.335, widthM: 0.335, steerable: false, driven: true  }
        ],

        tires: {
            compound: "PIRTON Sport",
            front: {
                peakGripMu: 1.09,
                B: 9.2,
                C: 1.38,
                E: -0.32,
                loadSensitivity: 0.085,
                rollingResistance: 0.015
            },
            rear: {
                peakGripMu: 1.15,
                B: 9.8,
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
            downforceFrontCoeff: 0.16,
            downforceRearCoeff: 0.36,
            maxSpeedKmhTarget: 326
        },

        cameras: {
            chase:   { distance: 5.3, height: 1.68, lookAhead: 9.0, lookHeight: 0.85, baseFov: 0.86, maxFovBoost: 0.18 },
            cockpit: { offset: { x: -0.34, y: 0.61, z: -0.02 }, lookAhead: 16.0, lookDown: -0.20, baseFov: 0.90 },
            hood:    { offset: { x: 0.0, y: 0.72, z: 0.68 }, lookAhead: 18.0, baseFov: 0.92 },
            bumper:  { offset: { x: 0.0, y: 0.24, z: 2.25 }, lookAhead: 20.0, baseFov: 0.96 }
        }
    };
})(window.GT = window.GT || {});
