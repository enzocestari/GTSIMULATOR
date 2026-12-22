// src/ai/AIRivalManager.js — Rival IA de 3 Niveles (NOVATO / EXPERTO / PRO) con el mismo auto seleccionado (v1.0)
// - Instancia el mismo modelo GLB que eligió el jugador (Ferrari F40 / Aston Martin Vantage GTE) vía cola segura `GT.enqueueGlbLoad`
// - Pintura rival diferenciada por nivel (Giallo Modena / Blu Corsa / Nero Daytona), ruedas giratorias, dirección, luces de freno y cartel flotante
// - Sigue la trazada óptima y perfil físico de velocidades de `TrackManager` + evasión lateral inteligente al correr rueda a rueda
// - 100% desactivable (`off`) desde Selector de Circuito o Menú Pausa (0 costo CPU/GPU cuando está OFF)
(function (GT) {
    "use strict";

    const LEVEL_PRESETS = {
        easy: {
            id: "easy",
            label: "NOVATO",
            shortTag: "IA · NOVATO",
            paceMult: 0.74,
            accelMult: 0.72,
            brakeDecel: 9.8,
            lineFactor: 0.74,
            maxCapRatio: 0.80,
            f40Hex: "#eab308",    // Giallo Modena
            astonTint: [1.0, 0.96, 0.72],
            badgeBg: "#15803d",
            badgeBorder: "#4ade80"
        },
        medium: {
            id: "medium",
            label: "EXPERTO",
            shortTag: "IA · EXPERTO",
            paceMult: 0.87,
            accelMult: 0.87,
            brakeDecel: 11.8,
            lineFactor: 0.90,
            maxCapRatio: 0.92,
            f40Hex: "#1d4ed8",    // Blu Corsa
            astonTint: [0.76, 0.92, 1.0],
            badgeBg: "#1d4ed8",
            badgeBorder: "#60a5fa"
        },
        pro: {
            id: "pro",
            label: "PRO",
            shortTag: "IA · PRO",
            paceMult: 0.97,
            accelMult: 0.98,
            brakeDecel: 13.6,
            lineFactor: 1.00,
            maxCapRatio: 0.99,
            f40Hex: "#18181b",    // Nero Daytona
            astonTint: [1.0, 0.78, 0.78],
            badgeBg: "#b91c1c",
            badgeBorder: "#f87171"
        }
    };

    function clamp(v, min, max) {
        return v < min ? min : (v > max ? max : v);
    }

    function lerpAngle(a, b, t) {
        let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (diff < -Math.PI) diff += Math.PI * 2;
        return a + diff * t;
    }

    class AIRivalManager {
        constructor() {
            this.name = "AIRivalManager";
            this.ctx = null;
            this.trackManager = null;
            this.vehicleSpec = null;
            this.level = "off"; // off | easy | medium | pro

            this._root = null;
            this._visualAnchor = null;
            this._loadedRoot = null;
            this._loadedVehicleId = null;
            this._loadingPromise = null;
            this._loadSeq = 0;

            this._hubs = [null, null, null, null];
            this._wheels = [null, null, null, null];
            this._paintMat = null;
            this._brakeMats = [];
            this._shadowMesh = null;
            this._shadowMat = null;
            this._badgeMesh = null;
            this._badgeMat = null;
            this._badgeTex = null;
            this._isVisible = false;

            // Estado cinemático del rival sobre la pista
            this.dist = 0;
            this.lat = 2.4;
            this.speedMs = 0;
            this.speedKmh = 0;
            this.x = 0;
            this.y = 0;
            this.z = 0;
            this.heading = 0;
            this.pitch = 0;
            this.roll = 0;
            this.steerAngle = 0;
            this.wheelSpinRad = 0;
            this.isBraking = false;
            this.brakeIntensity = 0;
            this.lap = 1;
            this.totalProgressM = 0;
            this._playerStartDist = 0;
            this._started = false;
            this._avoidLat = 0;

            this._qYaw = new BABYLON.Quaternion();
            this._qPitch = new BABYLON.Quaternion();
            this._qRoll = new BABYLON.Quaternion();
            this._qTmp = new BABYLON.Quaternion();
            this._contactCooldown = 0;

            this._battleOut = {
                active: false,
                level: "off",
                levelLabel: "OFF",
                playerPos: 1,
                gapSec: 0,
                gapM: 0,
                aiSpeedKmh: 0
            };
        }

        init(ctx) {
            this.ctx = ctx;
            if (ctx && ctx.state) {
                this.level = ctx.state.get("aiRivalLevel") || "off";
            }
            if (ctx && ctx.bus) {
                ctx.bus.on("state:aiRivalLevel", (ev) => {
                    const next = (ev && ev.value) || "off";
                    this.setLevel(next);
                });
                ctx.bus.on("vehicle:reset", () => {
                    this.resetToGrid();
                });
            }
        }

        isActive() {
            return this.level !== "off" && !!LEVEL_PRESETS[this.level];
        }

        getPreset() {
            return LEVEL_PRESETS[this.level] || null;
        }

        async setContext(trackManager, vehicleSpec, levelOverride) {
            this.trackManager = trackManager;
            const prevVid = this.vehicleSpec ? this.vehicleSpec.id : null;
            this.vehicleSpec = vehicleSpec || this.vehicleSpec;
            if (levelOverride !== undefined) {
                this.level = LEVEL_PRESETS[levelOverride] ? levelOverride : "off";
            } else if (this.ctx && this.ctx.state) {
                this.level = this.ctx.state.get("aiRivalLevel") || "off";
            }

            if (!this.isActive()) {
                this._setVisible(false);
                return;
            }

            const needReload = !this._root || this._root.isDisposed() || !this._loadedRoot || prevVid !== (this.vehicleSpec && this.vehicleSpec.id);
            if (needReload) {
                await this._ensureVisualLoaded();
            } else {
                this._applyRivalLiveryAndBadge();
            }
            this.resetToGrid();
        }

        async setLevel(level) {
            const safe = LEVEL_PRESETS[level] ? level : "off";
            const wasActive = this.isActive();
            this.level = safe;
            if (!this.isActive()) {
                this._setVisible(false);
                return;
            }
            if (this.trackManager && this.vehicleSpec) {
                const needLoad = !this._root || this._root.isDisposed() || !this._loadedRoot || this._loadedVehicleId !== this.vehicleSpec.id;
                if (needLoad) {
                    await this._ensureVisualLoaded();
                } else {
                    this._applyRivalLiveryAndBadge();
                }
                if (!wasActive) {
                    this.resetToGrid();
                } else {
                    this._setVisible(true);
                }
            }
        }

        _disposeVisuals() {
            this._loadSeq++;
            if (this._root) {
                try { this._root.dispose(false, true); } catch (e) {}
                this._root = null;
            }
            this._visualAnchor = null;
            this._loadedRoot = null;
            this._loadedVehicleId = null;
            this._hubs = [null, null, null, null];
            this._wheels = [null, null, null, null];
            this._paintMat = null;
            this._brakeMats = [];
            if (this._shadowMat) { try { this._shadowMat.dispose(); } catch (e) {} this._shadowMat = null; }
            this._shadowMesh = null;
            if (this._badgeMat) { try { this._badgeMat.dispose(); } catch (e) {} this._badgeMat = null; }
            if (this._badgeTex) { try { this._badgeTex.dispose(); } catch (e) {} this._badgeTex = null; }
            this._badgeMesh = null;
            this._isVisible = false;
        }

        async _ensureVisualLoaded() {
            const scene = this.ctx && this.ctx.scene;
            const spec = this.vehicleSpec;
            if (!scene || !spec) return false;

            if (this._loadingPromise) {
                try { await this._loadingPromise; } catch (e) {}
                if (this._loadedRoot && !this._loadedRoot.isDisposed() && this._loadedVehicleId === spec.id) {
                    this._applyRivalLiveryAndBadge();
                    return true;
                }
            }

            this._disposeVisuals();
            const mySeq = ++this._loadSeq;

            const doLoad = async () => {
                const root = new BABYLON.TransformNode("gtAIRivalRoot", scene);
                root.rotationQuaternion = BABYLON.Quaternion.Identity();
                const anchor = new BABYLON.TransformNode("gtAIRivalAnchor", scene);
                anchor.parent = root;
                anchor.position.set(0, 0, 0);

                this._root = root;
                this._visualAnchor = anchor;

                let loaded = false;
                const asset = spec.modelAsset;
                const runGlb = GT.enqueueGlbLoad || ((fn) => fn());
                const tryFolders = [];
                if (asset && asset.file && BABYLON.SceneLoader) {
                    if (asset.folder) tryFolders.push(asset.folder);
                    tryFolders.push("./assets/vehicles/", "./assets/models/");
                }
                const tried = new Set();
                for (let f = 0; f < tryFolders.length && !loaded; f++) {
                    const folder = tryFolders[f];
                    if (tried.has(folder)) continue;
                    tried.add(folder);
                    try {
                        const res = await runGlb(() => BABYLON.SceneLoader.ImportMeshAsync("", folder, asset.file, scene));
                        if (mySeq !== this._loadSeq) {
                            if (res && res.meshes && res.meshes[0]) {
                                try { res.meshes[0].dispose(false, true); } catch (e) {}
                            }
                            return false;
                        }
                        if (res && Array.isArray(res.meshes) && res.meshes.length > 0) {
                            if (res.animationGroups) res.animationGroups.forEach((ag) => ag.stop());
                            const gltfRoot = res.meshes[0];
                            gltfRoot.parent = anchor;
                            this._loadedRoot = gltfRoot;
                            this._loadedVehicleId = spec.id;
                            this._bindRivalRig(res);
                            loaded = true;
                        }
                    } catch (e) {}
                }

                if (mySeq !== this._loadSeq) return false;
                if (!loaded) {
                    this._buildFallbackRivalMesh(scene, spec);
                    this._loadedVehicleId = spec.id;
                }

                this._buildShadowAndBadge(scene);
                this._applyRivalLiveryAndBadge();
                this._setVisible(this.isActive());
                return true;
            };

            this._loadingPromise = doLoad().finally(() => { this._loadingPromise = null; });
            return this._loadingPromise;
        }

        _bindRivalRig(res) {
            const STD = GT.GLB_STANDARD;
            const allNodes = [];
            if (res.transformNodes) allNodes.push(...res.transformNodes);
            if (res.meshes) allNodes.push(...res.meshes);
            const find = (name) => allNodes.find((n) => n.name === name) || null;
            const toEuler = (node) => {
                if (!node) return null;
                if (node.rotationQuaternion) {
                    node.rotation = node.rotationQuaternion.toEulerAngles();
                    node.rotationQuaternion = null;
                }
                return node;
            };

            res.meshes.forEach((m) => {
                if (!m.getTotalVertices || m.getTotalVertices() === 0) return;
                m.isPickable = false;
                m.receiveShadows = false;
            });

            if (STD && STD.nodes) {
                const bodySusp = toEuler(find(STD.nodes.bodySuspension));
                if (bodySusp) bodySusp.position.y += 0.042;
                for (let i = 0; i < 4; i++) {
                    const hub = toEuler(find(STD.nodes.wheelHubs[i]));
                    const wheel = toEuler(find(STD.nodes.wheels[i]));
                    const rotor = toEuler(find(STD.nodes.rotors[i]));
                    this._hubs[i] = hub;
                    this._wheels[i] = wheel;
                    if (hub) {
                        if (i < 2) { hub.position.x *= 0.972; hub.position.y -= 0.018; }
                        else       { hub.position.y -= 0.015; }
                    }
                    if (wheel) wheel.scaling.set(0.91, 0.91, 0.91);
                    if (rotor) rotor.scaling.set(0.91, 0.91, 0.91);
                }
            }

            // Clonar materiales clave para no tocar la pintura/luces del auto del jugador si comparten nombre
            const seen = new Set();
            const matchMat = (nm, list) => Array.isArray(list) && list.indexOf(nm) >= 0;
            res.meshes.forEach((m) => {
                if (!m.material || !(m.material instanceof BABYLON.PBRMaterial)) return;
                const origMat = m.material;
                const nm = origMat.name || "";
                const isPaint = STD && STD.materials && matchMat(nm, STD.materials.paint);
                const isBrake = STD && STD.materials && matchMat(nm, STD.materials.brakeLight);
                if (isPaint) {
                    if (!this._paintMat) {
                        this._paintMat = origMat.clone("aiRivalPaintMat_" + this._loadSeq);
                        this._paintMat.metadata = { gtDynamicMat: true };
                    }
                    m.material = this._paintMat;
                } else if (isBrake) {
                    let bMat = seen.has(origMat) ? origMat._aiClone : null;
                    if (!bMat) {
                        bMat = origMat.clone("aiRivalBrakeMat_" + this._brakeMats.length + "_" + this._loadSeq);
                        bMat.metadata = { gtDynamicMat: true };
                        if (bMat.albedoColor) bMat.albedoColor.set(0.42, 0.006, 0.006);
                        if (bMat.emissiveColor) bMat.emissiveColor.set(0.85, 0.0, 0.004);
                        bMat.emissiveIntensity = 0.14;
                        origMat._aiClone = bMat;
                        seen.add(origMat);
                        this._brakeMats.push(bMat);
                    }
                    m.material = bMat;
                } else {
                    if (!seen.has(origMat)) {
                        seen.add(origMat);
                        origMat.environmentIntensity = Math.max(origMat.environmentIntensity || 0.85, 0.88);
                    }
                }
            });
        }

        _buildFallbackRivalMesh(scene, spec) {
            const ch = (spec && spec.chassis) || {};
            const L = ch.lengthM || 4.46;
            const W = ch.widthM || 1.97;
            const H = ch.heightM || 1.16;

            const pMat = new BABYLON.PBRMaterial("aiRivalFallbackPaint", scene);
            pMat.metallic = 0.18;
            pMat.roughness = 0.20;
            pMat.clearCoat.isEnabled = true;
            pMat.clearCoat.intensity = 0.72;
            pMat.metadata = { gtDynamicMat: true };
            this._paintMat = pMat;

            const body = BABYLON.MeshBuilder.CreateBox("aiRivalBody", { width: W * 0.94, height: H * 0.44, depth: L * 0.96 }, scene);
            body.parent = this._visualAnchor;
            body.position.set(0, H * 0.34, 0);
            body.material = pMat;
            body.isPickable = false;

            const cab = BABYLON.MeshBuilder.CreateBox("aiRivalCabin", { width: W * 0.66, height: H * 0.34, depth: L * 0.42 }, scene);
            cab.parent = this._visualAnchor;
            cab.position.set(0, H * 0.68, -L * 0.04);
            cab.material = pMat;
            cab.isPickable = false;
            this._loadedRoot = body;
        }

        _buildShadowAndBadge(scene) {
            if (!this._root) return;
            // Sombra de contacto AO bajo el auto rival
            const sTex = new BABYLON.DynamicTexture("aiShadowTex_" + this._loadSeq, { width: 128, height: 256 }, scene, true);
            const sc = sTex.getContext();
            sc.clearRect(0, 0, 128, 256);
            const sg = sc.createRadialGradient(64, 128, 12, 64, 128, 112);
            sg.addColorStop(0.0, "rgba(0,0,0,0.72)");
            sg.addColorStop(0.55, "rgba(0,0,0,0.40)");
            sg.addColorStop(1.0, "rgba(0,0,0,0.0)");
            sc.save();
            sc.scale(1.0, 2.0);
            sc.fillStyle = sg;
            sc.fillRect(0, 0, 128, 128);
            sc.restore();
            sTex.hasAlpha = true;
            sTex.update(true);

            const sMat = new BABYLON.PBRMaterial("aiShadowMat_" + this._loadSeq, scene);
            sMat.unlit = true;
            sMat.albedoTexture = sTex;
            sMat.albedoColor = BABYLON.Color3.White();
            sMat.useAlphaFromAlbedoTexture = true;
            sMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            sMat.disableDepthWrite = true;
            sMat.zOffset = -2.2;
            sMat.metadata = { gtDynamicMat: true };

            const sh = BABYLON.MeshBuilder.CreateGround("aiRivalShadow", { width: 2.55, height: 5.05, subdivisions: 1 }, scene);
            sh.parent = this._root;
            sh.position.set(0, 0.045, 0);
            sh.material = sMat;
            sh.isPickable = false;
            sh.receiveShadows = false;
            sh.alphaIndex = 62;
            this._shadowMesh = sh;
            this._shadowMat = sMat;

            // Etiqueta flotante limpia tipo Gran Turismo sobre el auto rival
            const bTex = new BABYLON.DynamicTexture("aiBadgeTex_" + this._loadSeq, { width: 256, height: 64 }, scene, true);
            const bMat = new BABYLON.PBRMaterial("aiBadgeMat_" + this._loadSeq, scene);
            bMat.unlit = true;
            bMat.albedoTexture = bTex;
            bMat.albedoColor = BABYLON.Color3.White();
            bMat.useAlphaFromAlbedoTexture = true;
            bMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            bMat.disableDepthWrite = true;
            bMat.backFaceCulling = false;
            bMat.metadata = { gtDynamicMat: true };

            const badge = BABYLON.MeshBuilder.CreatePlane("aiRivalBadge", { width: 1.75, height: 0.44 }, scene);
            badge.parent = this._root;
            badge.position.set(0, 1.98, 0);
            badge.billboardMode = BABYLON.Mesh.BILLBOARDMODE_Y;
            badge.material = bMat;
            badge.isPickable = false;
            badge.receiveShadows = false;
            badge.alphaIndex = 145;
            this._badgeMesh = badge;
            this._badgeMat = bMat;
            this._badgeTex = bTex;
        }

        _applyRivalLiveryAndBadge() {
            const preset = this.getPreset();
            if (!preset) return;

            if (this._paintMat) {
                const isAston = this.vehicleSpec && this.vehicleSpec.id === "aston_vantage_gte";
                if (isAston && this._paintMat.albedoTexture) {
                    const [r, g, b] = preset.astonTint;
                    this._paintMat.albedoColor = new BABYLON.Color3(r, g, b);
                } else {
                    this._paintMat.albedoColor = BABYLON.Color3.FromHexString(preset.f40Hex);
                    this._paintMat.metallic = preset.id === "pro" ? 0.34 : 0.16;
                    this._paintMat.roughness = 0.18;
                    if (this._paintMat.clearCoat) {
                        this._paintMat.clearCoat.isEnabled = true;
                        this._paintMat.clearCoat.intensity = 0.78;
                    }
                }
            }

            if (this._badgeTex) {
                const c = this._badgeTex.getContext();
                c.clearRect(0, 0, 256, 64);
                c.fillStyle = "rgba(8, 12, 22, 0.84)";
                c.beginPath();
                c.roundRect(10, 6, 236, 52, 14);
                c.fill();
                c.strokeStyle = preset.badgeBorder;
                c.lineWidth = 4;
                c.stroke();

                c.fillStyle = preset.badgeBg;
                c.beginPath();
                c.roundRect(16, 12, 48, 40, 9);
                c.fill();
                c.fillStyle = "#ffffff";
                c.font = "900 24px sans-serif";
                c.textAlign = "center";
                c.textBaseline = "middle";
                c.fillText("IA", 40, 33);

                c.fillStyle = "#f8fafc";
                c.font = "900 25px sans-serif";
                c.textAlign = "left";
                c.fillText(preset.label, 78, 34);
                this._badgeTex.hasAlpha = true;
                this._badgeTex.update(true);
            }
        }

        _setVisible(vis) {
            this._isVisible = !!vis;
            if (!this._root || this._root.isDisposed()) return;
            this._root.setEnabled(this._isVisible);
            const meshes = this._root.getChildMeshes(false);
            for (let i = 0; i < meshes.length; i++) {
                meshes[i].isVisible = this._isVisible;
            }
        }

        resetToGrid() {
            const tm = this.trackManager;
            if (!tm || !tm.samples || tm.samples.length < 10) return;

            const tl = tm.totalLength || 5793;
            const spw = tm.getSpawnTransform();
            const info = tm.getClosestInfo(spw.pos.x, spw.pos.z);
            const baseDist = info ? info.dist : 0;

            this._playerStartDist = baseDist;
            // Posiciona al rival 11.0 m por delante en el cajón derecho de la grilla (visible al instante frente a tu auto!)
            this.dist = ((baseDist + 11.0) % tl + tl) % tl;
            this.lat = 2.25;
            this._avoidLat = 0;
            this.speedMs = 0;
            this.speedKmh = 0;
            this.steerAngle = 0;
            this.wheelSpinRad = 0;
            this.isBraking = false;
            this.brakeIntensity = 0;
            this.lap = 1;
            this.totalProgressM = 11.0;
            this._started = false;
            this._contactCooldown = 0;

            this._syncPoseFromTrack(0.016, true);
            this._setVisible(this.isActive());
        }

        _sampleTrackAt(distM) {
            const tm = this.trackManager;
            const sm = tm.samples;
            const n = sm.length;
            const tl = tm.totalLength || 5793;
            const dNorm = ((distM % tl) + tl) % tl;

            // Búsqueda binaria exacta sobre sm[i].dist (soporta espaciado variable de splines en Spa, Laguna Seca e Interlagos)
            let lo = 0, hi = n - 1;
            while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (sm[mid].dist <= dNorm) lo = mid;
                else hi = mid - 1;
            }
            const i0 = lo;
            const i1 = (i0 + 1) % n;
            const d0 = sm[i0].dist;
            const d1 = i1 === 0 ? tl : sm[i1].dist;
            const seg = Math.max(1e-4, d1 - d0);
            const fr = clamp((dNorm - d0) / seg, 0, 1);
            return { s0: sm[i0], s1: sm[i1], fr, dNorm };
        }

        _syncPoseFromTrack(dt, snapHeading = false) {
            const tm = this.trackManager;
            if (!tm || !tm.samples || !tm.samples.length) return;

            const { s0, s1, fr } = this._sampleTrackAt(this.dist);
            const cx = s0.pos.x + (s1.pos.x - s0.pos.x) * fr;
            const cy = s0.pos.y + (s1.pos.y - s0.pos.y) * fr;
            const cz = s0.pos.z + (s1.pos.z - s0.pos.z) * fr;
            const hw = s0.halfW + (s1.halfW - s0.halfW) * fr;
            const bk = s0.bankRad + (s1.bankRad - s0.bankRad) * fr;
            const sl = s0.slopeRad + (s1.slopeRad - s0.slopeRad) * fr;
            const rx = s0.right.x;
            const rz = s0.right.z;

            this.x = cx + rx * this.lat;
            this.z = cz + rz * this.lat;
            this.y = cy + Math.sin(bk) * clamp(this.lat, -hw, hw);

            // Heading sigue la tangente + ángulo sutil hacia el punto adelantado
            const look = this._sampleTrackAt(this.dist + Math.max(9.0, this.speedMs * 0.35));
            const lx = look.s0.pos.x + look.s0.right.x * this.lat;
            const lz = look.s0.pos.z + look.s0.right.z * this.lat;
            const targetH = Math.atan2(lx - this.x, lz - this.z);
            const prevH = this.heading;
            this.heading = snapHeading ? targetH : lerpAngle(this.heading, targetH, clamp(dt * 9.5, 0, 1));

            let hDelta = ((targetH - prevH + Math.PI) % (Math.PI * 2)) - Math.PI;
            if (hDelta < -Math.PI) hDelta += Math.PI * 2;
            const targetSteer = clamp(hDelta * 2.4, -0.45, 0.45);
            this.steerAngle += (targetSteer - this.steerAngle) * clamp(dt * 10, 0, 1);

            const targetPitch = sl + (this.isBraking ? 0.020 * this.brakeIntensity : -0.008 * clamp(this.speedMs / 65, 0, 1));
            const targetRoll = -bk + clamp(this.steerAngle * (this.speedMs / 45) * 0.07, -0.05, 0.05);
            this.pitch = snapHeading ? targetPitch : (this.pitch + (targetPitch - this.pitch) * clamp(dt * 12, 0, 1));
            this.roll  = snapHeading ? targetRoll  : (this.roll  + (targetRoll  - this.roll)  * clamp(dt * 12, 0, 1));

            if (this._root && !this._root.isDisposed()) {
                this._root.position.set(this.x, this.y, this.z);
                BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Y, this.heading, this._qYaw);
                BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.X, this.pitch, this._qPitch);
                BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Z, this.roll, this._qRoll);
                this._qYaw.multiplyToRef(this._qPitch, this._qTmp);
                this._qTmp.multiplyToRef(this._qRoll, this._root.rotationQuaternion);
            }

            // Giro de ruedas y dirección delantera
            const rW = 0.335;
            this.wheelSpinRad = (this.wheelSpinRad + (this.speedMs / rW) * dt) % (Math.PI * 200);
            for (let i = 0; i < 4; i++) {
                if (this._hubs[i] && i < 2) {
                    this._hubs[i].rotation.y = this.steerAngle;
                }
                if (this._wheels[i]) {
                    this._wheels[i].rotation.x = this.wheelSpinRad;
                }
            }

            // Luces de freno reales bajo frenada fuerte
            const brkGlow = 0.14 + this.brakeIntensity * 2.4;
            for (let i = 0; i < this._brakeMats.length; i++) {
                this._brakeMats[i].emissiveIntensity = brkGlow;
            }
        }

        update(dt) {
            const ctx = this.ctx;
            if (!this.isActive() || !ctx || !ctx.state || ctx.state.get("mode") !== "RACE") {
                return;
            }
            const tm = this.trackManager;
            const veh = ctx.vehiclePhysics;
            if (!tm || !tm.samples || tm.samples.length < 10 || !veh) return;
            if (!this._isVisible && this._root && !this._root.isDisposed()) {
                this._setVisible(true);
            }

            const preset = this.getPreset();
            if (!preset) return;
            const d = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);
            const tl = tm.totalLength || 5793;
            if (this._contactCooldown > 0) this._contactCooldown = Math.max(0, this._contactCooldown - d);

            // Largada sincronizada: el rival sale apenas el jugador pisa el acelerador o empieza a rodar
            if (!this._started) {
                if (veh._lapStarted || Math.abs(veh.speedMs || 0) > 0.6 || (veh.lapTime || 0) > 0.05) {
                    this._started = true;
                } else {
                    this._syncPoseFromTrack(d, false);
                    return;
                }
            }

            // 1. Evaluar velocidad objetivo mirando adelante en el perfil de RacingLineOptimizer
            const specMaxKmh = (this.vehicleSpec && this.vehicleSpec.aero && this.vehicleSpec.aero.maxSpeedKmhTarget) || 322;
            const capMs = (specMaxKmh * preset.maxCapRatio) / 3.6;

            let desiredMs = capMs;
            const scanDist = clamp(24 + (this.speedMs * this.speedMs) / (2 * preset.brakeDecel) + 18, 35, 240);
            for (let ah = 6; ah <= scanDist; ah += 10) {
                const { s0 } = this._sampleTrackAt(this.dist + ah);
                const rawKmh = Math.min(
                    Number.isFinite(s0.targetKmh) ? s0.targetKmh : specMaxKmh,
                    Number.isFinite(s0.cornerKmh) ? s0.cornerKmh : specMaxKmh
                );
                const cornerMs = clamp((rawKmh * preset.paceMult) / 3.6, 13.5, capMs);
                const allowHere = Math.sqrt(cornerMs * cornerMs + 2 * preset.brakeDecel * Math.max(0, ah - 6));
                if (allowHere < desiredMs) desiredMs = allowHere;
            }

            // 2. Aceleración y frenado realistas según velocidad actual
            if (this.speedMs < desiredMs - 0.35) {
                const spdNorm = clamp(this.speedMs / capMs, 0, 1);
                const accel = (10.8 * (1 - 0.62 * spdNorm * spdNorm) + 1.8) * preset.accelMult;
                this.speedMs = Math.min(desiredMs, this.speedMs + accel * d);
                this.isBraking = false;
                this.brakeIntensity += (0 - this.brakeIntensity) * clamp(d * 10, 0, 1);
            } else if (this.speedMs > desiredMs + 0.5) {
                const excess = this.speedMs - desiredMs;
                const decel = clamp(excess * 1.9, 2.5, preset.brakeDecel * 1.15);
                this.speedMs = Math.max(desiredMs, this.speedMs - decel * d);
                this.isBraking = decel > 3.2;
                const tgtBrk = clamp(decel / preset.brakeDecel, 0, 1);
                this.brakeIntensity += (tgtBrk - this.brakeIntensity) * clamp(d * 12, 0, 1);
            } else {
                this.isBraking = false;
                this.brakeIntensity += (0 - this.brakeIntensity) * clamp(d * 8, 0, 1);
            }
            this.speedKmh = this.speedMs * 3.6;

            // 3. Avance longitudinal y conteo de vueltas
            const stepM = this.speedMs * d;
            const prevDist = this.dist;
            this.dist = (this.dist + stepM) % tl;
            this.totalProgressM += stepM;
            if (prevDist > tl * 0.75 && this.dist < tl * 0.25) {
                this.lap++;
            }

            // 4. Trazada lateral + evasión limpia respecto al auto del jugador
            const { s0 } = this._sampleTrackAt(this.dist + 14);
            const hw = s0.halfW || 6.2;
            const maxLat = Math.max(2.0, hw - 1.55);
            let targetLat = clamp((s0.racingLat || 0) * preset.lineFactor, -maxLat, maxLat);

            const pInfo = tm.getClosestInfo(veh.x, veh.z);
            if (pInfo) {
                let dAlong = this.dist - pInfo.dist;
                if (dAlong > tl * 0.5) dAlong -= tl;
                if (dAlong < -tl * 0.5) dAlong += tl;

                if (Math.abs(dAlong) < 18.0) {
                    const pLat = pInfo.signedLateral || 0;
                    const latDiff = this.lat - pLat;
                    if (Math.abs(latDiff) < 3.4) {
                        const pushDir = latDiff >= 0 ? 1 : -1;
                        let sideTarget = pLat + pushDir * 3.4;
                        if (Math.abs(sideTarget) > maxLat) {
                            sideTarget = pLat - pushDir * 3.4;
                        }
                        this._avoidLat += (clamp(sideTarget - targetLat, -4.5, 4.5) - this._avoidLat) * clamp(d * 5.0, 0, 1);
                    }
                } else {
                    this._avoidLat += (0 - this._avoidLat) * clamp(d * 2.5, 0, 1);
                }
            }
            targetLat = clamp(targetLat + this._avoidLat, -maxLat, maxLat);
            this.lat += (targetLat - this.lat) * clamp(d * 3.2, 0, 1);

            // 5. Sincronizar malla 3D y chequear contacto suave rueda-a-rueda
            this._syncPoseFromTrack(d, false);

            const dx = veh.x - this.x;
            const dz = veh.z - this.z;
            const dist2 = dx * dx + dz * dz;
            if (dist2 < 6.76 && dist2 > 0.01) { // radio combinado ~2.6 m
                const distNow = Math.sqrt(dist2);
                const push = (2.6 - distNow) * 0.45;
                const nx = dx / distNow;
                const nz = dz / distNow;
                veh.x += nx * push;
                veh.z += nz * push;
                if (this._contactCooldown <= 0 && ctx.bus) {
                    this._contactCooldown = 0.55;
                    ctx.bus.emit("vehicle:wallImpact", { intensity: 0.22, isTecPro: true, side: 0 });
                }
            }
        }

        getBattleStatus(playerVehicle) {
            const out = this._battleOut;
            const preset = this.getPreset();
            if (!this.isActive() || !preset || !playerVehicle || !this.trackManager) {
                out.active = false;
                out.level = "off";
                out.levelLabel = "OFF";
                return out;
            }
            const tl = this.trackManager.totalLength || 5793;
            const pInfo = this.trackManager.getClosestInfo(playerVehicle.x, playerVehicle.z);
            const pDist = pInfo ? pInfo.dist : 0;
            let pLapProg = ((pDist - this._playerStartDist) % tl + tl) % tl;
            if (playerVehicle.lap === 1 && pLapProg > tl * 0.85) pLapProg -= tl;
            const pTotal = Math.max(0, (playerVehicle.lap - 1) * tl + pLapProg);

            const gapM = pTotal - this.totalProgressM; // >0: jugador delante (P1), <0: IA delante (P2)
            const refSpeed = Math.max(18.0, Math.max(playerVehicle.speedMs || 0, this.speedMs || 0));

            out.active = true;
            out.level = this.level;
            out.levelLabel = preset.label;
            out.playerPos = gapM >= 0 ? 1 : 2;
            out.gapM = Math.round(gapM);
            out.gapSec = Number((gapM / refSpeed).toFixed(2));
            out.aiSpeedKmh = Math.round(this.speedKmh);
            return out;
        }

        dispose() {
            this._disposeVisuals();
        }
    }

    GT.AIRivalManager = AIRivalManager;
})(window.GT = window.GT || {});
