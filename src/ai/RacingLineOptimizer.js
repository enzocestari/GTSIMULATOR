// src/ai/RacingLineOptimizer.js — IA Autónoma de Trazada Óptima (Multi-Grid Mínima Curvatura + Late-Apex por Auto + Guía Principiantes)
(function (GT) {
    "use strict";

    class RacingLineOptimizer {
        static solve(samples, totalLength, vehicleSpec = null) {
            const N = samples ? samples.length : 0;
            if (N < 24) return { optimalLapSec: 0, solvedMs: 0 };

            const tStart = (typeof performance !== "undefined") ? performance.now() : Date.now();
            const vSpec = vehicleSpec || {};
            const mass    = vSpec.chassis?.massKg || 1100;
            const carW    = vSpec.chassis?.widthM || 1.97;
            const muF     = vSpec.tires?.front?.peakGripMu || 1.24;
            const muR     = vSpec.tires?.rear?.peakGripMu  || 1.38;
            const clTotal = (vSpec.aero?.downforceFrontCoeff || 0.18) + (vSpec.aero?.downforceRearCoeff || 0.42);
            const cd      = vSpec.aero?.dragCoeff || 0.34;
            const area    = vSpec.aero?.frontalAreaM2 || 1.88;
            const maxBrkF = vSpec.brakes?.maxBrakeForceN || 16800;
            const powerHp = vSpec.engine?.powerHp || 478;
            const vmaxKmh = vSpec.aero?.maxSpeedKmhTarget || 326;
            const isRwd   = (vSpec.drivetrain?.type || "RWD") === "RWD";

            const g = 9.81;
            const kAero = (0.5 * 1.225 * clTotal * area) / mass;
            const kDrag = (0.5 * 1.225 * cd * area) / mass;
            const muLat = Math.min(muF, muR) * 0.90;
            const muBrk = (muF * 0.62 + muR * 0.38) * 0.86;
            const vmaxMs = vmaxKmh / 3.6;

            const aeroStyle = Math.max(0, Math.min(1, (kAero - 0.0005) / 0.0028));
            const powerToGrip = (powerHp / mass) / Math.max(0.8, muR * (1.0 + aeroStyle * 0.6));
            const lateApexGain = Math.max(0, Math.min(1.15, (isRwd ? 0.72 : 0.28) * (powerToGrip / 0.35) * (1.0 - aeroStyle * 0.55)));

            // 1. Límites laterales físicos incluyendo aprovechamiento automático de pianos reales
            const kerbUse = 0.45 + 0.35 * aeroStyle;
            const edgePad = carW * 0.50 + 0.16;
            const xs = new Float64Array(N), zs = new Float64Array(N);
            const rx = new Float64Array(N), rz = new Float64Array(N);
            const limL = new Float64Array(N), limR = new Float64Array(N);

            for (let i = 0; i < N; i++) {
                const s = samples[i];
                xs[i] = s.pos.x; zs[i] = s.pos.z;
                rx[i] = s.right.x; rz[i] = s.right.z;
                limL[i] = -Math.max(1.8, s.halfW - edgePad + (s.hasKerbL ? kerbUse : 0));
                limR[i] =  Math.max(1.8, s.halfW - edgePad + (s.hasKerbR ? kerbUse : 0));
            }

            const upsampleCircular = (arr, Mnew) => {
                const Mold = arr.length, out = new Float64Array(Mnew);
                for (let i = 0; i < Mnew; i++) {
                    const f = (i / Mnew) * Mold, i0 = Math.floor(f) % Mold, i1 = (i0 + 1) % Mold, t = f - Math.floor(f);
                    out[i] = arr[i0] + (arr[i1] - arr[i0]) * t;
                }
                return out;
            };

            // 2. Optimizador Iterativo SOR de Mínima Curvatura (Energía Biharmónica + Longitud)
            const solveGrid = (M, iters, alphaInit, lamLen, weights, omega) => {
                const cx = new Float64Array(M), cz = new Float64Array(M);
                const nx = new Float64Array(M), nz = new Float64Array(M);
                const lo = new Float64Array(M), hi = new Float64Array(M);
                const alpha = new Float64Array(M), px = new Float64Array(M), pz = new Float64Array(M);

                for (let i = 0; i < M; i++) {
                    const idx = Math.floor((i / M) * N) % N;
                    cx[i] = xs[idx]; cz[i] = zs[idx];
                    nx[i] = rx[idx]; nz[i] = rz[idx];
                    lo[i] = limL[idx]; hi[i] = limR[idx];
                    let a = alphaInit ? alphaInit[i] : 0;
                    if (a < lo[i]) a = lo[i]; else if (a > hi[i]) a = hi[i];
                    alpha[i] = a; px[i] = cx[i] + a * nx[i]; pz[i] = cz[i] + a * nz[i];
                }

                for (let it = 0; it < iters; it++) {
                    for (let i = 0; i < M; i++) {
                        const im2 = (i - 2 + M) % M, im1 = (i - 1 + M) % M;
                        const ip1 = (i + 1) % M,     ip2 = (i + 2) % M;
                        const wm = weights ? weights[im1] : 1.0;
                        const wc = weights ? weights[i]   : 1.0;
                        const wp = weights ? weights[ip1] : 1.0;

                        const cxi = cx[i], czi = cz[i];
                        const r1x = px[im2] - 2.0 * px[im1] + cxi, r1z = pz[im2] - 2.0 * pz[im1] + czi;
                        const r2x = px[im1] - 2.0 * cxi + px[ip1], r2z = pz[im1] - 2.0 * czi + pz[ip1];
                        const r3x = cxi - 2.0 * px[ip1] + px[ip2], r3z = czi - 2.0 * pz[ip1] + pz[ip2];
                        const lsx = 2.0 * cxi - px[im1] - px[ip1], lsz = 2.0 * czi - pz[im1] - pz[ip1];

                        const num = -((wm * r1x - 2.0 * wc * r2x + wp * r3x + lamLen * lsx) * nx[i] +
                                      (wm * r1z - 2.0 * wc * r2z + wp * r3z + lamLen * lsz) * nz[i]);
                        const den = wm + 4.0 * wc + wp + 2.0 * lamLen;
                        let aNew = alpha[i] + omega * (num / den - alpha[i]);
                        if (aNew < lo[i]) aNew = lo[i]; else if (aNew > hi[i]) aNew = hi[i];
                        alpha[i] = aNew; px[i] = cxi + aNew * nx[i]; pz[i] = czi + aNew * nz[i];
                    }
                }
                return { alpha, px, pz };
            };

            // 3. Multi-Grid de 3 Niveles (Grueso -> Medio -> Fino)
            const g1 = solveGrid(120, 180, null, 0.0020, null, 1.35);
            const g2 = solveGrid(240, 200, upsampleCircular(g1.alpha, 240), 0.0020, null, 1.35);
            const g3 = solveGrid(480, 180, upsampleCircular(g2.alpha, 480), 0.0020, null, 1.28);

            // 4. Refinamiento Asimétrico por Vehículo (Ápex Tardío en salidas de curva)
            const M3 = 480, curv3 = new Float64Array(M3);
            for (let i = 0; i < M3; i++) {
                const im = (i - 2 + M3) % M3, ip = (i + 2) % M3;
                const ax = g3.px[i] - g3.px[im], az = g3.pz[i] - g3.pz[im];
                const bx = g3.px[ip] - g3.px[i], bz = g3.pz[ip] - g3.pz[i];
                const cx_ = g3.px[ip] - g3.px[im], cz_ = g3.pz[ip] - g3.pz[im];
                curv3[i] = (2.0 * Math.abs(ax * bz - az * bx)) / Math.max(1e-3, Math.hypot(ax, az) * Math.hypot(bx, bz) * Math.hypot(cx_, cz_));
            }
            const w3 = new Float64Array(M3);
            for (let i = 0; i < M3; i++) {
                const cPrev = curv3[(i - 2 + M3) % M3], cNext = curv3[(i + 2) % M3];
                if (cPrev > cNext && curv3[i] > 0.0035) w3[i] = 1.0 + lateApexGain * Math.min(1.6, (cPrev - cNext) * 260.0);
                else if (cNext > cPrev && curv3[i] > 0.0035) w3[i] = Math.max(0.62, 1.0 - lateApexGain * 0.22);
                else w3[i] = 1.0;
            }
            const gFinal = solveGrid(M3, 95, g3.alpha, 0.0022, w3, 1.22);

            const alphaFull = upsampleCircular(gFinal.alpha, N), tmpA = new Float64Array(N);
            for (let pass = 0; pass < 4; pass++) {
                for (let i = 0; i < N; i++) {
                    let v = alphaFull[(i - 1 + N) % N] * 0.25 + alphaFull[i] * 0.50 + alphaFull[(i + 1) % N] * 0.25;
                    if (v < limL[i]) v = limL[i]; else if (v > limR[i]) v = limR[i];
                    tmpA[i] = v;
                }
                for (let i = 0; i < N; i++) alphaFull[i] = tmpA[i];
            }

            // 5. Curvatura real de la trayectoria óptima + Detección automática de Ápex
            const optX = new Float64Array(N), optZ = new Float64Array(N), ds = new Float64Array(N);
            for (let i = 0; i < N; i++) { optX[i] = xs[i] + rx[i] * alphaFull[i]; optZ[i] = zs[i] + rz[i] * alphaFull[i]; }
            for (let i = 0; i < N; i++) { const inx = (i + 1) % N; ds[i] = Math.max(0.5, Math.hypot(optX[inx] - optX[i], optZ[inx] - optZ[i])); }

            const kOpt = new Float64Array(N), cStep = Math.max(2, Math.round(N / 360));
            for (let i = 0; i < N; i++) {
                const i0 = (i - cStep + N) % N, i2 = (i + cStep) % N;
                const ax = optX[i] - optX[i0], az = optZ[i] - optZ[i0];
                const bx = optX[i2] - optX[i], bz = optZ[i2] - optZ[i];
                const cx_ = optX[i2] - optX[i0], cz_ = optZ[i2] - optZ[i0];
                kOpt[i] = Math.min(1.0 / 15.0, (2.0 * Math.abs(ax * bz - az * bx)) / Math.max(1e-3, Math.hypot(ax, az) * Math.hypot(bx, bz) * Math.hypot(cx_, cz_)));
            }
            const tmpK = new Float64Array(N);
            for (let pass = 0; pass < 4; pass++) {
                for (let i = 0; i < N; i++) tmpK[i] = kOpt[(i - 1 + N) % N] * 0.25 + kOpt[i] * 0.50 + kOpt[(i + 1) % N] * 0.25;
                for (let i = 0; i < N; i++) kOpt[i] = tmpK[i];
            }

            const isApex = new Uint8Array(N), apexWin = Math.max(4, Math.round(N / 180));
            for (let i = 0; i < N; i++) {
                if (kOpt[i] < 0.0065) continue;
                let peak = true;
                for (let off = -apexWin; off <= apexWin; off++) {
                    if (off !== 0 && kOpt[(i + off + N) % N] > kOpt[i]) { peak = false; break; }
                }
                if (peak) isApex[i] = 1;
            }

            // 6. Velocidad límite por curva + Frenado retrógrado + Aceleración directa
            const vCurve = new Float64Array(N);
            for (let i = 0; i < N; i++) {
                const ba = Math.abs(samples[i].bankRad || 0), den = kOpt[i] - muLat * kAero;
                vCurve[i] = den > 1e-4 ? Math.min(vmaxMs, Math.sqrt(Math.max(12.0, (muLat * g * Math.cos(ba) + g * Math.sin(ba) * 0.75) / den))) : vmaxMs;
            }

            const vSafe = new Float64Array(vCurve), mustBrake = new Uint8Array(N), cornerAheadKmh = new Float64Array(N);
            for (let i = 0; i < N; i++) cornerAheadKmh[i] = vCurve[i] * 3.6;

            for (let pass = 0; pass < 2; pass++) {
                for (let i = N - 1; i >= 0; i--) {
                    const inx = (i + 1) % N, vN = vSafe[inx];
                    const aDecel = (Math.min(maxBrkF / mass, muBrk * (g + kAero * vN * vN)) + kDrag * vN * vN) * 0.84;
                    const vBack = Math.sqrt(vN * vN + 2.0 * aDecel * ds[i]);
                    if (vBack < vSafe[i] - 0.10) {
                        vSafe[i] = vBack; mustBrake[i] = 1;
                        cornerAheadKmh[i] = Math.min(cornerAheadKmh[inx], vCurve[inx] * 3.6);
                    } else {
                        mustBrake[i] = (vCurve[i] < vmaxMs * 0.72 && vCurve[inx] < vCurve[i]) ? 1 : 0;
                        cornerAheadKmh[i] = vCurve[i] * 3.6;
                    }
                }
            }

            const pW = powerHp * 735.5 * 0.86, vLap = new Float64Array(vSafe);
            for (let pass = 0; pass < 2; pass++) {
                for (let i = 0; i < N; i++) {
                    const inx = (i + 1) % N, vC = Math.max(5.0, vLap[i]);
                    const aAcc = Math.min(muR * g * 0.92, pW / (mass * vC)) - kDrag * vC * vC;
                    const vFwd = Math.min(vmaxMs, Math.sqrt(Math.max(0, vC * vC + 2.0 * Math.max(0.15, aAcc) * ds[i])));
                    if (vFwd < vLap[inx]) vLap[inx] = vFwd;
                }
            }

            let optimalLapSec = 0;
            for (let i = 0; i < N; i++) {
                const s = samples[i];
                s.racingLat = alphaFull[i]; s.optX = optX[i]; s.optZ = optZ[i];
                s.optCurv = kOpt[i]; s.isApex = isApex[i] === 1;
                s.targetKmh = vSafe[i] * 3.6;
                s.cornerKmh = Math.max(45, Math.round(cornerAheadKmh[i] / 5) * 5);
                s.mustBrake = mustBrake[i] === 1;
                s.aiMaxArrivalKmh = vLap[i] * 3.6;
                optimalLapSec += ds[i] / Math.max(2.0, vLap[i]);
            }

            const solvedMs = ((typeof performance !== "undefined") ? performance.now() : Date.now()) - tStart;
            return { optimalLapSec, solvedMs };
        }

        /**
         * Asistencia Pure-Pursuit opcional para principiantes (0% = apagado, 25%..75% = guía progresiva en curvas y frenadas).
         */
        static computeBeginnerAssist(vehicle, trackMgr, assistPct, inputSteer, inputThrottle, inputBrake) {
            const k = Math.max(0, Math.min(0.75, (assistPct || 0) / 100));
            if (k <= 0.01 || !trackMgr || !trackMgr.samples || trackMgr.samples.length < 10) {
                return { steer: inputSteer, throttle: inputThrottle, brake: inputBrake, active: false };
            }

            const samples = trackMgr.samples, n = samples.length, totalL = trackMgr.totalLength || 5793;
            const speedMs = Math.max(0, vehicle.vLong), speedKmh = speedMs * 3.6;
            const lookAheadM = Math.max(14.0, Math.min(40.0, 10.0 + speedMs * 0.48));
            const targetDist = ((vehicle.trackDistM + lookAheadM) % totalL + totalL) % totalL;
            const sTgt = samples[Math.floor((targetDist / totalL) * n) % n];

            const tx = (sTgt.optX !== undefined) ? sTgt.optX : (sTgt.pos.x + sTgt.right.x * sTgt.racingLat);
            const tz = (sTgt.optZ !== undefined) ? sTgt.optZ : (sTgt.pos.z + sTgt.right.z * sTgt.racingLat);

            const dx = tx - vehicle.x, dz = tz - vehicle.z;
            const sinH = Math.sin(vehicle.heading), cosH = Math.cos(vehicle.heading);
            const alphaAngle = Math.atan2(dx * cosH - dz * sinH, Math.max(2.0, dx * sinH + dz * cosH));

            const st = vehicle.spec.steering;
            const maxDeg = st.minAngleDeg + st.baseAngleDeg / (1.0 + Math.pow(speedKmh / st.speedScaleKmh, st.speedExponent));
            const maxRad = Math.max(0.06, maxDeg * Math.PI / 180);
            const aiSteer = Math.max(-1, Math.min(1, Math.atan((4.9 * Math.sin(alphaAngle)) / Math.max(6.0, lookAheadM)) / maxRad));

            const nearDist = ((vehicle.trackDistM + 10.0) % totalL + totalL) % totalL;
            const overspeed = speedKmh - (samples[Math.floor((nearDist / totalL) * n) % n].targetKmh || 300);

            let outBrake = inputBrake, outThrottle = inputThrottle, assistLit = false;
            if (overspeed > 4 && speedKmh > 25) {
                const aiBrake = Math.min(1.0, (overspeed - 4) / 36.0) * (0.45 + k * 0.72);
                if (aiBrake > outBrake) {
                    outBrake = Math.min(1.0, outBrake + (aiBrake - outBrake) * Math.min(1.0, k * 1.25));
                    outThrottle *= Math.max(0, 1.0 - aiBrake * 1.4);
                    assistLit = true;
                }
            }
            if (k >= 0.70 && speedKmh > (vehicle.spec.aero?.maxSpeedKmhTarget || 326) * 0.88) outThrottle *= 0.25;

            const steerWeight = speedKmh > 12 ? (k * 0.82) : 0;
            const outSteer = Math.max(-1, Math.min(1, inputSteer * (1.0 - steerWeight) + aiSteer * steerWeight));
            if (steerWeight > 0.1 && Math.abs(aiSteer - inputSteer) > 0.15) assistLit = true;

            return { steer: outSteer, throttle: outThrottle, brake: outBrake, active: assistLit };
        }
    }

    GT.RacingLineOptimizer = RacingLineOptimizer;
})(window.GT = window.GT || {});
