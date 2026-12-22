// src/graphics/GraphicsManager.js — Sistema Modular de Configuración Gráfica PBR/HDR AAA (v2.10 — Fix Definitivo SkyDome/SunDisc sin freezeWorldMatrix + Sol Elevado + Texel Snapping Zero-GC)
// - v2.10 (Fix Crítico Curva Grande):
//   * Elimina `freezeWorldMatrix()` en `gtSkyDome` y `gtSunDisc` para que `infiniteDistance = true` siga a la cámara en todo el circuito (fin 100% de la pared gris/blanca que atravesaba el auto a 1.200 m del origen)
//   * Agrega `disableDepthWrite = true` y `alwaysSelectAsActiveMesh = true` en cielo y disco solar
//   * Asegura `camera.maxZ >= 6000` para renderizar completo el anillo de horizonte 360° desde cualquier sector
// - Conserva intactos: ángulo solar elevado (`y = -0.52`), niebla limpia (`0.00018`), texel snapping Zero-GC (±10.5 m), Color Curves ACES, `syncCanvasSize` WebGPU y `dispose()`
(function (GT) {
    "use strict";

    const GRAPHICS_PRESETS = {
        low: {
            id: "low",
            label: "BAJA (AHORRO)",
            maxDpr: 0.85,
            shadowMapSize: 0,
            shadowBlur: false,
            shadowRefreshRate: 0,
            msaaSamples: 1,
            fxaa: false,
            bloom: false,
            bloomWeight: 0,
            bloomKernel: 16,
            bloomScale: 0.25,
            sharpen: false,
            sharpenAmount: 0,
            envSize: 64,
            envIntensity: 0.86,
            viewDistanceM: 250,
            fogDensity: 0.00028
        },
        medium: {
            id: "medium",
            label: "MEDIA",
            maxDpr: 1.0,
            shadowMapSize: 512,
            shadowBlur: true,
            shadowRefreshRate: 2,
            msaaSamples: 1,
            fxaa: true,
            bloom: false,
            bloomWeight: 0,
            bloomKernel: 24,
            bloomScale: 0.30,
            sharpen: false,
            sharpenAmount: 0,
            envSize: 128,
            envIntensity: 0.92,
            viewDistanceM: 320,
            fogDensity: 0.00022
        },
        high: {
            id: "high",
            label: "ALTA",
            maxDpr: 1.15,
            shadowMapSize: 1024,
            shadowBlur: true,
            shadowRefreshRate: 1,
            msaaSamples: 1,
            fxaa: true,
            bloom: true,
            bloomWeight: 0.12,
            bloomKernel: 24,
            bloomScale: 0.32,
            sharpen: false,
            sharpenAmount: 0,
            envSize: 128,
            envIntensity: 0.96,
            viewDistanceM: 400,
            fogDensity: 0.00018
        },
        ultra: {
            id: "ultra",
            label: "ULTRA ECO",
            maxDpr: 1.32,
            shadowMapSize: 1024,
            shadowBlur: true,
            shadowRefreshRate: 1,
            msaaSamples: 1,
            fxaa: true,
            bloom: true,
            bloomWeight: 0.16,
            bloomKernel: 32,
            bloomScale: 0.36,
            sharpen: true,
            sharpenAmount: 0.16,
            envSize: 256,
            envIntensity: 1.00,
            viewDistanceM: 490,
            fogDensity: 0.00014
        }
    };

    class GraphicsManager {
        constructor(engine, scene, eventBus, stateStore) {
            this.engine = engine;
            this.scene = scene;
            this.bus = eventBus;
            this.state = stateStore;

            this.currentPreset = null;
            this.camera = null;
            this.sunLight = null;
            this.rimLight = null;
            this.hemiLight = null;
            this.shadowGenerator = null;
            this.pipeline = null;
            this.skyDome = null;
            this.sunDisc = null;
            this.envProbe = null;

            // Ángulo solar elevado de tarde clara: evita reflejo blanco rasante en el asfalto y mantiene sombra lateral definida
            this.sunDir = new BABYLON.Vector3(-0.48, -0.52, -0.71).normalize();
            this._shadowOrthoHalf = 10.5;
            this._sunRight = BABYLON.Vector3.Cross(BABYLON.Vector3.Up(), this.sunDir).normalize();
            this._sunUp = BABYLON.Vector3.Cross(this.sunDir, this._sunRight).normalize();

            this._shadowCasters = new Set();
            this._frozenStaticMats = new Set();
            this._freezeGen = 0;
            this._ecoThermalMode = true;
            this._lastClientW = 0;
            this._lastClientH = 0;
        }

        getMaxAnisotropy() {
            const id = this.currentPreset ? this.currentPreset.id : "high";
            if (id === "low") return 2;
            if (id === "medium") return 4;
            if (id === "ultra") return 8;
            return 6;
        }

        unfreezeStaticMaterials() {
            this._freezeGen++;
            for (const mat of this._frozenStaticMats) {
                try {
                    if (mat && mat.isFrozen) mat.unfreeze();
                } catch (e) {}
            }
            this._frozenStaticMats.clear();
        }

        _isWebGPUEngine() {
            const eng = this.engine;
            return !!(eng && (eng.isWebGPU || (eng.constructor && eng.constructor.name === "WebGPUEngine")));
        }

        freezeStaticMaterialsAfterReady(scene = this.scene) {
            if (!scene || !Array.isArray(scene.materials)) return;
            // En WebGPU (Android Chrome moderno), congelar PBRMaterials rompe bind groups cuando cambian IBL/sombras
            if (this._isWebGPUEngine()) return;
            const gen = ++this._freezeGen;
            const doFreeze = () => {
                if (gen !== this._freezeGen || !this.scene || this.scene.isDisposed) return;
                // Esperar 2 cuadros completos renderizados para seguridad WebGL2
                requestAnimationFrame(() => {
                    if (gen !== this._freezeGen || !this.scene || this.scene.isDisposed) return;
                    requestAnimationFrame(() => {
                        if (gen !== this._freezeGen || !this.scene || this.scene.isDisposed) return;
                        const mats = this.scene.materials || [];
                        for (let i = 0; i < mats.length; i++) {
                            const mat = mats[i];
                            if (!mat || mat.isFrozen) continue;
                            if (mat.metadata && mat.metadata.gtStaticFreezable) {
                                try {
                                    mat.freeze();
                                    this._frozenStaticMats.add(mat);
                                } catch (e) {}
                            }
                        }
                    });
                });
            };
            try {
                scene.executeWhenReady(doFreeze);
            } catch (e) {
                doFreeze();
            }
        }

        init(camera) {
            this.camera = camera;
            if (this.camera) {
                this.camera.maxZ = Math.max(this.camera.maxZ || 0, 6000);
            }
            this._setupAtmosphereAndLighting();
            const presetId = this.state.get("graphicsPreset") || "high";
            this.applyPreset(presetId);
        }

        setEcoThermalMode(enabled) {
            this._ecoThermalMode = !!enabled;
            if (this.currentPreset) {
                this.applyPreset(this.currentPreset.id);
            }
        }

        isEcoThermalMode() {
            return !!this._ecoThermalMode;
        }

        _getEffectiveDpr() {
            const baseMax = this.currentPreset ? this.currentPreset.maxDpr : 1.15;
            const factor = this._ecoThermalMode ? 0.88 : 1.0;
            const dpr = Math.min(window.devicePixelRatio || 1, baseMax * factor);
            return Math.max(0.75, dpr);
        }

        syncCanvasSize(force = false) {
            if (!this.engine) return false;
            const canvas = this.engine.getRenderingCanvas ? this.engine.getRenderingCanvas() : null;
            const cw = Math.max(1, (canvas && canvas.clientWidth) || window.innerWidth || 1);
            const ch = Math.max(1, (canvas && canvas.clientHeight) || window.innerHeight || 1);
            const dpr = this._getEffectiveDpr();
            const targetW = Math.max(1, Math.round(cw * dpr));
            const targetH = Math.max(1, Math.round(ch * dpr));
            const curW = this.engine.getRenderWidth ? this.engine.getRenderWidth() : targetW;
            const curH = this.engine.getRenderHeight ? this.engine.getRenderHeight() : targetH;

            if (force || cw !== this._lastClientW || ch !== this._lastClientH || Math.abs(curW - targetW) > 3 || Math.abs(curH - targetH) > 3) {
                this._lastClientW = cw;
                this._lastClientH = ch;
                this.engine.setHardwareScalingLevel(1 / dpr);
                this.engine.resize(true);
                return true;
            }
            return false;
        }

        _setupAtmosphereAndLighting() {
            const scene = this.scene;
            const horR = 0.58;
            const horG = 0.70;
            const horB = 0.84;

            scene.clearColor = new BABYLON.Color4(0.14, 0.30, 0.56, 1.0);
            scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
            scene.fogColor = new BABYLON.Color3(horR, horG, horB);
            scene.fogDensity = 0.00018;

            const sunToSky = this.sunDir.scale(-1).normalize();
            this.skyDome = BABYLON.MeshBuilder.CreateSphere("gtSkyDome", {
                diameter: 1800,
                segments: 24,
                sideOrientation: BABYLON.Mesh.BACKSIDE
            }, scene);
            // IMPORTANTE: NO llamar a freezeWorldMatrix() porque anula infiniteDistance = true y deja la esfera fija en (0,0,0)
            this.skyDome.infiniteDistance = true;
            this.skyDome.alwaysSelectAsActiveMesh = true;
            this.skyDome.isPickable = false;
            this.skyDome.applyFog = false;
            if ("ignoreCameraMaxZ" in this.skyDome) this.skyDome.ignoreCameraMaxZ = true;

            const positions = this.skyDome.getVerticesData(BABYLON.VertexBuffer.PositionKind);
            const colors = new Float32Array((positions.length / 3) * 4);
            const lerp = (a, b, t) => a + (b - a) * t;
            const smooth = (e0, e1, x) => {
                const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
                return t * t * (3 - 2 * t);
            };

            for (let i = 0, c = 0; i < positions.length; i += 3, c += 4) {
                const x = positions[i];
                const y = positions[i + 1];
                const z = positions[i + 2];
                const len = Math.sqrt(x * x + y * y + z * z) || 1;
                const nx = x / len;
                const ny = y / len;
                const nz = z / len;

                let r, g, b;
                if (ny >= 0) {
                    const tMid = smooth(0.0, 0.24, ny);
                    const tZen = smooth(0.18, 0.78, ny);
                    r = lerp(horR, 0.20, tMid);
                    g = lerp(horG, 0.46, tMid);
                    b = lerp(horB, 0.84, tMid);
                    r = lerp(r, 0.05, tZen);
                    g = lerp(g, 0.16, tZen);
                    b = lerp(b, 0.44, tZen);

                    // Dos capas de nubes bajas naturales sobre el horizonte (sin sobreexponer el IBL)
                    const w1 = Math.sin(nx * 7.5 + nz * 4.5) * Math.cos(nz * 6.5 - nx * 3.5);
                    const w2 = Math.sin(nx * 14.0 - nz * 9.0) * 0.5 + 0.5;
                    const cloudField = w1 * 0.68 + (w2 - 0.5) * 0.52;
                    const cloudMask = smooth(0.04, 0.16, ny) * smooth(0.50, 0.18, ny) * smooth(0.10, 0.64, cloudField);
                    r = lerp(r, 1.06, cloudMask * 0.44);
                    g = lerp(g, 1.07, cloudMask * 0.44);
                    b = lerp(b, 1.08, cloudMask * 0.42);
                } else {
                    const tGnd = smooth(0.0, -0.32, ny);
                    r = lerp(horR * 0.78, 0.10, tGnd);
                    g = lerp(horG * 0.78, 0.14, tGnd);
                    b = lerp(horB * 0.74, 0.12, tGnd);
                }

                const sunDot = Math.max(0, nx * sunToSky.x + ny * sunToSky.y + nz * sunToSky.z);
                const halo = Math.pow(sunDot, 16) * 0.24 + Math.pow(sunDot, 96) * 0.88;
                colors[c]     = Math.min(1.85, r + halo * 1.00);
                colors[c + 1] = Math.min(1.75, g + halo * 0.88);
                colors[c + 2] = Math.min(1.65, b + halo * 0.68);
                colors[c + 3] = 1.0;
            }
            this.skyDome.setVerticesData(BABYLON.VertexBuffer.ColorKind, colors);

            const skyMat = new BABYLON.PBRMaterial("gtSkyMat", scene);
            skyMat.unlit = true;
            skyMat.albedoColor = BABYLON.Color3.White();
            skyMat.backFaceCulling = false;
            skyMat.fogEnabled = false;
            skyMat.disableDepthWrite = true;
            this.skyDome.material = skyMat;

            this.sunDisc = BABYLON.MeshBuilder.CreateSphere("gtSunDisc", {
                diameter: 60,
                segments: 8
            }, scene);
            this.sunDisc.position = sunToSky.scale(820);
            this.sunDisc.infiniteDistance = true;
            this.sunDisc.alwaysSelectAsActiveMesh = true;
            this.sunDisc.isPickable = false;
            this.sunDisc.applyFog = false;
            if ("ignoreCameraMaxZ" in this.sunDisc) this.sunDisc.ignoreCameraMaxZ = true;

            const sunMat = new BABYLON.PBRMaterial("gtSunDiscMat", scene);
            sunMat.unlit = true;
            sunMat.albedoColor = new BABYLON.Color3(2.4, 2.05, 1.50);
            sunMat.fogEnabled = false;
            sunMat.disableDepthWrite = true;
            this.sunDisc.material = sunMat;

            // Luz hemisférica contenida para mantener profundidad real de sombras sobre el asfalto
            this.hemiLight = new BABYLON.HemisphericLight("gtHemiLight", new BABYLON.Vector3(0, 1, 0), scene);
            this.hemiLight.diffuse = new BABYLON.Color3(0.80, 0.88, 1.0);
            this.hemiLight.groundColor = new BABYLON.Color3(0.16, 0.18, 0.20);
            this.hemiLight.intensity = 0.48;

            // Sol principal con volumen ortográfico ceñido (±10.5 m) y texel snapping en updateSunFocus
            const oh = this._shadowOrthoHalf;
            this.sunLight = new BABYLON.DirectionalLight("gtSunLight", this.sunDir, scene);
            this.sunLight.position = this.sunDir.scale(-28);
            this.sunLight.diffuse = new BABYLON.Color3(1.0, 0.96, 0.89);
            this.sunLight.specular = new BABYLON.Color3(0.95, 0.92, 0.86);
            this.sunLight.intensity = 2.65;
            this.sunLight.shadowMinZ = 1;
            this.sunLight.shadowMaxZ = 64;
            this.sunLight.autoUpdateExtends = false;
            this.sunLight.autoCalcShadowZBounds = false;
            this.sunLight.shadowOrthoScale = 0.0;
            this.sunLight.orthoLeft = -oh;
            this.sunLight.orthoRight = oh;
            this.sunLight.orthoBottom = -oh;
            this.sunLight.orthoTop = oh;

            this.rimLight = new BABYLON.DirectionalLight(
                "gtRimLight",
                new BABYLON.Vector3(0.55, -0.42, 0.72).normalize(),
                scene
            );
            this.rimLight.diffuse = new BABYLON.Color3(0.54, 0.74, 1.0);
            this.rimLight.specular = new BABYLON.Color3(0.60, 0.78, 0.96);
            this.rimLight.intensity = 0.36;
        }

        refreshEnvironmentIBL() {
            // El cubemap IBL ahora se hornea determinísticamente en CPU (RawCubeTexture RGBA8): siempre listo en el cuadro 0
        }

        _createSkyEnvTexture(scene, size = 64) {
            if (!BABYLON.RawCubeTexture || !scene) return null;
            const sz = Math.max(32, Math.min(128, size | 0));
            const sunToSky = this.sunDir.scale(-1).normalize();
            const horR = 0.58, horG = 0.70, horB = 0.84;
            const lerp = (a, b, t) => a + (b - a) * t;
            const smooth = (e0, e1, x) => {
                const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
                return t * t * (3 - 2 * t);
            };
            const toSrgbByte = (lin) => {
                const v = Math.max(0, Math.min(1, lin));
                return Math.round(Math.pow(v, 1 / 2.2) * 255);
            };

            const faceDirs = [
                (s, t) => [ 1, -t, -s],
                (s, t) => [-1, -t,  s],
                (s, t) => [ s,  1,  t],
                (s, t) => [ s, -1, -t],
                (s, t) => [ s, -t,  1],
                (s, t) => [-s, -t, -1]
            ];

            const sh = (BABYLON.SphericalHarmonics && BABYLON.SphericalPolynomial) ? new BABYLON.SphericalHarmonics() : null;
            const tmpDir = sh ? new BABYLON.Vector3() : null;
            const tmpCol = sh ? new BABYLON.Color3() : null;
            let shWeightSum = 0;
            const shStep = Math.max(1, Math.floor(sz / 16));

            const faces = faceDirs.map((toDir) => {
                const data = new Uint8Array(sz * sz * 4);
                for (let y = 0; y < sz; y++) {
                    const tv = (2 * y + 1) / sz - 1;
                    for (let x = 0; x < sz; x++) {
                        const su = (2 * x + 1) / sz - 1;
                        const d = toDir(su, tv);
                        const len = Math.hypot(d[0], d[1], d[2]) || 1;
                        const nx = d[0] / len;
                        const ny = d[1] / len;
                        const nz = d[2] / len;

                        let r, g, b;
                        if (ny >= 0) {
                            const tMid = smooth(0.0, 0.24, ny);
                            const tZen = smooth(0.18, 0.78, ny);
                            r = lerp(horR, 0.20, tMid);
                            g = lerp(horG, 0.46, tMid);
                            b = lerp(horB, 0.84, tMid);
                            r = lerp(r, 0.08, tZen);
                            g = lerp(g, 0.20, tZen);
                            b = lerp(b, 0.48, tZen);
                        } else {
                            const tGnd = smooth(0.0, -0.35, ny);
                            r = lerp(horR * 0.72, 0.14, tGnd);
                            g = lerp(horG * 0.72, 0.19, tGnd);
                            b = lerp(horB * 0.68, 0.15, tGnd);
                        }

                        const sunDot = Math.max(0, nx * sunToSky.x + ny * sunToSky.y + nz * sunToSky.z);
                        const halo = Math.pow(sunDot, 14) * 0.28 + Math.pow(sunDot, 72) * 0.85;
                        const lr = Math.min(1.0, r + halo * 1.00);
                        const lg = Math.min(1.0, g + halo * 0.90);
                        const lb = Math.min(1.0, b + halo * 0.72);

                        const o = (y * sz + x) * 4;
                        data[o]     = toSrgbByte(lr);
                        data[o + 1] = toSrgbByte(lg);
                        data[o + 2] = toSrgbByte(lb);
                        data[o + 3] = 255;

                        if (sh && (x % shStep === 0) && (y % shStep === 0)) {
                            const w = 1.0 / Math.pow(1 + su * su + tv * tv, 1.5);
                            tmpDir.set(nx, ny, nz);
                            tmpCol.set(lr, lg, lb);
                            sh.addLight(tmpDir, tmpCol, w);
                            shWeightSum += w;
                        }
                    }
                }
                return data;
            });

            const fmt = (BABYLON.Constants && BABYLON.Constants.TEXTUREFORMAT_RGBA !== undefined)
                ? BABYLON.Constants.TEXTUREFORMAT_RGBA : 5;
            const typ = (BABYLON.Constants && BABYLON.Constants.TEXTURETYPE_UNSIGNED_BYTE !== undefined)
                ? BABYLON.Constants.TEXTURETYPE_UNSIGNED_BYTE : 0;
            const samp = (BABYLON.Constants && BABYLON.Constants.TEXTURE_TRILINEAR_SAMPLINGMODE !== undefined)
                ? BABYLON.Constants.TEXTURE_TRILINEAR_SAMPLINGMODE : 3;

            const tex = new BABYLON.RawCubeTexture(scene, faces, sz, fmt, typ, true, false, samp);
            tex.name = "gtSkyEnvCube";
            tex.gammaSpace = true;
            if (sh && shWeightSum > 0) {
                sh.scaleInPlace((Math.PI * 4) / shWeightSum);
                sh.convertIncidentRadianceToIrradiance();
                tex.sphericalPolynomial = BABYLON.SphericalPolynomial.FromHarmonics(sh);
            }
            return tex;
        }

        _rebuildEnvironmentIBL(size, intensity) {
            if (this.envProbe) {
                try { this.envProbe.dispose(); } catch (e) {}
                this.envProbe = null;
            }
            try {
                const tex = this._createSkyEnvTexture(this.scene, Math.min(64, size || 64));
                if (tex) {
                    this.envProbe = tex;
                    this.scene.environmentTexture = tex;
                    this.scene.environmentIntensity = intensity;
                }
            } catch (e) {
                console.warn("[GraphicsManager] IBL cube no disponible:", e.message || e);
            }
        }

        _rebuildShadows(preset) {
            if (this.shadowGenerator) {
                try { this.shadowGenerator.dispose(); } catch (e) {}
                this.shadowGenerator = null;
            }
            if (!preset.shadowMapSize || preset.shadowMapSize <= 0) {
                return;
            }
            try {
                const sg = new BABYLON.ShadowGenerator(preset.shadowMapSize, this.sunLight);
                if (preset.shadowBlur) {
                    sg.usePercentageCloserFiltering = true;
                    sg.filteringQuality = BABYLON.ShadowGenerator.QUALITY_LOW;
                }
                sg.darkness = 0.14;
                sg.bias = 0.0012;
                sg.normalBias = 0.028;
                sg.forceBackFacesOnly = true;

                const shadowMap = sg.getShadowMap();
                if (shadowMap && preset.shadowRefreshRate >= 1) {
                    shadowMap.refreshRate = preset.shadowRefreshRate;
                }

                this.shadowGenerator = sg;
                for (const mesh of this._shadowCasters) {
                    if (mesh && !mesh.isDisposed()) {
                        try { sg.addShadowCaster(mesh, false); } catch (e) {}
                    }
                }
            } catch (e) {
                console.warn("[GraphicsManager] Sombras omitidas:", e.message || e);
            }
        }

        _createColorCurves() {
            if (!BABYLON.ColorCurves) return null;
            const curves = new BABYLON.ColorCurves();
            curves.globalSaturation = 8;
            curves.shadowsHue = 215;
            curves.shadowsSaturation = 14;
            curves.shadowsDensity = 12;
            curves.highlightsHue = 38;
            curves.highlightsSaturation = 8;
            curves.highlightsDensity = 6;
            return curves;
        }

        _rebuildPostProcess(preset) {
            if (this.pipeline) {
                try { this.pipeline.dispose(); } catch (e) {}
                this.pipeline = null;
            }

            const curves = this._createColorCurves();
            const useBloom = !!preset.bloom && !this._ecoThermalMode;
            const needsPipeline = !!(preset.fxaa || useBloom || preset.sharpen || preset.msaaSamples > 1);

            if (!needsPipeline) {
                const cfg = this.scene.imageProcessingConfiguration;
                cfg.toneMappingEnabled = true;
                cfg.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
                cfg.exposure = 1.00;
                cfg.contrast = 1.16;
                cfg.vignetteEnabled = false;
                if (curves) {
                    cfg.colorCurvesEnabled = true;
                    cfg.colorCurves = curves;
                }
                return;
            }

            try {
                // HDR obligatorio para que PBR lineal + ACES Filmic no aplaste sombras ni brillos metálicos
                const pipe = new BABYLON.DefaultRenderingPipeline("gt7Pipeline", true, this.scene, [this.camera]);
                pipe.samples = preset.msaaSamples || 1;
                pipe.fxaaEnabled = !!preset.fxaa;

                pipe.bloomEnabled = useBloom;
                if (useBloom) {
                    pipe.bloomThreshold = 0.94;
                    pipe.bloomWeight = preset.bloomWeight || 0.12;
                    pipe.bloomKernel = preset.bloomKernel || 24;
                    pipe.bloomScale = preset.bloomScale || 0.32;
                }

                pipe.sharpenEnabled = !!preset.sharpen;
                if (preset.sharpen) {
                    pipe.sharpen.edgeAmount = preset.sharpenAmount || 0.16;
                    pipe.sharpen.colorAmount = 1.0;
                }

                pipe.imageProcessingEnabled = true;
                pipe.imageProcessing.toneMappingEnabled = true;
                pipe.imageProcessing.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
                pipe.imageProcessing.exposure = 1.00;
                pipe.imageProcessing.contrast = 1.18;
                pipe.imageProcessing.vignetteEnabled = true;
                pipe.imageProcessing.vignetteWeight = 0.48;
                pipe.imageProcessing.vignetteColor = new BABYLON.Color4(0.02, 0.03, 0.06, 0);
                if (curves) {
                    pipe.imageProcessing.colorCurvesEnabled = true;
                    pipe.imageProcessing.colorCurves = curves;
                }
                this.pipeline = pipe;
            } catch (e) {
                const cfg = this.scene.imageProcessingConfiguration;
                cfg.toneMappingEnabled = true;
                cfg.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
                cfg.exposure = 1.00;
                cfg.contrast = 1.16;
            }
        }

        applyPreset(presetId) {
            const preset = GRAPHICS_PRESETS[presetId] || GRAPHICS_PRESETS.high;
            this.currentPreset = preset;

            this.unfreezeStaticMaterials();
            this.syncCanvasSize(true);

            if (this.scene && preset.fogDensity !== undefined) {
                this.scene.fogDensity = preset.fogDensity;
            }

            this._rebuildEnvironmentIBL(preset.envSize, preset.envIntensity);
            this._rebuildShadows(preset);
            this._rebuildPostProcess(preset);

            this.state.set("graphicsPreset", preset.id, true);
            this.bus.emit("graphics:presetApplied", preset);
            this.freezeStaticMaterialsAfterReady(this.scene);
            return preset;
        }

        getViewDistanceM() {
            const base = this.currentPreset ? (this.currentPreset.viewDistanceM || 400) : 400;
            return this._ecoThermalMode ? Math.round(base * 0.85) : base;
        }

        registerShadowCaster(mesh) {
            if (!mesh) return;
            this._shadowCasters.add(mesh);
            if (this.shadowGenerator) {
                try { this.shadowGenerator.addShadowCaster(mesh, false); } catch (e) {}
            }
        }

        unregisterShadowCaster(mesh) {
            if (!mesh) return;
            this._shadowCasters.delete(mesh);
            if (this.shadowGenerator) {
                try { this.shadowGenerator.removeShadowCaster(mesh, false); } catch (e) {}
            }
        }

        // Zero-GC: texel snapping en espacio de luz para sombras estables sin shimmering a alta velocidad
        updateSunFocus(targetPos) {
            if (!this.sunLight || !targetPos) return;
            const d = this.sunDir;
            const r = this._sunRight;
            const u = this._sunUp;
            const smSize = (this.currentPreset && this.currentPreset.shadowMapSize > 0)
                ? this.currentPreset.shadowMapSize
                : 1024;
            const texel = (this._shadowOrthoHalf * 2.0) / smSize;

            const pu = targetPos.x * r.x + targetPos.y * r.y + targetPos.z * r.z;
            const pv = targetPos.x * u.x + targetPos.y * u.y + targetPos.z * u.z;
            const pw = targetPos.x * d.x + targetPos.y * d.y + targetPos.z * d.z;

            const su = Math.round(pu / texel) * texel;
            const sv = Math.round(pv / texel) * texel;
            const sw = pw - 28.0;

            this.sunLight.position.set(
                r.x * su + u.x * sv + d.x * sw,
                r.y * su + u.y * sv + d.y * sw,
                r.z * su + u.z * sv + d.z * sw
            );
        }

        handleResize() {
            this.syncCanvasSize(true);
        }

        dispose() {
            this.unfreezeStaticMaterials();
            if (this.pipeline) { try { this.pipeline.dispose(); } catch (e) {} this.pipeline = null; }
            if (this.shadowGenerator) { try { this.shadowGenerator.dispose(); } catch (e) {} this.shadowGenerator = null; }
            if (this.envProbe) { try { this.envProbe.dispose(); } catch (e) {} this.envProbe = null; }
            if (this.skyDome) { try { this.skyDome.dispose(false, true); } catch (e) {} this.skyDome = null; }
            if (this.sunDisc) { try { this.sunDisc.dispose(false, true); } catch (e) {} this.sunDisc = null; }
            if (this.sunLight) { try { this.sunLight.dispose(); } catch (e) {} this.sunLight = null; }
            if (this.rimLight) { try { this.rimLight.dispose(); } catch (e) {} this.rimLight = null; }
            if (this.hemiLight) { try { this.hemiLight.dispose(); } catch (e) {} this.hemiLight = null; }
            this._shadowCasters.clear();
        }
    }

    GT.GRAPHICS_PRESETS = GRAPHICS_PRESETS;
    GT.GraphicsManager = GraphicsManager;
})(window.GT = window.GT || {});
