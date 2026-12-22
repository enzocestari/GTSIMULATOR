// data/vehicles/gt_f1_apex.js — Ficha Técnica y Física Independiente (GT-F1 Apex '26 — V10 18.500 RPM)
// - Monoplaza Fórmula 1 moderno 100% original (Halo, piso efecto suelo Venturi, alerones multielemento, slicks 18")
// - Motor 3.0L V10 atmosférico F1 (985 CV @ 17.800 RPM, corte 19.000 RPM), caja secuencial ultrarrápida de 8 marchas
// - Alta carga aerodinámica (hasta 4.5G en curva rápida), frenos carbono-carbono 5G y geometría 1:1 de gt_f1_apex_gt7.glb
(function (GT) {
    "use strict";

    GT.VehicleSpecs = GT.VehicleSpecs || {};

    GT.VehicleSpecs.gt_f1_apex = {
        id: "gt_f1_apex",
        maker: "GT Apex",
        model: "F1-26 V10",
        year: 2026,
        country: "INT",
        category: "Gr.X • Fórmula 1 V10",
        pp: 965.0,
        description: "Monoplaza Fórmula 1 con efecto suelo Venturi • 3.0L V10 a 18.500 RPM y 8 marchas",

        modelAsset: {
            folder: "./assets/vehicles/",
            file: "gt_f1_apex_gt7.glb",
            defaultPaintId: "factory_livery"
        },

        chassis: {
            massKg: 798,
            lengthM: 5.46,
            widthM: 2.00,
            heightM: 1.03,
            halfExtents: { x: 0.96, y: 0.22, z: 2.66 },
            weightDistributionFront: 0.455,
            comHeightM: 0.27,
            rollCenterOffsetY: -0.18,
            pitchCenterOffsetY: -0.16
        },

        engine: {
            name: "3.0L V10 F1 Atmosférico",
            displacementCc: 2998,
            powerHp: 985,
            powerRpm: 17800,
            maxTorqueNm: 392,
            torqueRpm: 14500,
            idleRpm: 4200,
            redlineRpm: 18500,
            revLimiterRpm: 19000,
            engineBrakingNm: 185,
            turbo: {
                enabled: false,
                maxBoostBar: 0.0,
                spoolRpmStart: 9000,
                spoolUpRate: 5.0,
                spoolDownRate: 8.0,
                boostTorqueGain: 0.0
            },
            torqueCurve: [
                [4000,  210],
                [6500,  265],
                [9000,  315],
                [11500, 355],
                [14500, 392],
                [16500, 386],
                [17800, 372],
                [18500, 345],
                [19100, 120]
            ]
        },

        drivetrain: {
            type: "RWD",
            frontTorqueSplit: 0.0,
            finalDrive: 4.95,
            efficiency: 0.94,
            shiftTimeSec: 0.024,
            downshiftTimeSec: 0.034,
            shiftCooldownSec: 0.068,
            brakeDownshiftCooldownSec: 0.056,
            lsdLockFactor: 0.62,
            // 8 marchas cerradas calibradas para ~350 km/h a 18.400 RPM con ruedas 0.360m
            gearRatios: [3.220, 2.520, 2.040, 1.690, 1.425, 1.225, 1.068, 0.942],
            reverseRatio: -3.10,
            autoShiftUpRpm: 18150,
            autoShiftUpMinRpm: 10500,
            autoShiftDownRpm: 9400,
            autoShiftDownBrakeRpm: 14200,
            brakeDownshiftMaxLandRpm: 16900,
            revMatchBlipRpm: 850
        },

        suspension: {
            front: {
                restLengthM: 0.28,
                maxTravelM: 0.095,
                stiffnessNPerM: 124000,
                dampingBump: 6800,
                dampingRebound: 9400,
                antiRollStiffness: 36500
            },
            rear: {
                restLengthM: 0.28,
                maxTravelM: 0.095,
                stiffnessNPerM: 138000,
                dampingBump: 7400,
                dampingRebound: 10200,
                antiRollStiffness: 34500
            }
        },

        steering: {
            minAngleDeg: 4.2,
            baseAngleDeg: 20.5,
            speedScaleKmh: 76.0,
            speedExponent: 1.48,
            maxAngleDeg: 24.5,
            highSpeedAngleDeg: 5.4,
            speedSensitivityStartKmh: 55,
            speedSensitivityFullKmh: 315,
            ackermannFactor: 0.16,
            steerRateRadPerSec: 8.6,
            selfAlignTorqueFactor: 0.34
        },

        wheels: [
            { id: "FL", axle: "front", side: -1, pos: { x: -0.820, y: -0.06, z:  1.760 }, radiusM: 0.360, widthM: 0.310, steerable: true,  driven: false },
            { id: "FR", axle: "front", side:  1, pos: { x:  0.820, y: -0.06, z:  1.760 }, radiusM: 0.360, widthM: 0.310, steerable: true,  driven: false },
            { id: "RL", axle: "rear",  side: -1, pos: { x: -0.790, y: -0.06, z: -1.720 }, radiusM: 0.360, widthM: 0.405, steerable: false, driven: true  },
            { id: "RR", axle: "rear",  side:  1, pos: { x:  0.790, y: -0.06, z: -1.720 }, radiusM: 0.360, widthM: 0.405, steerable: false, driven: true  }
        ],

        tires: {
            compound: "F1 Slick Soft C4",
            front: {
                peakGripMu: 1.88,
                B: 13.2,
                C: 1.48,
                E: -0.22,
                loadSensitivity: 0.062,
                rollingResistance: 0.014
            },
            rear: {
                peakGripMu: 1.98,
                B: 13.8,
                C: 1.50,
                E: -0.20,
                loadSensitivity: 0.058,
                rollingResistance: 0.015
            },
            optimalTempC: 100,
            ambientTempC: 32
        },

        brakes: {
            maxBrakeForceN: 33500,
            frontBias: 0.59,
            handbrakeForceN: 8200,
            maxTempC: 1050,
            coolingRate: 0.34
        },

        aero: {
            dragCoeff: 0.72,
            frontalAreaM2: 1.52,
            downforceFrontCoeff: 1.48,
            downforceRearCoeff: 2.05,
            maxSpeedKmhTarget: 352
        },

        cameras: {
            chase:   { distance: 5.95, height: 1.62, lookAhead: 10.8, lookHeight: 0.72, baseFov: 0.88, maxFovBoost: 0.22 },
            cockpit: {
                offset: { x: 0.0, y: 0.06, z: 0.14 },
                lookAhead: 18.0,
                lookDown: -0.14,
                baseFov: 0.92,
                seatAdjust: { upM: 0.04, forwardM: 0.06, pitchExtraRad: -0.015 }
            },
            // Cámara T-Cam oficial F1 sobre el airbox mirando sobre el Halo, casco y trompa
            hood:    { offset: { x: 0.0, y: 0.42, z: -0.24 }, lookAhead: 20.0, baseFov: 0.94 },
            bumper:  { offset: { x: 0.0, y: -0.36, z: 2.84 }, lookAhead: 22.0, baseFov: 0.98 }
        }
    };
})(window.GT = window.GT || {});
