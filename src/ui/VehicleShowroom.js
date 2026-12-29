// src/ui/VehicleShowroom.js — Garaje Motorsport Pro AAA Móvil (v3.2)
// - Estética simulador profesional (cristal obsidiana, bordes metálicos 1px, acento carmesí, ícono SVG y carrusel limpio)
// - Solo lo pedido: auto 3D giratorio, carrusel (Ferrari F40 y Aston Martin Vantage GTE), botón INICIAR y menú OPCIONES (Sonido, Efectos, Música, Vibración)
// - Modal OPCIONES 100% interactivo: cierra con ✕, con el botón CERRAR o tocando fuera de la tarjeta
// - Fix definitivo WebGPU: sin .freeze() prematuro, sin engine.resize() en el render loop, iluminación 3 puntos + IBL 128px y capturas de miniatura protegidas
(function (GT) {
    "use strict";

    const ALLOWED_VEHICLE_IDS = new Set(["ferrari_f40", "aston_vantage_gte", "gt_f1_apex", "onoki_gt_v12_r01"]);
    const STATIC_THUMBS = {
        ferrari_f40:       "./assets/thumbs/ferrari_f40.webp?v=20261229v3",
        aston_vantage_gte: "./assets/thumbs/aston_vantage_gte.webp?v=20261229v3",
        gt_f1_apex:        "./assets/thumbs/gt_f1_apex.webp?v=20261229v3",
        onoki_gt_v12_r01:  "./assets/thumbs/onoki_gt_v12_r01.webp?v=20261229v3"
    };

    class VehicleShowroom {
        constructor(options = {}) {
            this.name = "VehicleShowroom";
            this.sim = options.sim || null;
            this.state = options.state || (this.sim ? this.sim.state : null);
            this.bus = options.bus || (this.sim ? this.sim.bus : null);

            this.onStartTrackSelect = typeof options.onStartTrackSelect === "function" ? options.onStartTrackSelect : null;
            this.onEnterTrack = typeof options.onEnterTrack === "function" ? options.onEnterTrack : null;
            this.onShowLoading = typeof options.onShowLoading === "function" ? options.onShowLoading : null;
            this.onHideLoading = typeof options.onHideLoading === "function" ? options.onHideLoading : null;
            this.onUiClick = typeof options.onUiClick === "function" ? options.onUiClick : null;

            this.isOpenFlag = false;
            this._busy = false;
            this._catalog = [];
            this._activeId = "ferrari_f40";
            this._thumbCache = new Map();
            this._failedStaticThumbs = new Set();
            this._thumbNeedsFlipY = null;

            this._rootEl = null;
            this._optModalEl = null;
            this._studioScene = null;
            this._studioCam = null;
            this._thumbCam = null;
            this._studioProbe = null;
            this._turntable = null;
            this._carRoot = null;
            this._loadSeq = 0;
            this._thumbSeq = 0;
            this._isCapturingThumb = false;

            this._renderLoopFn = null;
            this._lastRenderTs = 0;
            this._isDragging = false;
            this._lastStudioW = 0;
            this._lastStudioH = 0;
            this._resizeBound = false;
        }

        init(ctx) {
            if (!this.sim && ctx && ctx.engine) {
                this.sim = { engine: ctx.engine, scene: ctx.scene, isWebGPU: !!ctx.isWebGPU };
            }
            if (!this.state && ctx) this.state = ctx.state;
            if (!this.bus && ctx) this.bus = ctx.bus;

            if (!this._resizeBound) {
                this._resizeBound = true;
                const onViewportChange = () => {
                    if (this.isOpenFlag) {
                        this._syncStudioSize(false);
                        setTimeout(() => { if (this.isOpenFlag) this._syncStudioSize(false); }, 160);
                    }
                };
                window.addEventListener("resize", onViewportChange, { passive: true });
                window.addEventListener("orientationchange", onViewportChange, { passive: true });
                document.addEventListener("fullscreenchange", onViewportChange);
                document.addEventListener("webkitfullscreenchange", onViewportChange);
            }
        }

        isOpen() {
            return this.isOpenFlag;
        }

        _getEngine() {
            return (this.sim && this.sim.engine) ? this.sim.engine : null;
        }

        _isWebGPUEngine() {
            if (this.sim && typeof this.sim.isWebGPU === "boolean") return this.sim.isWebGPU;
            const eng = this._getEngine();
            return !!(eng && (eng.isWebGPU || (eng.constructor && eng.constructor.name === "WebGPUEngine")));
        }

        _syncStudioSize(force = false) {
            const eng = this._getEngine();
            if (!eng) return;
            const canvas = (eng.getRenderingCanvas && eng.getRenderingCanvas()) || document.getElementById("renderCanvas");
            const cw = Math.max(1, (canvas && canvas.clientWidth) || window.innerWidth || 1);
            const ch = Math.max(1, (canvas && canvas.clientHeight) || window.innerHeight || 1);

            if (force || cw !== this._lastStudioW || ch !== this._lastStudioH) {
                this._lastStudioW = cw;
                this._lastStudioH = ch;
                const dpr = Math.min(window.devicePixelRatio || 1, 1.10);
                eng.setHardwareScalingLevel(1 / dpr);
                eng.resize();
            }
        }

        _buildCatalog() {
            let specs = [];
            if (GT.VehicleRegistry && typeof GT.VehicleRegistry.list === "function") {
                specs = GT.VehicleRegistry.list();
            } else if (GT.VehicleSpecs) {
                specs = Object.values(GT.VehicleSpecs);
            }

            const filtered = specs.filter((s) => s && ALLOWED_VEHICLE_IDS.has(s.id));
            const order = { ferrari_f40: 0, aston_vantage_gte: 1, gt_f1_apex: 2, onoki_gt_v12_r01: 3 };
            filtered.sort((a, b) => (order[a.id] ?? 9) - (order[b.id] ?? 9));

            this._catalog = filtered.map((spec) => {
                const isAston = spec.id === "aston_vantage_gte";
                const isF1 = spec.id === "gt_f1_apex";
                const isOnoki = spec.id === "onoki_gt_v12_r01";
                return {
                    id: spec.id,
                    spec,
                    maker: spec.maker || (isOnoki || isF1 ? "ONOKI" : (isAston ? "Aston Martin" : "Ferrari")),
                    model: spec.model || (isOnoki ? "GT V12 R01" : (isF1 ? "F1-26 V10" : (isAston ? "Vantage GTE" : "F40"))),
                    year: spec.year || ((isOnoki || isF1) ? 2026 : (isAston ? 2020 : 1987))
                };
            });

            if (!this._catalog.find((c) => c.id === this._activeId) && this._catalog.length > 0) {
                this._activeId = this._catalog[0].id;
            }
        }

        _injectProStyles() {
            const old = document.getElementById("gtGarageMinimalCss");
            if (old) old.remove();
            if (document.getElementById("gtGarageProCss")) return;

            const st = document.createElement("style");
            st.id = "gtGarageProCss";
            st.textContent = `
                .gt-garage-ui {
                    position: fixed;
                    inset: 0;
                    z-index: 65;
                    pointer-events: none;
                    display: flex;
                    flex-direction: column;
                    justify-content: space-between;
                    padding: max(12px, env(safe-area-inset-top)) max(18px, env(safe-area-inset-right)) max(14px, env(safe-area-inset-bottom)) max(18px, env(safe-area-inset-left));
                    background: linear-gradient(180deg, rgba(4,8,16,0.52) 0%, rgba(4,8,16,0) 24%, rgba(4,8,16,0) 70%, rgba(4,8,16,0.78) 100%);
                    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                }
                .gt-garage-ui.hidden { display: none !important; }

                .gt-g-top {
                    display: flex;
                    align-items: flex-start;
                    justify-content: space-between;
                    gap: 12px;
                    pointer-events: none;
                }
                .gt-g-brand {
                    display: flex;
                    flex-direction: column;
                    gap: 2px;
                    padding-left: 10px;
                    border-left: 3px solid #e11d48;
                    max-width: min(302px, 36vw);
                }
                .gt-g-kicker {
                    font-size: 9px;
                    font-weight: 800;
                    letter-spacing: 2.2px;
                    color: #94a3b8;
                    text-transform: uppercase;
                }
                .gt-g-car-title {
                    font-size: clamp(14.5px, 2.0vw, 21px);
                    font-weight: 900;
                    font-style: italic;
                    color: #ffffff;
                    letter-spacing: 0.6px;
                    line-height: 1.1;
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    text-shadow: 0 4px 16px rgba(0, 0, 0, 0.78);
                }
                .gt-g-top-actions {
                    display: inline-flex;
                    align-items: center;
                    gap: 8px;
                    pointer-events: auto;
                    flex-shrink: 0;
                }
                .gt-g-opt-btn {
                    pointer-events: auto;
                    height: 34px;
                    padding: 0 12px;
                    border-radius: 7px;
                    border: 1px solid rgba(255, 255, 255, 0.20);
                    background: linear-gradient(180deg, rgba(16, 22, 34, 0.88), rgba(8, 12, 20, 0.92));
                    color: #f1f5f9;
                    font-size: 10.5px;
                    font-weight: 800;
                    letter-spacing: 1px;
                    text-transform: uppercase;
                    display: inline-flex;
                    align-items: center;
                    gap: 7px;
                    cursor: pointer;
                    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
                    touch-action: manipulation;
                }
                .gt-g-opt-btn svg {
                    width: 14px;
                    height: 14px;
                    opacity: 0.9;
                }
                .gt-g-opt-btn:active {
                    transform: scale(0.96);
                    border-color: rgba(255, 255, 255, 0.45);
                }
                .gt-g-fs-btn {
                    pointer-events: auto;
                    width: 34px;
                    height: 34px;
                    padding: 0;
                    border-radius: 7px;
                    border: 1px solid rgba(255, 255, 255, 0.22);
                    background: linear-gradient(180deg, rgba(16, 22, 34, 0.88), rgba(8, 12, 20, 0.92));
                    color: #f1f5f9;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    cursor: pointer;
                    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
                    touch-action: manipulation;
                    transition: transform 0.12s ease, border-color 0.14s ease, color 0.14s ease, background 0.14s ease;
                }
                .gt-g-fs-btn svg {
                    width: 16px;
                    height: 16px;
                }
                .gt-g-fs-btn:active {
                    transform: scale(0.94);
                    border-color: rgba(255, 255, 255, 0.48);
                }
                .gt-g-fs-btn.is-fs {
                    border-color: rgba(56, 189, 248, 0.65);
                    color: #38bdf8;
                    background: linear-gradient(180deg, rgba(14, 34, 58, 0.92), rgba(8, 16, 30, 0.95));
                }

                .gt-g-bottom {
                    display: flex;
                    align-items: flex-end;
                    justify-content: space-between;
                    gap: 14px;
                    pointer-events: none;
                }
                .gt-g-carousel {
                    pointer-events: auto;
                    display: flex;
                    align-items: stretch;
                    gap: 10px;
                    overflow-x: auto;
                    scrollbar-width: none;
                    padding: 4px 2px;
                }
                .gt-g-carousel::-webkit-scrollbar { display: none; }

                .gt-g-card {
                    position: relative;
                    flex: 0 0 144px;
                    height: 82px;
                    border-radius: 9px;
                    padding: 7px 9px 6px;
                    background: linear-gradient(160deg, rgba(14, 21, 36, 0.82), rgba(7, 11, 20, 0.90));
                    border: 1px solid rgba(255, 255, 255, 0.14);
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: space-between;
                    cursor: pointer;
                    overflow: hidden;
                    touch-action: manipulation;
                    transition: transform 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
                }
                .gt-g-card::after {
                    content: "";
                    position: absolute;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    height: 2.5px;
                    background: transparent;
                    transition: background 0.14s ease;
                }
                .gt-g-card.active {
                    background: linear-gradient(160deg, rgba(24, 34, 56, 0.92), rgba(10, 15, 28, 0.96));
                    border-color: rgba(255, 255, 255, 0.48);
                    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.62);
                    transform: translateY(-2px);
                }
                .gt-g-card.active::after {
                    background: linear-gradient(90deg, #38bdf8, #e11d48);
                }
                .gt-g-thumb {
                    width: 118px;
                    height: 48px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                }
                .gt-g-thumb img {
                    width: 100%;
                    height: 100%;
                    object-fit: contain;
                    display: block;
                    filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.7));
                }
                .gt-g-name {
                    font-size: 9.5px;
                    font-weight: 700;
                    letter-spacing: 0.4px;
                    color: #94a3b8;
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    max-width: 100%;
                }
                .gt-g-card.active .gt-g-name {
                    color: #ffffff;
                    font-weight: 800;
                }

                .gt-g-start-btn {
                    pointer-events: auto;
                    flex-shrink: 0;
                    height: 44px;
                    padding: 0 32px;
                    border-radius: 8px;
                    border: 1px solid rgba(255, 255, 255, 0.34);
                    background: linear-gradient(135deg, #e11d48 0%, #be123c 100%);
                    color: #ffffff;
                    font-size: 12.5px;
                    font-weight: 900;
                    letter-spacing: 2px;
                    text-transform: uppercase;
                    cursor: pointer;
                    box-shadow: 0 8px 24px rgba(225, 29, 72, 0.46);
                    touch-action: manipulation;
                    transition: transform 0.12s ease, filter 0.12s ease;
                }
                .gt-g-start-btn:active { transform: scale(0.96); filter: brightness(1.1); }
                .gt-g-start-btn:disabled { opacity: 0.55; cursor: default; }
            `;
            document.head.appendChild(st);
        }

        _ensureDom() {
            if (this._rootEl) return;
            this._injectProStyles();

            const el = document.createElement("div");
            el.id = "gtGarageMinimalOverlay";
            el.className = "gt-garage-ui hidden";
            el.innerHTML = `
                <div class="gt-g-top">
                    <div class="gt-g-brand">
                        <span class="gt-g-kicker">Garaje</span>
                        <div id="gtGarageCarTitle" class="gt-g-car-title">Ferrari F40</div>
                    </div>
                    <div class="gt-g-top-actions">
                        <button type="button" id="gtGarageOptBtn" class="gt-g-opt-btn">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <circle cx="12" cy="12" r="3"/>
                                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                            </svg>
                            <span>Opciones</span>
                        </button>
                        <button type="button" id="gtGarageFsBtn" class="gt-g-fs-btn gt-fs-toggle" aria-label="Pantalla completa" title="Pantalla completa">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="15 3 21 3 21 9"/>
                                <polyline points="9 21 3 21 3 15"/>
                                <line x1="21" y1="3" x2="14" y2="10"/>
                                <line x1="3" y1="21" x2="10" y2="14"/>
                            </svg>
                        </button>
                    </div>
                </div>
                <div class="gt-g-bottom">
                    <div id="gtGarageCarousel" class="gt-g-carousel"></div>
                    <button type="button" id="gtGarageStartBtn" class="gt-g-start-btn">Iniciar</button>
                </div>
            `;
            document.body.appendChild(el);
            this._rootEl = el;

            // Modal de opciones del Garaje (Sonido, Efectos, Música, Vibración) — usa clases pro de css/hud.css v2.0
            const modal = document.createElement("div");
            modal.id = "gtGarageOptionsModal";
            modal.className = "gt-modal-backdrop hidden";
            modal.innerHTML = `
                <div class="gt-modal-card">
                    <div class="gt-modal-title">
                        <span>Opciones</span>
                        <button type="button" id="gtGOptCloseX" class="gt-close-x" aria-label="Cerrar">✕</button>
                    </div>
                    <div class="gt-opt-row"><span>Sonido</span><button type="button" id="gtGOptSound" class="gt-toggle-btn on">ON</button></div>
                    <div class="gt-opt-row"><span>Efectos</span><button type="button" id="gtGOptEffects" class="gt-toggle-btn on">ON</button></div>
                    <div class="gt-opt-row"><span>Música</span><button type="button" id="gtGOptMusic" class="gt-toggle-btn on">ON</button></div>
                    <div class="gt-opt-row"><span>Vibración</span><button type="button" id="gtGOptVib" class="gt-toggle-btn on">ON</button></div>
                    <div class="gt-modal-footer">
                        <button type="button" id="gtGOptCloseBtn" class="gt-btn-primary">Cerrar</button>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);
            this._optModalEl = modal;

            const closeOptModal = () => {
                if (this.onUiClick) this.onUiClick();
                this._optModalEl.classList.add("hidden");
            };

            el.querySelector("#gtGarageOptBtn").addEventListener("click", () => {
                if (this.onUiClick) this.onUiClick();
                this._syncOptionsModal();
                this._optModalEl.classList.remove("hidden");
            });

            const fsBtn = el.querySelector("#gtGarageFsBtn");
            if (fsBtn) {
                fsBtn.addEventListener("click", () => {
                    if (this.onUiClick) this.onUiClick();
                    if (typeof GT.toggleFullscreen === "function") {
                        GT.toggleFullscreen();
                    }
                });
                if (typeof GT.syncFullscreenButtons === "function") {
                    GT.syncFullscreenButtons();
                }
            }

            modal.querySelector("#gtGOptCloseX").addEventListener("click", closeOptModal);
            modal.querySelector("#gtGOptCloseBtn").addEventListener("click", closeOptModal);
            modal.addEventListener("click", (ev) => {
                if (ev.target === modal) closeOptModal();
            });

            const bindSettingToggle = (btnId, key) => {
                const btn = modal.querySelector(btnId);
                if (!btn) return;
                btn.addEventListener("click", () => {
                    if (!this.state) return;
                    const cur = (this.state.get("settings") || {})[key] !== false;
                    this.state.patchSettings({ [key]: !cur });
                    this._syncOptionsModal();
                    if (this.onUiClick) this.onUiClick();
                });
            };
            bindSettingToggle("#gtGOptSound", "sound");
            bindSettingToggle("#gtGOptEffects", "effects");
            bindSettingToggle("#gtGOptMusic", "music");
            bindSettingToggle("#gtGOptVib", "vibration");

            el.querySelector("#gtGarageStartBtn").addEventListener("click", () => {
                if (this._busy) return;
                if (this.onUiClick) this.onUiClick();
                this._handleStartClick();
            });
        }

        _syncOptionsModal() {
            if (!this._optModalEl || !this.state) return;
            const s = this.state.get("settings") || { sound: true, effects: true, music: true, vibration: true };
            const setBtn = (sel, val) => {
                const b = this._optModalEl.querySelector(sel);
                if (!b) return;
                const on = val !== false;
                b.textContent = on ? "ON" : "OFF";
                b.classList.toggle("on", on);
            };
            setBtn("#gtGOptSound", s.sound);
            setBtn("#gtGOptEffects", s.effects);
            setBtn("#gtGOptMusic", s.music);
            setBtn("#gtGOptVib", s.vibration);
        }

        _syncBackdropCover() {
            if (!this._bgLayer || !this._bgLayer.texture) return;
            const eng = this._getEngine();
            if (!eng) return;
            const w = eng.getRenderWidth(true) || window.innerWidth || 1280;
            const h = eng.getRenderHeight(true) || window.innerHeight || 720;
            if (!w || !h) return;
            const winAsp = w / h;
            const imgAsp = 16 / 9;
            const tex = this._bgLayer.texture;
            if (winAsp > imgAsp) {
                // Pantallas panorámicas móviles (ej. 20:9): recorta más el techo oscuro para lucir el piso epóxico y el ventanal
                const vScale = imgAsp / winAsp;
                tex.uScale = 1.0;
                tex.uOffset = 0.0;
                tex.vScale = vScale;
                tex.vOffset = (1.0 - vScale) * 0.22;
            } else {
                const uScale = winAsp / imgAsp;
                tex.uScale = uScale;
                tex.uOffset = (1.0 - uScale) * 0.5;
                tex.vScale = 1.0;
                tex.vOffset = 0.0;
            }
        }

        _ensureStudioScene() {
            if (this._studioScene) return;
            const engine = this._getEngine();
            if (!engine) return;

            const scene = new BABYLON.Scene(engine);
            scene.clearColor = new BABYLON.Color4(0.055, 0.082, 0.145, 1.0);
            scene.skipPointerMovePicking = true;

            // Capas de visibilidad: 0x10000000 solo estudio (fondo+sombras), 0x0FFFFFFF autos (visible en estudio y miniaturas)
            const STUDIO_ONLY_MASK = 0x10000000;
            const CAR_LAYER_MASK   = 0x0FFFFFFF;

            // 1. Fondo fotorealista de Garaje Motorsport estilo GT7 Scapes (WebP 1280x720, ~76 KB, 100% WebGPU-safe)
            const bgLayer = new BABYLON.Layer("srGarageBackdrop", "./assets/textures/garage_backdrop.webp", scene, true);
            bgLayer.isBackground = true;
            bgLayer.layerMask = STUDIO_ONLY_MASK;
            if (bgLayer.texture) {
                bgLayer.texture.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
                bgLayer.texture.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
            }
            this._bgLayer = bgLayer;
            this._syncBackdropCover();

            // 2. Plataforma giratoria (pose 3/4 frontal heroica estilo GT7; gira auto + sombra 1:1 sobre el piso epóxico)
            this._heroRotY = Math.PI * 0.78;
            this._turntable = new BABYLON.TransformNode("srTurntable", scene);
            this._turntable.rotation.y = this._heroRotY;
            this._spinVel = 0;

            // Sombra automotriz realista (rectángulo redondeado del piso del chasis + penumbra AO suave bajo los 4 neumáticos)
            const shTex = new BABYLON.DynamicTexture("srShadowTex", { width: 256, height: 512 }, scene, true);
            const sc2 = shTex.getContext();
            sc2.clearRect(0, 0, 256, 512);
            const drawRoundedRect = (ctx, x, y, rw, rh, rad) => {
                ctx.beginPath();
                ctx.moveTo(x + rad, y);
                ctx.lineTo(x + rw - rad, y);
                ctx.quadraticCurveTo(x + rw, y, x + rw, y + rad);
                ctx.lineTo(x + rw, y + rh - rad);
                ctx.quadraticCurveTo(x + rw, y + rh, x + rw - rad, y + rh);
                ctx.lineTo(x + rad, y + rh);
                ctx.quadraticCurveTo(x, y + rh, x, y + rh - rad);
                ctx.lineTo(x, y + rad);
                ctx.quadraticCurveTo(x, y, x + rad, y);
                ctx.closePath();
            };
            // Halo AO amplio y suave alrededor de la carrocería
            sc2.save();
            sc2.filter = "blur(26px)";
            sc2.fillStyle = "rgba(0, 0, 0, 0.56)";
            drawRoundedRect(sc2, 36, 46, 184, 420, 44);
            sc2.fill();
            // Núcleo oscuro profundo directamente debajo del chasis y estribos
            sc2.filter = "blur(10px)";
            sc2.fillStyle = "rgba(0, 0, 0, 0.90)";
            drawRoundedRect(sc2, 54, 72, 148, 368, 30);
            sc2.fill();
            // Parches oscuros de apoyo exacto de las 4 cubiertas
            sc2.filter = "blur(6px)";
            sc2.fillStyle = "rgba(0, 0, 0, 0.95)";
            sc2.fillRect(46, 108, 34, 78);
            sc2.fillRect(176, 108, 34, 78);
            sc2.fillRect(46, 326, 34, 82);
            sc2.fillRect(176, 326, 34, 82);
            sc2.restore();
            shTex.hasAlpha = true;
            shTex.update(true);

            const shMat = new BABYLON.PBRMaterial("srCarShadowMat", scene);
            shMat.unlit = true;
            shMat.albedoTexture = shTex;
            shMat.albedoColor = BABYLON.Color3.White();
            shMat.useAlphaFromAlbedoTexture = true;
            shMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            shMat.disableDepthWrite = true;

            const carShadowBroad = BABYLON.MeshBuilder.CreateGround("srCarShadowBroad", { width: 1.0, height: 1.0, subdivisions: 1 }, scene);
            carShadowBroad.parent = this._turntable;
            carShadowBroad.position.y = 0.002;
            carShadowBroad.scaling.set(3.05, 1.0, 5.65);
            carShadowBroad.material = shMat;
            carShadowBroad.isPickable = false;
            carShadowBroad.layerMask = STUDIO_ONLY_MASK;
            this._carShadowBroad = carShadowBroad;

            const carShadowTight = BABYLON.MeshBuilder.CreateGround("srCarShadowTight", { width: 1.0, height: 1.0, subdivisions: 1 }, scene);
            carShadowTight.parent = this._turntable;
            carShadowTight.position.y = 0.004;
            carShadowTight.scaling.set(2.25, 1.0, 4.65);
            carShadowTight.material = shMat;
            carShadowTight.isPickable = false;
            carShadowTight.layerMask = STUDIO_ONLY_MASK;
            this._carShadowTight = carShadowTight;

            // Iluminación de estudio emparejada con el garaje (LEDs cenitales + contraluz azul crepuscular del ventanal)
            const hemi = new BABYLON.HemisphericLight("srHemi", new BABYLON.Vector3(0, 1, 0), scene);
            hemi.diffuse = new BABYLON.Color3(0.95, 0.97, 1.0);
            hemi.groundColor = new BABYLON.Color3(0.16, 0.19, 0.25);
            hemi.intensity = 1.18;

            const key = new BABYLON.DirectionalLight("srKey", new BABYLON.Vector3(-0.34, -0.82, 0.44).normalize(), scene);
            key.diffuse = new BABYLON.Color3(1.0, 0.98, 0.95);
            key.specular = new BABYLON.Color3(1.0, 0.99, 0.96);
            key.intensity = 2.25;

            const rim = new BABYLON.DirectionalLight("srRim", new BABYLON.Vector3(0.16, -0.34, -0.92).normalize(), scene);
            rim.diffuse = new BABYLON.Color3(0.58, 0.80, 1.0);
            rim.specular = new BABYLON.Color3(0.76, 0.90, 1.0);
            rim.intensity = 1.32;

            // IBL de estudio horneado en CPU (RawCubeTexture RGBA8 + SphericalPolynomial, 100% WebGPU-safe)
            try {
                const envTex = this._createStudioEnvTexture(scene, 64);
                if (envTex) {
                    this._studioEnvTex = envTex;
                    scene.environmentTexture = envTex;
                    scene.environmentIntensity = 0.78;
                }
            } catch (e) {}

            scene.imageProcessingConfiguration.toneMappingEnabled = true;
            scene.imageProcessingConfiguration.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
            scene.imageProcessingConfiguration.exposure = 1.16;
            scene.imageProcessingConfiguration.contrast = 1.08;

            // Cámara estilo GT7 Scapes: lente 50mm (fov 0.50) + horizonte 3D empatado 1:1 con el horizonte del garaje (~46% pantalla)
            // Apoya las 4 ruedas firmes sobre el piso epóxico (y=68%..79%) entre las columnas sin sensación de flotación
            const cam = new BABYLON.ArcRotateCamera(
                "srStudioCam",
                -Math.PI * 0.5,
                Math.PI * 0.491,
                7.75,
                new BABYLON.Vector3(0.0, 0.88, 0.0),
                scene
            );
            cam.fov = 0.50;
            cam.minZ = 0.15;
            cam.maxZ = 75;
            cam.lowerBetaLimit = Math.PI * 0.468;
            cam.upperBetaLimit = Math.PI * 0.498;
            cam.lowerRadiusLimit = 6.35;
            cam.upperRadiusLimit = 9.25;
            cam.inertia = 0.78;
            cam.layerMask = STUDIO_ONLY_MASK | CAR_LAYER_MASK;
            scene.activeCamera = cam;

            // Cámara dedicada para miniaturas transparentes 3/4 frontal (solo ve CAR_LAYER_MASK: nunca capta fondo ni sombras)
            const tCam = new BABYLON.ArcRotateCamera(
                "srThumbCam",
                Math.PI * 0.28,
                Math.PI * 0.425,
                5.35,
                new BABYLON.Vector3(0.0, 0.56, 0.0),
                scene
            );
            tCam.minZ = 0.15;
            tCam.maxZ = 60;
            tCam.fov = 0.56;
            tCam.layerMask = CAR_LAYER_MASK;

            this._studioScene = scene;
            this._studioCam = cam;
            this._thumbCam = tCam;

            // Control táctil/mouse estilo GT7: deslizar gira el auto 360° con inercia sobre el piso real del garaje + zoom suave
            this._lastPtrX = 0;
            this._lastPtrY = 0;
            scene.onPointerObservable.add((pi) => {
                const ev = pi.event;
                if (pi.type === BABYLON.PointerEventTypes.POINTERDOWN) {
                    this._isDragging = true;
                    this._spinVel = 0;
                    this._lastPtrX = ev ? ev.clientX : 0;
                    this._lastPtrY = ev ? ev.clientY : 0;
                } else if (pi.type === BABYLON.PointerEventTypes.POINTERUP) {
                    this._isDragging = false;
                } else if (pi.type === BABYLON.PointerEventTypes.POINTERMOVE && this._isDragging && ev) {
                    const dx = ev.clientX - this._lastPtrX;
                    const dy = ev.clientY - this._lastPtrY;
                    this._lastPtrX = ev.clientX;
                    this._lastPtrY = ev.clientY;
                    if (this._turntable) {
                        const dRot = -dx * 0.0095;
                        this._turntable.rotation.y += dRot;
                        this._spinVel = dRot * 28.0;
                    }
                    if (this._studioCam) {
                        this._studioCam.beta = Math.max(
                            this._studioCam.lowerBetaLimit,
                            Math.min(this._studioCam.upperBetaLimit, this._studioCam.beta - dy * 0.0008)
                        );
                    }
                } else if (pi.type === BABYLON.PointerEventTypes.POINTERWHEEL && ev && this._studioCam) {
                    const delta = Math.sign(ev.deltaY || 0) * 0.35;
                    this._studioCam.radius = Math.max(
                        this._studioCam.lowerRadiusLimit,
                        Math.min(this._studioCam.upperRadiusLimit, this._studioCam.radius + delta)
                    );
                }
            });
        }

        _createStudioEnvTexture(scene, size = 64) {
            if (!BABYLON.RawCubeTexture || !scene) return null;
            const sz = Math.max(32, Math.min(128, size | 0));
            const toSrgbByte = (lin) => {
                const v = Math.max(0, Math.min(1, lin));
                return Math.round(Math.pow(v, 1 / 2.2) * 255);
            };
            const smooth = (e0, e1, x) => {
                const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
                return t * t * (3 - 2 * t);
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

                        // Base estudio GT7: cúpula azul pizarra oscura arriba, rebote sobrio abajo
                        let r, g, b;
                        if (ny >= 0) {
                            const k = smooth(0.0, 0.75, ny);
                            r = 0.065 + 0.055 * k;
                            g = 0.088 + 0.072 * k;
                            b = 0.135 + 0.095 * k;
                        } else {
                            const k = smooth(0.0, -0.55, ny);
                            r = 0.045 * (1 - 0.40 * k);
                            g = 0.058 * (1 - 0.40 * k);
                            b = 0.082 * (1 - 0.35 * k);
                        }

                        // Softbox cenital alargado (franja blanca automotriz sobre techo y capó)
                        if (ny > 0.35) {
                            const sbX = smooth(0.50, 0.20, Math.abs(nx));
                            const sbZ = smooth(0.74, 0.38, Math.abs(nz));
                            const sbY = smooth(0.48, 0.82, ny);
                            const sb = sbX * sbZ * sbY;
                            r += sb * 0.90;
                            g += sb * 0.92;
                            b += sb * 0.96;
                        }

                        // Paneles laterales sutiles para perfilar guardabarros y líneas de carrocería
                        const sideBand = smooth(0.03, 0.22, ny) * smooth(0.46, 0.24, ny);
                        const sideFill = sideBand * (0.14 + 0.14 * Math.abs(nx));
                        r += sideFill * 0.76;
                        g += sideFill * 0.86;
                        b += sideFill * 1.00;

                        const lr = Math.min(1.0, r);
                        const lg = Math.min(1.0, g);
                        const lb = Math.min(1.0, b);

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
            tex.name = "srStudioEnvCube";
            tex.gammaSpace = true;
            if (sh && shWeightSum > 0) {
                sh.scaleInPlace((Math.PI * 4) / shWeightSum);
                sh.convertIncidentRadianceToIrradiance();
                tex.sphericalPolynomial = BABYLON.SphericalPolynomial.FromHarmonics(sh);
            }
            return tex;
        }

        async _waitForGpuFrames(scene, count = 2) {
            if (!scene) return;
            await new Promise((resolve) => {
                let done = false;
                const finish = () => { if (!done) { done = true; resolve(); } };
                try {
                    scene.executeWhenReady(finish);
                } catch (e) {
                    finish();
                }
                setTimeout(finish, 3000);
            });
            for (let i = 0; i < count; i++) {
                await new Promise((r) => requestAnimationFrame(r));
            }
        }

        _screenshotWithTimeout(engine, cam, size, timeoutMs = 1500) {
            return new Promise((resolve) => {
                let settled = false;
                const done = (val) => {
                    if (!settled) {
                        settled = true;
                        resolve(val);
                    }
                };
                const timer = setTimeout(() => done(null), timeoutMs);
                try {
                    BABYLON.Tools.CreateScreenshotUsingRenderTarget(
                        engine,
                        cam,
                        size,
                        (data) => {
                            clearTimeout(timer);
                            done(data);
                        },
                        "image/png",
                        1,
                        false
                    );
                } catch (e) {
                    clearTimeout(timer);
                    done(null);
                }
            });
        }

        async open(opts = {}) {
            GT._activeShowroom = this;
            this._buildCatalog();
            this._ensureDom();
            this._ensureStudioScene();

            if (opts.vehicleId && ALLOWED_VEHICLE_IDS.has(opts.vehicleId)) {
                this._activeId = opts.vehicleId;
            } else if (this.state) {
                const stId = this.state.get("selectedVehicleId");
                this._activeId = (stId && ALLOWED_VEHICLE_IDS.has(stId)) ? stId : "ferrari_f40";
            }

            if (this.onShowLoading) this.onShowLoading(20, "Preparando Garaje...");

            const eng = this._getEngine();
            if (this.sim) this.sim.running = false;
            if (eng && typeof eng.stopRenderLoop === "function") {
                try { eng.stopRenderLoop(); } catch (e) {}
            }

            const hudEl = document.getElementById("driveHud");
            if (hudEl) hudEl.classList.add("hidden");

            this.isOpenFlag = true;
            this._busy = true;
            this._lastStudioW = 0;
            this._lastStudioH = 0;
            this._syncStudioSize(true);
            this._syncBackdropCover();

            this._startStudioLoop();
            await this._waitForGpuFrames(this._studioScene, 2);
            await this._loadStudioVehicle(this._activeId, true);

            this._renderCarousel();
            this._updateHeader();
            this._syncOptionsModal();
            this._rootEl.classList.remove("hidden");
            if (this._optModalEl) this._optModalEl.classList.add("hidden");

            if (this.onShowLoading) this.onShowLoading(95, "Renderizando vehículo...");
            await this._waitForGpuFrames(this._studioScene, 2);
            if (!STATIC_THUMBS[this._activeId]) {
                await this._calibrateThumbOrientation();
            }
            this._busy = false;
            if (this.onHideLoading) this.onHideLoading();

            if (!STATIC_THUMBS[this._activeId]) {
                this._captureThumbnailSafe(this._activeId);
            }
        }

        close() {
            this.isOpenFlag = false;
            this._thumbSeq++;
            this._isCapturingThumb = false;
            this._isDragging = false;
            this._spinVel = 0;
            this._stopStudioLoop();

            if (this._rootEl) this._rootEl.classList.add("hidden");
            if (this._optModalEl) this._optModalEl.classList.add("hidden");
        }

        _startStudioLoop() {
            const eng = this._getEngine();
            if (!eng || !this._studioScene) return;
            this._stopStudioLoop();
            this._lastRenderTs = performance.now();

            this._renderLoopFn = () => {
                if (!this.isOpenFlag || !this._studioScene || this._isCapturingThumb) return;
                const now = performance.now();
                const dt = Math.min(0.05, Math.max(0.001, (now - this._lastRenderTs) / 1000));
                this._lastRenderTs = now;

                this._syncBackdropCover();
                if (this._turntable && !this._isDragging) {
                    if (Math.abs(this._spinVel || 0) > 0.02) {
                        this._turntable.rotation.y += this._spinVel * dt;
                        this._spinVel *= Math.exp(-dt * 4.5);
                    } else {
                        this._spinVel = 0;
                        this._turntable.rotation.y += dt * 0.16;
                    }
                }
                this._studioScene.render();
            };
            eng.runRenderLoop(this._renderLoopFn);
        }

        _stopStudioLoop() {
            const eng = this._getEngine();
            if (eng && this._renderLoopFn) {
                try { eng.stopRenderLoop(this._renderLoopFn); } catch (e) {}
            }
            this._renderLoopFn = null;
        }

        async _calibrateThumbOrientation() {
            if (this._thumbNeedsFlipY !== null || !this._studioScene || !this._thumbCam) return;
            const engine = this._getEngine();
            if (!engine) {
                this._thumbNeedsFlipY = this._isWebGPUEngine();
                return;
            }

            let probe = null;
            let pm = null;
            const prevClear = this._studioScene.clearColor.clone();
            const prevVis = this._studioScene.meshes.map((m) => [m, m.isVisible]);
            const prevBgMask = this._bgLayer ? this._bgLayer.layerMask : 0x10000000;
            this._isCapturingThumb = true;
            try {
                if (this._bgLayer) this._bgLayer.layerMask = 0;
                probe = BABYLON.MeshBuilder.CreateSphere("srOrientProbe", { diameter: 0.48, segments: 8 }, this._studioScene);
                probe.position.set(0, 1.32, 0);
                probe.layerMask = 0x0FFFFFFF;
                pm = new BABYLON.PBRMaterial("srOrientProbeMat", this._studioScene);
                pm.unlit = true;
                pm.albedoColor = BABYLON.Color3.White();
                probe.material = pm;

                this._studioScene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
                for (const [m] of prevVis) m.isVisible = false;
                probe.isVisible = true;
                this._thumbCam.layerMask = 0x0FFFFFFF;
                this._thumbCam.alpha = Math.PI * 0.28;
                this._thumbCam.beta = Math.PI * 0.425;
                this._thumbCam.radius = 5.35;
                this._thumbCam.target.set(0.0, 0.56, 0.0);
                this._thumbCam.getViewMatrix(true);

                const rawUrl = await this._screenshotWithTimeout(engine, this._thumbCam, { width: 32, height: 32 }, 1800);
                if (!rawUrl) {
                    this._thumbNeedsFlipY = this._isWebGPUEngine();
                    return;
                }

                this._thumbNeedsFlipY = await new Promise((resolve) => {
                    const img = new Image();
                    img.onload = () => {
                        const c = document.createElement("canvas");
                        c.width = 32; c.height = 32;
                        const ctx = c.getContext("2d");
                        ctx.drawImage(img, 0, 0, 32, 32);
                        const d = ctx.getImageData(0, 0, 32, 32).data;
                        let sumY = 0, cnt = 0;
                        for (let y = 0; y < 32; y++) {
                            for (let x = 0; x < 32; x++) {
                                const o = (y * 32 + x) * 4;
                                if (d[o + 3] > 60 && (d[o] + d[o + 1] + d[o + 2]) > 300) {
                                    sumY += y;
                                    cnt++;
                                }
                            }
                        }
                        if (cnt < 4) resolve(this._isWebGPUEngine());
                        else resolve((sumY / cnt) > 16.0);
                    };
                    img.onerror = () => resolve(this._isWebGPUEngine());
                    img.src = rawUrl;
                });
            } catch (e) {
                this._thumbNeedsFlipY = this._isWebGPUEngine();
            } finally {
                if (this._bgLayer) this._bgLayer.layerMask = prevBgMask;
                for (const [m, v] of prevVis) {
                    if (m && !m.isDisposed()) m.isVisible = v;
                }
                if (this._studioScene) this._studioScene.clearColor.copyFrom(prevClear);
                if (probe) try { probe.dispose(); } catch (e) {}
                if (pm) try { pm.dispose(); } catch (e) {}
                this._isCapturingThumb = false;
            }
        }

        _disposeCurrentCar() {
            if (this._carRoot) {
                try { this._carRoot.dispose(false, true); } catch (e) {}
                this._carRoot = null;
            }
        }

        _applyVehicleStance(vehicleId, meshes) {
            if (vehicleId !== "ferrari_f40") return;
            for (const m of meshes) {
                const n = (m.name || "").toLowerCase();
                if (n === "body_suspension") {
                    m.position.y += 0.042;
                } else if (n.startsWith("wheelhub_")) {
                    m.position.y -= 0.012;
                    if (n.endsWith("_fl") || n.endsWith("_fr")) {
                        m.position.x *= 0.972;
                    }
                } else if (n.startsWith("wheel_") || n.startsWith("brakerotor_")) {
                    m.scaling.scaleInPlace(0.91);
                }
            }
        }

        async _loadStudioVehicle(vehicleId, showLoader = false) {
            const item = this._catalog.find((c) => c.id === vehicleId);
            if (!item || !this._studioScene) return;

            const seq = ++this._loadSeq;
            this._busy = true;
            if (showLoader && this.onShowLoading) {
                this.onShowLoading(55, `Cargando ${item.maker} ${item.model}...`);
            }

            this._disposeCurrentCar();

            const asset = item.spec.modelAsset || {};
            const folder = asset.folder || "./assets/vehicles/";
            const file = asset.file;
            if (!file) {
                this._busy = false;
                return;
            }

            try {
                const runGlb = GT.enqueueGlbLoad || ((fn) => fn());
                const res = await runGlb(() => BABYLON.SceneLoader.ImportMeshAsync("", folder, file, this._studioScene));
                if (seq !== this._loadSeq || !this._studioScene) {
                    if (res && res.meshes) {
                        for (const m of res.meshes) { try { m.dispose(); } catch (e) {} }
                    }
                    return;
                }

                // Detener animaciones glTF para que las puertas y capó queden cerrados
                this._studioScene.stopAllAnimations();
                if (res.animationGroups) {
                    for (const ag of res.animationGroups) {
                        try { ag.goToFrame(ag.from); ag.stop(); ag.dispose(); } catch (e) {}
                    }
                }

                // Resetear plataforma a 0° ANTES de medir bounding box para centrar X/Z y sombra sin error de rotación
                if (this._turntable) {
                    this._turntable.rotation.y = 0;
                    this._turntable.computeWorldMatrix(true);
                }

                const carRoot = new BABYLON.TransformNode("srCarRoot_" + vehicleId, this._studioScene);
                carRoot.parent = this._turntable;

                for (const m of res.meshes) {
                    if (!m.parent) m.parent = carRoot;
                    m.isPickable = false;
                    m.isVisible = true;
                    m.layerMask = 0x0FFFFFFF;
                }

                this._applyVehicleStance(vehicleId, res.meshes);

                // Asentar cubiertas exactas en Y = 0, centrar X/Z en el eje de giro y escalar sombra 1:1 al largo/ancho real
                carRoot.computeWorldMatrix(true);
                let minY = Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
                for (const m of res.meshes) {
                    if (!m.getTotalVertices || m.getTotalVertices() === 0) continue;
                    m.computeWorldMatrix(true);
                    const bi = m.getBoundingInfo();
                    if (!bi) continue;
                    const mn = bi.boundingBox.minimumWorld;
                    const mx = bi.boundingBox.maximumWorld;
                    if (mn.y < minY) minY = mn.y;
                    if (mn.x < minX) minX = mn.x;
                    if (mx.x > maxX) maxX = mx.x;
                    if (mn.z < minZ) minZ = mn.z;
                    if (mx.z > maxZ) maxZ = mx.z;
                }
                if (Number.isFinite(minY)) {
                    carRoot.position.y -= minY;
                    carRoot.position.x -= (minX + maxX) * 0.5;
                    carRoot.position.z -= (minZ + maxZ) * 0.5;
                    const carW = Math.max(1.75, Math.min(2.55, maxX - minX));
                    const carL = Math.max(3.90, Math.min(5.75, maxZ - minZ));
                    if (this._carShadowBroad) this._carShadowBroad.scaling.set(carW * 1.48, 1.0, carL * 1.24);
                    if (this._carShadowTight) this._carShadowTight.scaling.set(carW * 1.08, 1.0, carL * 1.02);
                }

                this._carRoot = carRoot;
                if (this._turntable) {
                    this._turntable.rotation.y = (typeof this._heroRotY === "number") ? this._heroRotY : (Math.PI * 0.78);
                    this._turntable.computeWorldMatrix(true);
                }
                this._spinVel = 0;
                const isF1 = vehicleId === "gt_f1_apex";
                if (this._studioCam) {
                    this._studioCam.alpha = -Math.PI * 0.5;
                    this._studioCam.beta = isF1 ? (Math.PI * 0.486) : (Math.PI * 0.491);
                    this._studioCam.radius = isF1 ? 8.35 : 7.75;
                    this._studioCam.target.set(0.0, isF1 ? 0.84 : 0.88, 0.0);
                }

                if (showLoader && this.onShowLoading) {
                    this.onShowLoading(85, `Compilando materiales ${item.model}...`);
                }
                await this._waitForGpuFrames(this._studioScene, 3);
            } catch (err) {
                console.warn("[VehicleShowroom] Error cargando modelo:", file, err);
            } finally {
                if (seq === this._loadSeq) {
                    this._busy = false;
                }
            }
        }

        async _captureThumbnailSafe(vehicleId) {
            if (!this.isOpenFlag || !this._carRoot || !this._studioScene || !this._thumbCam) return;
            if (this._thumbCache.has(vehicleId)) {
                this._applyThumbToCard(vehicleId, this._thumbCache.get(vehicleId));
                return;
            }
            const engine = this._getEngine();
            if (!engine) return;

            const thumbSeq = ++this._thumbSeq;
            await this._calibrateThumbOrientation();
            if (!this.isOpenFlag || !this._carRoot || thumbSeq !== this._thumbSeq) return;

            const prevRotY = this._turntable ? this._turntable.rotation.y : 0;
            const prevClear = this._studioScene.clearColor.clone();
            const prevBgMask = this._bgLayer ? this._bgLayer.layerMask : 0x10000000;
            const prevBroadVis = this._carShadowBroad ? this._carShadowBroad.isVisible : true;
            const prevTightVis = this._carShadowTight ? this._carShadowTight.isVisible : true;

            this._isCapturingThumb = true;
            try {
                if (this._bgLayer) this._bgLayer.layerMask = 0;
                if (this._carShadowBroad) this._carShadowBroad.isVisible = false;
                if (this._carShadowTight) this._carShadowTight.isVisible = false;
                if (this._turntable) {
                    this._turntable.rotation.y = 0;
                    this._turntable.computeWorldMatrix(true);
                }
                if (this._carRoot) {
                    this._carRoot.computeWorldMatrix(true);
                    const kids = this._carRoot.getChildMeshes(false);
                    for (const km of kids) km.computeWorldMatrix(true);
                }
                const isF1 = vehicleId === "gt_f1_apex";
                this._thumbCam.alpha = Math.PI * 0.28;
                this._thumbCam.beta = isF1 ? (Math.PI * 0.41) : (Math.PI * 0.425);
                this._thumbCam.radius = isF1 ? 6.20 : 5.35;
                this._thumbCam.target.set(0.0, isF1 ? 0.46 : 0.56, 0.0);
                this._thumbCam.layerMask = 0x0FFFFFFF;
                this._thumbCam.getViewMatrix(true);
                this._studioScene.clearColor = new BABYLON.Color4(0, 0, 0, 0);

                const rawUrl = await this._screenshotWithTimeout(engine, this._thumbCam, { width: 220, height: 120 }, 2800);
                if (rawUrl && thumbSeq === this._thumbSeq) {
                    const cleanUrl = await this._processThumbDataUrl(rawUrl, !!this._thumbNeedsFlipY);
                    if (cleanUrl && thumbSeq === this._thumbSeq) {
                        this._thumbCache.set(vehicleId, cleanUrl);
                        this._applyThumbToCard(vehicleId, cleanUrl);
                    }
                }
            } catch (e) {
            } finally {
                if (this._bgLayer) this._bgLayer.layerMask = prevBgMask;
                if (this._carShadowBroad && !this._carShadowBroad.isDisposed()) this._carShadowBroad.isVisible = prevBroadVis;
                if (this._carShadowTight && !this._carShadowTight.isDisposed()) this._carShadowTight.isVisible = prevTightVis;
                if (this._studioScene) this._studioScene.clearColor.copyFrom(prevClear);
                if (this._turntable) {
                    this._turntable.rotation.y = prevRotY;
                    this._turntable.computeWorldMatrix(true);
                }
                this._isCapturingThumb = false;
            }
        }

        _processThumbDataUrl(rawUrl, shouldFlipY) {
            return new Promise((resolve) => {
                const img = new Image();
                img.onload = () => {
                    const w = img.width || 220;
                    const h = img.height || 120;
                    const src = document.createElement("canvas");
                    src.width = w; src.height = h;
                    const sctx = src.getContext("2d");
                    if (shouldFlipY) {
                        sctx.translate(0, h);
                        sctx.scale(1, -1);
                    }
                    sctx.drawImage(img, 0, 0, w, h);

                    const data = sctx.getImageData(0, 0, w, h).data;
                    let x0 = w, y0 = h, x1 = 0, y1 = 0;
                    let visiblePx = 0;
                    for (let y = 0; y < h; y++) {
                        for (let x = 0; x < w; x++) {
                            if (data[(y * w + x) * 4 + 3] > 24) {
                                visiblePx++;
                                if (x < x0) x0 = x;
                                if (x > x1) x1 = x;
                                if (y < y0) y0 = y;
                                if (y > y1) y1 = y;
                            }
                        }
                    }

                    if (visiblePx < 40) {
                        resolve(null);
                        return;
                    }

                    const out = document.createElement("canvas");
                    out.width = 200; out.height = 96;
                    const octx = out.getContext("2d");
                    if (x1 > x0 + 8 && y1 > y0 + 8) {
                        const bw = x1 - x0 + 1;
                        const bh = y1 - y0 + 1;
                        const scale = Math.min(186 / bw, 84 / bh);
                        const dw = bw * scale;
                        const dh = bh * scale;
                        octx.drawImage(src, x0, y0, bw, bh, (200 - dw) * 0.5, (96 - dh) * 0.52, dw, dh);
                    } else {
                        octx.drawImage(src, 0, 0, 200, 96);
                    }
                    resolve(out.toDataURL("image/png"));
                };
                img.onerror = () => resolve(null);
                img.src = rawUrl;
            });
        }

        _applyThumbToCard(vehicleId, dataUrl) {
            if (!this._rootEl || !dataUrl) return;
            const slot = this._rootEl.querySelector(`.gt-g-card[data-id="${vehicleId}"] .gt-g-thumb`);
            if (slot) {
                slot.innerHTML = `<img src="${dataUrl}" alt="${vehicleId}">`;
            }
        }

        _updateHeader() {
            const item = this._catalog.find((c) => c.id === this._activeId);
            const titleEl = this._rootEl ? this._rootEl.querySelector("#gtGarageCarTitle") : null;
            if (item && titleEl) {
                titleEl.textContent = `${item.maker} ${item.model} '${String(item.year).slice(-2)}`;
            }
        }

        _renderCarousel() {
            const wrap = this._rootEl ? this._rootEl.querySelector("#gtGarageCarousel") : null;
            if (!wrap) return;
            wrap.innerHTML = "";

            for (const item of this._catalog) {
                const card = document.createElement("div");
                card.className = "gt-g-card" + (item.id === this._activeId ? " active" : "");
                card.dataset.id = item.id;

                const hasStatic = !!(STATIC_THUMBS[item.id] && !this._failedStaticThumbs.has(item.id));
                const cached = this._thumbCache.get(item.id) || (hasStatic ? STATIC_THUMBS[item.id] : null);
                const thumbHtml = cached
                    ? `<img src="${cached}" alt="${item.maker} ${item.model}" loading="eager" decoding="async">`
                    : `<span style="font-size:10px;color:#38bdf8;font-weight:800;letter-spacing:1px;text-transform:uppercase;">${item.model}</span>`;

                card.innerHTML = `
                    <div class="gt-g-thumb">${thumbHtml}</div>
                    <div class="gt-g-name">${item.maker} ${item.model}</div>
                `;

                const imgEl = card.querySelector(".gt-g-thumb img");
                if (imgEl && !this._thumbCache.has(item.id)) {
                    imgEl.addEventListener("error", () => {
                        this._failedStaticThumbs.add(item.id);
                        const slot = card.querySelector(".gt-g-thumb");
                        if (slot) slot.innerHTML = `<span style="font-size:10px;color:#38bdf8;font-weight:800;letter-spacing:1px;text-transform:uppercase;">${item.model}</span>`;
                        if (item.id === this._activeId) this._captureThumbnailSafe(item.id);
                    }, { once: true });
                }

                card.addEventListener("click", async () => {
                    if (this._busy || item.id === this._activeId) return;
                    if (this.onUiClick) this.onUiClick();
                    this._activeId = item.id;
                    this._renderCarousel();
                    this._updateHeader();
                    await this._loadStudioVehicle(item.id, true);
                    if (this.onHideLoading) this.onHideLoading();
                    if (!this._thumbCache.has(item.id) && (!STATIC_THUMBS[item.id] || this._failedStaticThumbs.has(item.id))) {
                        this._captureThumbnailSafe(item.id);
                    }
                });

                wrap.appendChild(card);
            }
        }

        _handleStartClick() {
            if (this._busy) return;
            const item = this._catalog.find((c) => c.id === this._activeId);
            if (!item) return;

            const defaultPaint = (item.spec.modelAsset && item.spec.modelAsset.defaultPaintId)
                ? item.spec.modelAsset.defaultPaintId
                : ((item.id === "aston_vantage_gte" || item.id === "gt_f1_apex" || item.id === "onoki_gt_v12_r01") ? "factory_livery" : "rosso_corsa");

            if (this.state) {
                this.state.set("selectedVehicleId", item.id, true);
                this.state.set("selectedPaintId", defaultPaint, true);
            }

            this.close();

            if (this.onStartTrackSelect) {
                this.onStartTrackSelect({
                    vehicleId: item.id,
                    paintId: defaultPaint,
                    spec: item.spec
                });
            } else if (this.onEnterTrack) {
                this.onEnterTrack({
                    vehicleId: item.id,
                    paintId: defaultPaint,
                    spec: item.spec
                });
            }
        }
    }

    GT.VehicleShowroom = VehicleShowroom;
})(window.GT = window.GT || {});
