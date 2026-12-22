// src/ai/TrackSurfaceAI.js — IA de Evolución de Asfalto Real v1.1 (Carril Engomado Granular + Zona Sucia/Marbles Natural, CERO Rayas Artificiales)
(function (GT) {
    "use strict";

    class TrackSurfaceAI {
        static _makeRubberGrooveTexture(scene) {
            const dt = new BABYLON.DynamicTexture("gtAiRubberTex", { width: 512, height: 512 }, scene, true);
            const g = dt.getContext();
            g.clearRect(0, 0, 512, 512);

            let seed = 7711;
            const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

            // Base suave de goma oscurecida con doble huella difusa (izq ~0.27, der ~0.73) y bordes 100% fundidos
            const band = g.createLinearGradient(0, 0, 512, 0);
            band.addColorStop(0.00, "rgba(12,13,16,0.00)");
            band.addColorStop(0.14, "rgba(12,13,16,0.16)");
            band.addColorStop(0.27, "rgba(10,11,14,0.68)");
            band.addColorStop(0.39, "rgba(12,13,16,0.44)");
            band.addColorStop(0.50, "rgba(15,16,19,0.28)");
            band.addColorStop(0.61, "rgba(12,13,16,0.44)");
            band.addColorStop(0.73, "rgba(10,11,14,0.68)");
            band.addColorStop(0.86, "rgba(12,13,16,0.16)");
            band.addColorStop(1.00, "rgba(12,13,16,0.00)");
            g.fillStyle = band;
            g.fillRect(0, 0, 512, 512);

            // Micro-grano poroso de goma (motas orgánicas en vez de rayas largas continuas)
            for (let i = 0; i < 18000; i++) {
                const isLeft = rand() < 0.5;
                const center = isLeft ? 138 : 374;
                const gx = center + (rand() + rand() + rand() - 1.5) * 98;
                if (gx < 18 || gx > 494) continue;
                const gy = rand() * 512;
                const sz = 1.5 + rand() * 3.0;
                const dark = rand() > 0.25;
                g.fillStyle = dark
                    ? `rgba(6,7,9,${(0.10 + rand() * 0.18).toFixed(2)})`
                    : `rgba(38,40,45,${(0.06 + rand() * 0.10).toFixed(2)})`;
                g.fillRect(gx, gy, sz, sz * (1.0 + rand() * 1.4));
            }

            // Marcas cortas y difusas de frenada (nunca rayas completas de punta a punta)
            for (let i = 0; i < 65; i++) {
                const isLeft = rand() < 0.5;
                const x = (isLeft ? 138 : 374) + (rand() + rand() - 1.0) * 58;
                const y = rand() * 512;
                const w = 6 + rand() * 14;
                const h = 28 + rand() * 72;
                const grad = g.createLinearGradient(0, y, 0, y + h);
                grad.addColorStop(0.0, "rgba(5,6,8,0.00)");
                grad.addColorStop(0.35, "rgba(5,6,8,0.16)");
                grad.addColorStop(0.65, "rgba(5,6,8,0.16)");
                grad.addColorStop(1.0, "rgba(5,6,8,0.00)");
                g.fillStyle = grad;
                g.fillRect(x - w * 0.5, y, w, h);
                if (y + h > 512) g.fillRect(x - w * 0.5, y - 512, w, h);
            }

            dt.hasAlpha = true;
            dt.update(true);
            dt.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
            dt.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
            try {
                dt.anisotropicFilteringLevel = 16;
                dt.updateSamplingMode(BABYLON.Texture.TRILINEAR_SAMPLINGMODE);
            } catch (e) {}
            return dt;
        }

        static _makeDirtyMarblesTexture(scene) {
            const dt = new BABYLON.DynamicTexture("gtAiDirtyMarblesTex", { width: 512, height: 512 }, scene, true);
            const g = dt.getContext();

            // Velo mineral sutil fuera de trazada
            g.fillStyle = "rgba(128, 122, 110, 0.24)";
            g.fillRect(0, 0, 512, 512);

            let seed = 31415;
            const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

            for (let i = 0; i < 14000; i++) {
                const x = rand() * 512, y = rand() * 512;
                const s = 1.5 + rand() * 2.0;
                g.fillStyle = rand() > 0.45 ? "rgba(156,148,134,0.22)" : "rgba(82,78,72,0.18)";
                g.fillRect(x, y, s, s);
            }

            // "Marbles" (virutas redondas oscuras de goma fuera de la línea limpia)
            for (let i = 0; i < 2200; i++) {
                const x = rand() * 512, y = rand() * 512;
                const r = 0.9 + rand() * 1.9;
                const v = 16 + Math.floor(rand() * 22);
                g.fillStyle = `rgba(${v},${v + 1},${v + 3},${(0.38 + rand() * 0.36).toFixed(2)})`;
                g.beginPath();
                g.arc(x, y, r, 0, Math.PI * 2);
                g.fill();
            }

            dt.hasAlpha = true;
            dt.update(true);
            dt.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
            dt.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
            try {
                dt.anisotropicFilteringLevel = 16;
                dt.updateSamplingMode(BABYLON.Texture.TRILINEAR_SAMPLINGMODE);
            } catch (e) {}
            return dt;
        }

        static build(scene, trackRoot, samples, totalLength) {
            const N = samples ? samples.length : 0;
            if (N < 16 || !scene || !trackRoot) return null;

            const rubberLoad = new Float32Array(N);
            const cornerDir  = new Float32Array(N);
            const trafficLat = new Float32Array(N);

            for (let i = 0; i < N; i++) {
                const s = samples[i];
                const sPrev = samples[(i - 2 + N) % N];
                const sNext = samples[(i + 2) % N];

                const dvBrk = Math.max(0, (sPrev.targetKmh || 300) - (sNext.targetKmh || 300));
                const brkIntensity = Math.min(1.0, dvBrk / 14.0);
                const latIntensity = Math.min(1.0, (s.optCurv || 0) * 58.0);

                const p0 = sPrev.pos, p1 = s.pos, p2 = sNext.pos;
                const cross = -((p1.x - p0.x) * (p2.z - p1.z) - (p1.z - p0.z) * (p2.x - p1.x));
                cornerDir[i] = Math.abs(cross) > 0.05 ? Math.sign(cross) : 0;

                const load = 0.28 + brkIntensity * 0.36 + latIntensity * 0.28 + (s.mustBrake ? 0.10 : 0);
                rubberLoad[i] = Math.max(0.24, Math.min(0.80, load));
                trafficLat[i] = (s.racingLat || 0) * 0.94;
            }

            const tmpL = new Float32Array(N), tmpT = new Float32Array(N);
            for (let pass = 0; pass < 5; pass++) {
                for (let i = 0; i < N; i++) {
                    const ip = (i - 1 + N) % N, inx = (i + 1) % N;
                    tmpL[i] = rubberLoad[ip] * 0.25 + rubberLoad[i] * 0.50 + rubberLoad[inx] * 0.25;
                    tmpT[i] = trafficLat[ip] * 0.25 + trafficLat[i] * 0.50 + trafficLat[inx] * 0.25;
                }
                for (let i = 0; i < N; i++) { rubberLoad[i] = tmpL[i]; trafficLat[i] = tmpT[i]; }
            }

            for (let i = 0; i < N; i++) {
                samples[i].grooveLat  = trafficLat[i];
                samples[i].rubberLoad = rubberLoad[i];
                samples[i].cornerDir  = cornerDir[i];
            }

            const sampleAsphaltPoint = (s, latM, yLift) => {
                const hw = Math.max(2.0, s.halfW);
                const f = Math.max(0.025, Math.min(0.975, (latM / hw) * 0.5 + 0.5));
                if (s.posL && s.posR) {
                    return [
                        s.posL.x + (s.posR.x - s.posL.x) * f,
                        s.posL.y + (s.posR.y - s.posL.y) * f + yLift,
                        s.posL.z + (s.posR.z - s.posL.z) * f
                    ];
                }
                const clLat = Math.max(-hw * 0.95, Math.min(hw * 0.95, latM));
                return [
                    s.pos.x + s.right.x * clLat,
                    s.pos.y + Math.sin(s.bankRad || 0) * clLat + yLift,
                    s.pos.z + s.right.z * clLat
                ];
            };

            const step = Math.max(1, Math.floor(N / 724));

            // MALLA 1: ZONA SUCIA Y MARBLES FUERA DE TRAZADA IA (UVs 1:1 cuadradas -> motas redondas)
            const dirtyCols = 7;
            const uFracs = [-0.94, -0.64, -0.32, 0.0, 0.32, 0.64, 0.94];
            const dPos = [], dUv = [], dCol = [], dIdx = [];
            let dRows = 0;

            for (let k = 0; k <= N; k += step) {
                const i = k % N, s = samples[i];
                const dist = (k === N) ? (totalLength || 5793) : s.dist;
                const hw = s.halfW, gLat = s.grooveLat, cDir = s.cornerDir;
                const cBoost = Math.min(0.28, (s.optCurv || 0) * 12.0);
                const vCoord = dist / 7.0;

                for (let c = 0; c < dirtyCols; c++) {
                    const u = uFracs[c], lat = u * hw;
                    const pt = sampleAsphaltPoint(s, lat, 0.016);
                    dPos.push(pt[0], pt[1], pt[2]);
                    dUv.push((lat + hw) / 7.0, vCoord);

                    const distFromGroove = Math.abs(lat - gLat);
                    const offLine = 1.0 - Math.exp(-Math.pow(Math.max(0, distFromGroove - 1.25) / 1.85, 2));
                    const edgeDust = 0.20 * Math.pow(Math.abs(u), 2.0);
                    const isOuter = (cDir !== 0 && Math.sign(lat) === -cDir) ? 1.0 : 0.0;
                    const alpha = Math.max(0.0, Math.min(0.66, offLine * (0.44 + edgeDust + isOuter * cBoost)));
                    const shade = 0.95 - isOuter * cBoost * 0.35;
                    dCol.push(shade, shade * 0.98, shade * 0.94, alpha);
                }

                if (dRows > 0) {
                    const r0 = (dRows - 1) * dirtyCols, r1 = dRows * dirtyCols;
                    for (let c = 0; c < dirtyCols - 1; c++) {
                        dIdx.push(r0 + c, r1 + c, r0 + c + 1, r1 + c, r1 + c + 1, r0 + c + 1);
                    }
                }
                dRows++;
            }

            const dirtyMesh = new BABYLON.Mesh("trk_ai_dirty_marbles", scene);
            const vdD = new BABYLON.VertexData();
            vdD.positions = dPos; vdD.uvs = dUv; vdD.colors = dCol; vdD.indices = dIdx;
            const nD = []; BABYLON.VertexData.ComputeNormals(dPos, dIdx, nD); vdD.normals = nD;
            vdD.applyToMesh(dirtyMesh);

            const dirtyMat = new BABYLON.PBRMaterial("gtAiDirtyMat", scene);
            dirtyMat.albedoTexture = TrackSurfaceAI._makeDirtyMarblesTexture(scene);
            dirtyMat.useAlphaFromAlbedoTexture = true;
            dirtyMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            dirtyMat.alphaMode = BABYLON.Engine.ALPHA_COMBINE;
            dirtyMat.metallic = 0.0; dirtyMat.roughness = 0.94; dirtyMat.environmentIntensity = 0.55;
            dirtyMat.backFaceCulling = false; dirtyMat.zOffset = -1.2; dirtyMat.zOffsetUnits = -1.2;

            dirtyMesh.material = dirtyMat; dirtyMesh.hasVertexAlpha = true;
            dirtyMesh.receiveShadows = true; dirtyMesh.isPickable = false;
            dirtyMesh.parent = trackRoot; dirtyMesh.freezeWorldMatrix();

            // MALLA 2: CARRIL ENGOMADO IA GRANULAR + MARCAS DE FRENADA NATURALES
            const grooveCols = 4;
            const gOffsets = [-1.0, -0.35, 0.35, 1.0];
            const gU       = [ 0.0,  0.325, 0.675, 1.0];
            const rPos = [], rUv = [], rCol = [], rIdx = [];
            let rRows = 0;

            for (let k = 0; k <= N; k += step) {
                const i = k % N, s = samples[i];
                const dist = (k === N) ? (totalLength || 5793) : s.dist;
                const hw = s.halfW, load = s.rubberLoad;
                const halfGrooveW = 2.05 + (load - 0.28) * 0.75;
                const maxEdge = hw - 0.45, vCoord = dist / 7.5;

                for (let c = 0; c < grooveCols; c++) {
                    const lat = Math.max(-maxEdge, Math.min(maxEdge, s.grooveLat + gOffsets[c] * halfGrooveW));
                    const pt = sampleAsphaltPoint(s, lat, 0.026);
                    rPos.push(pt[0], pt[1], pt[2]);
                    rUv.push(gU[c], vCoord);

                    const edgeFade = (c === 0 || c === grooveCols - 1) ? 0.0 : 1.0;
                    rCol.push(1.0, 1.0, 1.0, edgeFade * Math.min(0.64, load * 0.78));
                }

                if (rRows > 0) {
                    const r0 = (rRows - 1) * grooveCols, r1 = rRows * grooveCols;
                    for (let c = 0; c < grooveCols - 1; c++) {
                        rIdx.push(r0 + c, r1 + c, r0 + c + 1, r1 + c, r1 + c + 1, r0 + c + 1);
                    }
                }
                rRows++;
            }

            const grooveMesh = new BABYLON.Mesh("trk_ai_rubber_groove", scene);
            const vdR = new BABYLON.VertexData();
            vdR.positions = rPos; vdR.uvs = rUv; vdR.colors = rCol; vdR.indices = rIdx;
            const nR = []; BABYLON.VertexData.ComputeNormals(rPos, rIdx, nR); vdR.normals = nR;
            vdR.applyToMesh(grooveMesh);

            const grooveMat = new BABYLON.PBRMaterial("gtAiRubberGrooveMat", scene);
            grooveMat.albedoTexture = TrackSurfaceAI._makeRubberGrooveTexture(scene);
            grooveMat.useAlphaFromAlbedoTexture = true;
            grooveMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            grooveMat.alphaMode = BABYLON.Engine.ALPHA_COMBINE;
            grooveMat.metallic = 0.04; grooveMat.roughness = 0.48; grooveMat.environmentIntensity = 1.02;
            grooveMat.backFaceCulling = false; grooveMat.zOffset = -2.2; grooveMat.zOffsetUnits = -2.2;

            grooveMesh.material = grooveMat; grooveMesh.hasVertexAlpha = true;
            grooveMesh.receiveShadows = true; grooveMesh.isPickable = false;
            grooveMesh.parent = trackRoot; grooveMesh.freezeWorldMatrix();

            return { dirtyMesh, grooveMesh };
        }

        static evaluateGrip(sample, signedLat) {
            if (!sample) return { gripMult: 1.0, zone: "clean", rubber: 0, dirty: 0 };
            const gLat = sample.grooveLat || 0;
            const hw = Math.max(3.0, sample.halfW || 6.25);
            const distFromGroove = Math.abs(signedLat - gLat);

            const rubber = Math.exp(-Math.pow(distFromGroove / 1.55, 2)) * (sample.rubberLoad || 0.5);
            const offLine = 1.0 - Math.exp(-Math.pow(Math.max(0, distFromGroove - 1.15) / 1.75, 2));
            const u = Math.min(1.0, Math.abs(signedLat) / hw);
            const isOuter = (sample.cornerDir && Math.sign(signedLat) === -sample.cornerDir) ? 1.0 : 0.0;
            const dirty = Math.min(0.90, offLine * (0.58 + 0.22 * u * u + isOuter * 0.20));

            const gripMult = 1.0 + 0.032 * rubber - 0.082 * dirty;
            const zone = rubber >= 0.30 ? "groove" : (dirty >= 0.40 ? "dirty" : "clean");
            return { gripMult, zone, rubber, dirty };
        }
    }

    GT.TrackSurfaceAI = TrackSurfaceAI;
})(window.GT = window.GT || {});
