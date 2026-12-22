// src/input/TouchControls.js — Sistema Independiente de Controles Táctiles Multitouch Real (3+ dedos) + Curvas Pro (v2.0)
// - Multitáctil ilimitado por touch.identifier en window: permite Steer + Freno + Gas + R / Levas a la vez sin bloqueo de 2 dedos
// - Volante más sensible y aprovechando todo el recorrido alargado (zona muerta 2.2%, respuesta viva y precisa)
// - Curvas progresivas profesionales para acelerador (dosificación de derrape) y freno (trail-braking)
// - Soporte botón dedicado de Reversa (#btnReverse -> input:toggleReverse) y tecla X + reset() limpio en pausa
(function (GT) {
    "use strict";

    function clamp(v, min, max) {
        return v < min ? min : (v > max ? max : v);
    }

    class TouchControls {
        constructor() {
            this.name = "TouchControls";
            this.ctx = null;

            this.state = {
                steer: 0,       // -1 (Izquierda) .. +1 (Derecha)
                throttle: 0,    // 0 .. 1
                brake: 0,       // 0 .. 1
                handbrake: false
            };

            this._keySteer = 0;
            this._joyEl = null;
            this._knobEl = null;
            this._joyTouchId = null;
            this._joyMouseDown = false;
            this._joyCenterX = 140;
            this._joyMaxTravel = 96;
            this._pedals = { gas: null, brake: null };
        }

        init(ctx) {
            this.ctx = ctx;
            ctx.input = this.state;

            // Bloquea gestos de 3 dedos / zoom del navegador sobre toda la zona de controles
            const ctrlWrap = document.querySelector(".touch-controls");
            if (ctrlWrap) ctrlWrap.style.touchAction = "none";

            this._initJoystick();
            this._pedals.gas = this._initAnalogPedal("btnGas", "gasFillEl", "gasPctEl", "throttle", "gas");
            this._pedals.brake = this._initAnalogPedal("btnBrake", "brakeFillEl", "brakePctEl", "brake", "brake");

            this._bindTap("btnShiftUp", () => ctx.bus.emit("input:shiftUp"));
            this._bindTap("btnShiftDown", () => ctx.bus.emit("input:shiftDown"));
            this._bindTap("btnReverse", () => ctx.bus.emit("input:toggleReverse"));

            this._initGlobalMultiTouchRouter();

            const refreshBounds = () => {
                this._cacheJoyBounds();
                if (this._pedals.gas) this._pedals.gas.cacheBounds();
                if (this._pedals.brake) this._pedals.brake.cacheBounds();
            };
            window.addEventListener("resize", refreshBounds, { passive: true });
            window.addEventListener("orientationchange", () => setTimeout(refreshBounds, 180), { passive: true });
            document.addEventListener("fullscreenchange", () => setTimeout(refreshBounds, 120));
            window.addEventListener("blur", () => this.reset());
            document.addEventListener("visibilitychange", () => {
                if (document.hidden) this.reset();
            });

            this._initKeyboard();
        }

        reset() {
            this._joyTouchId = null;
            this._joyMouseDown = false;
            this._keySteer = 0;
            this.state.steer = 0;
            this.state.handbrake = false;

            if (this._joyEl) this._joyEl.classList.remove("activo");
            if (this._knobEl) {
                this._knobEl.style.transition = "transform 0.12s ease-out";
                this._knobEl.style.transform = "translate3d(0px, 0px, 0px) rotate(0deg)";
            }
            if (this._pedals.gas) this._pedals.gas.reset();
            if (this._pedals.brake) this._pedals.brake.reset();
        }

        _isTouchClaimed(id) {
            if (this._joyTouchId === id) return true;
            if (this._pedals.gas && this._pedals.gas.touchId === id) return true;
            if (this._pedals.brake && this._pedals.brake.touchId === id) return true;
            return false;
        }

        _cacheJoyBounds() {
            if (!this._joyEl || !this._knobEl) return;
            const r = this._joyEl.getBoundingClientRect();
            if (r.width > 20) {
                this._joyCenterX = r.left + r.width * 0.5;
                this._joyMaxTravel = Math.max(24, (r.width - this._knobEl.offsetWidth) * 0.5);
            }
        }

        _applyJoyClientX(clientX) {
            if (this._joyMaxTravel <= 24) this._cacheJoyBounds();
            const mt = this._joyMaxTravel;
            let dx = clamp(clientX - this._joyCenterX, -mt, mt);

            // Alcanza el 100% de giro cómodo al 90% del riel largo (más sensibilidad sin forzar el pulgar)
            const raw = clamp(dx / (mt * 0.90), -1.0, 1.0);
            const absR = Math.abs(raw);
            const dz = 0.022;
            let shaped = 0;
            if (absR > dz) {
                const m = (absR - dz) / (1.0 - dz);
                // Curva ágil y progresiva: muy precisa en el centro y rápida en cambios de dirección / trompos
                shaped = (m * 0.74 + m * m * 0.26) * (raw >= 0 ? 1 : -1);
            }

            this.state.steer = shaped;
            if (this._knobEl) {
                const visualRot = clamp(dx / mt, -1, 1) * 145;
                this._knobEl.style.transform = `translate3d(${dx.toFixed(1)}px, 0px, 0px) rotate(${visualRot.toFixed(1)}deg)`;
            }
        }

        _resetJoy() {
            this._joyTouchId = null;
            this._joyMouseDown = false;
            this.state.steer = 0;
            if (this._joyEl) this._joyEl.classList.remove("activo");
            if (this._knobEl) {
                this._knobEl.style.transition = "transform 0.10s ease-out";
                this._knobEl.style.transform = "translate3d(0px, 0px, 0px) rotate(0deg)";
            }
        }

        _initJoystick() {
            this._joyEl = document.getElementById("steerJoystick");
            this._knobEl = document.getElementById("steerKnob");
            if (!this._joyEl || !this._knobEl) return;

            this._joyEl.style.touchAction = "none";
            this._cacheJoyBounds();

            this._joyEl.addEventListener("touchstart", (e) => {
                e.preventDefault();
                if (this._joyTouchId !== null) return;
                for (let i = 0; i < e.changedTouches.length; i++) {
                    const t = e.changedTouches[i];
                    if (this._isTouchClaimed(t.identifier)) continue;
                    this._joyTouchId = t.identifier;
                    this._cacheJoyBounds();
                    this._joyEl.classList.add("activo");
                    this._knobEl.style.transition = "none";
                    this._applyJoyClientX(t.clientX);
                    break;
                }
            }, { passive: false });

            // Evita gestos nativos del navegador al arrastrar sobre el propio control
            this._joyEl.addEventListener("touchmove", (e) => {
                if (this._joyTouchId !== null) e.preventDefault();
            }, { passive: false });

            this._joyEl.addEventListener("mousedown", (e) => {
                e.preventDefault();
                this._joyMouseDown = true;
                this._cacheJoyBounds();
                this._joyEl.classList.add("activo");
                this._knobEl.style.transition = "none";
                this._applyJoyClientX(e.clientX);
            });
            window.addEventListener("mousemove", (e) => {
                if (this._joyMouseDown) this._applyJoyClientX(e.clientX);
            });
            window.addEventListener("mouseup", () => {
                if (this._joyMouseDown) this._resetJoy();
            });
        }

        _initAnalogPedal(elId, fillId, pctId, propName, curveMode) {
            const el = document.getElementById(elId);
            const fillEl = document.getElementById(fillId);
            const pctEl = document.getElementById(pctId);
            if (!el) return null;

            el.style.touchAction = "none";

            const ctrl = {
                touchId: null,
                mouseDown: false,
                bottom: 0,
                height: 135,
                lastPct: -1,
                cacheBounds() {
                    const r = el.getBoundingClientRect();
                    if (r.height > 20) {
                        this.bottom = r.bottom;
                        this.height = r.height;
                    }
                },
                applyVal: (val) => {
                    const v = clamp(val, 0, 1);
                    this.state[propName] = v;
                    if (fillEl) fillEl.style.transform = `scaleY(${v.toFixed(3)})`;
                    const pct = Math.round(v * 100);
                    if (pct !== ctrl.lastPct) {
                        ctrl.lastPct = pct;
                        if (pctEl) pctEl.textContent = pct + "%";
                    }
                    el.classList.toggle("activo", v > 0.01);
                },
                fromClientY(clientY) {
                    if (this.height <= 20) this.cacheBounds();
                    const raw = (this.bottom - clientY) / this.height;
                    const norm = clamp((raw - 0.02) / 0.80, 0.0, 1.0);
                    let v = 0;
                    if (curveMode === "brake") {
                        // Tacto progresivo de freno: fino abajo para trail-braking, firme arriba para frenada límite
                        v = norm * 0.52 + norm * norm * 0.48;
                    } else {
                        // Tacto progresivo de acelerador: fácil dosificar 20%–65% en curvas y trompos
                        v = Math.pow(norm, 1.28);
                    }
                    if (raw >= 0 && v < 0.04) v = 0.04;
                    this.applyVal(v);
                },
                reset() {
                    this.touchId = null;
                    this.mouseDown = false;
                    this.applyVal(0);
                },
                setExternal(v) {
                    if (this.touchId !== null || this.mouseDown) return;
                    this.applyVal(v);
                }
            };

            ctrl.cacheBounds();

            el.addEventListener("touchstart", (e) => {
                e.preventDefault();
                if (ctrl.touchId !== null) return;
                for (let i = 0; i < e.changedTouches.length; i++) {
                    const t = e.changedTouches[i];
                    if (this._isTouchClaimed(t.identifier)) continue;
                    ctrl.touchId = t.identifier;
                    ctrl.cacheBounds();
                    ctrl.fromClientY(t.clientY);
                    break;
                }
            }, { passive: false });

            el.addEventListener("touchmove", (e) => {
                if (ctrl.touchId !== null) e.preventDefault();
            }, { passive: false });

            el.addEventListener("mousedown", (e) => {
                e.preventDefault();
                ctrl.mouseDown = true;
                ctrl.cacheBounds();
                ctrl.fromClientY(e.clientY);
            });
            window.addEventListener("mousemove", (e) => { if (ctrl.mouseDown) ctrl.fromClientY(e.clientY); });
            window.addEventListener("mouseup", () => { if (ctrl.mouseDown) ctrl.reset(); });

            return ctrl;
        }

        // Router global por identifier: soporta 3, 4 o más dedos simultáneos sin soltar ni mezclar controles
        _initGlobalMultiTouchRouter() {
            const onMove = (e) => {
                const list = e.changedTouches;
                for (let i = 0; i < list.length; i++) {
                    const t = list[i];
                    const id = t.identifier;
                    if (id === this._joyTouchId) {
                        this._applyJoyClientX(t.clientX);
                    } else if (this._pedals.gas && id === this._pedals.gas.touchId) {
                        this._pedals.gas.fromClientY(t.clientY);
                    } else if (this._pedals.brake && id === this._pedals.brake.touchId) {
                        this._pedals.brake.fromClientY(t.clientY);
                    }
                }
            };

            const onEndOrCancel = (e) => {
                const list = e.changedTouches;
                for (let i = 0; i < list.length; i++) {
                    const id = list[i].identifier;
                    if (id === this._joyTouchId) {
                        this._resetJoy();
                    } else if (this._pedals.gas && id === this._pedals.gas.touchId) {
                        this._pedals.gas.reset();
                    } else if (this._pedals.brake && id === this._pedals.brake.touchId) {
                        this._pedals.brake.reset();
                    }
                }
            };

            window.addEventListener("touchmove", onMove, { passive: true });
            window.addEventListener("touchend", onEndOrCancel, { passive: true });
            window.addEventListener("touchcancel", onEndOrCancel, { passive: true });
        }

        _initKeyboard() {
            const syncSteerKey = () => {
                if (this._joyTouchId !== null) return;
                this.state.steer = this._keySteer;
                if (this._knobEl) {
                    const dx = this._keySteer * this._joyMaxTravel;
                    this._knobEl.style.transition = "transform 0.08s ease-out";
                    this._knobEl.style.transform = `translate3d(${dx.toFixed(1)}px, 0px, 0px) rotate(${(this._keySteer * 145).toFixed(1)}deg)`;
                }
            };

            window.addEventListener("keydown", (e) => {
                const k = (e.key || "").toLowerCase();
                if (k === "arrowleft" || k === "a")  { this._keySteer = -1; syncSteerKey(); }
                if (k === "arrowright" || k === "d") { this._keySteer =  1; syncSteerKey(); }
                if (k === "arrowup" || k === "w")    { if (this._pedals.gas) this._pedals.gas.setExternal(1); }
                if (k === "arrowdown" || k === "s")  { if (this._pedals.brake) this._pedals.brake.setExternal(1); }
                if (k === " ")                       { this.state.handbrake = true; }
                if (k === "e")                       { this.ctx.bus.emit("input:shiftUp"); }
                if (k === "q")                       { this.ctx.bus.emit("input:shiftDown"); }
                if (k === "x")                       { this.ctx.bus.emit("input:toggleReverse"); }
                if (k === "c")                       { this.ctx.bus.emit("camera:cycle"); }
                if (k === "r")                       { this.ctx.bus.emit("vehicle:reset"); }
            });

            window.addEventListener("keyup", (e) => {
                const k = (e.key || "").toLowerCase();
                if ((k === "arrowleft" || k === "a") && this._keySteer < 0)  { this._keySteer = 0; syncSteerKey(); }
                if ((k === "arrowright" || k === "d") && this._keySteer > 0) { this._keySteer = 0; syncSteerKey(); }
                if (k === "arrowup" || k === "w")    { if (this._pedals.gas) this._pedals.gas.setExternal(0); }
                if (k === "arrowdown" || k === "s")  { if (this._pedals.brake) this._pedals.brake.setExternal(0); }
                if (k === " ")                       { this.state.handbrake = false; }
            });
        }

        _bindTap(id, cb) {
            const el = document.getElementById(id);
            if (!el) return;
            el.style.touchAction = "none";
            let lastTouchTs = 0;

            const fire = () => {
                el.classList.add("activo");
                cb();
                setTimeout(() => el.classList.remove("activo"), 110);
            };

            el.addEventListener("touchstart", (e) => {
                e.preventDefault();
                e.stopPropagation();
                lastTouchTs = performance.now();
                fire();
            }, { passive: false });

            el.addEventListener("mousedown", (e) => {
                if (performance.now() - lastTouchTs < 400) return;
                e.preventDefault();
                fire();
            });
        }
    }

    GT.TouchControls = TouchControls;
})(window.GT = window.GT || {});
