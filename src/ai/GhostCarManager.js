// src/ai/GhostCarManager.js — Sombra Holográfica de Mejor Vuelta (Ghost Car — v1.0)
// - Graba telemetría compacta (12.5 Hz) durante vueltas válidas y persiste la mejor vuelta por (circuito, vehículo) en localStorage
// - Reproduce un holograma cian translúcido suave (interpolación lineal + shortest-angle) que se atenúa al acercarte para no tapar vista cabina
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
            const changed = (this.trackId !== trackId) || (this.vehicleId !== vid);
            this.trackId = trackId;
            this.vehicleId = vid;
            this.vehicleSpec = vehicleSpec || null;

            if (changed || !this._root || this._root.isDisposed()) {
                this._buildGhostMesh();
                this._loadFromStorage();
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
            if (this._root) {
                try { this._root.dispose(false, true); } catch (e) {}
                this._root = null;
            }
            if (this._bodyMat) { try { this._bodyMat.dispose(); } catch (e) {} this._bodyMat = null; }
            if (this._accentMat) { try { this._accentMat.dispose(); } catch (e) {} this._accentMat = null; }
            if (this._wheelMat) { try { this._wheelMat.dispose(); } catch (e) {} this._wheelMat = null; }
            this._visible = false;
        }

        _buildGhostMesh() {
            this._disposeMesh();
            const scene = this.ctx && this.ctx.scene;
            if (!scene) return;

            const ch = (this.vehicleSpec && this.vehicleSpec.chassis) || {};
            const L = ch.lengthM || 4.46;
            const W = ch.widthM || 1.97;
            const H = ch.heightM || 1.16;

            const root = new BABYLON.TransformNode("gtGhostCarRoot", scene);
            root.rotationQuaternion = BABYLON.Quaternion.Identity();

            // Material holográfico cian translúcido (unlit = 0 costo de iluminación/sombras WebGPU)
            const bodyMat = new BABYLON.PBRMaterial("gtGhostBodyMat", scene);
            bodyMat.unlit = true;
            bodyMat.albedoColor = new BABYLON.Color3(0.14, 0.88, 1.0);
            bodyMat.alpha = 0.34;
            bodyMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            bodyMat.backFaceCulling = true;
            bodyMat.needDepthPrePass = false;
            bodyMat.metadata = { gtDynamicMat: true };

            const accentMat = new BABYLON.PBRMaterial("gtGhostAccentMat", scene);
            accentMat.unlit = true;
            accentMat.albedoColor = new BABYLON.Color3(0.60, 0.96, 1.0);
            accentMat.alpha = 0.72;
            accentMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            accentMat.metadata = { gtDynamicMat: true };

            const wheelMat = new BABYLON.PBRMaterial("gtGhostWheelMat", scene);
            wheelMat.unlit = true;
            wheelMat.albedoColor = new BABYLON.Color3(0.05, 0.42, 0.62);
            wheelMat.alpha = 0.46;
            wheelMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            wheelMat.metadata = { gtDynamicMat: true };

            const mkPart = (name, mesh, mat, x, y, z, rx = 0) => {
                mesh.parent = root;
                mesh.position.set(x, y, z);
                if (rx) mesh.rotation.x = rx;
                mesh.material = mat;
                mesh.isPickable = false;
                mesh.receiveShadows = false;
                mesh.alphaIndex = 138;
                return mesh;
            };

            // Carrocería baja GT
            mkPart("ghBody", BABYLON.MeshBuilder.CreateBox("ghBody", { width: W * 0.94, height: H * 0.44, depth: L * 0.96 }, scene), bodyMat, 0, H * 0.34, 0);
            // Morrera aerodinámica inclinada
            mkPart("ghNose", BABYLON.MeshBuilder.CreateBox("ghNose", { width: W * 0.88, height: H * 0.24, depth: L * 0.34 }, scene), bodyMat, 0, H * 0.34, L * 0.31, 0.16);
            // Cabina / cúpula
            mkPart("ghCabin", BABYLON.MeshBuilder.CreateBox("ghCabin", { width: W * 0.66, height: H * 0.34, depth: L * 0.42 }, scene), accentMat, 0, H * 0.68, -L * 0.04);
            // Alerón trasero GT + pilares
            mkPart("ghWing", BABYLON.MeshBuilder.CreateBox("ghWing", { width: W * 0.94, height: 0.07, depth: 0.34 }, scene), accentMat, 0, H * 0.86, -L * 0.44);
            mkPart("ghWingL", BABYLON.MeshBuilder.CreateBox("ghWingL", { width: 0.06, height: H * 0.34, depth: 0.24 }, scene), bodyMat, -W * 0.36, H * 0.68, -L * 0.43);
            mkPart("ghWingR", BABYLON.MeshBuilder.CreateBox("ghWingR", { width: 0.06, height: H * 0.34, depth: 0.24 }, scene), bodyMat,  W * 0.36, H * 0.68, -L * 0.43);
            // Barra LED trasera luminosa para referencia rápida de frenada
            mkPart("ghTail", BABYLON.MeshBuilder.CreateBox("ghTail", { width: W * 0.80, height: 0.11, depth: 0.06 }, scene), accentMat, 0, H * 0.48, -L * 0.485);

            // 4 ruedas holográficas
            const wb = L * 0.30;
            const tr = W * 0.46;
            const wPos = [[-tr, 0.33, wb], [tr, 0.33, wb], [-tr, 0.33, -wb], [tr, 0.33, -wb]];
            for (let i = 0; i < 4; i++) {
                const w = BABYLON.MeshBuilder.CreateCylinder("ghW_" + i, { diameter: 0.66, height: 0.28, tessellation: 12 }, scene);
                w.rotation.z = Math.PI * 0.5;
                mkPart("ghW_" + i, w, wheelMat, wPos[i][0], wPos[i][1], wPos[i][2]);
            }

            this._root = root;
            this._bodyMat = bodyMat;
            this._accentMat = accentMat;
            this._wheelMat = wheelMat;
            this._setMeshVisible(false);
        }

        _setMeshVisible(vis) {
            if (!this._root || this._root.isDisposed()) return;
            if (this._visible === vis) return;
            this._visible = vis;
            this._root.setEnabled(vis);
            const children = this._root.getChildMeshes(false);
            for (let i = 0; i < children.length; i++) {
                children[i].isVisible = vis;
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

            // 2. Reproducción holográfica si está activada y existe mejor vuelta guardada
            if (!this.enabled || !this.hasGhost() || !this._root || this._root.isDisposed()) {
                this._setMeshVisible(false);
                return;
            }

            const frames = this._bestFrames;
            const n = frames.length;
            const maxT = frames[n - 1].t || this._bestLapSec;
            if (lapTime > maxT + 0.5) {
                // La sombra ya cruzó la meta antes que vos en esta vuelta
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

            this._root.position.set(gx, gy - 0.34, gz);
            BABYLON.Quaternion.RotationYawPitchRollToRef(gyaw, gpitch, groll, this._root.rotationQuaternion);

            // Atenúa suavemente cuando el jugador está muy cerca para no estorbar en vista Cabina/Capot
            const distSq = (gx - veh.x) * (gx - veh.x) + (gz - veh.z) * (gz - veh.z);
            const proxFade = clamp((Math.sqrt(distSq) - 2.6) / 3.2, 0.14, 1.0);
            if (this._bodyMat) this._bodyMat.alpha = 0.34 * proxFade;
            if (this._accentMat) this._accentMat.alpha = 0.72 * proxFade;
            if (this._wheelMat) this._wheelMat.alpha = 0.44 * proxFade;

            this._setMeshVisible(true);
        }

        dispose() {
            this._disposeMesh();
        }
    }

    GT.GhostCarManager = GhostCarManager;
})(window.GT = window.GT || {});
