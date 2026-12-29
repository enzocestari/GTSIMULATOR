// src/ui/CockpitOverlay2D.js — Cabina Fotográfica 2D con CockpitVisionAI, Brazos FIA Fotográficos de 1 Sola Pieza y Espejo 3D WebGPU/WebGL2 (v1.7)
// - v1.7:
//   1. Fix Espejo Retrovisor en negro (WebGPU / WebGL2):
//      * RTT 256x96 (1024 bytes/fila, alineación exacta a 256 bytes exigida por WebGPU copyTextureToBuffer) + samples = 1 + maxZ = 3500.
//      * Lectura sincronizada con onAfterRenderObservable, soporte Uint8Array/Float32Array, filtro de cuadros vacíos/negros y watchdog anti-cuelgue.
//      * Soporta tanto PNG con recorte alfa en el espejo (dibujo detrás del bisel) como PNG con cristal opaco (dibujo encima con bisel suave).
//      * Horizonte/pista trasera procedural en vivo como respaldo inmediato mientras llega el primer cuadro 3D (cero pantalla negra).
//   2. Manga Nomex extendida al +95% con mirror-blend para que el brazo derecho jamás se corte al doblar a tope en 20:9.
//   3. Opción `Brazos en cabina: ON/OFF` inyectada en `#hudMenuModal` (con respaldo en `#optDrawer`).
//   4. Conserva intactos: brazos de 1 pieza sin deformación, 5 relojes Veglia Borletti vivos y compatibilidad total con main.js v3.2.
(function (GT) {
    "use strict";

    function clamp(v, a, b) {
        return v < a ? a : (v > b ? b : v);
    }

    const ARMS_STORAGE_KEY = "gt_cockpit2d_arms_visible";

    // Tabla LUT rápida (256 bytes, Zero-GC) para convertir RTT lineal a sRGB luminoso de espejo retrovisor
    const MIRROR_SRGB_LUT = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
        const lin = i / 255.0;
        const srgb = Math.pow(lin, 1.0 / 1.95) * 1.14;
        MIRROR_SRGB_LUT[i] = Math.max(0, Math.min(255, Math.round(srgb * 255)));
    }

    const COCKPIT_PROFILES = {
        ferrari_f40: {
            cockpitUrls: [
                "./assets/cockpit/f40_cockpit.webp",
                "./assets/cockpit/f40_cockpit.png",
                "./assets/cockpit/f40_cockpit.jpg"
            ],
            wheelUrls: [
                "./assets/cockpit/f40_wheel.webp",
                "./assets/cockpit/f40_wheel.png",
                "./assets/cockpit/f40_wheel.jpg"
            ],
            armSingleUrls: [
                "./assets/cockpit/f40_arm_left.webp",
                "./assets/cockpit/f40_arm_left.png",
                "./assets/cockpit/f40_arm_left.jpg"
            ],
            anchorY: 0.22,
            wheel: { cx: 0.405, cy: 0.624, diamW: 0.294, maxDeg: 48 },
            mirror: { x0: 0.560, y0: 0.144, x1: 0.712, y1: 0.216 },
            arms: {
                handWidthToWheelRatio: 0.255,
                restTiltRad: 0.12,
                pushFollowFactor: 0.80,
                pullFollowFactor: 0.36
            },
            gauges: {
                rpm:   { cx: 0.3760, cy: 0.4810, rW: 0.0258, maxVal: 10000, redStart: 7500 },
                speed: { cx: 0.4350, cy: 0.4810, rW: 0.0256, maxVal: 360 },
                boost: { cx: 0.4055, cy: 0.5190, rW: 0.0095, maxVal: 1.5 },
                temp:  { cx: 0.3340, cy: 0.5240, rW: 0.0124, minVal: 40, maxVal: 130 },
                oil:   { cx: 0.4750, cy: 0.5230, rW: 0.0124, minVal: 0, maxVal: 8 }
            },
            leds: {
                highBeam: { x: 0.3380, y: 0.4760, rW: 0.0042, color: "#38bdf8" },
                shift:    { x: 0.4050, y: 0.4390, rW: 0.0046, color: "#ef4444" },
                abs:      { x: 0.3910, y: 0.5380, rW: 0.0038, color: "#facc15" },
                tcs:      { x: 0.4200, y: 0.5380, rW: 0.0038, color: "#f97316" }
            },
            eye3D: { x: -0.24, y: 0.78, z: 0.55, lookAhead: 24.0, lookDown: -5.10, fov: 0.90 },
            mirrorEye3D: { x: 0.0, y: 1.18, z: -0.48, lookBack: 35.0, lookDown: -1.35, fov: 0.86 }
        },
        onoki_gt_v12_r01: {
            cockpitUrls: [
                "./assets/cockpit/onoki_v12_cockpit.webp",
                "./assets/cockpit/onoki_v12_cockpit.png"
            ],
            wheelUrls: [
                "./assets/cockpit/onoki_v12_wheel.webp",
                "./assets/cockpit/onoki_v12_wheel.png"
            ],
            armSingleUrls: [
                "./assets/cockpit/f40_arm_left.webp",
                "./assets/cockpit/f40_arm_left.png"
            ],
            anchorY: 0.24,
            wheel: { cx: 0.396, cy: 0.692, diamW: 0.264, maxDeg: 52 },
            mirror: { x0: 0.5745, y0: 0.1157, x1: 0.7453, y1: 0.1991 },
            arms: {
                handWidthToWheelRatio: 0.245,
                restTiltRad: 0.10,
                pushFollowFactor: 0.78,
                pullFollowFactor: 0.34
            },
            digitalDash: {
                x0: 0.339, y0: 0.427, x1: 0.451, y1: 0.526,
                shiftBar: { x0: 0.365, x1: 0.426, y: 0.415, count: 10 },
                maxRpm: 10800,
                redRpm: 9600,
                shiftRpm: 10050
            },
            eye3D: { x: -0.24, y: 0.74, z: 0.58, lookAhead: 24.0, lookDown: -4.90, fov: 0.92 },
            mirrorEye3D: { x: 0.0, y: 1.06, z: -0.58, lookBack: 35.0, lookDown: -1.25, fov: 0.86 }
        }
    };

    function loadFirstAvailableImage(urls) {
        return new Promise((resolve) => {
            let idx = 0;
            const tryNext = () => {
                if (idx >= urls.length) { resolve(null); return; }
                const url = urls[idx];
                const img = new Image();
                img.decoding = "async";
                img.onload = () => {
                    if (typeof img.decode === "function") {
                        img.decode().then(() => resolve({ img, url })).catch(() => resolve({ img, url }));
                    } else {
                        resolve({ img, url });
                    }
                };
                img.onerror = () => { idx++; tryNext(); };
                img.src = url;
            };
            tryNext();
        });
    }

    function smoothWhiteMatteCutout(d, w, h, seeds, whiteMin = 224, satMax = 26) {
        const total = w * h;
        const visited = new Uint8Array(total);
        const queue = new Int32Array(total);
        let head = 0, tail = 0;

        const isBgWhite = (o) => {
            const r = d[o], g = d[o + 1], b = d[o + 2];
            const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
            const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
            return minC >= whiteMin && (maxC - minC) <= satMax;
        };

        const pushSeed = (x, y) => {
            if (x < 0 || x >= w || y < 0 || y >= h) return;
            const idx = y * w + x;
            if (!visited[idx] && isBgWhite(idx * 4)) {
                visited[idx] = 1;
                queue[tail++] = idx;
            }
        };

        for (let i = 0; i < seeds.length; i++) pushSeed(seeds[i][0], seeds[i][1]);

        while (head < tail) {
            const cur = queue[head++];
            d[cur * 4 + 3] = 0;
            const cx = cur % w;
            const cy = (cur - cx) / w;
            if (cx > 0)     { const n = cur - 1; if (!visited[n] && isBgWhite(n * 4)) { visited[n] = 1; queue[tail++] = n; } }
            if (cx < w - 1) { const n = cur + 1; if (!visited[n] && isBgWhite(n * 4)) { visited[n] = 1; queue[tail++] = n; } }
            if (cy > 0)     { const n = cur - w; if (!visited[n] && isBgWhite(n * 4)) { visited[n] = 1; queue[tail++] = n; } }
            if (cy < h - 1) { const n = cur + w; if (!visited[n] && isBgWhite(n * 4)) { visited[n] = 1; queue[tail++] = n; } }
        }

        for (let pass = 0; pass < 2; pass++) {
            const frontier = [];
            for (let y = 1; y < h - 1; y++) {
                const row = y * w;
                for (let x = 1; x < w - 1; x++) {
                    const idx = row + x;
                    const o = idx * 4;
                    if (d[o + 3] === 0) continue;
                    const touchesBg =
                        d[(idx - 1) * 4 + 3] < 40 ||
                        d[(idx + 1) * 4 + 3] < 40 ||
                        d[(idx - w) * 4 + 3] < 40 ||
                        d[(idx + w) * 4 + 3] < 40;
                    if (!touchesBg) continue;
                    const r = d[o], g = d[o + 1], b = d[o + 2];
                    const lum = (r + g + b) / 3.0;
                    const sat = Math.max(r, g, b) - Math.min(r, g, b);
                    if (lum > 145 && sat < 40) frontier.push(idx);
                }
            }
            for (let i = 0; i < frontier.length; i++) {
                const idx = frontier[i];
                const o = idx * 4;
                const r = d[o], g = d[o + 1], b = d[o + 2];
                const lum = (r + g + b) / 3.0;
                const aFrac = clamp((246 - lum) / 115.0, 0.0, 1.0);
                if (aFrac < 0.06) {
                    d[o + 3] = 0;
                } else {
                    const newA = Math.round(d[o + 3] * (pass === 0 ? aFrac : Math.min(1, aFrac + 0.35)));
                    d[o + 3] = newA;
                    const bgMix = (1.0 - aFrac) * 255.0;
                    const invA = 1.0 / Math.max(0.28, aFrac);
                    d[o]     = clamp(Math.round((r - bgMix) * invA), 0, 255);
                    d[o + 1] = clamp(Math.round((g - bgMix) * invA), 0, 255);
                    d[o + 2] = clamp(Math.round((b - bgMix) * invA), 0, 255);
                }
            }
        }
    }

    function prepareCockpitImage(loaded, mode) {
        if (!loaded || !loaded.img) return null;
        const img = loaded.img;
        const url = (loaded.url || "").toLowerCase();

        if (url.endsWith(".png") || url.endsWith(".webp")) {
            return img;
        }

        try {
            const maxW = (mode === "wheel") ? 768 : 1920;
            const scale = Math.min(1, maxW / (img.naturalWidth || maxW));
            const w = Math.max(16, Math.round((img.naturalWidth || 1024) * scale));
            const h = Math.max(16, Math.round((img.naturalHeight || 576) * scale));

            const cvs = document.createElement("canvas");
            cvs.width = w; cvs.height = h;
            const ctx = cvs.getContext("2d", { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, w, h);

            const imgData = ctx.getImageData(0, 0, w, h);
            const seeds = [];
            if (mode === "wheel") {
                for (let x = 0; x < w; x += 2) { seeds.push([x, 0], [x, h - 1]); }
                for (let y = 0; y < h; y += 2) { seeds.push([0, y], [w - 1, y]); }
                [[0.50,0.24],[0.32,0.30],[0.68,0.30],[0.32,0.68],[0.68,0.68],[0.33,0.485],[0.67,0.485],[0.50,0.685]].forEach(([fx,fy]) => {
                    seeds.push([Math.floor(fx * w), Math.floor(fy * h)]);
                });
            } else {
                for (let y = 0; y < Math.floor(h * 0.56); y += 2) { seeds.push([0, y], [w - 1, y]); }
                for (let x = Math.floor(w * 0.21); x < Math.floor(w * 0.90); x += 4) {
                    seeds.push([x, Math.floor(h * 0.20)], [x, Math.floor(h * 0.30)]);
                }
                for (let y = Math.floor(h * 0.14); y < Math.floor(h * 0.48); y += 4) {
                    seeds.push([Math.floor(w * 0.04), y], [Math.floor(w * 0.11), y]);
                }
                for (let y = Math.floor(h * 0.25); y < Math.floor(h * 0.45); y += 4) {
                    seeds.push([Math.floor(w * 0.96), y]);
                }
            }
            smoothWhiteMatteCutout(imgData.data, w, h, seeds, 218, 28);
            ctx.putImageData(imgData, 0, 0);
            return cvs;
        } catch (e) {
            return img;
        }
    }

    // =========================================================================
    // CockpitVisionAI — Auto-Calibración Visual (Volante, Espejo al Píxel, Orientación)
    // =========================================================================
    const CockpitVisionAI = {
        analyzeWheel(wheelImg) {
            const fallback = { visibleDiamFrac: 0.90, rimCenterRadFrac: 0.412 };
            if (!wheelImg) return fallback;
            try {
                const sz = 256;
                const cvs = document.createElement("canvas");
                cvs.width = sz; cvs.height = sz;
                const ctx = cvs.getContext("2d", { willReadFrequently: true });
                ctx.drawImage(wheelImg, 0, 0, sz, sz);
                const d = ctx.getImageData(0, 0, sz, sz).data;
                const half = sz * 0.5;

                const testAngles = [-2.356, -1.95, -1.19, -0.785, 0.785, 2.356];
                const outerRads = [];
                const innerRads = [];
                for (let a = 0; a < testAngles.length; a++) {
                    const ca = Math.cos(testAngles[a]);
                    const sa = Math.sin(testAngles[a]);
                    let rOut = -1, rIn = -1;
                    for (let r = Math.floor(half) - 1; r > Math.floor(half * 0.50); r--) {
                        const x = Math.round(half + ca * r);
                        const y = Math.round(half + sa * r);
                        const alpha = d[(y * sz + x) * 4 + 3];
                        if (rOut < 0 && alpha > 128) rOut = r;
                        else if (rOut > 0 && alpha < 60) { rIn = r + 1; break; }
                    }
                    if (rOut > half * 0.65 && rIn > half * 0.50) {
                        outerRads.push(rOut / sz);
                        innerRads.push(rIn / sz);
                    }
                }
                if (outerRads.length >= 2) {
                    outerRads.sort((a, b) => a - b);
                    innerRads.sort((a, b) => a - b);
                    const medOut = outerRads[Math.floor(outerRads.length * 0.5)];
                    const medIn  = innerRads[Math.floor(innerRads.length * 0.5)];
                    return {
                        visibleDiamFrac: clamp(medOut * 2.0, 0.70, 0.99),
                        rimCenterRadFrac: clamp((medOut + medIn) * 0.5, 0.34, 0.47)
                    };
                }
            } catch (e) {}
            return fallback;
        },

        detectMirrorMask(cockpitImg, fallbackRect) {
            const outFallback = { rect: fallbackRect, maskCanvas: null, hasAlphaHole: false };
            if (!cockpitImg || !fallbackRect) return outFallback;
            try {
                const sw = 640, sh = 360;
                const cvs = document.createElement("canvas");
                cvs.width = sw; cvs.height = sh;
                const ctx = cvs.getContext("2d", { willReadFrequently: true });
                ctx.drawImage(cockpitImg, 0, 0, sw, sh);
                const d = ctx.getImageData(0, 0, sw, sh).data;

                const bx0 = Math.max(0, Math.floor((fallbackRect.x0 - 0.06) * sw));
                const bx1 = Math.min(sw - 1, Math.ceil((fallbackRect.x1 + 0.06) * sw));
                const by0 = Math.max(0, Math.floor((fallbackRect.y0 - 0.05) * sh));
                const by1 = Math.min(sh - 1, Math.ceil((fallbackRect.y1 + 0.05) * sh));

                let seedX = Math.round(((fallbackRect.x0 + fallbackRect.x1) * 0.5) * sw);
                let seedY = Math.round(((fallbackRect.y0 + fallbackRect.y1) * 0.5) * sh);
                if (d[(seedY * sw + seedX) * 4 + 3] >= 120) {
                    let found = false;
                    for (let y = by0 + 4; y <= by1 - 4 && !found; y += 2) {
                        for (let x = bx0 + 4; x <= bx1 - 4; x += 2) {
                            if (d[(y * sw + x) * 4 + 3] < 80) {
                                seedX = x; seedY = y; found = true; break;
                            }
                        }
                    }
                    if (!found) return outFallback;
                }

                const rw = bx1 - bx0 + 1;
                const rh = by1 - by0 + 1;
                const visited = new Uint8Array(rw * rh);
                const queue = new Int32Array(rw * rh);
                let head = 0, tail = 0;
                const sIdx = (seedY - by0) * rw + (seedX - bx0);
                visited[sIdx] = 1;
                queue[tail++] = sIdx;

                let minX = rw, maxX = 0, minY = rh, maxY = 0;
                let touchesBoxEdge = false;
                let count = 0;

                while (head < tail) {
                    const cur = queue[head++];
                    const lx = cur % rw;
                    const ly = (cur - lx) / rw;
                    count++;
                    if (lx < minX) minX = lx;
                    if (lx > maxX) maxX = lx;
                    if (ly < minY) minY = ly;
                    if (ly > maxY) maxY = ly;
                    if (lx === 0 || lx === rw - 1 || ly === 0 || ly === rh - 1) {
                        touchesBoxEdge = true;
                        break;
                    }
                    const gx = bx0 + lx;
                    const gy = by0 + ly;
                    if (lx > 0)      { const n = cur - 1;  if (!visited[n] && d[(gy * sw + (gx - 1)) * 4 + 3] < 155) { visited[n] = 1; queue[tail++] = n; } }
                    if (lx < rw - 1) { const n = cur + 1;  if (!visited[n] && d[(gy * sw + (gx + 1)) * 4 + 3] < 155) { visited[n] = 1; queue[tail++] = n; } }
                    if (ly > 0)      { const n = cur - rw; if (!visited[n] && d[((gy - 1) * sw + gx) * 4 + 3] < 155) { visited[n] = 1; queue[tail++] = n; } }
                    if (ly < rh - 1) { const n = cur + rw; if (!visited[n] && d[((gy + 1) * sw + gx) * 4 + 3] < 155) { visited[n] = 1; queue[tail++] = n; } }
                }

                if (touchesBoxEdge || count < 120 || maxX <= minX + 10 || maxY <= minY + 6) {
                    return outFallback;
                }

                const pad = 2;
                const mx0 = Math.max(0, minX - pad);
                const my0 = Math.max(0, minY - pad);
                const mx1 = Math.min(rw - 1, maxX + pad);
                const my1 = Math.min(rh - 1, maxY + pad);
                const mw = mx1 - mx0 + 1;
                const mh = my1 - my0 + 1;

                const maskCvs = document.createElement("canvas");
                maskCvs.width = mw;
                maskCvs.height = mh;
                const mctx = maskCvs.getContext("2d");
                const mImg = mctx.createImageData(mw, mh);
                const md = mImg.data;

                for (let y = 0; y < mh; y++) {
                    const ly = my0 + y;
                    for (let x = 0; x < mw; x++) {
                        const lx = mx0 + x;
                        let hit = visited[ly * rw + lx];
                        if (!hit) {
                            if (lx > 0 && visited[ly * rw + lx - 1]) hit = 1;
                            else if (lx < rw - 1 && visited[ly * rw + lx + 1]) hit = 1;
                            else if (ly > 0 && visited[(ly - 1) * rw + lx]) hit = 1;
                            else if (ly < rh - 1 && visited[(ly + 1) * rw + lx]) hit = 1;
                        }
                        const o = (y * mw + x) * 4;
                        md[o] = 255; md[o + 1] = 255; md[o + 2] = 255;
                        md[o + 3] = hit ? 255 : 0;
                    }
                }
                mctx.putImageData(mImg, 0, 0);

                return {
                    rect: {
                        x0: (bx0 + mx0) / sw,
                        y0: (by0 + my0) / sh,
                        x1: (bx0 + mx1 + 1) / sw,
                        y1: (by0 + my1 + 1) / sh
                    },
                    maskCanvas: maskCvs,
                    hasAlphaHole: true
                };
            } catch (e) {
                return outFallback;
            }
        },

        analyzeMirrorVerticalOrientation(rgbaDst, w, h) {
            const bandRows = Math.max(4, Math.floor(h * 0.28));
            const x0 = Math.floor(w * 0.15);
            const x1 = Math.floor(w * 0.85);

            let topScore = 0, topN = 0;
            let botScore = 0, botN = 0;

            for (let y = 1; y < bandRows; y++) {
                const rowOff = y * w;
                for (let x = x0; x < x1; x += 2) {
                    const o = (rowOff + x) * 4;
                    const r = rgbaDst[o], g = rgbaDst[o + 1], b = rgbaDst[o + 2];
                    topScore += (b - r) * 1.8 + (b - g) * 0.6 + ((r + g + b) / 3.0) * 0.35;
                    topN++;
                }
            }
            for (let y = h - bandRows; y < h - 1; y++) {
                const rowOff = y * w;
                for (let x = x0; x < x1; x += 2) {
                    const o = (rowOff + x) * 4;
                    const r = rgbaDst[o], g = rgbaDst[o + 1], b = rgbaDst[o + 2];
                    botScore += (b - r) * 1.8 + (b - g) * 0.6 + ((r + g + b) / 3.0) * 0.35;
                    botN++;
                }
            }
            if (topN === 0 || botN === 0) return 0;
            const diff = (botScore / botN) - (topScore / topN);
            if (diff > 5.0) return 1;
            if (diff < -5.0) return -1;
            return 0;
        }
    };

    function prepareOnePieceArms(loaded) {
        if (!loaded || !loaded.img) return null;
        const img = loaded.img;
        const natW = img.naturalWidth || 768;
        const natH = img.naturalHeight || 1024;
        const maxH = 680;
        const scale = Math.min(1, maxH / natH);
        const w = Math.max(64, Math.round(natW * scale));
        const h = Math.max(64, Math.round(natH * scale));

        try {
            const srcCvs = document.createElement("canvas");
            srcCvs.width = w; srcCvs.height = h;
            const sctx = srcCvs.getContext("2d", { willReadFrequently: true });
            sctx.imageSmoothingEnabled = true;
            sctx.imageSmoothingQuality = "high";
            sctx.drawImage(img, 0, 0, w, h);

            const imgData = sctx.getImageData(0, 0, w, h);
            const d = imgData.data;

            if (d[3] > 30 || d[(w - 1) * 4 + 3] > 30) {
                const seeds = [];
                for (let x = 0; x < w; x += 2) { seeds.push([x, 0]); }
                for (let y = 0; y < h; y += 2) { seeds.push([0, y], [w - 1, y]); }
                smoothWhiteMatteCutout(d, w, h, seeds, 224, 26);
                sctx.putImageData(imgData, 0, 0);
            }

            let minX = w, maxX = 0, minY = h, maxY = 0;
            for (let y = 0; y < h; y++) {
                const row = y * w;
                for (let x = 0; x < w; x++) {
                    if (d[(row + x) * 4 + 3] > 45) {
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                    }
                }
            }
            if (maxX <= minX + 16 || maxY <= minY + 32) return null;

            const fh = maxY - minY;
            const rowBounds = (y) => {
                const row = clamp(Math.round(y), 0, h - 1) * w;
                let rMin = w, rMax = -1;
                for (let x = minX; x <= maxX; x++) {
                    if (d[(row + x) * 4 + 3] > 90) {
                        if (x < rMin) rMin = x;
                        if (x > rMax) rMax = x;
                    }
                }
                return rMax > rMin ? { rMin, rMax, mid: (rMin + rMax) * 0.5, wid: rMax - rMin + 1 } : null;
            };

            const widths = [];
            let gSumX = 0, gSumY = 0, gCnt = 0;
            const yHand0 = Math.floor(minY + fh * 0.12);
            const yHand1 = Math.floor(minY + fh * 0.28);
            for (let y = yHand0; y <= yHand1; y += 2) {
                const rb = rowBounds(y);
                if (rb && rb.wid > 12) {
                    widths.push(rb.wid);
                    gSumX += rb.rMin + rb.wid * 0.64;
                    gSumY += y;
                    gCnt++;
                }
            }
            widths.sort((a, b) => a - b);
            const handWidthPx = widths.length ? widths[Math.floor(widths.length * 0.5)] : ((maxX - minX) * 0.68);
            const rawGripX = gCnt > 0 ? (gSumX / gCnt) : (minX + (maxX - minX) * 0.62);
            const rawGripY = gCnt > 0 ? (gSumY / gCnt) : (minY + fh * 0.20);

            const wristB = rowBounds(minY + fh * 0.58);
            const cuffB  = rowBounds(minY + fh * 0.94);
            const wMidX = wristB ? wristB.mid : rawGripX;
            const wMidY = minY + fh * 0.58;
            const cMidX = cuffB ? cuffB.mid : wMidX;
            const cMidY = minY + fh * 0.94;
            const slopeX = clamp((cMidX - wMidX) / Math.max(30, cMidY - wMidY), -0.35, 0.35);

            const photoNaturalRot = Math.atan2(-(cMidX - rawGripX), Math.max(40, cMidY - rawGripY));

            // Continuación fotográfica extendida (+95% de altura) para que jamás se corte la manga al girar a tope en 20:9
            const pad = 12;
            const cx0 = Math.max(0, minX - pad);
            const cy0 = Math.max(0, minY - pad);
            const cx1 = Math.min(w - 1, maxX + pad);
            const cy1 = Math.min(h - 1, maxY);
            const cropW = cx1 - cx0 + 1;
            const cropH = cy1 - cy0 + 1;

            const extH = Math.round(cropH * 0.95);
            const shiftLeft  = Math.max(20, Math.ceil(-slopeX * extH) + 32);
            const shiftRight = Math.max(20, Math.ceil(slopeX * extH) + 32);
            const outW = cropW + shiftLeft + shiftRight;
            const outH = cropH + extH;

            const leftCvs = document.createElement("canvas");
            leftCvs.width = outW; leftCvs.height = outH;
            const lctx = leftCvs.getContext("2d");
            lctx.imageSmoothingEnabled = true;
            lctx.imageSmoothingQuality = "high";

            const segH = Math.min(Math.round(cropH * 0.34), extH);
            const segSrcY = cy0 + cropH - segH;
            const overlap = Math.min(30, Math.round(segH * 0.16));

            let placedY = cropH - overlap;
            let flipDir = -1;
            let stepIdx = 0;
            while (placedY < outH && stepIdx < 7) {
                const centerShift = slopeX * (placedY - (cropH - segH * 0.5));
                lctx.save();
                if (flipDir < 0) {
                    lctx.translate(shiftLeft + centerShift, placedY + segH);
                    lctx.scale(1, -1);
                    lctx.drawImage(srcCvs, cx0, segSrcY, cropW, segH, 0, 0, cropW, segH);
                } else {
                    lctx.translate(shiftLeft + centerShift, placedY);
                    lctx.drawImage(srcCvs, cx0, segSrcY, cropW, segH, 0, 0, cropW, segH);
                }
                lctx.restore();
                placedY += segH - overlap;
                flipDir *= -1;
                stepIdx++;
            }

            lctx.drawImage(srcCvs, cx0, cy0, cropW, cropH, shiftLeft, 0, cropW, cropH);

            const rightCvs = document.createElement("canvas");
            rightCvs.width = outW; rightCvs.height = outH;
            const rctx = rightCvs.getContext("2d");
            rctx.imageSmoothingEnabled = true;
            rctx.imageSmoothingQuality = "high";
            rctx.translate(outW, 0);
            rctx.scale(-1, 1);
            rctx.drawImage(leftCvs, 0, 0);

            const gripXL = (rawGripX - cx0) + shiftLeft;
            const gripYL = (rawGripY - cy0);
            const gripXR = outW - gripXL;
            const gripYR = gripYL;

            return {
                left:  { canvas: leftCvs,  w: outW, h: outH, handWidthPx, gripX: gripXL, gripY: gripYL, photoRot: photoNaturalRot },
                right: { canvas: rightCvs, w: outW, h: outH, handWidthPx, gripX: gripXR, gripY: gripYR, photoRot: -photoNaturalRot }
            };
        } catch (e) {
            return null;
        }
    }

    class CockpitOverlay2D {
        constructor(options) {
            this.sim = options.sim;
            this.cameraManager = options.cameraManager;
            this.vehicleManager = options.vehicleManager;
            this.getVehicle = options.getVehicle;
            this.isShowroomOpen = options.isShowroomOpen || (() => false);

            this.name = "CockpitOverlay2D";
            this.canvas = null;
            this.ctx2d = null;
            this._cache = new Map();
            this._loading = new Set();
            this._failed = new Set();

            this._active = false;
            this._hiddenCarMeshes = [];
            this._hiddenGloveEls = [];

            this._armsVisible = true;
            try {
                const saved = localStorage.getItem(ARMS_STORAGE_KEY);
                if (saved === "0" || saved === "false") this._armsVisible = false;
            } catch (e) {}

            // Espejo Retrovisor 3D Real (256x96 = 1024 bytes/fila -> alineación exacta WebGPU + WebGL2)
            this._mirrorW = 256;
            this._mirrorH = 96;
            this._mirrorCam = null;
            this._mirrorRTT = null;
            this._mirrorCanvas = null;
            this._mirrorCtx = null;
            this._mirrorCompCanvas = null;
            this._mirrorCompCtx = null;
            this._mirrorImgData = null;
            this._mirrorBuf = null;
            this._mirrorInScene = false;
            this._mirrorFrameReady = false;
            this._mirrorReading = false;
            this._mirrorReadStartMs = 0;
            this._mirrorHasFrame = false;
            this._mirrorBlackCount = 0;
            this._mirrorAccum = 0;
            this._mirrorFlipY = false;
            this._mirrorFlipVotes = 0;
            this._mirrorCalibrated = false;
            this._mirrorRoadPhase = 0;

            this._sRpm = 1150;
            this._sKmh = 0;
            this._sBoost = 0;
            this._sTemp = 72;
            this._sOil = 2.8;
            this._sSteer = 0;
            this._sLatG = 0;
            this._sLongG = 0;
            this._odoKm = 1842.6;
            this._kerbPhase = 0;
            this._bootSweep = 0;

            this._rotMat = new BABYLON.Matrix();
            this._fwd = new BABYLON.Vector3();
            this._right = new BABYLON.Vector3();
            this._up = new BABYLON.Vector3();
            this._eye = new BABYLON.Vector3();
            this._target = new BABYLON.Vector3();
            this._mEye = new BABYLON.Vector3();
            this._mTarget = new BABYLON.Vector3();

            this._dialFaceCache = new Map();
            this._wheelShadowCache = null;

            this._createCanvas();
            this._injectArmsOptionButton();
            this._initRearMirror();
            this.preload("ferrari_f40");

            if (this.sim && this.sim.bus && typeof this.sim.bus.on === "function") {
                this.sim.bus.on("graphics:presetApplied", () => this._resizeCanvas());
            }
        }

        _createCanvas() {
            const c = document.createElement("canvas");
            c.id = "gtCockpit2DCanvas";
            c.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;height:100dvh;pointer-events:none;z-index:12;display:none;";
            document.body.appendChild(c);
            this.canvas = c;
            this.ctx2d = c.getContext("2d");

            const onResize = () => this._resizeCanvas();
            window.addEventListener("resize", onResize, { passive: true });
            window.addEventListener("orientationchange", () => setTimeout(onResize, 160), { passive: true });
            this._resizeCanvas();
        }

        _injectArmsOptionButton() {
            if (document.getElementById("btnCockpitArms")) return;

            // 1. Integración nativa en el nuevo MENÚ HUD (index.html v3.1)
            const hudModalBody = document.querySelector("#hudMenuModal .gt-modal-body")
                || document.querySelector("#hudMenuModal .gt-modal-card");
            if (hudModalBody) {
                const row = document.createElement("div");
                row.className = "gt-opt-row";
                const lbl = document.createElement("span");
                lbl.textContent = "Brazos en cabina";
                const btn = document.createElement("button");
                btn.type = "button";
                btn.id = "btnCockpitArms";
                btn.className = "gt-toggle-btn";
                const syncBtn = () => {
                    btn.textContent = this._armsVisible ? "ON" : "OFF";
                    btn.classList.toggle("on", !!this._armsVisible);
                };
                syncBtn();
                btn.addEventListener("click", () => {
                    this._armsVisible = !this._armsVisible;
                    try { localStorage.setItem(ARMS_STORAGE_KEY, this._armsVisible ? "1" : "0"); } catch (e) {}
                    syncBtn();
                });
                row.appendChild(lbl);
                row.appendChild(btn);
                hudModalBody.appendChild(row);
                return;
            }

            // 2. Respaldo para versiones previas con #optDrawer
            const drawer = document.getElementById("optDrawer");
            if (!drawer) return;
            const targetRow = drawer.querySelector("#btnSurfTelem")
                ? drawer.querySelector("#btnSurfTelem").parentElement
                : drawer.querySelector(".opt-row:last-of-type");
            if (!targetRow) return;

            const btn = document.createElement("button");
            btn.type = "button";
            btn.id = "btnCockpitArms";
            btn.className = "hud-btn";
            const syncBtn = () => {
                btn.textContent = "🧤 BRAZOS: " + (this._armsVisible ? "ON" : "OFF");
                btn.classList.toggle("on", !!this._armsVisible);
            };
            syncBtn();
            btn.addEventListener("click", () => {
                this._armsVisible = !this._armsVisible;
                try { localStorage.setItem(ARMS_STORAGE_KEY, this._armsVisible ? "1" : "0"); } catch (e) {}
                syncBtn();
            });
            targetRow.appendChild(btn);
        }

        _resizeCanvas() {
            if (!this.canvas) return;
            const presetId = (this.sim && this.sim.graphics && this.sim.graphics.currentPreset)
                ? this.sim.graphics.currentPreset.id
                : "high";
            const capDpr = presetId === "low" ? 1.0 : (presetId === "medium" ? 1.25 : (presetId === "ultra" ? 1.65 : 1.40));
            const dpr = Math.min(window.devicePixelRatio || 1, capDpr);
            const w = Math.max(1, Math.round(window.innerWidth * dpr));
            const h = Math.max(1, Math.round(window.innerHeight * dpr));
            if (this.canvas.width !== w || this.canvas.height !== h) {
                this.canvas.width = w;
                this.canvas.height = h;
                if (this._dialFaceCache) this._dialFaceCache.clear();
                this._wheelShadowCache = null;
            }
        }

        _initRearMirror() {
            const scene = this.sim && this.sim.scene;
            if (!scene || !BABYLON.RenderTargetTexture || !BABYLON.FreeCamera) return;
            try {
                const mw = this._mirrorW;
                const mh = this._mirrorH;

                const cam = new BABYLON.FreeCamera("gtRearMirrorCam", new BABYLON.Vector3(0, 1.18, 0), scene);
                cam.fov = 0.86;
                cam.minZ = 0.25;
                cam.maxZ = 3500;

                const texType = (BABYLON.Constants && BABYLON.Constants.TEXTURETYPE_UNSIGNED_BYTE !== undefined)
                    ? BABYLON.Constants.TEXTURETYPE_UNSIGNED_BYTE
                    : 0;
                const rtt = new BABYLON.RenderTargetTexture(
                    "gtRearMirrorRTT",
                    { width: mw, height: mh },
                    scene,
                    false,
                    true,
                    texType
                );
                rtt.activeCamera = cam;
                rtt.renderList = null;
                rtt.ignoreCameraViewport = true;
                rtt.samples = 1;
                rtt.refreshRate = 4;
                rtt.renderParticles = false;
                rtt.renderSprites = true;
                rtt.clearColor = new BABYLON.Color4(0.56, 0.70, 0.86, 1.0);
                if (rtt.onAfterRenderObservable) {
                    rtt.onAfterRenderObservable.add(() => {
                        this._mirrorFrameReady = true;
                    });
                }

                const mc = document.createElement("canvas");
                mc.width = mw; mc.height = mh;
                const mctx = mc.getContext("2d");

                const compC = document.createElement("canvas");
                compC.width = mw; compC.height = mh;
                const compCtx = compC.getContext("2d");

                this._mirrorCam = cam;
                this._mirrorRTT = rtt;
                this._mirrorCanvas = mc;
                this._mirrorCtx = mctx;
                this._mirrorCompCanvas = compC;
                this._mirrorCompCtx = compCtx;
                this._mirrorImgData = mctx.createImageData(mw, mh);
                this._mirrorBuf = new Uint8Array(mw * mh * 4);
                this._mirrorDelayTimer = 0;
            } catch (e) {
                console.warn("[CockpitOverlay2D] Espejo retrovisor RTT no disponible:", e);
            }
        }

        _refreshMirrorRenderList(vehicle) {
            const scene = this.sim && this.sim.scene;
            if (!scene || !this._mirrorRTT) return;
            try {
                // Excluye mallas del propio auto y micro-props invisibles en 256x96 (reduce ~65% draw calls y compilaciones WebGPU)
                const skipRe = /^(veh|mule|gtCarContactAO|gtBrakeGroundGlow|gtContactShadow|gtBrakeGlow|gtFlame|gtPuff|pitAirPuff|pitMech|pitGantry|pitHero|pitSignal|pitSigLed|pitLollipop|pitFuel|pitStand|fuelRig|fuelDryBreak|trkPitBox|trkPitEntryArrow|trkBoard|trkCone|trk_racing_dots|trkDot|scnSkid|scnGrid|scnBrake|scnMarshal|scnStartLed|scnFence|scnSponsor|scnStandRail|scnStandUnderRoof|scnStandFascia)/i;
                const ownCar = new Set();
                const veh = vehicle || (this.getVehicle ? this.getVehicle() : null);
                if (veh && veh.chassisNode && typeof veh.chassisNode.getChildMeshes === "function") {
                    const cm = veh.chassisNode.getChildMeshes(false);
                    for (let i = 0; i < cm.length; i++) ownCar.add(cm[i]);
                }

                const list = [];
                const meshes = scene.meshes || [];
                for (let i = 0; i < meshes.length; i++) {
                    const m = meshes[i];
                    if (!m || m.isDisposed() || !m.isEnabled() || !m.isVisible) continue;
                    if (ownCar.has(m)) continue;
                    if (!m.getTotalVertices || m.getTotalVertices() === 0) continue;
                    const nm = m.name || "";
                    if (skipRe.test(nm)) continue;
                    list.push(m);
                }
                this._mirrorRTT.renderList = list.length >= 4 ? list : null;
            } catch (e) {
                this._mirrorRTT.renderList = null;
            }
        }

        _syncMirrorCamera(vehicle, mCfg) {
            if (!this._mirrorCam || !vehicle || !vehicle.chassisNode) return;
            const node = vehicle.chassisNode;
            const p = node.position;
            const q = node.rotationQuaternion || BABYLON.Quaternion.Identity();
            q.toRotationMatrix(this._rotMat);
            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Z, this._rotMat, this._fwd);
            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.X, this._rotMat, this._right);
            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Y, this._rotMat, this._up);

            const mx = mCfg && mCfg.x !== undefined ? mCfg.x : 0.0;
            const my = mCfg && mCfg.y !== undefined ? mCfg.y : 1.18;
            const mz = mCfg && mCfg.z !== undefined ? mCfg.z : -0.48;
            const lookBack = mCfg && mCfg.lookBack ? mCfg.lookBack : 35.0;
            const lookDown = mCfg && mCfg.lookDown !== undefined ? mCfg.lookDown : -1.35;

            this._mEye.set(
                p.x + this._right.x * mx + this._up.x * my + this._fwd.x * mz,
                p.y + this._right.y * mx + this._up.y * my + this._fwd.y * mz,
                p.z + this._right.z * mx + this._up.z * my + this._fwd.z * mz
            );
            this._mTarget.set(
                this._mEye.x - this._fwd.x * lookBack + this._up.x * lookDown,
                this._mEye.y - this._fwd.y * lookBack + this._up.y * lookDown,
                this._mEye.z - this._fwd.z * lookBack + this._up.z * lookDown
            );

            this._mirrorCam.position.copyFrom(this._mEye);
            this._mirrorCam.upVector.set(this._up.x * 0.25, this._up.y * 0.25 + 0.75, this._up.z * 0.25).normalize();
            this._mirrorCam.setTarget(this._mTarget);
            if (mCfg && mCfg.fov) this._mirrorCam.fov = mCfg.fov;
        }

        // Pre-compila en la pantalla de carga (93%) los pipelines WebGPU del RTT del espejo -> 0 ms de tirón al entrar a CABINA
        async warmUpMirrorGpu(vehicle) {
            const scene = this.sim && this.sim.scene;
            if (!scene || !this._mirrorRTT || !this._mirrorCam || !vehicle || !vehicle.chassisNode) return;
            if (this._mirrorWarmed) return;
            try {
                const prof = COCKPIT_PROFILES[(vehicle.spec && vehicle.spec.id) || "ferrari_f40"] || COCKPIT_PROFILES.ferrari_f40;
                this._syncMirrorCamera(vehicle, prof && prof.mirrorEye3D);
                this._refreshMirrorRenderList(vehicle);

                const prevRate = this._mirrorRTT.refreshRate;
                this._mirrorRTT.refreshRate = 1;
                if (!scene.customRenderTargets) scene.customRenderTargets = [];
                if (scene.customRenderTargets.indexOf(this._mirrorRTT) === -1) {
                    scene.customRenderTargets.push(this._mirrorRTT);
                }

                await new Promise((resolve) => {
                    let frames = 0;
                    let done = false;
                    const finish = () => {
                        if (done) return;
                        done = true;
                        clearTimeout(timer);
                        if (obs && scene.onAfterRenderObservable) {
                            try { scene.onAfterRenderObservable.remove(obs); } catch (e) {}
                        }
                        resolve();
                    };
                    const timer = setTimeout(finish, 1800);
                    const obs = scene.onAfterRenderObservable.add(() => {
                        frames++;
                        if (frames >= 2) finish();
                    });
                });

                // Pre-calienta el staging buffer de readPixels una vez antes de iniciar la carrera
                if (typeof this._mirrorRTT.readPixels === "function") {
                    try {
                        const engine = this.sim && this.sim.engine;
                        const isWebGPU = !!(engine && (engine.isWebGPU || (engine.description && /webgpu/i.test(engine.description))));
                        const p = isWebGPU
                            ? this._mirrorRTT.readPixels(0, 0, undefined, false)
                            : this._mirrorRTT.readPixels(0, 0, this._mirrorBuf, false);
                        if (p && typeof p.then === "function") {
                            await Promise.race([p.catch(() => null), new Promise((r) => setTimeout(r, 600))]);
                        }
                    } catch (e) {}
                }

                this._mirrorRTT.refreshRate = prevRate || 4;
                const idx = scene.customRenderTargets.indexOf(this._mirrorRTT);
                if (idx !== -1) scene.customRenderTargets.splice(idx, 1);
                this._mirrorInScene = false;
                this._mirrorFrameReady = false;
                this._mirrorReading = false;
                this._mirrorWarmed = true;
            } catch (e) {
                this._setMirrorActive(false);
            }
        }

        _setMirrorActive(active, vehicle) {
            const scene = this.sim && this.sim.scene;
            if (!scene || !this._mirrorRTT) return;
            if (!scene.customRenderTargets) scene.customRenderTargets = [];

            if (active && !this._mirrorInScene) {
                this._refreshMirrorRenderList(vehicle);
                if (scene.customRenderTargets.indexOf(this._mirrorRTT) === -1) {
                    scene.customRenderTargets.push(this._mirrorRTT);
                }
                this._mirrorInScene = true;
                this._mirrorFrameReady = false;
                this._mirrorReading = false;
                this._mirrorBlackCount = 0;
                this._mirrorListAge = 0;
            } else if (!active && this._mirrorInScene) {
                const idx = scene.customRenderTargets.indexOf(this._mirrorRTT);
                if (idx !== -1) scene.customRenderTargets.splice(idx, 1);
                this._mirrorInScene = false;
                this._mirrorFrameReady = false;
                this._mirrorReading = false;
            }
        }

        _updateRearMirror(dt, vehicle, mCfg) {
            this._mirrorRoadPhase += Math.abs(vehicle && vehicle.speedMs ? vehicle.speedMs : 0) * dt * 0.45;
            if (!this._mirrorCam || !this._mirrorRTT || !vehicle || !vehicle.chassisNode) return;

            this._syncMirrorCamera(vehicle, mCfg);

            // Activa el RTT 3D tras 1-2 cuadros limpios al entrar a cabina (ya pre-compilado en carga -> 0 ms de tirón)
            if (!this._mirrorInScene) {
                this._mirrorDelayTimer = Math.max(0, (this._mirrorDelayTimer || 0) - dt);
                if (this._mirrorDelayTimer <= 0) {
                    this._setMirrorActive(true, vehicle);
                }
                return;
            }

            // Re-sincroniza renderList cada 1.4 s al avanzar entre los 24 sectores de streaming
            this._mirrorListAge = (this._mirrorListAge || 0) + dt;
            if (this._mirrorListAge >= 1.4) {
                this._mirrorListAge = 0;
                this._refreshMirrorRenderList(vehicle);
            }

            const nowMs = performance.now();
            if (this._mirrorReading && (nowMs - this._mirrorReadStartMs) > 1200) {
                this._mirrorReading = false;
            }

            this._mirrorAccum += dt;
            const minInterval = this._mirrorBlackCount >= 6 ? 1.50 : 0.11;
            if (!this._mirrorFrameReady || this._mirrorReading || this._mirrorAccum < minInterval) return;
            if (typeof this._mirrorRTT.readPixels !== "function") return;

            this._mirrorAccum = 0;
            this._mirrorReading = true;
            this._mirrorReadStartMs = nowMs;
            const carUpright = this._up.y > 0.85;
            const engine = this.sim && this.sim.engine;
            const isWebGPU = !!(engine && (engine.isWebGPU || (engine.description && /webgpu/i.test(engine.description))));

            try {
                // En WebGPU dejamos que Babylon asigne el buffer alineado; en WebGL2 reutilizamos _mirrorBuf (Zero-GC)
                const res = isWebGPU
                    ? this._mirrorRTT.readPixels(0, 0, undefined, false)
                    : this._mirrorRTT.readPixels(0, 0, this._mirrorBuf, false);

                const applyBuf = (raw) => {
                    this._mirrorReading = false;
                    if (!raw || !this._mirrorImgData || !this._mirrorCtx) return;

                    const isFloat = (raw instanceof Float32Array);
                    const buf = isFloat
                        ? raw
                        : (raw instanceof Uint8Array || raw instanceof Uint8ClampedArray
                            ? raw
                            : new Uint8Array(raw.buffer, raw.byteOffset || 0, raw.byteLength));

                    const mw = this._mirrorW;
                    const mh = this._mirrorH;
                    const expectedLen = mw * mh * 4;
                    if (!buf || buf.length < expectedLen) return;

                    // Detección de cuadro vacío/negro (evita sobrescribir el espejo con ceros de GPU)
                    let sampleSum = 0;
                    const step = Math.max(4, Math.floor(expectedLen / 240)) & ~3;
                    for (let i = 0; i < expectedLen; i += step) {
                        if (isFloat) {
                            sampleSum += (buf[i] + buf[i + 1] + buf[i + 2]) * 255.0;
                        } else {
                            sampleSum += buf[i] + buf[i + 1] + buf[i + 2];
                        }
                    }
                    if (sampleSum < 120) {
                        this._mirrorBlackCount++;
                        return;
                    }
                    this._mirrorBlackCount = 0;

                    const dst = this._mirrorImgData.data;
                    const rowStride = Math.floor(buf.length / mh);
                    const packedRow = mw * 4;

                    if (rowStride === packedRow && !isFloat) {
                        for (let i = 0; i < expectedLen; i += 4) {
                            dst[i]     = MIRROR_SRGB_LUT[buf[i]];
                            dst[i + 1] = MIRROR_SRGB_LUT[buf[i + 1]];
                            dst[i + 2] = MIRROR_SRGB_LUT[buf[i + 2]];
                            dst[i + 3] = 255;
                        }
                    } else {
                        for (let y = 0; y < mh; y++) {
                            const srcRow = y * rowStride;
                            const dstRow = y * packedRow;
                            for (let x = 0; x < packedRow; x += 4) {
                                const si = srcRow + x;
                                const di = dstRow + x;
                                if (isFloat) {
                                    dst[di]     = MIRROR_SRGB_LUT[clamp(Math.round(buf[si] * 255), 0, 255)];
                                    dst[di + 1] = MIRROR_SRGB_LUT[clamp(Math.round(buf[si + 1] * 255), 0, 255)];
                                    dst[di + 2] = MIRROR_SRGB_LUT[clamp(Math.round(buf[si + 2] * 255), 0, 255)];
                                } else {
                                    dst[di]     = MIRROR_SRGB_LUT[buf[si]];
                                    dst[di + 1] = MIRROR_SRGB_LUT[buf[si + 1]];
                                    dst[di + 2] = MIRROR_SRGB_LUT[buf[si + 2]];
                                }
                                dst[di + 3] = 255;
                            }
                        }
                    }

                    if (!this._mirrorCalibrated && carUpright) {
                        const vote = CockpitVisionAI.analyzeMirrorVerticalOrientation(dst, mw, mh);
                        if (vote !== 0) {
                            this._mirrorFlipVotes += vote;
                            if (Math.abs(this._mirrorFlipVotes) >= 3) {
                                this._mirrorFlipY = (this._mirrorFlipVotes > 0);
                                this._mirrorCalibrated = true;
                            } else {
                                this._mirrorFlipY = (this._mirrorFlipVotes > 0);
                            }
                        }
                    }

                    this._mirrorCtx.putImageData(this._mirrorImgData, 0, 0);
                    this._mirrorHasFrame = true;
                };

                if (res && typeof res.then === "function") {
                    res.then(applyBuf).catch(() => {
                        this._mirrorReading = false;
                        this._mirrorBlackCount++;
                    });
                } else {
                    applyBuf(res);
                }
            } catch (e) {
                this._mirrorReading = false;
                this._mirrorBlackCount++;
            }
        }

        _paintMirrorFallbackScene(c2, mw, mh) {
            const pitchShift = clamp(-this._sLongG * 4.5, -10, 10);
            const rollAng = clamp(this._sLatG * 0.045, -0.14, 0.14);
            const steerShift = clamp(-this._sSteer * 24, -26, 26);
            const hy = mh * 0.44 + pitchShift;

            c2.save();
            c2.translate(mw * 0.5, mh * 0.5);
            c2.rotate(rollAng);
            c2.translate(-mw * 0.5, -mh * 0.5);

            // Cielo diurno Monza
            const sky = c2.createLinearGradient(0, -16, 0, hy);
            sky.addColorStop(0.0, "#5c88bd");
            sky.addColorStop(0.65, "#8cb1d6");
            sky.addColorStop(1.0, "#cadbe8");
            c2.fillStyle = sky;
            c2.fillRect(-20, -20, mw + 40, hy + 24);

            // Copa de árboles del parque
            c2.fillStyle = "#2b4626";
            c2.fillRect(-20, hy - 7, mw + 40, 10);
            c2.fillStyle = "#395c30";
            c2.fillRect(-20, hy - 3, mw + 40, 6);

            // Césped lateral
            const grass = c2.createLinearGradient(0, hy, 0, mh + 20);
            grass.addColorStop(0.0, "#38592d");
            grass.addColorStop(1.0, "#243a1d");
            c2.fillStyle = grass;
            c2.fillRect(-20, hy, mw + 40, mh - hy + 28);

            // Asfalto en perspectiva hacia atrás
            const vpX = mw * 0.5 + steerShift * 0.55;
            const roadTopW = mw * 0.09;
            const roadBotW = mw * 0.72;
            const roadGrad = c2.createLinearGradient(0, hy, 0, mh);
            roadGrad.addColorStop(0.0, "#4b515a");
            roadGrad.addColorStop(1.0, "#292d34");
            c2.fillStyle = roadGrad;
            c2.beginPath();
            c2.moveTo(vpX - roadTopW * 0.5, hy);
            c2.lineTo(vpX + roadTopW * 0.5, hy);
            c2.lineTo(mw * 0.5 + roadBotW * 0.5, mh + 8);
            c2.lineTo(mw * 0.5 - roadBotW * 0.5, mh + 8);
            c2.closePath();
            c2.fill();

            // Líneas blancas de borde y rayas de movimiento
            c2.strokeStyle = "rgba(241, 245, 249, 0.72)";
            c2.lineWidth = 1.6;
            c2.beginPath();
            c2.moveTo(vpX - roadTopW * 0.46, hy);
            c2.lineTo(mw * 0.5 - roadBotW * 0.46, mh + 8);
            c2.moveTo(vpX + roadTopW * 0.46, hy);
            c2.lineTo(mw * 0.5 + roadBotW * 0.46, mh + 8);
            c2.stroke();

            // Bandas sutiles de velocidad en el asfalto
            const ph = this._mirrorRoadPhase % 1.0;
            c2.strokeStyle = "rgba(255, 255, 255, 0.14)";
            c2.lineWidth = 1.2;
            for (let k = 0; k < 4; k++) {
                const u = ((k * 0.25 + ph) % 1.0);
                const t = u * u;
                const yLine = hy + t * (mh - hy);
                const halfSpan = (roadTopW + (roadBotW - roadTopW) * t) * 0.36;
                const cxLine = vpX + (mw * 0.5 - vpX) * t;
                c2.beginPath();
                c2.moveTo(cxLine - halfSpan, yLine);
                c2.lineTo(cxLine + halfSpan, yLine);
                c2.stroke();
            }

            c2.restore();
        }

        _drawRearMirror(ctx, ox, oy, drawW, drawH, mirrorInfo) {
            if (!mirrorInfo || !mirrorInfo.rect) return;
            const mRect = mirrorInfo.rect;
            const maskCvs = mirrorInfo.maskCanvas;
            const x = ox + mRect.x0 * drawW;
            const y = oy + mRect.y0 * drawH;
            const w = (mRect.x1 - mRect.x0) * drawW;
            const h = (mRect.y1 - mRect.y0) * drawH;

            if (maskCvs && this._mirrorCompCtx && this._mirrorCompCanvas) {
                const mw = this._mirrorW;
                const mh = this._mirrorH;
                const c2 = this._mirrorCompCtx;
                c2.save();
                c2.globalCompositeOperation = "source-over";
                c2.clearRect(0, 0, mw, mh);

                if (this._mirrorHasFrame && this._mirrorCanvas) {
                    c2.save();
                    c2.translate(mw * 0.5, mh * 0.5);
                    c2.scale(-1, this._mirrorFlipY ? -1 : 1);
                    c2.drawImage(this._mirrorCanvas, -mw * 0.5, -mh * 0.5, mw, mh);
                    c2.restore();
                } else {
                    this._paintMirrorFallbackScene(c2, mw, mh);
                }

                c2.fillStyle = "rgba(15, 28, 48, 0.07)";
                c2.fillRect(0, 0, mw, mh);
                const gloss = c2.createLinearGradient(0, 0, mw * 0.65, mh);
                gloss.addColorStop(0.0, "rgba(255, 255, 255, 0.16)");
                gloss.addColorStop(0.35, "rgba(255, 255, 255, 0.02)");
                gloss.addColorStop(1.0, "rgba(0, 0, 0, 0.12)");
                c2.fillStyle = gloss;
                c2.fillRect(0, 0, mw, mh);

                c2.globalCompositeOperation = "destination-in";
                c2.drawImage(maskCvs, 0, 0, mw, mh);
                c2.restore();

                ctx.drawImage(this._mirrorCompCanvas, x, y, w, h);
                return;
            }

            // Si el PNG tenía cristal opaco (sin agujero alfa), se dibuja encima con recorte interno limpio
            const padX = w * 0.04;
            const padY = h * 0.08;
            const ix = x + padX;
            const iy = y + padY;
            const iw = Math.max(4, w - padX * 2);
            const ih = Math.max(4, h - padY * 2);
            const rad = Math.max(6, ih * 0.24);

            ctx.save();
            ctx.beginPath();
            if (typeof ctx.roundRect === "function") ctx.roundRect(ix, iy, iw, ih, rad);
            else ctx.rect(ix, iy, iw, ih);
            ctx.clip();

            if (this._mirrorHasFrame && this._mirrorCanvas) {
                ctx.save();
                ctx.translate(ix + iw * 0.5, iy + ih * 0.5);
                ctx.scale(-1, this._mirrorFlipY ? -1 : 1);
                ctx.drawImage(this._mirrorCanvas, -iw * 0.5, -ih * 0.5, iw, ih);
                ctx.restore();
            } else if (this._mirrorCompCtx && this._mirrorCompCanvas) {
                const mw = this._mirrorW, mh = this._mirrorH;
                this._mirrorCompCtx.globalCompositeOperation = "source-over";
                this._mirrorCompCtx.clearRect(0, 0, mw, mh);
                this._paintMirrorFallbackScene(this._mirrorCompCtx, mw, mh);
                ctx.drawImage(this._mirrorCompCanvas, ix, iy, iw, ih);
            }

            const gloss = ctx.createLinearGradient(ix, iy, ix + iw * 0.65, iy + ih);
            gloss.addColorStop(0.0, "rgba(255, 255, 255, 0.16)");
            gloss.addColorStop(0.35, "rgba(255, 255, 255, 0.02)");
            gloss.addColorStop(1.0, "rgba(0, 0, 0, 0.14)");
            ctx.fillStyle = gloss;
            ctx.fillRect(ix, iy, iw, ih);

            ctx.strokeStyle = "rgba(8, 10, 14, 0.72)";
            ctx.lineWidth = Math.max(2, ih * 0.08);
            ctx.stroke();
            ctx.restore();
        }

        _drawOnePieceArms(ctx, armsAsset, wheelMetrics, armCfg, wx, wy, wd, rotRad) {
            if (!armsAsset || !armsAsset.left || !armsAsset.right) return;
            const cfg = armCfg || {};
            const visDiamFrac = (wheelMetrics && wheelMetrics.visibleDiamFrac) || 0.90;
            const rimRadFrac  = (wheelMetrics && wheelMetrics.rimCenterRadFrac) || 0.412;

            const visWheelD = wd * visDiamFrac;
            const rimR = wd * rimRadFrac;
            const targetHandRatio = cfg.handWidthToWheelRatio || 0.255;
            const restTilt = cfg.restTiltRad !== undefined ? cfg.restTiltRad : 0.12;
            const pushFollow = cfg.pushFollowFactor !== undefined ? cfg.pushFollowFactor : 0.80;
            const pullFollow = cfg.pullFollowFactor !== undefined ? cfg.pullFollowFactor : 0.36;

            const drawOneArm = (arm, side) => {
                const sc = (visWheelD * targetHandRatio) / Math.max(40, arm.handWidthPx);
                const wAng = (side < 0) ? (Math.PI + rotRad) : rotRad;
                const rimX = wx + Math.cos(wAng) * rimR;
                const rimY = wy + Math.sin(wAng) * rimR;

                const isPushing = (side * rotRad) < 0;
                const follow = isPushing ? pushFollow : pullFollow;
                const desiredWorldRot = (-side) * restTilt + rotRad * follow;
                const drawRot = desiredWorldRot - (arm.photoRot || 0);

                ctx.save();
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = "high";
                ctx.translate(rimX, rimY);
                ctx.rotate(drawRot);
                ctx.scale(sc, sc);
                ctx.drawImage(arm.canvas, -arm.gripX, -arm.gripY, arm.w, arm.h);
                ctx.restore();
            };

            drawOneArm(armsAsset.left,  -1);
            drawOneArm(armsAsset.right, +1);
        }

        async preload(vehicleId) {
            const prof = COCKPIT_PROFILES[vehicleId];
            if (!prof || this._cache.has(vehicleId) || this._loading.has(vehicleId) || this._failed.has(vehicleId)) return;
            this._loading.add(vehicleId);

            try {
                const [rawCockpit, rawWheel, rawArmSingle] = await Promise.all([
                    loadFirstAvailableImage(prof.cockpitUrls),
                    loadFirstAvailableImage(prof.wheelUrls),
                    prof.armSingleUrls ? loadFirstAvailableImage(prof.armSingleUrls) : Promise.resolve(null)
                ]);
                if (!rawCockpit) {
                    this._failed.add(vehicleId);
                    console.warn(`[CockpitOverlay2D] No se encontró assets/cockpit/f40_cockpit.png para ${vehicleId}.`);
                    return;
                }
                const cockpitImg = prepareCockpitImage(rawCockpit, "cockpit");
                const wheelImg = rawWheel ? prepareCockpitImage(rawWheel, "wheel") : null;
                const armsPair = rawArmSingle ? prepareOnePieceArms(rawArmSingle) : null;

                const wheelMetrics = CockpitVisionAI.analyzeWheel(wheelImg);
                const mirrorInfo = CockpitVisionAI.detectMirrorMask(cockpitImg, prof.mirror);

                this._cache.set(vehicleId, {
                    profile: prof,
                    cockpit: cockpitImg,
                    wheel: wheelImg,
                    arms: armsPair,
                    wheelMetrics,
                    mirrorInfo,
                    imgW: cockpitImg.naturalWidth || cockpitImg.width || 1920,
                    imgH: cockpitImg.naturalHeight || cockpitImg.height || 1080
                });
            } catch (e) {
                console.warn("[CockpitOverlay2D] Error cargando cabina PNG:", e);
            } finally {
                this._loading.delete(vehicleId);
            }
        }

        // Pre-calienta canvas 2D, diales Veglia y texturas GPU durante la pantalla de carga (cero tirón al entrar a cabina)
        warmUp(vehicleId) {
            const asset = this._cache.get(vehicleId);
            if (!asset || !this.canvas || !this.ctx2d) return;
            try {
                this._resizeCanvas();
                const cw = this.canvas.width;
                const ch = this.canvas.height;
                const coverScale = Math.max(cw / asset.imgW, ch / asset.imgH) * 1.032;
                const drawW = asset.imgW * coverScale;
                const prof = asset.profile;
                const g = prof.gauges;

                this._getOrBakeDialFace("rpm", g.rpm.rW * drawW, {
                    minVal: 0, maxVal: g.rpm.maxVal, startDeg: 132, endDeg: 408,
                    majorStep: 1000, minorPerMajor: 2, labelScale: 1000,
                    unitText: "RPM x1000", brandText: "VEGLIA", redFrom: g.rpm.redStart, isSmall: false
                });
                this._getOrBakeDialFace("spd", g.speed.rW * drawW, {
                    minVal: 0, maxVal: g.speed.maxVal, startDeg: 132, endDeg: 408,
                    majorStep: 40, minorPerMajor: 2, labelScale: 1,
                    unitText: "km/h", brandText: "VEGLIA", isSmall: false
                });
                this._getOrBakeDialFace("bst", g.boost.rW * drawW, {
                    minVal: 0, maxVal: g.boost.maxVal, startDeg: 140, endDeg: 400,
                    majorStep: 0.5, minorPerMajor: 2, unitText: "BAR", redFrom: 1.15, isSmall: true
                });
                this._getOrBakeDialFace("tmp", g.temp.rW * drawW, {
                    minVal: g.temp.minVal, maxVal: g.temp.maxVal, startDeg: 145, endDeg: 395,
                    majorStep: 30, minorPerMajor: 2, unitText: "°C", redFrom: 112, isSmall: true
                });
                this._getOrBakeDialFace("oil", g.oil.rW * drawW, {
                    minVal: g.oil.minVal, maxVal: g.oil.maxVal, startDeg: 145, endDeg: 395,
                    majorStep: 2, minorPerMajor: 2, unitText: "OIL", isSmall: true
                });
                if (asset.wheel) this._getWheelShadowCanvas(prof.wheel.diamW * drawW);

                // Fuerza subida temprana a textura del compositor 2D (invisible porque canvas está display:none)
                const ctx = this.ctx2d;
                ctx.clearRect(0, 0, cw, ch);
                if (asset.cockpit) ctx.drawImage(asset.cockpit, 0, 0, 16, 16);
                if (asset.wheel) ctx.drawImage(asset.wheel, 0, 0, 16, 16);
                if (asset.arms && asset.arms.left) ctx.drawImage(asset.arms.left.canvas, 0, 0, 16, 16);
                if (asset.arms && asset.arms.right) ctx.drawImage(asset.arms.right.canvas, 0, 0, 16, 16);
                ctx.clearRect(0, 0, cw, ch);
            } catch (e) {}
        }

        _setCar3DVisible(vehicle, visible) {
            if (!visible) {
                if (this._hiddenCarMeshes.length > 0) return;
                if (!vehicle || !vehicle.chassisNode || !vehicle.chassisNode.getChildMeshes) return;
                const meshes = vehicle.chassisNode.getChildMeshes(false);
                for (let i = 0; i < meshes.length; i++) {
                    const m = meshes[i];
                    if (m && m.isVisible) {
                        m.isVisible = false;
                        this._hiddenCarMeshes.push(m);
                    }
                }
            } else {
                while (this._hiddenCarMeshes.length) {
                    const m = this._hiddenCarMeshes.pop();
                    try { if (m && !m.isDisposed()) m.isVisible = true; } catch (e) {}
                }
            }
        }

        _setOldGlovesHidden(hide) {
            if (hide) {
                if (this._hiddenGloveEls.length > 0) return;
                const vm = this.vehicleManager;
                if (vm && vm._glovesWrap && vm._glovesWrap.style) {
                    const el = vm._glovesWrap;
                    this._hiddenGloveEls.push({ el, prevDisplay: el.style.display });
                    el.style.display = "none";
                }
            } else {
                while (this._hiddenGloveEls.length) {
                    const rec = this._hiddenGloveEls.pop();
                    if (rec && rec.el && rec.el.style) rec.el.style.display = rec.prevDisplay || "";
                }
            }
        }

        _deactivate(vehicle) {
            if (!this._active) return;
            this._active = false;
            this._mirrorDelayTimer = 0;
            this._setMirrorActive(false);
            if (this.canvas) this.canvas.style.display = "none";
            this._setCar3DVisible(vehicle, true);
            this._setOldGlovesHidden(false);
        }

        _positionCleanRoadCamera(vehicle, eyeCfg) {
            const cam = this.sim && this.sim.camera;
            if (!cam || !vehicle || !vehicle.chassisNode) return;
            const node = vehicle.chassisNode;
            const p = node.position;
            const q = node.rotationQuaternion || BABYLON.Quaternion.Identity();
            q.toRotationMatrix(this._rotMat);
            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Z, this._rotMat, this._fwd);
            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.X, this._rotMat, this._right);
            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Y, this._rotMat, this._up);

            if (cam.upperBetaLimit !== undefined) cam.upperBetaLimit = Math.PI - 0.05;
            if (cam.lowerBetaLimit !== undefined) cam.lowerBetaLimit = 0.05;
            if (cam.lowerRadiusLimit !== undefined) cam.lowerRadiusLimit = 0.05;
            if (cam.upperRadiusLimit !== undefined) cam.upperRadiusLimit = 100.0;
            cam.minZ = 0.12;

            const ex = eyeCfg.x !== undefined ? eyeCfg.x : -0.24;
            const ey = eyeCfg.y !== undefined ? eyeCfg.y : 0.78;
            const ez = eyeCfg.z !== undefined ? eyeCfg.z : 0.55;
            const lookAhead = eyeCfg.lookAhead || 24.0;
            const lookDown = eyeCfg.lookDown !== undefined ? eyeCfg.lookDown : -5.10;

            this._eye.set(
                p.x + this._right.x * ex + this._up.x * ey + this._fwd.x * ez,
                p.y + this._right.y * ex + this._up.y * ey + this._fwd.y * ez,
                p.z + this._right.z * ex + this._up.z * ey + this._fwd.z * ez
            );
            const apexShift = clamp((vehicle.steerInputSmooth || 0) * 1.4, -1.6, 1.6);
            this._target.set(
                this._eye.x + this._fwd.x * lookAhead + this._up.x * lookDown + this._right.x * apexShift,
                this._eye.y + this._fwd.y * lookAhead + this._up.y * lookDown + this._right.y * apexShift,
                this._eye.z + this._fwd.z * lookAhead + this._up.z * lookDown + this._right.z * apexShift
            );

            cam.upVector.set(this._up.x * 0.25, this._up.y * 0.25 + 0.75, this._up.z * 0.25).normalize();
            if (typeof cam.setPosition === "function") {
                cam.setTarget(this._target);
                cam.setPosition(this._eye);
            } else {
                cam.position.copyFrom(this._eye);
                cam.setTarget(this._target);
            }
            if (eyeCfg.fov) {
                const spdBoost = clamp(Math.abs(vehicle.speedKmh || 0) / 330, 0, 1) * 0.09;
                cam.fov = eyeCfg.fov + spdBoost;
            }
        }

        _getOrBakeDialFace(cacheKey, r, opts) {
            const qR = Math.max(8, Math.round(r * 2) / 2);
            const fullKey = `${cacheKey}_${qR}`;
            const cached = this._dialFaceCache.get(fullKey);
            if (cached) return cached;

            const pad = 4;
            const size = Math.ceil((qR + pad) * 2);
            const half = size * 0.5;
            const {
                minVal, maxVal, startDeg, endDeg,
                majorStep, minorPerMajor,
                labelScale, unitText, brandText,
                redFrom, isSmall
            } = opts;

            const faceCvs = document.createElement("canvas");
            faceCvs.width = size;
            faceCvs.height = size;
            const ctx = faceCvs.getContext("2d");

            const cx = half, cy = half;
            const bgGrad = ctx.createRadialGradient(cx, cy - qR * 0.15, qR * 0.08, cx, cy, qR);
            bgGrad.addColorStop(0.0, "#15171c");
            bgGrad.addColorStop(0.84, "#090a0d");
            bgGrad.addColorStop(1.0, "#040507");
            ctx.beginPath();
            ctx.arc(cx, cy, qR, 0, Math.PI * 2);
            ctx.fillStyle = bgGrad;
            ctx.fill();

            ctx.lineWidth = Math.max(1.2, qR * 0.045);
            ctx.strokeStyle = "rgba(85, 92, 105, 0.55)";
            ctx.stroke();

            const spanDeg = endDeg - startDeg;
            const valToRad = (v) => {
                const t = clamp((v - minVal) / (maxVal - minVal), 0, 1);
                return (startDeg + t * spanDeg) * Math.PI / 180;
            };

            if (redFrom !== undefined && redFrom < maxVal) {
                ctx.beginPath();
                ctx.arc(cx, cy, qR * 0.84, valToRad(redFrom), valToRad(maxVal));
                ctx.strokeStyle = "#ef4444";
                ctx.lineWidth = Math.max(2.0, qR * 0.085);
                ctx.stroke();
            }

            const totalMajor = Math.round((maxVal - minVal) / majorStep);
            for (let i = 0; i <= totalMajor; i++) {
                const vMaj = minVal + i * majorStep;
                const aMaj = valToRad(vMaj);
                const isRed = (redFrom !== undefined && vMaj >= redFrom);

                const rOut = qR * 0.90;
                const rIn  = qR * (isSmall ? 0.68 : 0.75);
                ctx.beginPath();
                ctx.moveTo(cx + Math.cos(aMaj) * rIn,  cy + Math.sin(aMaj) * rIn);
                ctx.lineTo(cx + Math.cos(aMaj) * rOut, cy + Math.sin(aMaj) * rOut);
                ctx.strokeStyle = isRed ? "#f87171" : "#f59e0b";
                ctx.lineWidth = Math.max(1.2, qR * (isSmall ? 0.055 : 0.036));
                ctx.stroke();

                if (!isSmall) {
                    const num = Math.round(vMaj / (labelScale || 1));
                    const rTxt = qR * 0.57;
                    ctx.fillStyle = isRed ? "#fca5a5" : "#fbbf24";
                    ctx.font = `700 ${Math.max(7, Math.round(qR * 0.195))}px ui-monospace, monospace`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText(String(num), cx + Math.cos(aMaj) * rTxt, cy + Math.sin(aMaj) * rTxt);
                }

                if (i < totalMajor && minorPerMajor > 1) {
                    for (let m = 1; m < minorPerMajor; m++) {
                        const vm = vMaj + (majorStep * m) / minorPerMajor;
                        const am = valToRad(vm);
                        const isRedM = (redFrom !== undefined && vm >= redFrom);
                        ctx.beginPath();
                        ctx.moveTo(cx + Math.cos(am) * (qR * 0.81), cy + Math.sin(am) * (qR * 0.81));
                        ctx.lineTo(cx + Math.cos(am) * rOut,       cy + Math.sin(am) * rOut);
                        ctx.strokeStyle = isRedM ? "rgba(248,113,113,0.85)" : "rgba(245,158,11,0.78)";
                        ctx.lineWidth = Math.max(0.8, qR * 0.02);
                        ctx.stroke();
                    }
                }
            }

            if (brandText && !isSmall) {
                ctx.fillStyle = "rgba(251, 191, 36, 0.72)";
                ctx.font = `700 ${Math.max(5, Math.round(qR * 0.11))}px sans-serif`;
                ctx.textAlign = "center";
                ctx.textBaseline = "alphabetic";
                ctx.fillText(brandText, cx, cy - qR * 0.24);
            }
            if (unitText) {
                ctx.fillStyle = isSmall ? "rgba(251, 191, 36, 0.82)" : "rgba(226, 232, 240, 0.72)";
                ctx.font = `700 ${Math.max(5, Math.round(qR * (isSmall ? 0.24 : 0.12)))}px ui-monospace, monospace`;
                ctx.textAlign = "center";
                ctx.textBaseline = "alphabetic";
                ctx.fillText(unitText, cx, cy + qR * (isSmall ? 0.44 : 0.28));
            }

            // Capa de brillo de cristal pre-horneada
            const glareCvs = document.createElement("canvas");
            glareCvs.width = size;
            glareCvs.height = size;
            const gctx = glareCvs.getContext("2d");
            const gl = gctx.createLinearGradient(cx - qR, cy - qR, cx + qR * 0.4, cy + qR * 0.4);
            gl.addColorStop(0.0, "rgba(255,255,255,0.12)");
            gl.addColorStop(0.45, "rgba(255,255,255,0.02)");
            gl.addColorStop(1.0, "rgba(255,255,255,0.0)");
            gctx.beginPath();
            gctx.arc(cx, cy, qR * 0.96, 0, Math.PI * 2);
            gctx.fillStyle = gl;
            gctx.fill();

            const entry = { faceCvs, glareCvs, half, size };
            if (this._dialFaceCache.size > 24) this._dialFaceCache.clear();
            this._dialFaceCache.set(fullKey, entry);
            return entry;
        }

        _getWheelShadowCanvas(wd) {
            const qWd = Math.max(64, Math.round(wd));
            if (this._wheelShadowCache && this._wheelShadowCache.wd === qWd) {
                return this._wheelShadowCache.cvs;
            }
            const pad = Math.ceil(qWd * 0.12);
            const sz = qWd + pad * 2;
            const cvs = document.createElement("canvas");
            cvs.width = sz;
            cvs.height = sz;
            const sctx = cvs.getContext("2d");
            const half = sz * 0.5;
            const outerR = qWd * 0.50;
            const innerR = qWd * 0.34;
            const grad = sctx.createRadialGradient(half, half, innerR * 0.7, half, half, outerR + pad * 0.85);
            grad.addColorStop(0.0, "rgba(0,0,0,0.0)");
            grad.addColorStop(0.55, "rgba(0,0,0,0.22)");
            grad.addColorStop(0.78, "rgba(0,0,0,0.44)");
            grad.addColorStop(1.0, "rgba(0,0,0,0.0)");
            sctx.fillStyle = grad;
            sctx.beginPath();
            sctx.arc(half, half, outerR + pad * 0.85, 0, Math.PI * 2);
            sctx.fill();
            this._wheelShadowCache = { wd: qWd, cvs, pad };
            return cvs;
        }

        _drawVegliaDial(ctx, cx, cy, r, opts) {
            const {
                minVal, maxVal, value,
                startDeg, endDeg,
                odoText, isSmall, cacheKey
            } = opts;

            // 1. Fondo estático Veglia Borletti desde caché offscreen (cero gradientes/textos por frame)
            const baked = this._getOrBakeDialFace(cacheKey || (isSmall ? "sm" : "lg"), r, opts);
            ctx.drawImage(baked.faceCvs, cx - baked.half, cy - baked.half);

            if (odoText && !isSmall) {
                const bw = r * 0.72, bh = r * 0.20;
                ctx.fillStyle = "#030406";
                ctx.fillRect(cx - bw * 0.5, cy + r * 0.36, bw, bh);
                ctx.strokeStyle = "rgba(148,163,184,0.35)";
                ctx.lineWidth = 1;
                ctx.strokeRect(cx - bw * 0.5, cy + r * 0.36, bw, bh);
                ctx.fillStyle = "#e2e8f0";
                ctx.font = `700 ${Math.max(6, Math.round(r * 0.135))}px ui-monospace, monospace`;
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(odoText, cx, cy + r * 0.36 + bh * 0.53);
            }

            // 2. Aguja viva con halo suave sin shadowBlur gaussiano en CPU
            const tVal = clamp((value - minVal) / (maxVal - minVal), 0, 1);
            const ang = (startDeg + tVal * (endDeg - startDeg)) * Math.PI / 180;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(ang);
            ctx.beginPath();
            ctx.moveTo(-r * 0.21, -r * 0.068);
            ctx.lineTo(r * 0.86,  -r * 0.028);
            ctx.lineTo(r * 0.86,   r * 0.028);
            ctx.lineTo(-r * 0.21,  r * 0.068);
            ctx.closePath();
            ctx.fillStyle = "rgba(255, 85, 20, 0.24)";
            ctx.fill();

            ctx.beginPath();
            ctx.moveTo(-r * 0.20, -r * 0.045);
            ctx.lineTo(r * 0.84,  -r * 0.014);
            ctx.lineTo(r * 0.84,   r * 0.014);
            ctx.lineTo(-r * 0.20,  r * 0.045);
            ctx.closePath();
            ctx.fillStyle = "#ff4518";
            ctx.fill();
            ctx.restore();

            ctx.beginPath();
            ctx.arc(cx, cy, r * (isSmall ? 0.16 : 0.125), 0, Math.PI * 2);
            ctx.fillStyle = "#181a20";
            ctx.fill();
            ctx.strokeStyle = "rgba(148,163,184,0.45)";
            ctx.lineWidth = Math.max(1, r * 0.025);
            ctx.stroke();

            // 3. Reflejo de cristal desde caché offscreen
            ctx.drawImage(baked.glareCvs, cx - baked.half, cy - baked.half);
        }

        _drawLed(ctx, x, y, r, color, lit) {
            if (lit) {
                ctx.beginPath();
                ctx.arc(x, y, r * 2.1, 0, Math.PI * 2);
                ctx.fillStyle = color;
                ctx.globalAlpha = 0.26;
                ctx.fill();
                ctx.globalAlpha = 1.0;
            }
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fillStyle = lit ? color : "rgba(24, 28, 36, 0.85)";
            ctx.fill();
            ctx.strokeStyle = "rgba(255,255,255,0.22)";
            ctx.lineWidth = Math.max(0.8, r * 0.22);
            ctx.stroke();
        }

        _drawDigitalGT3Dash(ctx, ox, oy, drawW, drawH, prof, t) {
            const dd = prof.digitalDash;
            if (!dd) return;
            const x = ox + dd.x0 * drawW;
            const y = oy + dd.y0 * drawH;
            const w = (dd.x1 - dd.x0) * drawW;
            const h = (dd.y1 - dd.y0) * drawH;
            if (w < 20 || h < 14) return;

            ctx.save();
            // Fondo OLED oscuro con leve gradiente automotriz
            const grad = ctx.createLinearGradient(x, y, x, y + h);
            grad.addColorStop(0, "#070c16");
            grad.addColorStop(1, "#0b1424");
            ctx.fillStyle = grad;
            ctx.fillRect(x, y, w, h);

            // Borde interior sutil cian ONOKI
            ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
            ctx.lineWidth = Math.max(1, w * 0.008);
            ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);

            // 1. Barra superior de RPM (0 .. 10.800 RPM)
            const maxRpm = dd.maxRpm || 10800;
            const redRpm = dd.redRpm || 9600;
            const rpmFrac = clamp(this._sRpm / maxRpm, 0, 1);
            const barX = x + w * 0.05;
            const barY = y + h * 0.09;
            const barW = w * 0.90;
            const barH = h * 0.14;
            const segs = 22;
            const gap = Math.max(1, barW * 0.012);
            const segW = (barW - gap * (segs - 1)) / segs;
            for (let i = 0; i < segs; i++) {
                const f = (i + 1) / segs;
                const lit = rpmFrac >= (i / segs) + 0.015;
                let col = "rgba(30, 41, 59, 0.72)";
                if (lit) {
                    if (f > (redRpm / maxRpm)) col = "#ef4444";
                    else if (f > 0.72) col = "#f59e0b";
                    else col = "#38bdf8";
                }
                ctx.fillStyle = col;
                ctx.fillRect(barX + i * (segW + gap), barY, segW, barH);
            }

            // 2. Marcha gigante central (R / N / 1..5)
            const rawGear = t && typeof t.gear === "number" ? t.gear : 1;
            const gearStr = rawGear < 0 ? "R" : (rawGear === 0 ? "N" : String(rawGear));
            const shiftFlash = (this._sRpm >= (dd.shiftRpm || 10050)) && ((Math.floor(performance.now() / 80) % 2) === 0);
            ctx.fillStyle = shiftFlash ? "#38bdf8" : "#ffffff";
            ctx.font = `900 ${Math.round(h * 0.44)}px ui-monospace, SFMono-Regular, monospace`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(gearStr, x + w * 0.50, y + h * 0.54);

            // 3. Bloque izquierdo: Velocidad KM/H + Boost BAR
            ctx.textAlign = "left";
            ctx.fillStyle = "#38bdf8";
            ctx.font = `800 ${Math.round(h * 0.21)}px ui-monospace, SFMono-Regular, monospace`;
            ctx.fillText(String(Math.round(this._sKmh)).padStart(3, "0"), x + w * 0.06, y + h * 0.46);
            ctx.fillStyle = "#94a3b8";
            ctx.font = `700 ${Math.max(7, Math.round(h * 0.095))}px sans-serif`;
            ctx.fillText("KM/H", x + w * 0.06, y + h * 0.62);

            ctx.fillStyle = "#e2e8f0";
            ctx.font = `700 ${Math.max(7, Math.round(h * 0.11))}px ui-monospace, SFMono-Regular, monospace`;
            ctx.fillText(`${this._sBoost.toFixed(2)}B`, x + w * 0.06, y + h * 0.84);

            // 4. Bloque derecho: RPM numérico + Temp + Etiqueta ONK
            ctx.textAlign = "right";
            ctx.fillStyle = "#f8fafc";
            ctx.font = `800 ${Math.round(h * 0.16)}px ui-monospace, SFMono-Regular, monospace`;
            ctx.fillText(String(Math.round(this._sRpm)), x + w * 0.94, y + h * 0.44);
            ctx.fillStyle = "#94a3b8";
            ctx.font = `700 ${Math.max(7, Math.round(h * 0.09))}px sans-serif`;
            ctx.fillText("RPM V10", x + w * 0.94, y + h * 0.58);

            ctx.fillStyle = "#38bdf8";
            ctx.font = `800 ${Math.max(7, Math.round(h * 0.105))}px ui-monospace, SFMono-Regular, monospace`;
            ctx.fillText(`${Math.round(this._sTemp)}°C`, x + w * 0.94, y + h * 0.84);

            // 5. Pilotos ABS / TCS inferiores al centro
            const badgeY = y + h * 0.84;
            const pillH = h * 0.15;
            const pillW = w * 0.18;
            const drawPill = (px, txt, active, col) => {
                ctx.fillStyle = active ? col : "rgba(30, 41, 59, 0.55)";
                ctx.fillRect(px - pillW * 0.5, badgeY - pillH * 0.5, pillW, pillH);
                ctx.fillStyle = active ? "#020617" : "#475569";
                ctx.textAlign = "center";
                ctx.font = `900 ${Math.max(6, Math.round(h * 0.09))}px sans-serif`;
                ctx.fillText(txt, px, badgeY + 0.5);
            };
            drawPill(x + w * 0.39, "ABS", !!(t && t.absActive), "#facc15");
            drawPill(x + w * 0.61, "TCS", !!(t && (t.tcsActive || t.asmActive)), "#f97316");

            // 6. Tira de 10 LEDs Shift Light sobre el bisel de carbono
            if (dd.shiftBar) {
                const sb = dd.shiftBar;
                const cnt = sb.count || 10;
                const sx0 = ox + sb.x0 * drawW;
                const sx1 = ox + sb.x1 * drawW;
                const sy  = oy + sb.y  * drawH;
                const rad = Math.max(2.0, drawW * 0.0022);
                const onset = 0.55;
                for (let i = 0; i < cnt; i++) {
                    const lx = sx0 + (cnt > 1 ? (i / (cnt - 1)) * (sx1 - sx0) : 0);
                    const thresh = onset + (i / cnt) * (0.96 - onset);
                    const lit = shiftFlash ? true : (rpmFrac >= thresh);
                    let col = "#22c55e";
                    if (shiftFlash) col = "#38bdf8";
                    else if (i >= 7) col = "#ef4444";
                    else if (i >= 4) col = "#f59e0b";
                    this._drawLed(ctx, lx, sy, rad, col, lit);
                }
            }
            ctx.restore();
        }

        update(dt) {
            const vehicle = this.getVehicle ? this.getVehicle() : null;
            const mode = this.cameraManager && this.cameraManager.getCurrentMode ? this.cameraManager.getCurrentMode() : null;
            const vid = (vehicle && vehicle.spec && vehicle.spec.id) ? vehicle.spec.id : null;

            const shouldShow =
                !!vehicle &&
                !!mode &&
                mode.id === "cockpit" &&
                !this.isShowroomOpen() &&
                !!vid &&
                !!COCKPIT_PROFILES[vid];

            if (!shouldShow) {
                this._deactivate(vehicle);
                return;
            }

            if (!this._cache.has(vid)) {
                this.preload(vid);
                this._deactivate(vehicle);
                return;
            }

            const asset = this._cache.get(vid);
            const prof = asset.profile;

            if (!this._active) {
                this._active = true;
                this._bootSweep = 0.75;
                if (this.canvas) this.canvas.style.display = "block";
                this._setCar3DVisible(vehicle, false);
                this._setOldGlovesHidden(true);
                this._mirrorDelayTimer = this._mirrorWarmed ? 0.04 : 0.16;
            }

            this._positionCleanRoadCamera(vehicle, prof.eye3D);
            this._updateRearMirror(dt, vehicle, prof.mirrorEye3D);

            const t = vehicle.getTelemetry();
            const kFast = 1 - Math.exp(-16 * dt);
            const kMed  = 1 - Math.exp(-9 * dt);
            const kSlow = 1 - Math.exp(-3 * dt);

            if (this._bootSweep > 0) this._bootSweep = Math.max(0, this._bootSweep - dt);
            const sweepFrac = this._bootSweep > 0 ? Math.sin((this._bootSweep / 0.75) * Math.PI) : 0;

            const sweepMaxRpm = (prof.digitalDash && prof.digitalDash.maxRpm) ? prof.digitalDash.maxRpm : 8200;
            const targetRpm   = Math.max(t.rpm || 1150, sweepFrac * sweepMaxRpm);
            const targetKmh   = Math.max(Math.abs(t.speedKmh || 0), sweepFrac * 240);
            const targetBoost = Math.max(t.boostBar || 0, sweepFrac * 1.15);

            let avgTireT = 75;
            if (t.wheels && t.wheels.length) {
                avgTireT = (t.wheels[0].tempC + t.wheels[1].tempC + t.wheels[2].tempC + t.wheels[3].tempC) * 0.25;
            }
            const targetTemp = clamp(68 + (avgTireT - 50) * 0.45 + (targetRpm / sweepMaxRpm) * 14, 65, 118);
            const targetOil  = clamp(1.8 + (targetRpm / sweepMaxRpm) * 4.6, 1.5, 7.2);

            this._sRpm   += (targetRpm - this._sRpm) * kFast;
            this._sKmh   += (targetKmh - this._sKmh) * kFast;
            this._sBoost += (targetBoost - this._sBoost) * kMed;
            this._sTemp  += (targetTemp - this._sTemp) * kSlow;
            this._sOil   += (targetOil - this._sOil) * kMed;

            const steerTarget = clamp(vehicle.steerInputSmooth || 0, -1, 1);
            this._sSteer += (steerTarget - this._sSteer) * kFast;
            this._sLatG  += (clamp(t.latG || 0, -2.5, 2.5) - this._sLatG) * kMed;
            this._sLongG += (clamp(t.longG || 0, -2.5, 2.5) - this._sLongG) * kMed;
            this._odoKm  += (Math.abs(vehicle.speedMs || 0) * dt) / 1000.0;

            let kerbShakeY = 0;
            if (t.onKerb && Math.abs(vehicle.speedMs || 0) > 3) {
                this._kerbPhase += dt * (28 + Math.abs(vehicle.speedMs) * 1.4);
                kerbShakeY = Math.sin(this._kerbPhase) * 3.2;
            }

            const ctx = this.ctx2d;
            const cw = this.canvas.width;
            const ch = this.canvas.height;
            ctx.clearRect(0, 0, cw, ch);

            const iw = asset.imgW;
            const ih = asset.imgH;
            const coverScale = Math.max(cw / iw, ch / ih) * 1.032;
            const drawW = iw * coverScale;
            const drawH = ih * coverScale;

            const ox = (cw - drawW) * 0.5 - this._sLatG * (cw * 0.008);
            const oy = (ch - drawH) * prof.anchorY + this._sLongG * (ch * 0.006) + kerbShakeY;

            ctx.save();
            ctx.translate(cw * 0.5, ch * 0.5);
            ctx.rotate(-this._sLatG * 0.009);
            ctx.translate(-cw * 0.5, -ch * 0.5);

            const mInfo = asset.mirrorInfo || { rect: prof.mirror, maskCanvas: null, hasAlphaHole: false };

            // 1. Si el PNG tiene hueco transparente en el espejo, dibujar detrás del marco negro
            if (mInfo.hasAlphaHole && mInfo.maskCanvas) {
                this._drawRearMirror(ctx, ox, oy, drawW, drawH, mInfo);
            }

            // 2. Capa de Cabina Fotográfica
            ctx.drawImage(asset.cockpit, ox, oy, drawW, drawH);

            // 2b. Si el PNG tenía el cristal opaco (sin agujero alfa), dibujar encima dentro del bisel
            if (!mInfo.hasAlphaHole || !mInfo.maskCanvas) {
                this._drawRearMirror(ctx, ox, oy, drawW, drawH, mInfo);
            }

            // 3. Instrumentación: Pantalla Digital GT3 (ONOKI) o Relojes Veglia Borletti (F40)
            if (prof.digitalDash) {
                this._drawDigitalGT3Dash(ctx, ox, oy, drawW, drawH, prof, t);
            } else if (prof.gauges) {
                const g = prof.gauges;
                const odoStr = String(Math.floor(this._odoKm * 10)).padStart(6, "0");

                this._drawVegliaDial(ctx, ox + g.rpm.cx * drawW, oy + g.rpm.cy * drawH, g.rpm.rW * drawW, {
                    cacheKey: "rpm", minVal: 0, maxVal: g.rpm.maxVal, value: this._sRpm,
                    startDeg: 132, endDeg: 408,
                    majorStep: 1000, minorPerMajor: 2,
                    labelScale: 1000, unitText: "RPM x1000", brandText: "VEGLIA",
                    redFrom: g.rpm.redStart, isSmall: false
                });

                this._drawVegliaDial(ctx, ox + g.speed.cx * drawW, oy + g.speed.cy * drawH, g.speed.rW * drawW, {
                    cacheKey: "spd", minVal: 0, maxVal: g.speed.maxVal, value: this._sKmh,
                    startDeg: 132, endDeg: 408,
                    majorStep: 40, minorPerMajor: 2,
                    labelScale: 1, unitText: "km/h", brandText: "VEGLIA",
                    odoText: odoStr, isSmall: false
                });

                this._drawVegliaDial(ctx, ox + g.boost.cx * drawW, oy + g.boost.cy * drawH, g.boost.rW * drawW, {
                    cacheKey: "bst", minVal: 0, maxVal: g.boost.maxVal, value: this._sBoost,
                    startDeg: 140, endDeg: 400,
                    majorStep: 0.5, minorPerMajor: 2,
                    unitText: "BAR", redFrom: 1.15, isSmall: true
                });

                this._drawVegliaDial(ctx, ox + g.temp.cx * drawW, oy + g.temp.cy * drawH, g.temp.rW * drawW, {
                    cacheKey: "tmp", minVal: g.temp.minVal, maxVal: g.temp.maxVal, value: this._sTemp,
                    startDeg: 145, endDeg: 395,
                    majorStep: 30, minorPerMajor: 2,
                    unitText: "°C", redFrom: 112, isSmall: true
                });

                this._drawVegliaDial(ctx, ox + g.oil.cx * drawW, oy + g.oil.cy * drawH, g.oil.rW * drawW, {
                    cacheKey: "oil", minVal: g.oil.minVal, maxVal: g.oil.maxVal, value: this._sOil,
                    startDeg: 145, endDeg: 395,
                    majorStep: 2, minorPerMajor: 2,
                    unitText: "OIL", isSmall: true
                });

                const leds = prof.leds;
                const highBeamsOn = !!(this.vehicleManager && this.vehicleManager.partState && this.vehicleManager.partState.highBeams);
                const shiftFlash = (this._sRpm >= 7250) && ((Math.floor(performance.now() / 85) % 2) === 0);

                this._drawLed(ctx, ox + leds.highBeam.x * drawW, oy + leds.highBeam.y * drawH, leds.highBeam.rW * drawW, leds.highBeam.color, highBeamsOn);
                this._drawLed(ctx, ox + leds.shift.x * drawW,    oy + leds.shift.y * drawH,    leds.shift.rW * drawW,    leds.shift.color,    shiftFlash);
                this._drawLed(ctx, ox + leds.abs.x * drawW,      oy + leds.abs.y * drawH,      leds.abs.rW * drawW,      leds.abs.color,      !!t.absActive);
                this._drawLed(ctx, ox + leds.tcs.x * drawW,      oy + leds.tcs.y * drawH,      leds.tcs.rW * drawW,      leds.tcs.color,      !!(t.tcsActive || t.asmActive));
            }

            // 4. Volante Momo F40 (con sombra radial pre-horneada sin shadowBlur) + Brazos FIA fotográficos
            const wc = prof.wheel;
            const wx = ox + wc.cx * drawW;
            const wy = oy + wc.cy * drawH;
            const wd = wc.diamW * drawW;
            const rotRad = (this._sSteer * wc.maxDeg) * Math.PI / 180;

            if (asset.wheel) {
                const wSh = this._getWheelShadowCanvas(wd);
                if (wSh) {
                    ctx.drawImage(wSh, wx - wSh.width * 0.5, wy - wSh.height * 0.5 + Math.max(4, wd * 0.02));
                }
                ctx.save();
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = "high";
                ctx.translate(wx, wy);
                ctx.rotate(rotRad);
                ctx.drawImage(asset.wheel, -wd * 0.5, -wd * 0.5, wd, wd);
                ctx.restore();
            }

            if (this._armsVisible && asset.arms) {
                this._drawOnePieceArms(ctx, asset.arms, asset.wheelMetrics, prof.arms, wx, wy, wd, rotRad);
            }

            ctx.restore();
        }
    }

    GT.CockpitOverlay2D = CockpitOverlay2D;
})(window.GT = window.GT || {});
