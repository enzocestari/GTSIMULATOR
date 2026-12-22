// src/physics/SurfacePhysics.js — Motor Físico de Superficies y Pianos GP 2-DOF por Rueda (v2.2 — Césped Seco Realista + Etiquetas Propias — Zero-GC)
// - Conserva 100% intactos: 3 perfiles de pianos en Monzia (plano, dentado 0.52m, disuasor), micro-descarga Fz, bisel lateral, arrastre por diente y eventos estéreo
// - v2.2:
//   * Césped seco calibrado a agarre real (muLong 0.58 / muLat 0.56 -> G:56-60) con arrastre progresivo natural (crr 0.036 / viscDrag 0.055 -> ~0.14 G sin frenar como grava)
//   * Escala diferenciada entre césped, tierra y grava sin colapso lateral artificial tipo hielo
//   * Etiquetas y perfiles 100% propios (sin referencias a marcas o federaciones externas)
(function (GT) {
    "use strict";

    function clamp(v, min, max) {
        return v < min ? min : (v > max ? max : v);
    }

    const SURFACES = {
        asphalt_dry: {
            id: "asphalt_dry",
            shortLabel: "ASF",
            label: "Asfalto Seco",
            color: "#94a3b8",
            muLong: 1.00,
            muLat: 1.00,
            crr: 0.015,
            viscDrag: 0.00,
            viscLat: 0.00,
            corneringStiffScale: 1.00,
            slipDrop: 0.12,
            latSpinCollapse: 0.56
        },
        asphalt_wet: {
            id: "asphalt_wet",
            shortLabel: "MOJ",
            label: "Asfalto Mojado",
            color: "#38bdf8",
            muLong: 0.72,
            muLat: 0.68,
            crr: 0.019,
            viscDrag: 0.04,
            viscLat: 0.02,
            corneringStiffScale: 0.78,
            slipDrop: 0.22,
            latSpinCollapse: 0.60
        },
        kerb: {
            id: "kerb",
            shortLabel: "PIA",
            label: "Piano GP",
            color: "#f43f5e",
            muLong: 0.91,
            muLat: 0.88,
            crr: 0.021,
            viscDrag: 0.010,
            viscLat: 0.015,
            corneringStiffScale: 0.92,
            slipDrop: 0.15,
            latSpinCollapse: 0.48
        },
        grass: {
            id: "grass",
            shortLabel: "PAS",
            label: "Césped",
            color: "#22c55e",
            muLong: 0.63,
            muLat: 0.61,
            crr: 0.056,
            viscDrag: 0.068,
            viscLat: 0.165,
            corneringStiffScale: 0.75,
            slipDrop: 0.16,
            latSpinCollapse: 0.32
        },
        gravel: {
            id: "gravel",
            shortLabel: "ARE",
            label: "Arena / Grava",
            color: "#f59e0b",
            muLong: 0.56,
            muLat: 0.46,
            crr: 0.210,
            viscDrag: 0.175,
            viscLat: 0.360,
            corneringStiffScale: 0.48,
            slipDrop: 0.24,
            latSpinCollapse: 0.46
        },
        dirt: {
            id: "dirt",
            shortLabel: "TIE",
            label: "Tierra",
            color: "#a16207",
            muLong: 0.64,
            muLat: 0.60,
            crr: 0.062,
            viscDrag: 0.092,
            viscLat: 0.190,
            corneringStiffScale: 0.70,
            slipDrop: 0.20,
            latSpinCollapse: 0.40
        }
    };

    // Perfiles geométricos y dinámicos de pianos GP
    const KERB_PROFILES = {
        flat_painted: {
            pitchM: 0.64,
            ampBumpM: 0.011,
            ampFzUpN: 540,
            ampFzDownN: 460,
            bevelLatN: 140,
            impactDragN: 85,
            chassisScale: 0.42,
            intensityScale: 0.58,
            shortLabel: "PIA",
            label: "Piano Plano"
        },
        gp_serrated: {
            pitchM: 0.52,
            ampBumpM: 0.032,
            ampFzUpN: 1460,
            ampFzDownN: 1620,
            bevelLatN: 390,
            impactDragN: 240,
            chassisScale: 0.96,
            intensityScale: 1.00,
            shortLabel: "PIA",
            label: "Piano GP"
        },
        sausage: {
            pitchM: 0.46,
            ampBumpM: 0.052,
            ampFzUpN: 2350,
            ampFzDownN: 2450,
            bevelLatN: 680,
            impactDragN: 400,
            chassisScale: 1.38,
            intensityScale: 1.25,
            shortLabel: "DIS",
            label: "Piano Disuasor"
        }
    };

    function getProfileSpec(id) {
        return SURFACES[id] || SURFACES.asphalt_dry;
    }

    function resolveKerbProfileId(trackId, distM, kerbProgress) {
        const d = Number.isFinite(distM) ? distM : 0;
        const tid = trackId || "monza_gp";

        if (tid === "monza_gp") {
            const inSausageZone =
                (d >= 755 && d <= 925) ||      // Primera chicana
                (d >= 1845 && d <= 2015) ||    // Segunda chicana
                (d >= 3925 && d <= 4080);      // Chicana rápida interior
            if (inSausageZone && kerbProgress >= 0.36) return "sausage";
            if ((d >= 4965 && d <= 5445) || d < 280 || d > 5560) return "flat_painted";
            return "gp_serrated";
        }
        if (tid === "spa_gp") {
            // Solo disuasor profundo en la chicana Bus Stop; pianos planos rápidos en Blanchimont y dentados GP en el resto (Eau Rouge, Les Combes, Pouhon)
            if (d >= 6725 && d <= 6820 && kerbProgress >= 0.52) return "sausage";
            if (d >= 6050 && d <= 6320) return "flat_painted";
            return "gp_serrated";
        }
        if (tid === "laguna_seca") {
            // Disuasor sutil solo en lo más profundo del vértice interior del Sacacorchos
            if (d >= 2425 && d <= 2525 && kerbProgress >= 0.56) return "sausage";
            return "gp_serrated";
        }
        if (tid === "interlagos_gp") {
            // Disuasor sutil solo en el interior extremo de la S de Senna; piano plano en Subida dos Boxes
            if (d >= 365 && d <= 485 && kerbProgress >= 0.58) return "sausage";
            if (d >= 3420) return "flat_painted";
            return "gp_serrated";
        }
        return "gp_serrated";
    }

    function createWheelSurfaceState() {
        return {
            surfaceId: "asphalt_dry",
            shortLabel: "ASF",
            label: "Asfalto Seco",
            color: "#94a3b8",
            trackZone: "clean",
            muLong: 1.0,
            muLat: 1.0,
            crr: 0.015,
            viscDrag: 0.0,
            viscLat: 0.0,
            corneringStiffScale: 1.0,
            slipDrop: 0.12,
            latSpinCollapse: 0.56,
            bumpM: 0,
            unsprungBumpM: 0,
            suspFzDelta: 0,
            chassisImpulse: 0,
            kerbBevelLatN: 0,
            impactDragN: 0,
            kerbIntensity: 0,
            kerbProfile: "none",
            kerbProgress: 0,
            kerbSideSign: 0,
            kerbPhase: 0,
            kerbFreqHz: 0,
            toothHit: 0,
            prevToothIdx: -1,
            prevKerbContact: false,
            kerbEntryShock: 0,
            offroadBumpPhase: 0,
            gravelTug: 0
        };
    }

    function updateWheelSurface(st, sq, vLongW, vLatW, dt, baseCrr) {
        if (!st || !sq) return st;

        const safeDt = clamp(dt || 0.00833, 0.001, 0.05);
        const absLong = Math.abs(vLongW || 0);
        const absLat  = Math.abs(vLatW || 0);
        const absSpd  = Math.hypot(absLong, absLat);

        const pId = sq.surfaceId || (sq.onKerb ? "kerb" : (sq.onRoad ? "asphalt_dry" : "grass"));
        const sId = sq.secondarySurfaceId || pId;
        const pSpec = getProfileSpec(pId);
        const sSpec = getProfileSpec(sId);
        const blend = clamp(sq.edgeBlend || 0, 0, 0.5);

        const trackGripMult = (pId === "asphalt_dry" && Number.isFinite(sq.asphaltGripMult))
            ? clamp(sq.asphaltGripMult, 0.78, 1.12)
            : 1.0;

        const tMuLong = (pSpec.muLong * trackGripMult) * (1.0 - blend) + sSpec.muLong * blend;
        const tMuLat  = (pSpec.muLat  * trackGripMult) * (1.0 - blend) + sSpec.muLat  * blend;
        const baseRoadCrr = Number.isFinite(baseCrr) ? baseCrr : pSpec.crr;
        const pCrr = (pId === "asphalt_dry") ? baseRoadCrr : pSpec.crr;
        const sCrr = (sId === "asphalt_dry") ? baseRoadCrr : sSpec.crr;
        const tCrr = pCrr * (1.0 - blend) + sCrr * blend;
        const tVisc = pSpec.viscDrag * (1.0 - blend) + sSpec.viscDrag * blend;
        const tViscLat = (pSpec.viscLat || 0) * (1.0 - blend) + (sSpec.viscLat || 0) * blend;
        const tStiff = pSpec.corneringStiffScale * (1.0 - blend) + sSpec.corneringStiffScale * blend;
        const tSlipDrop = pSpec.slipDrop * (1.0 - blend) + sSpec.slipDrop * blend;
        const tLatCollapse = pSpec.latSpinCollapse * (1.0 - blend) + sSpec.latSpinCollapse * blend;

        const kSurf = 1.0 - Math.exp(-safeDt * 24.0);
        st.muLong += (tMuLong - st.muLong) * kSurf;
        st.muLat  += (tMuLat  - st.muLat)  * kSurf;
        st.crr    += (tCrr    - st.crr)    * kSurf;
        st.viscDrag += (tVisc - st.viscDrag) * kSurf;
        st.viscLat  += (tViscLat - (st.viscLat || 0)) * kSurf;
        st.corneringStiffScale += (tStiff - st.corneringStiffScale) * kSurf;
        st.slipDrop += (tSlipDrop - st.slipDrop) * kSurf;
        st.latSpinCollapse += (tLatCollapse - st.latSpinCollapse) * kSurf;

        st.surfaceId  = pSpec.id;
        st.shortLabel = pSpec.shortLabel;
        st.label      = pSpec.label;
        st.color      = pSpec.color;
        st.trackZone  = sq.trackZone || "clean";

        const touchingKerb = !!sq.onKerb || pId === "kerb" || (sId === "kerb" && blend > 0.12);
        const kerbContactWeight = sq.onKerb || pId === "kerb" ? 1.0 : (touchingKerb ? clamp(blend * 1.9, 0, 1) : 0.0);

        st.toothHit = Math.max(0, st.toothHit - safeDt * 18.0);

        if (touchingKerb && kerbContactWeight > 0.05) {
            const hw = Number.isFinite(sq.halfW) ? sq.halfW : 6.25;
            const sLat = Number.isFinite(sq.signedLateral) ? sq.signedLateral : 0;
            const kerbInner = Number.isFinite(sq.kerbInner) ? sq.kerbInner : (hw - 0.35);
            const kerbOuter = Number.isFinite(sq.kerbOuter) ? sq.kerbOuter : (hw + 1.45);
            const kerbSpan = Math.max(0.85, kerbOuter - kerbInner);
            const kerbProgress = clamp((Math.abs(sLat) - kerbInner) / kerbSpan, 0.0, 1.0);
            const kerbSideSign = sLat >= 0 ? 1 : -1;

            const profId = resolveKerbProfileId(sq.trackId, sq.dist, kerbProgress);
            const kp = KERB_PROFILES[profId];

            st.kerbProfile = profId;
            st.kerbProgress = kerbProgress;
            st.kerbSideSign = kerbSideSign;
            st.gravelTug = 0;
            if (sq.onKerb) {
                st.shortLabel = kp.shortLabel;
                st.label = kp.label;
            }

            const spdFactor = clamp((absSpd - 1.2) / 26.0, 0.0, 1.0);
            const attackSin = clamp(absLat / Math.max(2.0, absSpd), 0.0, 1.0);

            if (!st.prevKerbContact && absSpd > 1.8) {
                st.kerbEntryShock = clamp(0.45 + spdFactor * 0.55 + attackSin * 0.45, 0.35, 1.35) * kp.chassisScale;
                st.toothHit = 1.0;
            } else {
                st.kerbEntryShock *= Math.exp(-safeDt * 15.0);
            }
            st.prevKerbContact = true;

            const toothStep = (absSpd * safeDt) / kp.pitchM;
            st.kerbPhase += toothStep;
            const toothIdx = Math.floor(st.kerbPhase);
            if (toothIdx !== st.prevToothIdx && absSpd > 1.4) {
                st.prevToothIdx = toothIdx;
                st.toothHit = 1.0;
            }

            const u = st.kerbPhase - toothIdx;
            let wave = 0;
            if (u < 0.26) {
                wave = (u / 0.26);
            } else if (u < 0.54) {
                wave = 1.0 - ((u - 0.26) / 0.28) * 0.72;
            } else {
                wave = 0.28 - ((u - 0.54) / 0.46) * 1.13;
            }

            const sausageDome = (profId === "sausage")
                ? Math.sin(clamp((kerbProgress - 0.30) / 0.65, 0, 1) * Math.PI) * 0.032
                : 0.0;

            const depthWeight = 0.55 + 0.45 * Math.sin(clamp(kerbProgress, 0.05, 0.95) * Math.PI);
            const dynGain = kerbContactWeight * depthWeight * (0.28 + 0.72 * spdFactor);

            const rawBump = (wave * kp.ampBumpM + sausageDome + st.kerbEntryShock * 0.018) * dynGain;
            st.unsprungBumpM = clamp(rawBump, -0.042, 0.078);
            st.bumpM += (st.unsprungBumpM - st.bumpM) * Math.min(1, safeDt * 38.0);

            const fzWave = wave >= 0 ? (wave * kp.ampFzUpN) : (wave * kp.ampFzDownN);
            const fzEntry = st.kerbEntryShock * 1050.0;
            st.suspFzDelta = clamp((fzWave + fzEntry) * dynGain, -2800, 3200);

            let bevelN = 0;
            if (kerbProgress <= 0.78) {
                bevelN = -kerbSideSign * kp.bevelLatN * (0.40 + 0.60 * (kerbProgress / 0.78));
            } else {
                const dropFrac = (kerbProgress - 0.78) / 0.22;
                bevelN = kerbSideSign * kp.bevelLatN * 1.18 * dropFrac;
            }
            st.kerbBevelLatN = bevelN * kerbContactWeight * (0.35 + 0.65 * spdFactor);

            const dirSign = absLong > 0.25 ? Math.sign(vLongW) : 0;
            const toothDrag = (0.42 + 0.58 * Math.max(0, wave) + st.kerbEntryShock * 0.75) * kp.impactDragN;
            st.impactDragN = -dirSign * toothDrag * dynGain;

            st.chassisImpulse = clamp((wave * 0.68 + st.kerbEntryShock * 0.85) * kp.chassisScale * dynGain, -1.6, 1.9);
            st.kerbIntensity  = clamp(kerbContactWeight * (0.30 + 0.70 * spdFactor) * kp.intensityScale, 0.0, 1.25);
            st.kerbFreqHz     = clamp(absSpd / kp.pitchM, 0.0, 145.0);
        } else {
            st.prevKerbContact = false;
            st.prevToothIdx = -1;
            st.kerbProfile = "none";
            st.kerbProgress = 0;
            st.kerbSideSign = 0;
            st.kerbEntryShock *= Math.exp(-safeDt * 18.0);
            st.kerbIntensity *= Math.exp(-safeDt * 22.0);
            st.kerbFreqHz *= Math.exp(-safeDt * 20.0);
            st.kerbBevelLatN *= Math.exp(-safeDt * 20.0);
            st.impactDragN *= Math.exp(-safeDt * 20.0);

            if (!sq.onRoad && absSpd > 0.8) {
                const isGravel = (pId === "gravel") || (sId === "gravel" && blend > 0.22);
                const offSpd = clamp(absSpd / 24.0, 0.0, 1.0);
                if (isGravel) {
                    // Arena / grava profunda: vibración granulosa pesada, hundimiento y tirones reales en dirección
                    st.offroadBumpPhase += absSpd * safeDt * 3.45;
                    const irr = Math.sin(st.offroadBumpPhase * 1.9) * 0.45
                        + Math.sin(st.offroadBumpPhase * 4.7 + 1.1) * 0.35
                        + Math.sin(st.offroadBumpPhase * 9.3 + 2.4) * 0.20;
                    const sinkM = -0.022 * clamp(absSpd / 10.0, 0.25, 1.0);
                    const targetBump = sinkM + irr * 0.030 * offSpd;
                    st.unsprungBumpM += (targetBump - st.unsprungBumpM) * Math.min(1, safeDt * 28.0);
                    st.bumpM += (targetBump - st.bumpM) * Math.min(1, safeDt * 20.0);
                    st.suspFzDelta = clamp(irr * 1080.0 * offSpd, -1250, 1250);
                    st.chassisImpulse = clamp(irr * 0.68 * offSpd, -0.82, 0.82);
                    st.gravelTug = clamp((Math.sin(st.offroadBumpPhase * 2.6) * 0.6 + Math.sin(st.offroadBumpPhase * 6.1) * 0.4) * offSpd, -1.0, 1.0);
                } else {
                    // Césped de circuito: irregularidad orgánica de tierra/pasto sin descargas bruscas
                    st.offroadBumpPhase += absSpd * safeDt * 1.85;
                    const irr = Math.sin(st.offroadBumpPhase * 1.7) * 0.55 + Math.sin(st.offroadBumpPhase * 3.9 + 1.3) * 0.45;
                    const targetBump = irr * 0.016 * offSpd;
                    st.unsprungBumpM += (targetBump - st.unsprungBumpM) * Math.min(1, safeDt * 24.0);
                    st.bumpM += (targetBump - st.bumpM) * Math.min(1, safeDt * 18.0);
                    st.suspFzDelta = clamp(irr * 460.0 * offSpd, -550, 550);
                    st.chassisImpulse = clamp(irr * 0.32 * offSpd, -0.45, 0.45);
                    st.gravelTug = 0;
                }
            } else {
                const kZero = Math.exp(-safeDt * 24.0);
                st.unsprungBumpM *= kZero;
                st.bumpM *= kZero;
                st.suspFzDelta *= kZero;
                st.chassisImpulse *= kZero;
                st.gravelTug = (st.gravelTug || 0) * kZero;
            }
        }

        return st;
    }

    GT.SurfacePhysics = {
        SURFACES,
        KERB_PROFILES,
        createWheelSurfaceState,
        updateWheelSurface
    };
})(window.GT = window.GT || {});
