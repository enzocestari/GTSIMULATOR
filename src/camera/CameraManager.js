// src/camera/CameraManager.js — Sistema Cinematográfico de Cámaras GT7 (v2.1 — Encuadre Calibrado por Trigonometría Real)
(function (GT) {
    "use strict";

    const MODES = [
        { id: "chase_gt7",  label: "🎥 GT7 PRO" },
        { id: "chase",      label: "🎥 PERSECUCIÓN" },
        { id: "cockpit",    label: "🎥 CABINA" },
        { id: "hood",       label: "🎥 CAPÓ" },
        { id: "bumper",     label: "🎥 PARAGOLPES" },
        { id: "fixed_rear", label: "🎥 FIJA TRASERA" }
    ];

    function stepSpring(state, target, wn, zeta, dt) {
        const safeDt = Math.min(0.033, Math.max(0.001, dt));
        const acc = (target - state.x) * (wn * wn) - state.v * (2.0 * zeta * wn);
        state.v += acc * safeDt;
        state.x += state.v * safeDt;
        return state.x;
    }

    class CameraManager {
        constructor() {
            this.name = "CameraManager";
            this.ctx = null;
            this.targetVehicle = null;
            this.modeIndex = 0;

            this._desiredLook = new BABYLON.Vector3();
            this._worldFwd = new BABYLON.Vector3(0, 0, 1);
            this._worldRight = new BABYLON.Vector3(1, 0, 0);
            this._worldUp = new BABYLON.Vector3(0, 1, 0);
            this._rotMat = new BABYLON.Matrix();

            this._chaseDirX = 0;
            this._chaseDirZ = 1;
            this._snapped = false;

            this._spDist   = { x: 0, v: 0 };
            this._spLat    = { x: 0, v: 0 };
            this._spApex   = { x: 0, v: 0 };
            this._spHeight = { x: 0, v: 0 };
            this._spRoll   = { x: 0, v: 0 };
            this._spFov    = { x: 0.84, v: 0 };

            this._shakeAmp = 0;
            this._shakeTime = 0;
        }

        init(ctx) {
            this.ctx = ctx;
            const saved = ctx.state.get("cameraMode");
            const mapped = (saved === "orbit") ? "fixed_rear" : saved;
            const idx = MODES.findIndex((m) => m.id === mapped);
            this.modeIndex = idx >= 0 ? idx : 0;

            ctx.bus.on("camera:cycle", () => this.cycleMode());
            ctx.bus.on("vehicle:reset", () => this._resetSprings());
            ctx.bus.on("vehicle:wallImpact", (ev) => {
                const lvl = Math.max(0.2, Math.min(1.0, ev?.intensity || 0.5));
                this._shakeAmp = Math.max(this._shakeAmp, 0.14 * lvl);
            });
        }

        _resetSprings() {
            this._snapped = false;
            this._shakeAmp = 0;
            this._spDist.x = this._spDist.v = 0;
            this._spLat.x = this._spLat.v = 0;
            this._spApex.x = this._spApex.v = 0;
            this._spHeight.x = this._spHeight.v = 0;
            this._spRoll.x = this._spRoll.v = 0;
        }

        setTargetVehicle(vehiclePhysics) {
            this.targetVehicle = vehiclePhysics;
            this._resetSprings();
        }

        getCurrentMode() { return MODES[this.modeIndex]; }

        cycleMode() {
            this.modeIndex = (this.modeIndex + 1) % MODES.length;
            const m = this.getCurrentMode();
            this.ctx.state.set("cameraMode", m.id, true);
            this.ctx.bus.emit("camera:changed", m);
            this._resetSpeedPostProcess();
            return m;
        }

        _applySpeedPostProcess(speedRatio, enabled) {
            const pipe = this.ctx && this.ctx.graphics ? this.ctx.graphics.pipeline : null;
            if (!pipe) return;
            try {
                const highSpd = enabled ? Math.max(0, (speedRatio - 0.50) / 0.50) : 0;
                const curve = highSpd * highSpd;

                if (pipe.imageProcessing && pipe.imageProcessing.vignetteEnabled) {
                    pipe.imageProcessing.vignetteWeight = 0.85 + curve * 0.52;
                }
                if (pipe.chromaticAberration) {
                    const wantCA = curve > 0.02;
                    if (pipe.chromaticAberrationEnabled !== wantCA) {
                        pipe.chromaticAberrationEnabled = wantCA;
                    }
                    if (wantCA) {
                        pipe.chromaticAberration.aberrationAmount = curve * 7.0;
                        pipe.chromaticAberration.radialIntensity = 1.0;
                    }
                }
            } catch (e) {}
        }

        _resetSpeedPostProcess() {
            this._applySpeedPostProcess(0, false);
        }

        update(dt) {
            if (!this.ctx || !this.ctx.camera || !this.targetVehicle || !this.targetVehicle.chassisNode) return;

            const cam = this.ctx.camera;
            const veh = this.targetVehicle;
            const node = veh.chassisNode;
            const spec = veh.spec;
            const cams = spec.cameras;
            const safeDt = Math.min(0.05, Math.max(0.001, dt));

            node.computeWorldMatrix(true);

            this._shakeTime += safeDt;
            this._shakeAmp *= Math.exp(-safeDt * 9.5);
            const kerbVib = (veh.onKerb && veh.speedKmh > 25) ? 0.011 : 0;
            const speedVib = veh.speedKmh > 150 ? ((veh.speedKmh - 150) / 180) * 0.005 : 0;
            const totalVib = this._shakeAmp + kerbVib + speedVib;
            const shX = totalVib > 0.0005 ? Math.sin(this._shakeTime * 54.0) * totalVib : 0;
            const shY = totalVib > 0.0005 ? Math.cos(this._shakeTime * 67.0) * totalVib * 0.78 : 0;

            const p = node.position;
            const q = node.rotationQuaternion || BABYLON.Quaternion.Identity();

            q.toRotationMatrix(this._rotMat);
            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Z, this._rotMat, this._worldFwd);
            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.X, this._rotMat, this._worldRight);
            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Y, this._rotMat, this._worldUp);

            let hFx = this._worldFwd.x, hFz = this._worldFwd.z;
            const hLen = Math.hypot(hFx, hFz) || 1;
            hFx /= hLen; hFz /= hLen;
            const hRx = hFz, hRz = -hFx;

            const speedRatio = Math.min(1.0, Math.abs(veh.speedKmh) / (spec.aero.maxSpeedKmhTarget || 326));
            const mode = this.getCurrentMode().id;

            cam.minZ = (mode === "cockpit") ? 0.05 : 0.20;

            // 1. EXTERNA DE ATRÁS FIJA (100% rígida, todo el auto + 15% asfalto debajo)
            if (mode === "fixed_rear") {
                this._applySpeedPostProcess(0, false);
                cam.upVector.set(0, 1, 0);

                const dist = 6.90;
                const height = 1.55;
                cam.position.set(
                    p.x - hFx * dist,
                    p.y + height,
                    p.z - hFz * dist
                );
                this._desiredLook.set(
                    p.x + hFx * 5.5,
                    p.y - 0.18,
                    p.z + hFz * 5.5
                );
                cam.setTarget(this._desiredLook);
                cam.fov = 0.84;
                return;
            }

            // 2. INTERNA / CABINA GT7 (Asiento real -16.5 cm, volante entero + guantes)
            if (mode === "cockpit") {
                this._applySpeedPostProcess(0, false);
                const cfg = cams.cockpit || { offset: { x: -0.34, y: 0.40, z: -0.18 }, lookAhead: 16.0 };
                const socketPos = (typeof veh.getCameraSocketPosition === "function") ? veh.getCameraSocketPosition("cockpit") : null;

                if (socketPos) {
                    cam.position.set(
                        socketPos.x - this._worldFwd.x * 0.165 - this._worldUp.x * 0.045 + this._worldRight.x * shX * 0.20,
                        socketPos.y - this._worldFwd.y * 0.165 - this._worldUp.y * 0.045 + shY * 0.20,
                        socketPos.z - this._worldFwd.z * 0.165 - this._worldUp.z * 0.045 + this._worldRight.z * shX * 0.20
                    );
                } else {
                    const off = cfg.offset;
                    cam.position.set(
                        p.x + this._worldRight.x * off.x + this._worldUp.x * (off.y - 0.04) + this._worldFwd.x * (off.z - 0.16),
                        p.y + this._worldRight.y * off.x + this._worldUp.y * (off.y - 0.04) + this._worldFwd.y * (off.z - 0.16),
                        p.z + this._worldRight.z * off.x + this._worldUp.z * (off.y - 0.04) + this._worldFwd.z * (off.z - 0.16)
                    );
                }

                cam.upVector.set(this._worldUp.x * 0.35, this._worldUp.y * 0.35 + 0.65, this._worldUp.z * 0.35).normalize();

                const lookAhead = cfg.lookAhead || 16.0;
                this._desiredLook.set(
                    cam.position.x + this._worldFwd.x * lookAhead,
                    cam.position.y + this._worldFwd.y * lookAhead - 0.82 * (lookAhead / 10.0),
                    cam.position.z + this._worldFwd.z * lookAhead
                );
                cam.setTarget(this._desiredLook);
                cam.fov = 0.96;
                return;
            }

            // 3. CAPÓ Y PARAGOLPES
            if (mode === "hood") {
                this._applySpeedPostProcess(0, false);
                cam.upVector.set(0, 1, 0);
                cam.position.set(
                    p.x + this._worldUp.x * 0.56 + this._worldFwd.x * 0.28 + this._worldRight.x * shX * 0.4,
                    p.y + this._worldUp.y * 0.56 + this._worldFwd.y * 0.28 + shY * 0.4,
                    p.z + this._worldUp.z * 0.56 + this._worldFwd.z * 0.28 + this._worldRight.z * shX * 0.4
                );
                this._desiredLook.set(
                    cam.position.x + this._worldFwd.x * 18.0,
                    cam.position.y + this._worldFwd.y * 18.0 - 0.82,
                    cam.position.z + this._worldFwd.z * 18.0
                );
                cam.setTarget(this._desiredLook);
                cam.fov += ((0.88 + speedRatio * 0.05) - cam.fov) * Math.min(1, safeDt * 8);
                return;
            }

            if (mode === "bumper") {
                this._applySpeedPostProcess(0, false);
                cam.upVector.set(0, 1, 0);
                const socketPos = (typeof veh.getCameraSocketPosition === "function") ? veh.getCameraSocketPosition("bumper") : null;
                const cfg = cams.bumper;
                if (socketPos) {
                    cam.position.set(socketPos.x + shX * 0.35, socketPos.y + shY * 0.35, socketPos.z);
                } else {
                    const off = cfg.offset;
                    cam.position.set(
                        p.x + this._worldRight.x * off.x + this._worldUp.x * off.y + this._worldFwd.x * off.z,
                        p.y + this._worldRight.y * off.x + this._worldUp.y * off.y + this._worldFwd.y * off.z + shY * 0.35,
                        p.z + this._worldRight.z * off.x + this._worldUp.z * off.y + this._worldFwd.z * off.z
                    );
                }
                this._desiredLook.set(
                    cam.position.x + this._worldFwd.x * cfg.lookAhead,
                    cam.position.y + this._worldFwd.y * cfg.lookAhead - 0.18,
                    cam.position.z + this._worldFwd.z * cfg.lookAhead
                );
                cam.setTarget(this._desiredLook);
                cam.fov += ((cfg.baseFov + speedRatio * 0.05) - cam.fov) * Math.min(1, safeDt * 8);
                return;
            }

            // 4. EXTERNA DE ARRIBA ATRÁS CON MOVIMIENTO (GT7 PRO) y PERSECUCIÓN CLÁSICA
            const isGT7Pro = (mode === "chase_gt7");
            this._applySpeedPostProcess(speedRatio, isGT7Pro);

            let dirX = hFx, dirZ = hFz;
            if (veh.speedMs > 5.5) {
                const vxW = veh.speedMs * hFx + veh.latSpeedMs * hRx;
                const vzW = veh.speedMs * hFz + veh.latSpeedMs * hRz;
                const vL = Math.hypot(vxW, vzW) || 1;
                const velBlend = isGT7Pro ? 0.32 : 0.22;
                dirX = hFx * (1 - velBlend) + (vxW / vL) * velBlend;
                dirZ = hFz * (1 - velBlend) + (vzW / vL) * velBlend;
                const dL = Math.hypot(dirX, dirZ) || 1;
                dirX /= dL; dirZ /= dL;
            }

            if (!this._snapped) {
                this._chaseDirX = dirX;
                this._chaseDirZ = dirZ;
                this._spFov.x = 0.84;
                this._snapped = true;
            } else {
                const kDir = 1.0 - Math.exp(-(isGT7Pro ? 8.0 : 11.5) * safeDt);
                this._chaseDirX += (dirX - this._chaseDirX) * kDir;
                this._chaseDirZ += (dirZ - this._chaseDirZ) * kDir;
                const cL = Math.hypot(this._chaseDirX, this._chaseDirZ) || 1;
                this._chaseDirX /= cL; this._chaseDirZ /= cL;
            }

            const cRx = this._chaseDirZ;
            const cRz = -this._chaseDirX;

            if (isGT7Pro) {
                const spdCurve = Math.pow(speedRatio, 1.25);
                const accelPush = Math.max(0, veh.longG) * 0.28;
                const brakePull = Math.min(0, veh.longG) * 0.24;
                const targetDistOff = spdCurve * 0.52 + accelPush + brakePull;

                const turnSignal = Math.max(-1.4, Math.min(1.4, veh.latG * 0.72 + (veh.steerInputSmooth || 0) * 0.35 * Math.min(1, speedRatio * 2.5)));
                const targetLatOff  = -turnSignal * 0.42;
                const targetApexPan =  turnSignal * 0.75;

                const targetHeightOff = spdCurve * 0.06 + Math.min(0, veh.longG) * 0.06 + Math.max(0, veh.longG) * 0.03;
                const targetRollRad   = Math.max(-0.024, Math.min(0.024, turnSignal * 0.017));
                const targetFov       = 0.84 + Math.pow(speedRatio, 1.35) * 0.09 + Math.max(0, veh.longG) * 0.015;

                const dOff = stepSpring(this._spDist,   targetDistOff,   6.0, 0.90, safeDt);
                const lOff = stepSpring(this._spLat,    targetLatOff,    5.2, 0.92, safeDt);
                const aPan = stepSpring(this._spApex,   targetApexPan,   5.0, 0.90, safeDt);
                const hOff = stepSpring(this._spHeight, targetHeightOff, 6.2, 0.92, safeDt);
                const rRad = stepSpring(this._spRoll,   targetRollRad,   5.0, 0.94, safeDt);
                const fov  = stepSpring(this._spFov,    targetFov,       6.0, 0.95, safeDt);

                const finalDist   = 7.55 + dOff;
                const finalHeight = 2.38 + hOff;

                cam.position.set(
                    p.x - this._chaseDirX * finalDist + cRx * (lOff + shX),
                    p.y + finalHeight + shY,
                    p.z - this._chaseDirZ * finalDist + cRz * (lOff + shX)
                );

                cam.upVector.set(cRx * Math.sin(rRad), Math.cos(rRad), cRz * Math.sin(rRad)).normalize();

                this._desiredLook.set(
                    p.x + this._chaseDirX * 6.5 + cRx * aPan,
                    p.y - 0.28 + Math.min(0, veh.longG) * 0.06,
                    p.z + this._chaseDirZ * 6.5 + cRz * aPan
                );
                cam.setTarget(this._desiredLook);
                cam.fov = fov;
                return;
            }

            // PERSECUCIÓN CLÁSICA
            cam.upVector.set(0, 1, 0);
            const dOff = stepSpring(this._spDist, speedRatio * 0.36 + Math.max(0, veh.longG) * 0.16 + Math.min(0, veh.longG) * 0.14, 7.0, 0.92, safeDt);
            const finalDist = 6.35 + dOff;
            const finalHeight = 1.72 + speedRatio * 0.05;

            cam.position.set(
                p.x - this._chaseDirX * finalDist + cRx * shX,
                p.y + finalHeight + shY,
                p.z - this._chaseDirZ * finalDist + cRz * shX
            );
            this._desiredLook.set(
                p.x + this._chaseDirX * 6.0,
                p.y - 0.14,
                p.z + this._chaseDirZ * 6.0
            );
            cam.setTarget(this._desiredLook);
            cam.fov += ((0.84 + speedRatio * 0.07) - cam.fov) * Math.min(1, safeDt * 7);
        }
    }

    GT.CameraManager = CameraManager;
})(window.GT = window.GT || {});
