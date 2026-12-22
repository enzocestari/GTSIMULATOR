// src/physics/TireModel.js — Modelo de Neumáticos Pacejka Combinado (v2.4 — Fix Falso Patinamiento Sin Pedales + Elipse Combinada Real)
// - Conserva Magic Formula, sensibilidad de carga, curva térmica, 3 compuestos PIRTON (S/M/H), desgaste con tire cliff y ABS consciente de fuerza lateral
// - v2.4:
//   * Separa tracción positiva (`isPropelling`) de freno motor (`engineBrakingNm`): elimina el falso P:54 y `spinning` rodando sin pedales sobre césped
//   * `tractionLoss` refleja patinamiento físico real: exceso de tracción, bloqueo en frenada o deriva lateral real por encima del ángulo pico (~10.3°)
//   * `speedFloor = 1.8 m/s` para ángulo de deriva más fiel en chicanas lentas y maniobras en calle de boxes (100% Zero-GC)
(function (GT) {
    "use strict";

    function magicFormula(x, B, C, E) {
        const bx = B * x;
        return Math.sin(C * Math.atan(bx - E * (bx - Math.atan(bx))));
    }

    function clamp(v, min, max) {
        return v < min ? min : (v > max ? max : v);
    }

    const TIRE_COMPOUNDS = {
        soft: {
            id: "soft",
            code: "S",
            label: "Blandas",
            color: "#ef4444",
            gripMult: 1.08,
            stiffMult: 1.05,
            wearRate: 1.55,
            optimalTempC: 88,
            warmUpRate: 1.25
        },
        medium: {
            id: "medium",
            code: "M",
            label: "Medias",
            color: "#facc15",
            gripMult: 1.00,
            stiffMult: 1.00,
            wearRate: 1.00,
            optimalTempC: 85,
            warmUpRate: 1.00
        },
        hard: {
            id: "hard",
            code: "H",
            label: "Duras",
            color: "#f8fafc",
            gripMult: 0.93,
            stiffMult: 0.95,
            wearRate: 0.62,
            optimalTempC: 82,
            warmUpRate: 0.80
        }
    };

    const _result = {
        fLong: 0,
        fLongContact: 0,
        fLat: 0,
        fRoll: 0,
        maxLongForce: 0,
        maxLatForce: 0,
        gripPct: 100,
        tractionLoss: 0,
        slipAngleRad: 0,
        saturation: 0,
        totalSlip: 0,
        wearFactor: 1.0,
        absActive: false,
        locked: false,
        spinning: false
    };

    const TireModel = {
        COMPOUNDS: TIRE_COMPOUNDS,

        getCompound(id) {
            return TIRE_COMPOUNDS[id] || TIRE_COMPOUNDS.medium;
        },

        /**
         * Calcula fuerzas longitudinales, laterales y de rodadura en el plano de la rueda.
         * 100% Zero-GC y retrocompatible si se llama sin `compoundId`, `wear` o campos extendidos.
         */
        computeForces(p) {
            const out = _result;
            const fz = p.fz;

            if (!fz || fz <= 5) {
                out.fLong = 0;
                out.fLongContact = 0;
                out.fLat = 0;
                out.fRoll = 0;
                out.maxLongForce = 0;
                out.maxLatForce = 0;
                out.gripPct = 0;
                out.tractionLoss = 0;
                out.slipAngleRad = 0;
                out.saturation = 0;
                out.totalSlip = 0;
                out.wearFactor = 1.0;
                out.absActive = false;
                out.locked = false;
                out.spinning = false;
                return out;
            }

            const spec = p.tireSpec;
            const comp = TIRE_COMPOUNDS[p.compoundId] || TIRE_COMPOUNDS.medium;
            const wear = clamp(p.wear || 0, 0.0, 1.0);
            const vLong = p.vLong || 0;
            const vLat = p.vLat || 0;
            const absVLong = Math.abs(vLong);

            // 1. Sensibilidad a la carga normal (mayor Fz reduce levemente el mu efectivo)
            const loadNorm = Math.max(0.25, fz / 3200.0);
            const loadSens = spec.loadSensitivity || 0.08;
            const loadFactor = clamp(1.0 - loadSens * (loadNorm - 1.0), 0.72, 1.14);

            // 2. Curva térmica real (óptima según compuesto / especificación del vehículo)
            const optT = p.optimalTempC || comp.optimalTempC || 85;
            const tempC = (p.tempC !== undefined) ? p.tempC : optT;
            let tempFactor = 1.0;
            if (tempC < optT) {
                tempFactor = clamp(0.86 + 0.14 * ((tempC - 30) / Math.max(10, optT - 30)), 0.84, 1.0);
            } else if (tempC > optT + 14) {
                tempFactor = clamp(1.0 - ((tempC - (optT + 14)) / 42.0) * 0.22, 0.76, 1.0);
            }

            // 3. Degradación física por desgaste (caída gradual hasta 65% + precipicio "tire cliff" en el último 35%)
            let wearGripFactor = 1.0;
            if (wear <= 0.65) {
                wearGripFactor = 1.0 - wear * 0.14;
            } else {
                const cliff = (wear - 0.65) / 0.35;
                wearGripFactor = 0.909 - cliff * cliff * 0.289;
            }
            wearGripFactor = clamp(wearGripFactor, 0.62, 1.0);
            const wearStiffFactor = clamp(1.0 - wear * 0.22, 0.76, 1.0);

            // 4. Adherencia longitudinal y lateral diferenciadas por superficie (SurfacePhysics)
            const baseSurf = (p.surfaceGrip !== undefined) ? p.surfaceGrip : 1.0;
            const surfLong = (p.surfaceGripLong !== undefined) ? p.surfaceGripLong : baseSurf;
            const surfLat  = (p.surfaceGripLat  !== undefined) ? p.surfaceGripLat  : baseSurf;

            const absWheelSlip = Math.abs(p.wheelSlipRatio || 0);
            const slipDrop = (p.slipDropFactor !== undefined) ? p.slipDropFactor : 0.12;
            const latSpinCollapse = (p.latSpinCollapse !== undefined) ? p.latSpinCollapse : 0.56;

            const kineticLongFactor = 1.0 - slipDrop * clamp((absWheelSlip - 0.14) / 0.50, 0.0, 1.0);
            const spinLatFactor = 1.0 - latSpinCollapse * clamp((absWheelSlip - 0.12) / 0.65, 0.0, 1.0);

            const baseMu = spec.peakGripMu * comp.gripMult * wearGripFactor * loadFactor * tempFactor;
            const maxLongForce = Math.max(40, fz * baseMu * surfLong * kineticLongFactor);
            const maxLatForce  = Math.max(40, fz * baseMu * surfLat  * spinLatFactor);

            // 5. Fuerza lateral pura por Fórmula Mágica de Pacejka
            const speedFloor = Math.max(absVLong, 1.8);
            const slipAngleRad = Math.atan2(-vLat, speedFloor);
            const absSlipAngle = Math.abs(slipAngleRad);

            const stiffScale = (p.corneringStiffScale !== undefined)
                ? p.corneringStiffScale
                : clamp(0.45 + 0.55 * surfLat, 0.48, 1.05);
            const bEff = (spec.B || 10.0) * stiffScale * comp.stiffMult * wearStiffFactor;
            const cEff = spec.C || 1.40;
            const eEff = (spec.E !== undefined) ? spec.E : -0.30;

            const lowSpeedFade = clamp(Math.hypot(vLong, vLat) / 0.40, 0.0, 1.0);
            let fLatRaw = magicFormula(slipAngleRad, bEff, cEff, eEff) * maxLatForce * lowSpeedFade;

            if (p.handbrakeActive) {
                fLatRaw *= 0.44;
            }

            // 6. Demanda longitudinal: tracción positiva vs freno motor + frenado + ABS combinado
            const driveForce = p.driveForce || 0;
            let brakeMag = Math.max(0, p.brakeMag || 0);
            let absActive = false;
            let locked = false;
            let spinning = false;

            const vSign = absVLong > 0.06
                ? Math.sign(vLong)
                : (Math.abs(driveForce) > 5 ? Math.sign(driveForce) : 0);

            // Distingue aceleración real de retención de motor (engine braking tiene signo opuesto a vLong)
            const isPropelling = (absVLong < 0.35)
                ? (Math.abs(driveForce) > 80)
                : ((driveForce * vSign) > 80);

            const latFrac = clamp(Math.abs(fLatRaw) / maxLatForce, 0.0, 0.96);
            const availLongForBrake = maxLongForce * Math.sqrt(Math.max(0.10, 1.0 - latFrac * latFrac * 0.82));

            if (brakeMag > 10 && absVLong > 0.35) {
                if (p.absEnabled && !p.handbrakeActive) {
                    const absLimit = availLongForBrake * 0.92;
                    if (brakeMag > absLimit) {
                        brakeMag = absLimit;
                        absActive = true;
                    }
                } else if (brakeMag > maxLongForce * 1.04) {
                    locked = true;
                    brakeMag = maxLongForce * 0.78;
                    fLatRaw *= 0.24;
                }
            }

            const brakeForceSigned = (absVLong > 0.04) ? (-vSign * brakeMag) : 0;
            const fLongCmd = driveForce + brakeForceSigned;

            if (isPropelling && Math.abs(driveForce) > maxLongForce * 1.02 && brakeMag < 50) {
                spinning = true;
            }

            // 7. Elipse de fricción combinada
            let fLongContact = fLongCmd;
            let fLat = fLatRaw;
            const normLong = fLongContact / maxLongForce;
            const normLat  = fLat / maxLatForce;
            const combinedNorm = Math.hypot(normLong, normLat);

            if (combinedNorm > 1.0) {
                const inv = 1.0 / combinedNorm;
                fLongContact *= inv;
                fLat         *= inv;
                if (isPropelling && Math.abs(driveForce) > maxLongForce * 0.90 && brakeMag < 50) {
                    spinning = true;
                }
            }

            // 8. Resistencia de rodadura real por superficie (F_roll = Fz * Crr)
            const crr = (p.rollingResistanceCoeff !== undefined)
                ? p.rollingResistanceCoeff
                : (spec.rollingResistance || 0.015);
            const rollSpeedFade = clamp(absVLong / 0.25, 0.0, 1.0);
            const fRoll = (absVLong > 0.02) ? (-Math.sign(vLong) * fz * crr * rollSpeedFade) : 0;

            // 9. Telemetría física de agarre disponible (%) y pérdida real de tracción (0..1)
            const effSurfaceGrip = (surfLong * kineticLongFactor * 0.55 + surfLat * spinLatFactor * 0.45)
                * tempFactor * wearGripFactor * comp.gripMult;
            const gripPct = clamp(Math.round(effSurfaceGrip * 100), 0, 110);

            // Solo cuenta exceso de demanda bajo aceleración real o frenada al límite (nunca por freno motor rodando libre)
            let excessDemandLoss = 0.0;
            if (isPropelling) {
                const absDrive = Math.abs(driveForce);
                excessDemandLoss = clamp((absDrive - Math.abs(fLongContact)) / Math.max(280, absDrive), 0.0, 1.0);
            } else if (brakeMag > 160 && brakeMag > availLongForBrake * 0.94) {
                excessDemandLoss = clamp((brakeMag - Math.abs(fLongContact)) / Math.max(300, brakeMag), 0.0, 0.65);
            }

            const slipLoss = clamp((absWheelSlip - 0.11) / 0.72, 0.0, 1.0);
            // Deriva lateral real más allá del ángulo pico (~10.3° = 0.18 rad) en movimiento
            const latSlideLoss = (absVLong > 3.0)
                ? clamp((absSlipAngle - 0.18) / 0.44, 0.0, 0.70) * clamp((absVLong - 3.0) / 8.0, 0.0, 1.0)
                : 0.0;
            const tractionLoss = locked ? 1.0 : clamp(Math.max(excessDemandLoss, slipLoss, latSlideLoss), 0.0, 1.0);

            out.fLong = fLongContact + fRoll;
            out.fLongContact = fLongContact;
            out.fLat = fLat;
            out.fRoll = fRoll;
            out.maxLongForce = maxLongForce;
            out.maxLatForce = maxLatForce;
            out.gripPct = gripPct;
            out.tractionLoss = tractionLoss;
            out.slipAngleRad = slipAngleRad;
            out.saturation = clamp(combinedNorm, 0.0, 1.35);
            out.totalSlip = absSlipAngle + Math.min(1.4, absWheelSlip) * 0.35 + (locked ? 0.5 : 0);
            out.wearFactor = wearGripFactor;
            out.absActive = absActive;
            out.locked = locked;
            out.spinning = spinning;
            return out;
        }
    };

    GT.TIRE_COMPOUNDS = TIRE_COMPOUNDS;
    GT.TireModel = TireModel;
})(window.GT = window.GT || {});
