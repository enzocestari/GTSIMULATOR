// src/ai/GhostCarManager.js — Sombra Holográfica 1:1 de Mejor Vuelta (Ghost Car — v2.0)
// - Graba telemetría compacta (12.5 Hz) durante vueltas válidas y persiste la mejor vuelta por (circuito, vehículo) en localStorage
// - Carga el MISMO modelo 3D GLB del auto que elegiste (Ferrari F40 / Aston Vantage GTE) vía cola segura `GT.enqueueGlbLoad` con material holográfico cian
// - Protegido con secuencia `_loadSeq` y limpieza estricta al cambiar de auto (nunca muestra el modelo del auto anterior)
// - 100% desactivable ON/OFF en tiempo real desde Pausa / Selector / Menú HUD (0 costo cuando está OFF)
(function (GT) {
    "use strict";

    const SAMPLE_INTERVAL_S = 0.08; // 12.5 Hz (suave y compacto: ~1100 muestras en vuelta de 90s)
    const MAX_FRAMES = 3200;        // Tope ~4.2 min de vuelta
    const STORAGE_PREFIX = "gtsim_ghost_v1_";

    function clamp(v, min, max) {
        return v < min ? min : (v > max ? max : v);
    }

    function lerpAngle(a, b, t) {
        let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (diff < -Math.PI) diff += Math.PI * 2;
        return a + diff * t;
    }

    class GhostCarManager {
        constructor() {
            this.name = "GhostCarManager";
            this.ctx = null;
            this.enabled = true;
            this.trackId = null;
            this.vehicleId = null;
            this.vehicleSpec = null;

            this._root = null;
            this._loadedVehicleId = null;
            this._isGlbMesh = false;
            this._loadSeq = 0;
            this._bodyMat = null;
            this._accentMat = null;
            this._wheelMat = null;
            this._visible = false;

            this._recFrames = [];
            this._recAcc = 0;
            this._lastLapNum = 0;

            this._bestFrames = [];
            this._bestLapSec = 0;
            this._playIdx = 0;

            this._qYaw = new BABYLON.Quaternion();
            this._qPitch = new BABYLON.Quaternion();
            this._qRoll = new BABYLON.Quaternion();
            this._qTmp = new BABYLON.Quaternion();
        }

        init(ctx) {
            this.ctx = ctx;
            if (ctx && ctx.state) {
                this.enabled = ctx.state.get("ghostEnabled") !== false;
            }
            if (ctx && ctx.bus) {
                ctx.bus.on("state:ghostEnabled", (ev) => {
                    this.setEnabled(!!(ev && ev.value));
                });
                ctx.bus.on("vehicle:reset", () => {
                    this.resetLap();
                });
                ctx.bus.on("race:lapCompleted", (ev) => {
                    if (!ev) return;
                    const lapTime = Number(ev.lapTime);
                    const valid = Number.isFinite(lapTime) && lapTime >= 14.0;
                    this.onLapComplete(lapTime, valid);
                });
            }
        }

        setEnabled(flag) {
            this.enabled = !!flag;
            if (!this.enabled) {
                this._setMeshVisible(false);
            }
        }

        hasGhost() {
            return Array.isArray(this._bestFrames) && this._bestFrames.length >= 12 && this._bestLapSec > 0;
        }

        getBestLapSec() {
            return this._bestLapSec || 0;
        }

        setContext(trackId, vehicleSpec) {
            const vid = (vehicleSpec && vehicleSpec.id) || "ferrari_f40";
            const trackChanged = this.trackId !== trackId;
            const vehChanged = (this.vehicleId !== vid) || (this._loadedVehicleId !== vid);
            this.trackId = trackId;
            this.vehicleId = vid;
            this.vehicleSpec = vehicleSpec || null;

            if (trackChanged || vehChanged) {
                this._loadFromStorage();
            }
            if (vehChanged || !this._root || this._root.isDisposed()) {
                this._buildGhostMeshAsync();
            }
            this.resetLap();
        }

        resetLap() {
            this._recFrames = [];
            this._recAcc = 0;
            this._playIdx = 0;
            const veh = this.ctx && this.ctx.vehiclePhysics;
            this._lastLapNum = veh ? (veh.lap || 1) : 1;
            if (!this.enabled || !this.hasGhost()) {
                this._setMeshVisible(false);
            }
        }

        onLapComplete(lapTimeSec, isValid) {
            if (isValid && this._recFrames.length >= 20) {
                const isNewBest = !this._bestLapSec || lapTimeSec < this._bestLapSec;
                if (isNewBest) {
                    this._bestLapSec = Number(lapTimeSec.toFixed(3));
                    this._bestFrames = this._recFrames.slice();
                    this._saveToStorage();
                    // Si aún no teníamos el GLB holográfico cargado porque no había mejor vuelta previa, lo construimos ahora
                    if (!this._root || this._root.isDisposed() || this._loadedVehicleId !== this.vehicleId) {
                        this._buildGhostMeshAsync();
                    }
                }
            }
            this._recFrames = [];
            this._recAcc = 0;
            this._playIdx = 0;
        }

        _storageKey() {
            return `${STORAGE_PREFIX}${this.trackId || "monza_gp"}__${this.vehicleId || "ferrari_f40"}`;
        }

        _loadFromStorage() {
            this._bestFrames = [];
            this._bestLapSec = 0;
            this._playIdx = 0;
            try {
                const raw = localStorage.getItem(this._storageKey());
                if (!raw) return;
                const parsed = JSON.parse(raw);
                if (!parsed || !Number.isFinite(parsed.lapSec) || !Array.isArray(parsed.f) || parsed.f.length < 12) return;
                this._bestLapSec = parsed.lapSec;
                this._bestFrames = parsed.f.map((r) => ({
                    t: r[0] * 0.01,
                    x: r[1] * 0.01,
                    y: r[2] * 0.01,
                    z: r[3] * 0.01,
                    yaw: r[4] * 0.001,
                    pitch: r[5] * 0.001,
                    roll: r[6] * 0.001
                }));
            } catch (e) {}
        }

        _saveToStorage() {
            try {
                if (!this._bestFrames.length || !this._bestLapSec) return;
                // Cuantizado entero: reduce ~65% el tamaño JSON en localStorage móvil
                const packed = this._bestFrames.map((f) => [
                    Math.round(f.t * 100),
                    Math.round(f.x * 100),
                    Math.round(f.y * 100),
                    Math.round(f.z * 100),
                    Math.round(f.yaw * 1000),
                    Math.round(f.pitch * 1000),
                    Math.round(f.roll * 1000)
                ]);
                localStorage.setItem(this._storageKey(), JSON.stringify({
                    lapSec: this._bestLapSec,
                    f: packed
                }));
            } catch (e) {}
        }

        _disposeMesh() {
            this._loadSeq++;
            if (this._root) {
                try { this._root.dispose(false, true); } catch (e) {}
                this._root = null;
            }
            if (this._bodyMat) { try { this._bodyMat.dispose(); } catch (e) {} this._bodyMat = null; }
            if (this._accentMat) { try { this._accentMat.dispose(); } catch (e) {} this._accentMat = null; }
            if (this._wheelMat) { try { this._wheelMat.dispose(); } catch (e) {} this._wheelMat = null; }
            this._loadedVehicleId = null;
            this._isGlbMesh = false;
            this._visible = false;
        }

        _createHoloMaterials(scene) {
            const seq = this._loadSeq;
            const bodyMat = new BABYLON.PBRMaterial("gtGhostBodyMat_" + seq, scene);
            bodyMat.unlit = true;
            bodyMat.albedoColor = new BABYLON.Color3(0.14, 0.88, 1.0);
            bodyMat.alpha = 0.34;
            bodyMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            bodyMat.backFaceCulling = true;
            bodyMat.needDepthPrePass = false;
            bodyMat.metadata = { gtDynamicMat: true };

            const accentMat = new BABYLON.PBRMaterial("gtGhostAccentMat_" + seq, scene);
            accentMat.unlit = true;
            accentMat.albedoColor = new BABYLON.Color3(0.60, 0.96, 1.0);
            accentMat.alpha = 0.62;
            accentMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            accentMat.backFaceCulling = true;
            accentMat.metadata = { gtDynamicMat: true };

            const wheelMat = new BABYLON.PBRMaterial("gtGhostWheelMat_" + seq, scene);
            wheelMat.unlit = true;
            wheelMat.albedoColor = new BABYLON.Color3(0.06, 0.44, 0.66);
            wheelMat.alpha = 0.44;
            wheelMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            wheelMat.backFaceCulling = true;
            wheelMat.metadata = { gtDynamicMat: true };

            return { bodyMat, accentMat, wheelMat };
        }

        async _buildGhostMeshAsync() {
            this._disposeMesh();
            const scene = this.ctx && this.ctx.scene;
            const spec = this.vehicleSpec;
            if (!scene || !spec) return;

            // Solo cargamos el GLB holográfico si ya existe una vuelta guardada para este (circuito, vehículo) -> 0 RAM extra si aún no hay fantasma
            if (!this.hasGhost()) return;

            const mySeq = ++this._loadSeq;
            const vid = spec.id || "ferrari_f40";
            const root = new BABYLON.TransformNode("gtGhostCarRoot_" + mySeq, scene);
            root.rotationQuaternion = BABYLON.Quaternion.Identity();
            const mats = this._createHoloMaterials(scene);

            this._root = root;
            this._bodyMat = mats.bodyMat;
            this._accentMat = mats.accentMat;
            this._wheelMat = mats.wheelMat;
            this._loadedVehicleId = vid;
            this._setMeshVisible(false);

            let loaded = false;
            const asset = spec.modelAsset;
            const runGlb = GT.enqueueGlbLoad || ((fn) => fn());
            if (asset && asset.file && BABYLON.SceneLoader) {
                const folders = [];
                if (asset.folder) folders.push(asset.folder);
                folders.push("./assets/vehicles/", "./assets/models/");
                const tried = new Set();

                for (let f = 0; f < folders.length && !loaded; f++) {
                    const folder = folders[f];
                    if (tried.has(folder)) continue;
                    tried.add(folder);
                    try {
                        const res = await runGlb(() => BABYLON.SceneLoader.ImportMeshAsync("", folder, asset.file, scene));
                        if (mySeq !== this._loadSeq || !this._root || this._root.isDisposed()) {
                            if (res && res.meshes && res.meshes[0]) {
                                try { res.meshes[0].dispose(false, true); } catch (e) {}
                            }
                            return;
                        }
                        if (res && Array.isArray(res.meshes) && res.meshes.length > 0) {
                            if (res.animationGroups) res.animationGroups.forEach((ag) => ag.stop());
                            const gltfRoot = res.meshes[0];
                            gltfRoot.parent = root;

                            // Aplica postura GT7 1:1 y reemplaza materiales por holograma cian uniforme (0 sombras, liviano)
                            const STD = GT.GLB_STANDARD;
                            const allNodes = [];
                            if (res.transformNodes) allNodes.push(...res.transformNodes);
                            if (res.meshes) allNodes.push(...res.meshes);
                            const find = (name) => allNodes.find((n) => n.name === name) || null;
                            if (STD && STD.nodes) {
                                const bodySusp = find(STD.nodes.bodySuspension);
                                if (bodySusp) bodySusp.position.y += 0.042;
                                for (let i = 0; i < 4; i++) {
                                    const hub = find(STD.nodes.wheelHubs[i]);
                                    const wheel = find(STD.nodes.wheels[i]);
                                    const rotor = find(STD.nodes.rotors[i]);
                                    if (hub) {
                                        if (i < 2) { hub.position.x *= 0.972; hub.position.y -= 0.018; }
                                        else       { hub.position.y -= 0.015; }
                                    }
                                    if (wheel) wheel.scaling.set(0.91, 0.91, 0.91);
                                    if (rotor) rotor.scaling.set(0.91, 0.91, 0.91);
                                }
                            }

                            res.meshes.forEach((m) => {
                                if (!m.getTotalVertices || m.getTotalVertices() === 0) return;
                                const mn = (m.name || "").toLowerCase();
                                const isWheel = /wheel|tire|rim|rotor|hub/.test(mn);
                                const isGlass = /glass|window|lamp|light|tail/.test(mn);
                                m.material = isWheel ? mats.wheelMat : (isGlass ? mats.accentMat : mats.bodyMat);
                                m.isPickable = false;
                                m.receiveShadows = false;
                                m.alphaIndex = 138;
                                m.isVisible = this._visible;
                            });
                            this._isGlbMesh = true;
                            loaded = true;
                        }
                    } catch (e) {}
                }
            }

            if (mySeq !== this._loadSeq || !this._root || this._root.isDisposed()) return;
            if (!loaded) {
                this._buildFallbackSilhouette(scene, root, spec, mats);
                this._isGlbMesh = false;
            }
            this._setMeshVisible(this._visible);
        }

        _buildFallbackSilhouette(scene, root, spec, mats) {
            const ch = (spec && spec.chassis) || {};
            const L = ch.lengthM || 4.46;
            const W = ch.widthM || 1.97;
            const H = ch.heightM || 1.16;

            const mkPart = (name, mesh, mat, x, y, z, rx = 0) => {
                mesh.parent = root;
                mesh.position.set(x, y, z);
                if (rx) mesh.rotation.x = rx;
                mesh.material = mat;
                mesh.isPickable = false;
                mesh.receiveShadows = false;
                mesh.alphaIndex = 138;
                mesh.isVisible = this._visible;
                return mesh;
            };

            mkPart("ghBody", BABYLON.MeshBuilder.CreateBox("ghBody", { width: W * 0.94, height: H * 0.44, depth: L * 0.96 }, scene), mats.bodyMat, 0, H * 0.34, 0);
            mkPart("ghNose", BABYLON.MeshBuilder.CreateBox("ghNose", { width: W * 0.88, height: H * 0.24, depth: L * 0.34 }, scene), mats.bodyMat, 0, H * 0.34, L * 0.31, 0.16);
            mkPart("ghCabin", BABYLON.MeshBuilder.CreateBox("ghCabin", { width: W * 0.66, height: H * 0.34, depth: L * 0.42 }, scene), mats.accentMat, 0, H * 0.68, -L * 0.04);
            mkPart("ghTail", BABYLON.MeshBuilder.CreateBox("ghTail", { width: W * 0.80, height: 0.11, depth: 0.06 }, scene), mats.accentMat, 0, H * 0.48, -L * 0.485);

            const wb = L * 0.30;
            const tr = W * 0.46;
            const wPos = [[-tr, 0.33, wb], [tr, 0.33, wb], [-tr, 0.33, -wb], [tr, 0.33, -wb]];
            for (let i = 0; i < 4; i++) {
                const w = BABYLON.MeshBuilder.CreateCylinder("ghW_" + i, { diameter: 0.66, height: 0.28, tessellation: 12 }, scene);
                w.rotation.z = Math.PI * 0.5;
                mkPart("ghW_" + i, w, mats.wheelMat, wPos[i][0], wPos[i][1], wPos[i][2]);
            }
        }

        _setMeshVisible(vis) {
            this._visible = !!vis;
            if (!this._root || this._root.isDisposed()) return;
            this._root.setEnabled(this._visible);
            const children = this._root.getChildMeshes(false);
            for (let i = 0; i < children.length; i++) {
                children[i].isVisible = this._visible;
            }
        }

        update(dt) {
            const ctx = this.ctx;
            if (!ctx || !ctx.state || ctx.state.get("mode") !== "RACE") {
                this._setMeshVisible(false);
                return;
            }
            const veh = ctx.vehiclePhysics;
            if (!veh) return;

            const d = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);
            const lapTime = Number.isFinite(veh.lapTime) ? veh.lapTime : 0;

            // Detecta inicio de nueva vuelta por si el bus no disparó todavía
            if ((veh.lap || 1) !== this._lastLapNum) {
                this._lastLapNum = veh.lap || 1;
                this._playIdx = 0;
            }

            // 1. Grabación continua de la vuelta actual (incluso si ghost está oculto, para guardar tu récord!)
            if (lapTime >= 0 && this._recFrames.length < MAX_FRAMES) {
                this._recAcc += d;
                if (this._recFrames.length === 0 || this._recAcc >= SAMPLE_INTERVAL_S) {
                    this._recAcc = 0;
                    const yBase = Number.isFinite(veh.y) ? veh.y : 0.67;
                    const pitchVal = (veh.roadPitch || 0) + (veh.bodyPitch || 0);
                    const rollVal = (veh.roadRoll || 0) + (veh.bodyRoll || 0);
                    this._recFrames.push({
                        t: lapTime,
                        x: veh.x || 0,
                        y: yBase,
                        z: veh.z || 0,
                        yaw: veh.heading || 0,
                        pitch: pitchVal,
                        roll: rollVal
                    });
                }
            }

            // 2. Reproducción holográfica si está activada y existe mejor vuelta guardada para ESTE circuito + ESTE auto
            if (!this.enabled || !this.hasGhost() || !this._root || this._root.isDisposed()) {
                this._setMeshVisible(false);
                return;
            }

            const frames = this._bestFrames;
            const n = frames.length;
            const maxT = frames[n - 1].t || this._bestLapSec;
            if (lapTime > maxT + 0.5) {
                this._setMeshVisible(false);
                return;
            }

            // Avance rápido de cursor amortizado O(1)
            if (this._playIdx >= n - 1 || frames[this._playIdx].t > lapTime) {
                this._playIdx = 0;
            }
            while (this._playIdx < n - 2 && frames[this._playIdx + 1].t < lapTime) {
                this._playIdx++;
            }

            const f0 = frames[this._playIdx];
            const f1 = frames[Math.min(n - 1, this._playIdx + 1)];
            const span = Math.max(1e-4, f1.t - f0.t);
            const alpha = clamp((lapTime - f0.t) / span, 0, 1);

            const gx = f0.x + (f1.x - f0.x) * alpha;
            const gy = f0.y + (f1.y - f0.y) * alpha;
            const gz = f0.z + (f1.z - f0.z) * alpha;
            const gyaw = lerpAngle(f0.yaw, f1.yaw, alpha);
            const gpitch = f0.pitch + (f1.pitch - f0.pitch) * alpha;
            const groll = f0.roll + (f1.roll - f0.roll) * alpha;

            // GLB GT7 tiene base de ruedas en y=0 (veh.y tiene +0.67 de offset de chasis)
            const yOff = this._isGlbMesh ? 0.67 : 0.34;
            this._root.position.set(gx, gy - yOff, gz);
            BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Y, gyaw, this._qYaw);
            BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.X, gpitch, this._qPitch);
            BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Z, groll, this._qRoll);
            this._qYaw.multiplyToRef(this._qPitch, this._qTmp);
            this._qTmp.multiplyToRef(this._qRoll, this._root.rotationQuaternion);

            // Atenúa suavemente cuando el jugador está muy cerca para no estorbar en vista Cabina/Capot
            const distSq = (gx - veh.x) * (gx - veh.x) + (gz - veh.z) * (gz - veh.z);
            const proxFade = clamp((Math.sqrt(distSq) - 2.6) / 3.2, 0.14, 1.0);
            if (this._bodyMat) this._bodyMat.alpha = 0.34 * proxFade;
            if (this._accentMat) this._accentMat.alpha = 0.62 * proxFade;
            if (this._wheelMat) this._wheelMat.alpha = 0.44 * proxFade;

            this._setMeshVisible(true);
        }

        dispose() {
            this._disposeMesh();
        }
    }

    GT.GhostCarManager = GhostCarManager;
})(window.GT = window.GT || {});
