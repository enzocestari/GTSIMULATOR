// data/vehicles/gt_f1_apex.js — Ficha Técnica y Física Independiente (GT-F1 Apex '26 — V10 18.500 RPM, v2.0 Calibración Real F1)
// - Motor 3.0L V10 atmosférico F1 (985 CV @ 17.800 RPM, corte 19.000 RPM) con banco de audio V10 4 bandas .ogg
// - Caja secuencial F1 de 8 marchas cerradas calibrada 1:1 (1ª 112 km/h -> 8ª 356 km/h, 0-100 en ~2.3s, 0-200 en ~4.8s)
// - Misma física por rueda (SurfacePhysics + Pacejka TireModel + 2-DOF) que el Ferrari F40 + efecto suelo Venturi F1 (4.5G), dirección directa para batalla larga (3.48 m) y frenos carbono-carbono 5G
(function (GT) {
    "use strict";

    GT.VehicleSpecs = GT.VehicleSpecs || {};

    GT.VehicleSpecs.gt_f1_apex = {
        id: "gt_f1_apex",
        maker: "ONOKI",
        model: "F1-26 V10",
        year: 2026,
        country: "ONK",
        category: "Gr.X • ONK Fórmula V10",
        pp: 968.0,
        description: "Monoplaza oficial ONOKI Games • Motor 3.0L V10 a 18.500 RPM, efecto suelo Venturi y neumáticos Pirton Slick",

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
            weightDistributionFront: 0.47,
            comHeightM: 0.26,
            rollCenterOffsetY: -0.18,
            pitchCenterOffsetY: -0.16,
            accelPitchGain: 0.004,
            brakePitchGain: 0.011
        },

        fuel: {
            capacityL: 110
        },

        engine: {
            name: "3.0L V10 ONK-F1 Atmosférico",
            displacementCc: 2998,
            powerHp: 985,
            powerRpm: 17800,
            maxTorqueNm: 398,
            torqueRpm: 14500,
            idleRpm: 4200,
            redlineRpm: 18500,
            revLimiterRpm: 19000,
            engineBrakingNm: 175,
            f1LaunchMap: true,
            turbo: {
                enabled: false,
                maxBoostBar: 0.0,
                spoolRpmStart: 9000,
                spoolUpRate: 5.0,
                spoolDownRate: 8.0,
                boostTorqueGain: 0.0
            },
            torqueCurve: [
                [4000,  235],
                [6500,  288],
                [9000,  338],
                [11500, 372],
                [14500, 398],
                [16500, 392],
                [17800, 378],
                [18500, 352],
                [19100, 125]
            ]
        },

        drivetrain: {
            type: "RWD",
            frontTorqueSplit: 0.0,
            // Relación final + 8 marchas cerradas F1 exactas (1ª 112 km/h, 2ª 144, 3ª 178, 4ª 212, 5ª 246, 6ª 282, 7ª 318, 8ª 356 km/h @ 18.500 RPM)
            finalDrive: 7.05,
            efficiency: 0.94,
            shiftTimeSec: 0.022,
            downshiftTimeSec: 0.032,
            shiftCooldownSec: 0.064,
            brakeDownshiftCooldownSec: 0.068,
            lsdLockFactor: 0.64,
            gearRatios: [3.180, 2.474, 2.001, 1.679, 1.447, 1.262, 1.120, 1.000],
            reverseRatio: -3.20,
            autoShiftUpRpm: 18200,
            autoShiftUpMinRpm: 11200,
            autoShiftDownRpm: 10200,
            autoShiftDownBrakeRpm: 13800,
            brakeDownshiftMaxLandRpm: 16200,
            revMatchBlipRpm: 920
        },

        suspension: {
            front: {
                restLengthM: 0.28,
                maxTravelM: 0.095,
                stiffnessNPerM: 128000,
                dampingBump: 6900,
                dampingRebound: 9500,
                antiRollStiffness: 36500
            },
            rear: {
                restLengthM: 0.28,
                maxTravelM: 0.095,
                stiffnessNPerM: 142000,
                dampingBump: 7500,
                dampingRebound: 10400,
                antiRollStiffness: 38000
            }
        },

        steering: {
            // Dirección filosa calibrada para batalla F1 de 3.48 m: horquillas cerradas al límite y precisión quirúrgica a 330 km/h
            minAngleDeg: 6.4,
            baseAngleDeg: 30.0,
            speedScaleKmh: 112.0,
            speedExponent: 1.38,
            maxAngleDeg: 33.0,
            highSpeedAngleDeg: 7.2,
            speedSensitivityStartKmh: 68,
            speedSensitivityFullKmh: 335,
            ackermannFactor: 0.22,
            steerRateRadPerSec: 11.2,
            selfAlignTorqueFactor: 0.38
        },

        wheels: [
            { id: "FL", axle: "front", side: -1, pos: { x: -0.820, y: -0.06, z:  1.760 }, radiusM: 0.360, widthM: 0.310, steerable: true,  driven: false },
            { id: "FR", axle: "front", side:  1, pos: { x:  0.820, y: -0.06, z:  1.760 }, radiusM: 0.360, widthM: 0.310, steerable: true,  driven: false },
            { id: "RL", axle: "rear",  side: -1, pos: { x: -0.790, y: -0.06, z: -1.720 }, radiusM: 0.360, widthM: 0.405, steerable: false, driven: true  },
            { id: "RR", axle: "rear",  side:  1, pos: { x:  0.790, y: -0.06, z: -1.720 }, radiusM: 0.360, widthM: 0.405, steerable: false, driven: true  }
        ],

        tires: {
            compound: "PIRTON Slick C4",
            front: {
                peakGripMu: 2.04,
                B: 14.4,
                C: 1.50,
                E: -0.22,
                loadSensitivity: 0.055,
                rollingResistance: 0.014
            },
            rear: {
                peakGripMu: 2.02,
                B: 14.0,
                C: 1.50,
                E: -0.20,
                loadSensitivity: 0.054,
                rollingResistance: 0.015
            },
            optimalTempC: 98,
            ambientTempC: 32
        },

        brakes: {
            maxBrakeForceN: 36500,
            frontBias: 0.58,
            handbrakeForceN: 8400,
            maxTempC: 1080,
            coolingRate: 0.36
        },

        aero: {
            groundEffectFloor: true,
            dragCoeff: 0.74,
            frontalAreaM2: 1.52,
            downforceFrontCoeff: 1.95,
            downforceRearCoeff: 2.15,
            maxSpeedKmhTarget: 356
        },

        cameras: {
            chase:   { distance: 5.95, height: 1.62, lookAhead: 10.8, lookHeight: 0.72, baseFov: 0.88, maxFovBoost: 0.22 },
            cockpit: {
                offset: { x: 0.0, y: 0.06, z: 0.14 },
                lookAhead: 18.0,
                lookDown: -0.14,
                baseFov: 0.94,
                seatAdjust: { upM: 0.04, forwardM: 0.06, pitchExtraRad: -0.015 }
            },
            hood:    { offset: { x: 0.0, y: 0.46, z: -0.32 }, lookAhead: 20.0, baseFov: 0.94 },
            bumper:  { offset: { x: 0.0, y: -0.36, z: 2.84 }, lookAhead: 22.0, baseFov: 0.98 }
        }
    };
})(window.GT = window.GT || {});
