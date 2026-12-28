// src/main.js — Orquestador Principal GTsimulation (v3.13 — Entorno GP Realista + Cero Marcas Reales + Pit Stop v5.5 / PitProps v2.2)
// - Sincronizado al 100% con TireModel.js v2.4, SurfacePhysics.js v2.2, VehiclePhysics.js v5.5,
//   TrackManager.js v4.3, TrackSceneryBuilder.js v1.0, PitLaneBuilder.js v1.2, PitPropsManager.js v2.2,
//   VehicleManager.js v2.2, AudioEngine.js v3.3 y data/tracks/monza_gp.js v2.0
// - v3.13:
//   * Auto-carga `./src/tracks/TrackSceneryBuilder.js` (sin tocar index.html) y construye el entorno GP completo en los 24 sectores
//   * Limpia automáticamente cualquier texto heredado de circuitos reales o siglas externas en carga y selector (`Autódromo Veloz GP • ONK`)
//   * Mantiene intactos la sincronía del modal de boxes (umbral 0.1 L, tiresDur 3.30 s, fuelDur >= 1.35 s), `XX VTS` y preview 3D de compuestos
(function (GT) {
    "use strict";

    const ALLOWED_VEHICLES = new Set(["ferrari_f40", "aston_vantage_gte", "gt_f1_apex", "onoki_gt_v12_r01"]);
    const WEAR_MULT_CYCLE = [1, 5, 10, 0];

    function clamp(v, min, max) {
        return v < min ? min : (v > max ? max : v);
    }

    function formatTime(t) {
        const s = Math.max(0, Number.isFinite(t) ? t : 0);
        const mins = Math.floor(s / 60);
        const secs = Math.floor(s % 60);
        const tenths = Math.floor((s * 10) % 10);
        return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
    }

    function fmtForceKn(newtons) {
        const kn = (Number.isFinite(newtons) ? newtons : 0) / 1000.0;
        return (kn >= 0 ? "+" : "") + kn.toFixed(1);
    }

    function cleanCamLabel(rawLabel) {
        if (!rawLabel) return "PRO";
        const cleaned = String(rawLabel)
            .replace(/^[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]+/, "")
            .replace(/^GT7\s+/i, "")
            .trim();
        return cleaned || "PRO";
    }

    function sanitizeBrandText(text) {
        if (!text) return "";
        return String(text)
            .replace(/Autodromo\s+Nazionale\s+Monza/gi, "Autódromo Veloz GP")
            .replace(/MONZA\s*GP/gi, "VELOZ GP")
            .replace(/MONZIA\s*GP/gi, "VELOZ GP")
            .replace(/\bMonza\b/gi, "VELOZ GP")
            .replace(/\bMonzia\b/gi, "VELOZ GP")
            .replace(/\bFIA\b/g, "ONK");
    }

    function sanitizeTrackSelectBranding(overlayEl, trackSpec) {
        if (!overlayEl) return;
        const name = (trackSpec && trackSpec.name) || "Autódromo Veloz GP";
        const shortName = (trackSpec && trackSpec.shortName) || "VELOZ GP";
        const country = (trackSpec && trackSpec.country) || "Circuito ONK";
        try {
            const walker = document.createTreeWalker(overlayEl, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
                const raw = node.nodeValue;
                if (!raw || !raw.trim()) continue;
                const next = raw
                    .replace(/Autodromo\s+Nazionale\s+Monza/gi, name)
                    .replace(/MONZA\s*GP/gi, shortName)
                    .replace(/MONZIA\s*GP/gi, shortName)
                    .replace(/\bMonza\b/gi, shortName)
                    .replace(/\bMonzia\b/gi, shortName)
                    .replace(/\bItalia\b/gi, country)
                    .replace(/\bFIA\b/g, "ONK");
                if (next !== raw) node.nodeValue = next;
            }
        } catch (e) {}
    }

    function ensureTrackSceneryScript() {
        if (GT.TrackSceneryBuilder) return Promise.resolve(true);
        return new Promise((resolve) => {
            const existing = document.querySelector('script[data-gt-scenery="1"], script[src*="TrackSceneryBuilder.js"]');
            if (existing) {
                if (GT.TrackSceneryBuilder) { resolve(true); return; }
                existing.addEventListener("load", () => resolve(!!GT.TrackSceneryBuilder), { once: true });
                existing.addEventListener("error", () => resolve(false), { once: true });
                setTimeout(() => resolve(!!GT.TrackSceneryBuilder), 3000);
                return;
            }
            const sc = document.createElement("script");
            sc.src = "./src/tracks/TrackSceneryBuilder.js";
            sc.async = false;
            sc.dataset.gtScenery = "1";
            sc.onload = () => resolve(!!GT.TrackSceneryBuilder);
            sc.onerror = () => resolve(false);
            document.head.appendChild(sc);
            setTimeout(() => resolve(!!GT.TrackSceneryBuilder), 4000);
        });
    }

    function lifeColorForPct(pct) {
        if (pct > 68) return "#22c55e";
        if (pct > 42) return "#facc15";
        if (pct > 24) return "#f97316";
        return "#ef4444";
    }

    const FS_ICON_ENTER = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`;
    const FS_ICON_EXIT  = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`;

    function isStandaloneApp() {
        try {
            if (window.navigator && window.navigator.standalone === true) return true;
            if (window.matchMedia && (
                window.matchMedia("(display-mode: fullscreen)").matches ||
                window.matchMedia("(display-mode: standalone)").matches
            )) return true;
        } catch (e) {}
        return false;
    }

    function isFullscreenActive() {
        return !!(
            document.fullscreenElement ||
            document.webkitFullscreenElement ||
            document.mozFullScreenElement ||
            document.msFullscreenElement ||
            isStandaloneApp()
        );
    }

    function syncFullscreenButtons() {
        const active = isFullscreenActive();
        const btns = document.querySelectorAll(".gt-fs-toggle");
        btns.forEach((b) => {
            b.classList.toggle("is-fs", active);
            b.innerHTML = active ? FS_ICON_EXIT : FS_ICON_ENTER;
            const lbl = active ? "Salir de pantalla completa" : "Pantalla completa";
            b.setAttribute("aria-label", lbl);
            b.setAttribute("title", lbl);
        });
    }

    function openIosFullscreenGuide() {
        const modal = document.getElementById("gtIosFsModal");
        if (modal) modal.classList.remove("hidden");
    }

    function requestFullscreenSync() {
        try {
            const el = document.documentElement;
            if (!document.fullscreenElement && !document.webkitFullscreenElement) {
                if (el.requestFullscreen) {
                    const p = el.requestFullscreen({ navigationUI: "hide" });
                    if (p && typeof p.catch === "function") p.catch(() => {});
                } else if (el.webkitRequestFullscreen) {
                    el.webkitRequestFullscreen();
                }
            }
        } catch (e) {}
        try {
            if (screen.orientation && screen.orientation.lock) {
                const p2 = screen.orientation.lock("landscape");
                if (p2 && typeof p2.catch === "function") p2.catch(() => {});
            }
        } catch (e) {}
    }

    async function toggleFullscreen() {
        const nativeFsEl = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;
        if (nativeFsEl) {
            try {
                if (document.exitFullscreen) await document.exitFullscreen();
                else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
            } catch (e) {}
            syncFullscreenButtons();
            return;
        }

        // Si ya está abierto como app de pantalla de inicio (iPhone / Android PWA)
        if (isStandaloneApp()) {
            syncFullscreenButtons();
            return;
        }

        const el = document.documentElement;
        const canNativeFs = !!(el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen);
        if (canNativeFs) {
            try {
                if (el.requestFullscreen) {
                    await el.requestFullscreen({ navigationUI: "hide" });
                } else if (el.webkitRequestFullscreen) {
                    el.webkitRequestFullscreen();
                } else if (el.mozRequestFullScreen) {
                    el.mozRequestFullScreen();
                } else if (el.msRequestFullscreen) {
                    el.msRequestFullscreen();
                }
                try {
                    if (screen.orientation && screen.orientation.lock) {
                        const p2 = screen.orientation.lock("landscape");
                        if (p2 && typeof p2.catch === "function") p2.catch(() => {});
                    }
                } catch (e) {}
                setTimeout(syncFullscreenButtons, 120);
                return;
            } catch (e) {
                // Si el navegador bloqueó el Fullscreen API (ej. iOS/WebView), caer a la guía iPhone
            }
        }

        // Fallback iPhone (iOS Safari/Chrome/WhatsApp): Apple bloquea requestFullscreen en iPhone
        try { window.scrollTo(0, 1); } catch (e) {}
        openIosFullscreenGuide();
    }

    GT.isFullscreenActive = isFullscreenActive;
    GT.syncFullscreenButtons = syncFullscreenButtons;
    GT.openIosFullscreenGuide = openIosFullscreenGuide;
    GT.toggleFullscreen = toggleFullscreen;

    function installVibrationGuard(state) {
        if (!navigator || typeof navigator.vibrate !== "function") return;
        if (navigator.__gtVibrateWrapped) return;
        const origVibrate = navigator.vibrate.bind(navigator);
        navigator.__gtVibrateWrapped = true;
        navigator.vibrate = function (pattern) {
            const st = state && typeof state.get === "function" ? state.get("settings") : null;
            if (st && st.vibration === false) return false;
            try { return origVibrate(pattern); } catch (e) { return false; }
        };
    }

    function stopVibrationNow() {
        try {
            if (navigator && typeof navigator.vibrate === "function") navigator.vibrate(0);
        } catch (e) {}
    }

    function injectMotorsportButtonTheme() {
        if (document.getElementById("gtMotorsportBtnTheme")) return;
        const style = document.createElement("style");
        style.id = "gtMotorsportBtnTheme";
        style.textContent = `
            #driveHud .hud-btn {
                background: linear-gradient(180deg, rgba(22, 30, 46, 0.84) 0%, rgba(10, 15, 26, 0.90) 100%) !important;
                border: 1px solid rgba(255, 255, 255, 0.22) !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 6px 18px rgba(0, 0, 0, 0.42) !important;
                backdrop-filter: blur(8px);
                -webkit-backdrop-filter: blur(8px);
                letter-spacing: 0.7px;
                transition: transform 0.08s ease, border-color 0.14s ease, box-shadow 0.14s ease;
            }
            #driveHud .hud-btn:active {
                transform: scale(0.95);
                border-color: rgba(255, 255, 255, 0.44) !important;
            }

            #driveHud .steer-joystick {
                width: clamp(256px, 34vw, 318px) !important;
                background: linear-gradient(180deg, rgba(16, 22, 36, 0.72) 0%, rgba(8, 12, 22, 0.86) 100%) !important;
                border: 1.5px solid rgba(255, 255, 255, 0.22) !important;
                box-shadow:
                    inset 0 2px 10px rgba(0, 0, 0, 0.58),
                    inset 0 1px 0 rgba(255, 255, 255, 0.12),
                    0 8px 24px rgba(0, 0, 0, 0.48) !important;
                backdrop-filter: blur(8px);
                -webkit-backdrop-filter: blur(8px);
                transition: border-color 0.10s ease, box-shadow 0.10s ease;
            }
            #driveHud .steer-joystick.activo {
                border-color: rgba(255, 255, 255, 0.42) !important;
                box-shadow:
                    inset 0 2px 12px rgba(0, 0, 0, 0.65),
                    0 0 18px rgba(56, 189, 248, 0.22),
                    0 8px 24px rgba(0, 0, 0, 0.52) !important;
            }
            #driveHud .steer-joystick.kerb-hit {
                border-color: rgba(251, 113, 133, 0.72) !important;
                box-shadow:
                    inset 0 2px 12px rgba(0, 0, 0, 0.65),
                    0 0 20px rgba(244, 63, 94, 0.36),
                    0 8px 24px rgba(0, 0, 0, 0.52) !important;
            }
            #driveHud .steer-center-mark {
                background: linear-gradient(180deg, rgba(255,255,255,0.05) 0%, rgba(255,255,255,0.48) 50%, rgba(255,255,255,0.05) 100%) !important;
                width: 2px !important;
            }
            #driveHud .steer-knob {
                background: radial-gradient(circle at 35% 28%, rgba(44, 54, 72, 0.96) 0%, rgba(15, 20, 32, 0.98) 72%, rgba(8, 11, 18, 1) 100%) !important;
                border: 2px solid rgba(255, 255, 255, 0.42) !important;
                box-shadow:
                    inset 0 1px 2px rgba(255, 255, 255, 0.30),
                    0 6px 16px rgba(0, 0, 0, 0.62) !important;
            }
            #driveHud .steer-joystick.activo .steer-knob {
                border-color: rgba(255, 255, 255, 0.78) !important;
                box-shadow:
                    inset 0 1px 3px rgba(255, 255, 255, 0.36),
                    0 0 14px rgba(225, 29, 72, 0.34),
                    0 6px 18px rgba(0, 0, 0, 0.66) !important;
            }
            #driveHud .steer-wheel-svg {
                will-change: transform;
            }

            #driveHud .btn-reverse {
                position: relative;
                width: 44px;
                height: 44px;
                padding-top: 5px;
                border-radius: 11px;
                border: 1.5px solid rgba(255, 255, 255, 0.24);
                background: linear-gradient(180deg, rgba(26, 34, 52, 0.86) 0%, rgba(11, 16, 28, 0.94) 100%);
                color: #e2e8f0;
                font-family: ui-monospace, SFMono-Regular, monospace;
                font-size: 16px;
                font-weight: 900;
                letter-spacing: 0.4px;
                box-shadow:
                    inset 0 1px 0 rgba(255, 255, 255, 0.18),
                    0 6px 16px rgba(0, 0, 0, 0.48);
                backdrop-filter: blur(8px);
                -webkit-backdrop-filter: blur(8px);
                align-self: flex-end;
                margin-bottom: 2px;
            }
            #driveHud .btn-reverse::before {
                content: "";
                position: absolute;
                top: 6px;
                left: 50%;
                transform: translateX(-50%);
                width: 14px;
                height: 3px;
                border-radius: 99px;
                background: rgba(148, 163, 184, 0.42);
                transition: background 0.14s ease, box-shadow 0.14s ease;
            }
            #driveHud .btn-reverse.active {
                background: linear-gradient(180deg, rgba(225, 29, 72, 0.94) 0%, rgba(159, 18, 57, 0.96) 100%);
                border-color: rgba(254, 205, 211, 0.85);
                color: #ffffff;
                box-shadow:
                    inset 0 1px 0 rgba(255, 255, 255, 0.36),
                    0 0 18px rgba(244, 63, 94, 0.72),
                    0 6px 16px rgba(0, 0, 0, 0.50);
            }
            #driveHud .btn-reverse.active::before {
                background: #ffffff;
                box-shadow: 0 0 8px #ffffff, 0 0 12px #fda4af;
            }
            @keyframes gtRevDeny {
                0%, 100% { transform: translateX(0); }
                25% { transform: translateX(-4px); }
                75% { transform: translateX(4px); }
            }
            #driveHud .btn-reverse.deny {
                animation: gtRevDeny 0.22s ease;
                border-color: rgba(250, 204, 21, 0.88);
            }

            #driveHud .pedal-slider {
                background: linear-gradient(180deg, rgba(14, 20, 34, 0.76) 0%, rgba(7, 11, 20, 0.88) 100%) !important;
                box-shadow:
                    inset 0 2px 10px rgba(0, 0, 0, 0.55),
                    inset 0 1px 0 rgba(255, 255, 255, 0.14),
                    0 8px 20px rgba(0, 0, 0, 0.46) !important;
                backdrop-filter: blur(8px);
                -webkit-backdrop-filter: blur(8px);
                transition: border-color 0.10s ease, box-shadow 0.10s ease, transform 0.08s ease;
            }
            #driveHud .pedal-brake {
                border: 1.5px solid rgba(248, 113, 113, 0.52) !important;
            }
            #driveHud .pedal-brake.activo {
                border-color: rgba(252, 165, 165, 0.95) !important;
                box-shadow:
                    inset 0 2px 10px rgba(0, 0, 0, 0.45),
                    0 0 20px rgba(239, 68, 68, 0.42),
                    0 8px 20px rgba(0, 0, 0, 0.52) !important;
            }
            #driveHud .pedal-gas {
                border: 1.5px solid rgba(52, 211, 153, 0.52) !important;
            }
            #driveHud .pedal-gas.activo {
                border-color: rgba(110, 231, 183, 0.95) !important;
                box-shadow:
                    inset 0 2px 10px rgba(0, 0, 0, 0.45),
                    0 0 20px rgba(16, 185, 129, 0.42),
                    0 8px 20px rgba(0, 0, 0, 0.52) !important;
            }
            #driveHud .btn-shift {
                background: linear-gradient(180deg, rgba(26, 34, 52, 0.88) 0%, rgba(11, 16, 28, 0.94) 100%) !important;
                border: 1.5px solid rgba(255, 255, 255, 0.28) !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 4px 12px rgba(0, 0, 0, 0.45) !important;
                backdrop-filter: blur(6px);
                -webkit-backdrop-filter: blur(6px);
            }
        `;
        document.head.appendChild(style);
    }

    async function waitForSceneGpuReady(scene, frames = 3) {
        if (!scene) return;
        await new Promise((resolve) => {
            let done = false;
            const finish = () => { if (!done) { done = true; resolve(); } };
            try {
                scene.executeWhenReady(finish);
            } catch (e) {
                finish();
            }
            setTimeout(finish, 4500);
        });
        for (let i = 0; i < frames; i++) {
            await new Promise((r) => requestAnimationFrame(r));
        }
    }

    async function bootstrap() {
        injectMotorsportButtonTheme();

        const canvas             = document.getElementById("renderCanvas");
        const bootOverlay        = document.getElementById("bootOverlay");
        const bootBarFill        = document.getElementById("bootBarFill");
        const bootStatus         = document.getElementById("bootStatus");
        const bootPct            = document.getElementById("bootPct");
        const bootTapPrompt      = document.getElementById("bootTapPrompt");
        const trackSelectOverlay = document.getElementById("trackSelectOverlay");
        const btnBackToGarage    = document.getElementById("btnBackToGarage");
        const btnStartTrack      = document.getElementById("btnStartTrack");
        const driveHud           = document.getElementById("driveHud");
        const btnReverse         = document.getElementById("btnReverse");
        const steerJoyEl         = document.getElementById("steerJoystick");
        const steerWheelSvg      = document.querySelector("#steerKnob .steer-wheel-svg");

        let hideLoadingTimer = null;

        const showLoading = (pct, msg, showTap = false) => {
            const safePct = Math.max(4, Math.min(100, Math.round(pct)));
            if (hideLoadingTimer) {
                clearTimeout(hideLoadingTimer);
                hideLoadingTimer = null;
            }
            if (bootOverlay) {
                bootOverlay.classList.remove("hidden", "fade-out");
                bootOverlay.style.display = "flex";
                bootOverlay.style.opacity = "1";
                bootOverlay.style.zIndex = "9999";
                bootOverlay.style.pointerEvents = "auto";
                bootOverlay.style.background = "linear-gradient(160deg, #0b2c6b 0%, #071d49 55%, #041230 100%)";
            }
            if (bootBarFill)   bootBarFill.style.width = safePct + "%";
            if (bootPct)       bootPct.textContent = safePct + "%";
            if (bootStatus)    bootStatus.textContent = sanitizeBrandText(msg);
            if (bootTapPrompt) bootTapPrompt.classList.toggle("hidden", !showTap);
        };

        const hideLoading = () => {
            if (!bootOverlay) return;
            if (hideLoadingTimer) {
                clearTimeout(hideLoadingTimer);
                hideLoadingTimer = null;
            }
            bootOverlay.classList.add("fade-out");
            bootOverlay.style.opacity = "0";
            bootOverlay.style.pointerEvents = "none";
            hideLoadingTimer = setTimeout(() => {
                hideLoadingTimer = null;
                if (bootOverlay.classList.contains("fade-out")) {
                    bootOverlay.classList.add("hidden");
                    bootOverlay.style.display = "none";
                }
            }, 280);
        };

        const required = [
            "EventBus", "StateStore", "GraphicsManager", "RapierWorld",
            "SurfacePhysics", "TireModel", "VehiclePhysics", "VehicleRegistry", "VehicleManager",
            "RacingLineOptimizer", "TrackRegistry", "TrackManager",
            "AudioEngine", "TouchControls", "CameraManager", "VehicleShowroom", "SimEngine"
        ];
        for (const cls of required) {
            if (!GT[cls]) {
                window.__gtBootError(`Módulo faltante: GT.${cls}`);
                return;
            }
        }

        try {
            showLoading(8, "Iniciando motor gráfico...");
            const sim = new GT.SimEngine(canvas);
            window.GTsim = sim;

            installVibrationGuard(sim.state);

            await sim.boot((pct, msg) => showLoading(Math.round(10 + pct * 0.74), msg));

            showLoading(90, "Verificando catálogo de vehículos y circuitos...");
            const vehicleRegistry = new GT.VehicleRegistry();
            const trackRegistry   = new GT.TrackRegistry();
            const allTracks       = trackRegistry.list();
            let activeTrackSpec   = trackRegistry.get(sim.state.get("selectedTrackId")) || trackRegistry.get("monza_gp") || allTracks[0];

            // Precarga silenciosa del constructor de entorno del circuito en paralelo
            ensureTrackSceneryScript();

            let initVid = sim.state.get("selectedVehicleId");
            if (!ALLOWED_VEHICLES.has(initVid) || !vehicleRegistry.get(initVid)) {
                initVid = "ferrari_f40";
                sim.state.set("selectedVehicleId", initVid, true);
                sim.state.set("selectedPaintId", "rosso_corsa", true);
            }

            const touchCtrl = sim.registerModule(new GT.TouchControls());
            const trackMgr  = sim.registerModule(new GT.TrackManager());
            const vehMgr    = sim.registerModule(new GT.VehicleManager());
            const audio     = sim.registerModule(new GT.AudioEngine());
            const camMgr    = sim.registerModule(new GT.CameraManager());
            const ghostMgr  = (typeof GT.GhostCarManager === "function") ? sim.registerModule(new GT.GhostCarManager()) : null;
            const aiRival   = (typeof GT.AIRivalManager === "function")  ? sim.registerModule(new GT.AIRivalManager())  : null;
            if (typeof GT.AdsManager === "function") {
                sim.registerModule(new GT.AdsManager());
            }

            let trackLoaded        = false;
            let activeTrackId      = null;
            let vehicle            = null;
            let activeVehId        = null;
            let cockpit2D          = null;
            let isPaused           = false;
            let isLoadingRace      = false;
            let raceLoopFn         = null;
            let lastRaceTs         = 0;
            let hudIntervalId      = null;
            let lastBrakeAlert     = null;

            let recentLaps         = [];
            let bestSessionLap     = null;
            let lastSeenLapSec     = 0;
            let sessionMaxSpeedKmh = 0;

            const lapTimeEl        = document.getElementById("lapTimeEl");
            const lastLapEls       = [0, 1, 2].map((i) => document.getElementById("lastLap" + i));
            const bestLapEl        = document.getElementById("bestLapEl");
            const hudSpeedBox      = document.getElementById("hudSpeedBox");
            const hudPitStatusBox  = document.getElementById("hudPitStatusBox");
            const hudFuelRow       = document.getElementById("hudFuelRow");
            const fuelLitersEl     = document.getElementById("fuelLitersEl");
            const fuelLapsEl       = document.getElementById("fuelLapsEl");
            const fuelBarFill      = document.getElementById("fuelBarFill");
            const tireCompBadge    = document.getElementById("tireCompBadge");
            const tireLifeEls      = [0, 1, 2, 3].map((i) => document.getElementById("tireLife" + i));

            const gearEl           = document.getElementById("gearEl");
            const kmhEl            = document.getElementById("kmhEl");
            const rpmBarEl         = document.getElementById("rpmBarEl");
            const rpmLedsWrap      = document.getElementById("rpmLeds");
            const rpmLedNodes      = rpmLedsWrap ? Array.from(rpmLedsWrap.querySelectorAll("span")) : [];
            const indAbs           = document.getElementById("indAbs");
            const indTcs           = document.getElementById("indTcs");
            const indEsc           = document.getElementById("indEsc");
            const brakeAlertEl     = document.getElementById("brakeAlertEl");
            const brakeAlertText   = document.getElementById("brakeAlertText");
            const brakeAlertGear   = document.getElementById("brakeAlertGear");

            const pitBannerEl      = document.getElementById("pitBannerEl");
            const pitBannerMain    = document.getElementById("pitBannerMain");
            const pitBannerSub     = document.getElementById("pitBannerSub");

            const pitServiceCard    = document.getElementById("pitServiceCard");
            const pitServicePhaseEl = document.getElementById("pitServicePhaseEl");
            const pitServiceTimeEl  = document.getElementById("pitServiceTimeEl");
            const pitServiceFillEl  = document.getElementById("pitServiceFillEl");
            const pitServiceFuelEl  = document.getElementById("pitServiceFuelEl");
            const pitWheelDots      = [0, 1, 2, 3].map((i) => document.getElementById("pitWheelDot" + i));

            const pitStopModal        = document.getElementById("pitStopModal");
            const pitModalFuelInfo    = document.getElementById("pitModalFuelInfo");
            const pitModalWearSummary = document.getElementById("pitModalWearSummary");
            const pitModalMassInfo    = document.getElementById("pitModalMassInfo");
            const pitModalEstTime     = document.getElementById("pitModalEstTime");
            const btnPitCompKeep      = document.getElementById("btnPitCompKeep");
            const btnPitCompSoft      = document.getElementById("btnPitCompSoft");
            const btnPitCompMed       = document.getElementById("btnPitCompMed");
            const btnPitCompHard      = document.getElementById("btnPitCompHard");
            const btnPitFuel0         = document.getElementById("btnPitFuel0");
            const btnPitFuel25        = document.getElementById("btnPitFuel25");
            const btnPitFuel50        = document.getElementById("btnPitFuel50");
            const btnPitFuelFull      = document.getElementById("btnPitFuelFull");
            const btnPitCancel        = document.getElementById("btnPitCancel");
            const btnPitConfirm       = document.getElementById("btnPitConfirm");

            const minimapBox       = document.getElementById("minimapBox");
            const minimapCvs       = document.getElementById("minimapCanvas");
            const mctx             = minimapCvs ? minimapCvs.getContext("2d") : null;
            const surfPanel        = document.getElementById("surfTelemPanel");
            const stSummaryEl      = document.getElementById("stSummaryEl");
            const tsWheels         = [0, 1, 2, 3].map((i) => ({
                surf:    document.getElementById("tsSurf" + i),
                grip:    document.getElementById("tsGrip" + i),
                loss:    document.getElementById("tsLoss" + i),
                spd:     document.getElementById("tsSpd" + i),
                susp:    document.getElementById("tsSusp" + i),
                force:   document.getElementById("tsForce" + i),
                lossBar: document.getElementById("tsLossBar" + i)
            }));

            let minimapStaticCvs = null;
            let mmTransform = { valid: false, minX: 0, minZ: 0, sc: 1, ox: 0, oz: 0, h: 84 };

            function bakeStaticMinimap() {
                if (!minimapCvs || !trackMgr.samples || trackMgr.samples.length < 4) {
                    mmTransform.valid = false;
                    return;
                }
                const w = minimapCvs.width || 84;
                const h = minimapCvs.height || 84;
                if (!minimapStaticCvs) minimapStaticCvs = document.createElement("canvas");
                minimapStaticCvs.width = w;
                minimapStaticCvs.height = h;

                const sctx = minimapStaticCvs.getContext("2d");
                sctx.clearRect(0, 0, w, h);

                const b = trackMgr.bounds;
                const spanX = Math.max(10, b.maxX - b.minX);
                const spanZ = Math.max(10, b.maxZ - b.minZ);
                const pad = 10;
                const sc = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
                const ox = (w - spanX * sc) * 0.5;
                const oz = (h - spanZ * sc) * 0.5;
                const toX = (x) => ox + (x - b.minX) * sc;
                const toY = (z) => h - (oz + (z - b.minZ) * sc);

                sctx.lineJoin = "round";
                sctx.lineCap = "round";
                sctx.beginPath();
                const step = Math.max(1, Math.floor(trackMgr.samples.length / 110));
                for (let i = 0; i < trackMgr.samples.length; i += step) {
                    const p = trackMgr.samples[i].pos;
                    if (i === 0) sctx.moveTo(toX(p.x), toY(p.z));
                    else sctx.lineTo(toX(p.x), toY(p.z));
                }
                sctx.closePath();
                sctx.strokeStyle = "rgba(4, 10, 22, 0.72)";
                sctx.lineWidth = 4.8;
                sctx.stroke();
                sctx.strokeStyle = "rgba(241, 245, 249, 0.88)";
                sctx.lineWidth = 2.2;
                sctx.stroke();

                const s0 = trackMgr.samples[0].pos;
                sctx.fillStyle = "#22e58b";
                sctx.beginPath();
                sctx.arc(toX(s0.x), toY(s0.z), 2.7, 0, Math.PI * 2);
                sctx.fill();

                if (trackMgr.pitConfig && trackMgr.pitConfig.enabled && trackMgr.pitConfig.boxPos) {
                    const bp = trackMgr.pitConfig.boxPos;
                    sctx.fillStyle = "#facc15";
                    sctx.fillRect(toX(bp.x) - 2.4, toY(bp.z) - 2.4, 4.8, 4.8);
                }

                mmTransform.valid = true;
                mmTransform.minX = b.minX;
                mmTransform.minZ = b.minZ;
                mmTransform.sc = sc;
                mmTransform.ox = ox;
                mmTransform.oz = oz;
                mmTransform.h = h;
            }

            function drawMinimap(carX, carZ, headingRad) {
                if (!mctx || !minimapCvs) return;
                if (!mmTransform.valid) bakeStaticMinimap();
                if (!mmTransform.valid || !minimapStaticCvs) return;

                const w = minimapCvs.width;
                const h = minimapCvs.height;
                mctx.clearRect(0, 0, w, h);
                mctx.drawImage(minimapStaticCvs, 0, 0);

                // Punto del Rival IA en el minimapa (amarillo/celeste)
                if (aiRival && aiRival.isActive()) {
                    const ax = mmTransform.ox + (aiRival.x - mmTransform.minX) * mmTransform.sc;
                    const ay = mmTransform.h - (mmTransform.oz + (aiRival.z - mmTransform.minZ) * mmTransform.sc);
                    mctx.fillStyle = "rgba(56, 189, 248, 0.35)";
                    mctx.beginPath();
                    mctx.arc(ax, ay, 5.6, 0, Math.PI * 2);
                    mctx.fill();
                    mctx.fillStyle = "#38bdf8";
                    mctx.strokeStyle = "#ffffff";
                    mctx.lineWidth = 1.2;
                    mctx.beginPath();
                    mctx.arc(ax, ay, 3.2, 0, Math.PI * 2);
                    mctx.fill();
                    mctx.stroke();
                }

                const px = mmTransform.ox + (carX - mmTransform.minX) * mmTransform.sc;
                const py = mmTransform.h - (mmTransform.oz + (carZ - mmTransform.minZ) * mmTransform.sc);
                const ang = Math.atan2(-Math.cos(headingRad || 0), Math.sin(headingRad || 0));

                mctx.fillStyle = "rgba(225, 29, 72, 0.34)";
                mctx.beginPath();
                mctx.arc(px, py, 7.4, 0, Math.PI * 2);
                mctx.fill();

                mctx.save();
                mctx.translate(px, py);
                mctx.rotate(ang);
                mctx.fillStyle = "#ff1e42";
                mctx.strokeStyle = "#ffffff";
                mctx.lineWidth = 1.4;
                mctx.beginPath();
                mctx.moveTo(6.6, 0);
                mctx.lineTo(-4.2, -4.0);
                mctx.lineTo(-2.1, 0);
                mctx.lineTo(-4.2, 4.0);
                mctx.closePath();
                mctx.fill();
                mctx.stroke();
                mctx.restore();
            }

            let pitSelComp = "medium";
            let pitSelFuel = 1.0;
            let pitActionLocked = false;
            let pitModalSuspendedByPause = false;

            let _lastRpmLedCount = -1;
            let _lastShiftFlash  = false;
            let _lastAlertSig    = "";
            let _lastPitBanSig   = "";

            function silencePitAudio() {
                if (audio && typeof audio.setFuelFlowActive === "function") {
                    audio.setFuelFlowActive(false);
                }
            }

            function closePitUi() {
                pitActionLocked = false;
                pitModalSuspendedByPause = false;
                silencePitAudio();
                if (pitStopModal)   pitStopModal.classList.add("hidden");
                if (pitServiceCard) pitServiceCard.classList.add("hidden");
                if (pitBannerEl) {
                    pitBannerEl.classList.add("hidden");
                    pitBannerEl.classList.remove("limiter", "box-stop", "fuel-warn");
                    _lastPitBanSig = "off";
                }
            }

            // Fórmula idéntica a `VehiclePhysics.js` v5.5 (umbral 0.1 L, tiresDur 3.30 s, fuelDur min 1.35 s, jackDown 0.45 s)
            function computePitPlanPreview() {
                if (!vehicle) return { changeTires: false, doFuel: false, fuelAddL: 0, targetL: 0, totalSec: 0, targetMassKg: 0, addKg: 0, tankAlreadyFull: false };
                const cap = vehicle.fuelCapacityL || 120;
                const cur = vehicle.fuelL || 0;
                const maxAdd = Math.max(0, cap - cur);
                const changeTires = pitSelComp !== "keep";
                let fuelAddL = 0;
                if (pitSelFuel >= 0.99) fuelAddL = maxAdd;
                else if (pitSelFuel > 0) fuelAddL = Math.min(maxAdd, cap * pitSelFuel);

                const doFuel = fuelAddL >= 0.1;
                const tankAlreadyFull = pitSelFuel > 0 && !doFuel;

                const dens = vehicle.fuelDensityKgPerL || 0.745;
                const baseDryMass = Math.max(700, vehicle.spec.chassis.massKg - cap * 0.35);
                const targetL = Math.min(cap, cur + (doFuel ? fuelAddL : 0));
                const targetMassKg = Math.round(baseDryMass + targetL * dens);
                const addKg = Math.round((doFuel ? fuelAddL : 0) * dens);

                if (!changeTires && !doFuel) {
                    return {
                        changeTires: false,
                        doFuel: false,
                        fuelAddL: 0,
                        targetL: cur,
                        totalSec: 0,
                        targetMassKg: Math.round(baseDryMass + cur * dens),
                        addKg: 0,
                        tankAlreadyFull
                    };
                }
                const jackUp   = changeTires ? 0.38 : 0.0;
                const tiresDur = changeTires ? 3.30 : 0.0;
                const fuelDur  = doFuel ? Math.max(1.35, 0.65 + fuelAddL / 12.0) : 0.0;
                const jackDown = (changeTires || doFuel) ? 0.45 : 0.25;
                const totalSec = Math.max(1.4, jackUp + tiresDur + fuelDur + jackDown);
                return { changeTires, doFuel, fuelAddL: doFuel ? fuelAddL : 0, targetL, totalSec, targetMassKg, addKg, tankAlreadyFull };
            }

            function syncPitModalUi() {
                if (!vehicle) return;
                const cap = vehicle.fuelCapacityL || 120;
                const cur = vehicle.fuelL || 0;
                if (pitModalFuelInfo) {
                    pitModalFuelInfo.textContent = `${cur.toFixed(1)} / ${Math.round(cap)} L`;
                }
                if (pitModalWearSummary && vehicle.wheelState && vehicle.wheelState.length === 4) {
                    const ws = vehicle.wheelState;
                    pitModalWearSummary.textContent =
                        `FL ${ws[0].lifePct}% • FR ${ws[1].lifePct}% • RL ${ws[2].lifePct}% • RR ${ws[3].lifePct}%`;
                }

                if (btnPitCompKeep) btnPitCompKeep.className = "pit-choice-btn" + (pitSelComp === "keep"   ? " sel" : "");
                if (btnPitCompSoft) btnPitCompSoft.className = "pit-choice-btn" + (pitSelComp === "soft"   ? " sel-soft" : "");
                if (btnPitCompMed)  btnPitCompMed.className  = "pit-choice-btn" + (pitSelComp === "medium" ? " sel-med" : "");
                if (btnPitCompHard) btnPitCompHard.className = "pit-choice-btn" + (pitSelComp === "hard"   ? " sel-hard" : "");

                if (btnPitFuel0)    btnPitFuel0.className    = "pit-choice-btn" + (pitSelFuel === 0    ? " sel" : "");
                if (btnPitFuel25)   btnPitFuel25.className   = "pit-choice-btn" + (pitSelFuel === 0.25 ? " sel" : "");
                if (btnPitFuel50)   btnPitFuel50.className   = "pit-choice-btn" + (pitSelFuel === 0.50 ? " sel" : "");
                if (btnPitFuelFull) btnPitFuelFull.className = "pit-choice-btn" + (pitSelFuel === 1.0  ? " sel" : "");

                if (trackMgr && trackMgr.pitProps && typeof trackMgr.pitProps.setPreviewCompound === "function") {
                    const previewComp = (pitSelComp === "keep")
                        ? (vehicle.tireCompoundId || "medium")
                        : pitSelComp;
                    trackMgr.pitProps.setPreviewCompound(previewComp);
                }

                const prev = computePitPlanPreview();
                if (pitModalMassInfo) {
                    pitModalMassInfo.textContent = prev.addKg > 0
                        ? `PESO: ${prev.targetMassKg} kg (+${prev.addKg} kg)`
                        : `PESO: ${prev.targetMassKg} kg`;
                }
                if (pitModalEstTime) {
                    if (prev.totalSec <= 0.01) {
                        pitModalEstTime.textContent = prev.tankAlreadyFull
                            ? "TANQUE LLENO (SALIR EN AUTO)"
                            : "SIN CAMBIOS (SALIR EN AUTO)";
                        pitModalEstTime.style.color = "#facc15";
                    } else {
                        let addTxt = "";
                        if (prev.doFuel) {
                            const litTxt = prev.fuelAddL < 1.0 ? prev.fuelAddL.toFixed(1) : String(Math.round(prev.fuelAddL));
                            addTxt = ` • +${litTxt}L`;
                        } else if (prev.tankAlreadyFull) {
                            addTxt = " • TANQUE LLENO";
                        }
                        pitModalEstTime.textContent = `${prev.totalSec.toFixed(1)} s${addTxt}`;
                        pitModalEstTime.style.color = "#4ade80";
                    }
                }
            }

            function openPitStopModal() {
                if (!vehicle || isPaused || sim.state.get("mode") !== "RACE") return;
                pitActionLocked = false;
                pitModalSuspendedByPause = false;
                if (hudMenuModal) hudMenuModal.classList.add("hidden");
                if (pitBannerEl) {
                    pitBannerEl.classList.add("hidden");
                    pitBannerEl.classList.remove("limiter", "box-stop", "fuel-warn");
                    _lastPitBanSig = "off";
                }
                if (touchCtrl && typeof touchCtrl.reset === "function") touchCtrl.reset();
                hideBrakeAlertNow();

                let minLife = 100;
                if (vehicle.wheelState) {
                    for (let i = 0; i < vehicle.wheelState.length; i++) {
                        if (vehicle.wheelState[i].lifePct < minLife) minLife = vehicle.wheelState[i].lifePct;
                    }
                }
                const cap = Math.max(1, vehicle.fuelCapacityL || 120);
                const cur = vehicle.fuelL || 0;
                const missingFuelL = Math.max(0, cap - cur);
                pitSelComp = minLife < 92 ? (vehicle.tireCompoundId || "medium") : "keep";
                pitSelFuel = missingFuelL >= 0.1 ? 1.0 : 0;
                if (pitSelComp === "keep" && pitSelFuel === 0) {
                    pitSelComp = vehicle.tireCompoundId || "medium";
                }

                syncPitModalUi();
                if (pitStopModal) pitStopModal.classList.remove("hidden");
            }

            if (btnPitCompKeep) btnPitCompKeep.addEventListener("click", () => { audio.playUiClick(); pitSelComp = "keep";   syncPitModalUi(); });
            if (btnPitCompSoft) btnPitCompSoft.addEventListener("click", () => { audio.playUiClick(); pitSelComp = "soft";   syncPitModalUi(); });
            if (btnPitCompMed)  btnPitCompMed.addEventListener("click",  () => { audio.playUiClick(); pitSelComp = "medium"; syncPitModalUi(); });
            if (btnPitCompHard) btnPitCompHard.addEventListener("click", () => { audio.playUiClick(); pitSelComp = "hard";   syncPitModalUi(); });

            if (btnPitFuel0)    btnPitFuel0.addEventListener("click",    () => { audio.playUiClick(); pitSelFuel = 0;    syncPitModalUi(); });
            if (btnPitFuel25)   btnPitFuel25.addEventListener("click",   () => { audio.playUiClick(); pitSelFuel = 0.25; syncPitModalUi(); });
            if (btnPitFuel50)   btnPitFuel50.addEventListener("click",   () => { audio.playUiClick(); pitSelFuel = 0.50; syncPitModalUi(); });
            if (btnPitFuelFull) btnPitFuelFull.addEventListener("click", () => { audio.playUiClick(); pitSelFuel = 1.0;  syncPitModalUi(); });

            if (btnPitCancel) {
                btnPitCancel.addEventListener("click", () => {
                    if (pitActionLocked) return;
                    pitActionLocked = true;
                    audio.playUiClick();
                    if (pitStopModal) pitStopModal.classList.add("hidden");
                    if (vehicle) vehicle.cancelPitService();
                });
            }
            if (btnPitConfirm) {
                btnPitConfirm.addEventListener("click", () => {
                    if (pitActionLocked || !vehicle) return;
                    pitActionLocked = true;
                    audio.playUiClick();
                    const prev = computePitPlanPreview();
                    if (pitStopModal) pitStopModal.classList.add("hidden");
                    if (prev.totalSec <= 0.01) {
                        vehicle.cancelPitService();
                        return;
                    }
                    vehicle.startPitService({
                        changeTires: prev.changeTires,
                        compoundId: pitSelComp === "keep" ? vehicle.tireCompoundId : pitSelComp,
                        fuelAddL: prev.fuelAddL
                    });
                });
            }

            sim.bus.on("pit:autopilotEntered", () => {
                if (touchCtrl && typeof touchCtrl.reset === "function") touchCtrl.reset();
                hideBrakeAlertNow();
                audio.playUiClick();
                if (navigator && typeof navigator.vibrate === "function") navigator.vibrate(16);
            });

            sim.bus.on("pit:autopilotExited", () => {
                if (typeof audio.playPitReleaseBeep === "function") audio.playPitReleaseBeep();
                else audio.playUiClick();
                if (navigator && typeof navigator.vibrate === "function") navigator.vibrate(18);
            });

            sim.bus.on("pit:boxEntered", () => openPitStopModal());

            sim.bus.on("pit:serviceStarted", (ev) => {
                pitModalSuspendedByPause = false;
                if (pitStopModal) pitStopModal.classList.add("hidden");
                if (pitBannerEl) {
                    pitBannerEl.classList.add("hidden");
                    pitBannerEl.classList.remove("limiter", "box-stop", "fuel-warn");
                    _lastPitBanSig = "off";
                }
                for (let i = 0; i < 4; i++) {
                    if (pitWheelDots[i]) pitWheelDots[i].classList.toggle("done", !(ev && ev.changeTires));
                }
                if (pitServiceFillEl) pitServiceFillEl.style.width = "0%";
                if (pitServiceCard) pitServiceCard.classList.remove("hidden");
            });

            sim.bus.on("pit:wheelGun", (ev) => {
                const idx = ev && Number.isFinite(ev.wheelIndex) ? ev.wheelIndex : -1;
                if (idx >= 0 && idx < 4 && pitWheelDots[idx]) pitWheelDots[idx].classList.add("done");
                const st = sim.state.get("settings");
                if ((!st || st.vibration !== false) && navigator && typeof navigator.vibrate === "function") {
                    navigator.vibrate(18);
                }
            });

            sim.bus.on("pit:serviceComplete", () => {
                pitActionLocked = false;
                if (pitServiceCard) pitServiceCard.classList.add("hidden");
            });

            sim.bus.on("pit:serviceCancelled", () => {
                pitActionLocked = false;
                pitModalSuspendedByPause = false;
                if (pitStopModal) pitStopModal.classList.add("hidden");
                if (pitServiceCard) pitServiceCard.classList.add("hidden");
            });

            const _setText = (el, val) => {
                if (!el) return;
                const s = String(val);
                if (el._gtTxt !== s) { el._gtTxt = s; el.textContent = s; }
            };
            const _setStyle = (el, prop, val) => {
                if (!el) return;
                const k = "_gtS_" + prop;
                if (el[k] !== val) { el[k] = val; el.style[prop] = val; }
            };
            let _lastAbsLit = null, _lastTcsLit = null, _lastEscLit = null;

            function updateRpmLedsAndAssists(t) {
                const rpmN = clamp(t.rpmNorm || 0, 0, 1);
                _setStyle(rpmBarEl, "width", Math.max(4, rpmN * 100).toFixed(1) + "%");
                if (rpmLedNodes.length) {
                    const nLeds = rpmLedNodes.length;
                    const lit = rpmN > 0.16 ? clamp(Math.round(((rpmN - 0.14) / 0.84) * nLeds), 0, nLeds) : 0;
                    const wantFlash = (t.gear >= 1) && (rpmN >= 0.93) && ((Math.floor(performance.now() / 85) % 2) === 0);

                    if (lit !== _lastRpmLedCount) {
                        _lastRpmLedCount = lit;
                        for (let i = 0; i < nLeds; i++) {
                            const sp = rpmLedNodes[i];
                            sp.className = i < lit ? (i < 5 ? "on-g" : (i < 9 ? "on-y" : "on-r")) : "";
                        }
                    }
                    if (wantFlash !== _lastShiftFlash && rpmLedsWrap) {
                        _lastShiftFlash = wantFlash;
                        rpmLedsWrap.classList.toggle("shift-flash", wantFlash);
                    }
                }
                const absOn = !!t.absActive, tcsOn = !!t.tcsActive, escOn = !!t.asmActive;
                if (indAbs && absOn !== _lastAbsLit) { _lastAbsLit = absOn; indAbs.classList.toggle("lit-abs", absOn); }
                if (indTcs && tcsOn !== _lastTcsLit) { _lastTcsLit = tcsOn; indTcs.classList.toggle("lit-tcs", tcsOn); }
                if (indEsc && escOn !== _lastEscLit) { _lastEscLit = escOn; indEsc.classList.toggle("lit-esc", escOn); }
            }

            let _lastEmptyFuel = null, _lastLowFuel = null;
            function updatePitStatusHud(t) {
                if (!hudPitStatusBox || hudPitStatusBox.classList.contains("hidden")) return;

                const fL = Math.max(0, Number.isFinite(t.fuelL) ? t.fuelL : 0);
                const fPct = clamp(t.fuelPct !== undefined ? t.fuelPct : 100, 0, 100);
                const rawLaps = (Number.isFinite(t.fuelLapsEst) && t.fuelLapsEst >= 0)
                    ? t.fuelLapsEst
                    : ((fL > 0.05 && Number.isFinite(t.fuelLPerLap) && t.fuelLPerLap > 0.05) ? (fL / t.fuelLPerLap) : 0);
                const safeLaps = Math.max(0, Math.min(99, Math.round(rawLaps)));
                const wm = getCurrentWearMult();

                _setText(fuelLitersEl, `NAFTA ${fL.toFixed(fL < 10 ? 1 : 0)}L`);
                _setText(fuelLapsEl, wm <= 0 ? "∞" : (fL <= 0.05 ? "VACÍO" : `${safeLaps} VTS`));
                if (hudFuelRow) {
                    const emp = !!t.fuelEmpty;
                    const low = !emp && fPct <= 18;
                    if (emp !== _lastEmptyFuel) { _lastEmptyFuel = emp; hudFuelRow.classList.toggle("empty-fuel", emp); }
                    if (low !== _lastLowFuel)   { _lastLowFuel = low;   hudFuelRow.classList.toggle("low-fuel", low); }
                }
                if (fuelBarFill) {
                    _setStyle(fuelBarFill, "width", fPct + "%");
                    const bg = fPct <= 14
                        ? "#ef4444"
                        : (fPct <= 30 ? "#facc15" : "linear-gradient(90deg, #38bdf8 0%, #22c55e 100%)");
                    _setStyle(fuelBarFill, "background", bg);
                }
                if (tireCompBadge) {
                    const code = t.tireCompoundCode || "M";
                    const col  = t.tireCompoundColor || "#facc15";
                    _setText(tireCompBadge, code);
                    _setStyle(tireCompBadge, "borderColor", col);
                    _setStyle(tireCompBadge, "color", col);
                }
                if (t.wheels) {
                    for (let i = 0; i < 4; i++) {
                        const el = tireLifeEls[i];
                        if (!el || !t.wheels[i]) continue;
                        const lp = clamp(t.wheels[i].lifePct !== undefined ? t.wheels[i].lifePct : 100, 0, 100);
                        _setStyle(el, "width", lp + "%");
                        _setStyle(el, "background", lifeColorForPct(lp));
                    }
                }
            }

            function updatePitBannerUi(t) {
                if (!pitBannerEl) return;

                const modalVisible = !!(pitStopModal && !pitStopModal.classList.contains("hidden"));

                if (t.pitStopState === "SERVICING") {
                    if (_lastPitBanSig !== "off") {
                        _lastPitBanSig = "off";
                        pitBannerEl.classList.add("hidden");
                    }
                    if (pitServiceCard && pitServiceCard.classList.contains("hidden")) {
                        pitServiceCard.classList.remove("hidden");
                    }
                    if (pitServicePhaseEl) pitServicePhaseEl.textContent = t.pitServicePhase || "EN BOXES...";
                    if (pitServiceTimeEl)  pitServiceTimeEl.textContent  = `${(t.pitServiceRemainSec || 0).toFixed(1)} s`;
                    if (pitServiceFillEl)  pitServiceFillEl.style.width  = `${Math.round((t.pitServiceProgress || 0) * 100)}%`;
                    if (pitServiceFuelEl)  pitServiceFuelEl.textContent  = `NAFTA: ${(t.fuelL || 0).toFixed(1)} L`;
                    return;
                }

                if (pitServiceCard && !pitServiceCard.classList.contains("hidden")) {
                    pitServiceCard.classList.add("hidden");
                }

                if (modalVisible) {
                    if (_lastPitBanSig !== "off") {
                        _lastPitBanSig = "off";
                        pitBannerEl.classList.add("hidden");
                        pitBannerEl.classList.remove("limiter", "box-stop", "fuel-warn");
                    }
                    return;
                }

                let mainTxt = "";
                let subTxt  = "";
                let cls     = "";

                let minLife = 100;
                if (t.wheels) {
                    for (let i = 0; i < 4; i++) {
                        if (t.wheels[i] && t.wheels[i].lifePct < minLife) minLife = t.wheels[i].lifePct;
                    }
                }

                if (t.pitStopState === "AUTO_IN") {
                    mainTxt = "PILOTO AUTO • BOXES";
                    subTxt  = (t.distToPitBoxM > 1 && t.distToPitBoxM < 450)
                        ? `BOX ${Math.round(t.distToPitBoxM)}m • 80 KM/H`
                        : "ENTRANDO AL CAJÓN";
                    cls = "limiter";
                } else if (t.pitStopState === "READY") {
                    mainTxt = "CAJÓN DE BOXES";
                    subTxt  = "ELEGÍ ESTRATEGIA";
                    cls     = "box-stop";
                } else if (t.pitStopState === "AUTO_OUT") {
                    mainTxt = "SALIDA AUTO • 80 KM/H";
                    subTxt  = "HASTA LÍNEA EXIT";
                    cls     = "box-stop";
                } else if (t.pitStopState === "DONE" && t.inPitLane) {
                    mainTxt = "CONTROL MANUAL";
                    subTxt  = "PISTA LIBRE";
                    cls     = "box-stop";
                } else if (t.inPitLane && t.pitStopState !== "DONE") {
                    mainTxt = t.pitLimiterActive ? "LIMITADOR 80 KM/H" : "ENTRADA BOXES";
                    subTxt  = (t.distToPitBoxM > 0 && t.distToPitBoxM < 450) ? "LÍNEA PIT 80" : "SALIDA";
                    cls = "limiter";
                } else if (t.fuelEmpty) {
                    mainTxt = "SIN COMBUSTIBLE";
                    subTxt  = "ENTRA A BOXES";
                    cls     = "fuel-warn";
                } else if (t.fuelPct <= 14) {
                    mainTxt = "NAFTA BAJA";
                    subTxt  = `${(t.fuelL || 0).toFixed(1)} L`;
                    cls     = "fuel-warn";
                } else if (minLife <= 25) {
                    mainTxt = "GOMAS AL LÍMITE";
                    subTxt  = `${minLife}% • BOXES`;
                    cls     = "fuel-warn";
                }

                if (!mainTxt) {
                    if (_lastPitBanSig !== "off") {
                        _lastPitBanSig = "off";
                        pitBannerEl.classList.add("hidden");
                        pitBannerEl.classList.remove("limiter", "box-stop", "fuel-warn");
                    }
                    return;
                }

                const sig = `${cls}|${mainTxt}|${subTxt}`;
                if (sig === _lastPitBanSig) return;
                _lastPitBanSig = sig;

                pitBannerEl.classList.remove("hidden", "limiter", "box-stop", "fuel-warn");
                if (cls) pitBannerEl.classList.add(cls);
                if (pitBannerMain) pitBannerMain.textContent = mainTxt;
                if (pitBannerSub)  pitBannerSub.textContent  = subTxt;
            }

            function hideBrakeAlertNow() {
                if (!brakeAlertEl) return;
                if (_lastAlertSig !== "off") {
                    _lastAlertSig = "off";
                    brakeAlertEl.classList.add("hidden");
                    brakeAlertEl.classList.remove("brake", "danger");
                }
            }

            function updateBrakeAlertUi(al, showAllowed) {
                if (!brakeAlertEl) return;
                if (!showAllowed || !al || !al.active) {
                    hideBrakeAlertNow();
                    return;
                }
                const lvl = al.level || "prepare";
                const gearTxt = String(al.recGear || 1);
                const sig = `${lvl}_${gearTxt}`;
                if (sig === _lastAlertSig) return;
                _lastAlertSig = sig;

                brakeAlertEl.classList.remove("hidden", "brake", "danger");
                if (lvl === "danger") {
                    brakeAlertEl.classList.add("danger");
                    if (brakeAlertText) brakeAlertText.textContent = "¡FRENAR!";
                } else if (lvl === "brake") {
                    brakeAlertEl.classList.add("brake");
                    if (brakeAlertText) brakeAlertText.textContent = "FRENAR";
                } else {
                    if (brakeAlertText) brakeAlertText.textContent = "PREPARAR";
                }
                if (brakeAlertGear) brakeAlertGear.textContent = gearTxt;
            }

            function syncReverseButton(active) {
                if (!btnReverse) return;
                const on = !!active;
                btnReverse.classList.toggle("active", on);
                btnReverse.setAttribute("aria-pressed", on ? "true" : "false");
            }
            syncReverseButton(false);

            sim.bus.on("vehicle:reverseChanged", (ev) => {
                syncReverseButton(!!(ev && ev.active));
                audio.playUiClick();
                if (navigator && typeof navigator.vibrate === "function") navigator.vibrate(20);
            });

            sim.bus.on("input:toggleReverse", () => {
                if (vehicle && vehicle.gear !== -1 && vehicle.vLong > 5.0 && btnReverse) {
                    btnReverse.classList.remove("deny");
                    void btnReverse.offsetWidth;
                    btnReverse.classList.add("deny");
                    setTimeout(() => btnReverse.classList.remove("deny"), 240);
                }
            });

            let lastHapticMs = 0;
            let hapticLockUntilMs = 0;
            let wheelJitterDirty = false;
            let joyKerbLit = false;

            const clearWheelFeedback = () => {
                if (wheelJitterDirty && steerWheelSvg) {
                    steerWheelSvg.style.transform = "";
                    wheelJitterDirty = false;
                }
                if (joyKerbLit && steerJoyEl) {
                    steerJoyEl.classList.remove("kerb-hit");
                    joyKerbLit = false;
                }
            };

            sim.bus.on("vehicle:shift", () => {
                const now = performance.now();
                if (!isPaused && sim.state.get("mode") === "RACE" && !(vehicle && vehicle.pitAutopilotActive) && now >= hapticLockUntilMs && navigator && typeof navigator.vibrate === "function") {
                    navigator.vibrate(15);
                }
            });

            sim.bus.on("vehicle:kerbEntry", (ev) => {
                if (!ev || isPaused || sim.state.get("mode") !== "RACE") return;
                if (!navigator || typeof navigator.vibrate !== "function") return;
                const st = sim.state.get("settings");
                if (st && st.vibration === false) return;

                const now = performance.now();
                const speedMs = Math.max(3.5, ev.speedMs || 15.0);
                const wb = ev.wheelbase || 2.45;
                const delayMs = clamp(Math.round((wb / speedMs) * 1000), 28, 210);
                const frontPulse = ev.isSausage ? 28 : 19;
                const rearPulse  = ev.isSausage ? 24 : 16;

                navigator.vibrate([frontPulse, delayMs, rearPulse]);
                hapticLockUntilMs = now + frontPulse + delayMs + rearPulse + 22;
                lastHapticMs = hapticLockUntilMs;
            });

            sim.registerModule({
                name: "HapticAndTactileFeedback",
                update() {
                    if (!trackLoaded || !vehicle || isPaused || sim.state.get("mode") !== "RACE" || vehicle.pitStopState === "SERVICING" || vehicle.pitAutopilotActive) {
                        clearWheelFeedback();
                        return;
                    }

                    const now = performance.now();
                    const absMs = Math.abs(vehicle.speedMs || 0);

                    if (vehicle.onKerb && absMs > 2.2) {
                        const kInt = clamp(vehicle.kerbIntensity || 0.65, 0.25, 1.25);
                        const kick = clamp(vehicle.kerbSteerKick || 0, -1, 1);
                        const jx = (kick * 2.4 * kInt).toFixed(2);
                        const jy = (Math.sin(now * 0.085) * 1.15 * kInt).toFixed(2);
                        const jDeg = (kick * 3.6 * kInt).toFixed(2);
                        if (steerWheelSvg) {
                            steerWheelSvg.style.transform = `translate3d(${jx}px, ${jy}px, 0px) rotate(${jDeg}deg)`;
                            wheelJitterDirty = true;
                        }
                        if (steerJoyEl && !joyKerbLit) {
                            steerJoyEl.classList.add("kerb-hit");
                            joyKerbLit = true;
                        }
                    } else {
                        clearWheelFeedback();
                    }

                    if (!navigator || typeof navigator.vibrate !== "function") return;
                    const st = sim.state.get("settings");
                    if (st && st.vibration === false) return;
                    if (now < hapticLockUntilMs) return;

                    if (vehicle.onKerb && absMs > 2.2) {
                        const kerbInt = clamp(vehicle.kerbIntensity || 0.70, 0.35, 1.25);
                        const freqHz = vehicle.kerbFreqHz > 4 ? vehicle.kerbFreqHz : (absMs / 0.52);
                        const ribPeriodMs = clamp(Math.round(1000 / Math.max(6, freqHz)), 46, 130);
                        if (now - lastHapticMs >= ribPeriodMs) {
                            lastHapticMs = now;
                            navigator.vibrate(Math.round((vehicle.kerbSausage ? 18 : 13) + kerbInt * 12));
                        }
                        return;
                    }

                    if ((vehicle.offroadWheelCount || 0) >= 2 && absMs > 3.5) {
                        const grassPeriodMs = clamp(Math.round(195 - absMs * 3.0), 95, 185);
                        if (now - lastHapticMs >= grassPeriodMs) {
                            lastHapticMs = now;
                            const frac = clamp((vehicle.offroadWheelCount || 2) / 4.0, 0.4, 1.0);
                            navigator.vibrate(Math.round(11 + frac * 10));
                        }
                        return;
                    }

                    if (vehicle.isPowerBrake && (vehicle.rpmNorm || 0) > 0.42) {
                        if (now - lastHapticMs >= 100) {
                            lastHapticMs = now;
                            navigator.vibrate(14);
                        }
                    }
                }
            });

            document.addEventListener("visibilitychange", () => {
                if (document.hidden) {
                    stopVibrationNow();
                    clearWheelFeedback();
                    silencePitAudio();
                    if (touchCtrl && typeof touchCtrl.reset === "function") touchCtrl.reset();
                    if (audio && audio.ac && audio.ac.state === "running") {
                        try { audio.ac.suspend(); } catch (e) {}
                    }
                } else if (audio && audio.ac && audio.ac.state === "suspended" && audio.unlocked) {
                    try { audio.ac.resume(); } catch (e) {}
                }
            });

            function renderLapHistory() {
                for (let i = 0; i < 3; i++) {
                    if (lastLapEls[i]) {
                        lastLapEls[i].textContent = recentLaps[i] !== undefined ? formatTime(recentLaps[i]) : "--:--.-";
                    }
                }
                if (bestLapEl) {
                    bestLapEl.textContent = bestSessionLap !== null ? formatTime(bestSessionLap) : "--:--.-";
                }
            }
            renderLapHistory();

            sim.bus.on("race:lapCompleted", (ev) => {
                const finishedSec = (ev && Number.isFinite(ev.lapTime) && ev.lapTime > 10)
                    ? ev.lapTime
                    : lastSeenLapSec;
                if (finishedSec > 10) {
                    recentLaps.unshift(finishedSec);
                    if (recentLaps.length > 3) recentLaps.length = 3;
                    if (typeof sim.state.recordBestLap === "function" && activeTrackId && activeVehId) {
                        sim.state.recordBestLap(activeTrackId, activeVehId, finishedSec, sessionMaxSpeedKmh);
                    }
                }
                if (ev && Number.isFinite(ev.bestLap) && ev.bestLap > 10) bestSessionLap = ev.bestLap;
                else if (finishedSec > 10 && (bestSessionLap === null || finishedSec < bestSessionLap)) bestSessionLap = finishedSec;
                lastSeenLapSec = 0;
                renderLapHistory();
            });

            sim.registerModule({
                name: "LapTimePreciseTracker",
                fixedUpdate() {
                    if (!vehicle) return;
                    if (vehicle.lapTime > 0.1) lastSeenLapSec = vehicle.lapTime;
                    if (Number.isFinite(vehicle.speedKmh) && vehicle.speedKmh > sessionMaxSpeedKmh) {
                        sessionMaxSpeedKmh = vehicle.speedKmh;
                    }
                }
            });

            // =========================================================================
            // SELECTOR MODERNO DE CIRCUITOS (4 PISTAS + TRAZADO SVG + 2 MODOS DE JUEGO)
            // =========================================================================
            const tsSelectedCarBadge = document.getElementById("tsSelectedCarBadge");
            const btnModeVsAi        = document.getElementById("btnModeVsAi");
            const btnModeTimeTrial   = document.getElementById("btnModeTimeTrial");
            const tsTrackTabs        = document.getElementById("tsTrackTabs");
            const tsTrackTag         = document.getElementById("tsTrackTag");
            const tsTrackDiff        = document.getElementById("tsTrackDiff");
            const tsSvgShadow        = document.getElementById("tsSvgShadow");
            const tsSvgGlow          = document.getElementById("tsSvgGlow");
            const tsSvgPath          = document.getElementById("tsSvgPath");
            const tsSvgStartHalo     = document.getElementById("tsSvgStartHalo");
            const tsSvgStartDot      = document.getElementById("tsSvgStartDot");
            const tsSvgDirArrow      = document.getElementById("tsSvgDirArrow");
            const tsTrackName        = document.getElementById("tsTrackName");
            const tsTrackSub         = document.getElementById("tsTrackSub");
            const tsTrackDesc        = document.getElementById("tsTrackDesc");
            const tsStatLen          = document.getElementById("tsStatLen");
            const tsStatCorners      = document.getElementById("tsStatCorners");
            const tsStatElev         = document.getElementById("tsStatElev");
            const tsStatBest         = document.getElementById("tsStatBest");
            const tsAiConfigRow      = document.getElementById("tsAiConfigRow");
            const tsGhostConfigRow   = document.getElementById("tsGhostConfigRow");
            const btnTsAiEasy        = document.getElementById("btnTsAiEasy");
            const btnTsAiMed         = document.getElementById("btnTsAiMed");
            const btnTsAiPro         = document.getElementById("btnTsAiPro");
            const btnTsGhostToggle   = document.getElementById("btnTsGhostToggle");

            function renderTrackSelector() {
                const tracks = trackRegistry.list();
                const selTid = sim.state.get("selectedTrackId") || (tracks[0] && tracks[0].id) || "monza_gp";
                const spec = trackRegistry.get(selTid) || tracks[0];
                if (!spec) return;
                activeTrackSpec = spec;

                const selVid = sim.state.get("selectedVehicleId") || "ferrari_f40";
                const vSpec = vehicleRegistry.get(selVid) || vehicleRegistry.get("ferrari_f40");
                if (tsSelectedCarBadge && vSpec) {
                    const baseName = vSpec.name || [vSpec.maker, vSpec.model].filter(Boolean).join(" ") || selVid;
                    const vTitle = `${baseName}${vSpec.year ? (" '" + String(vSpec.year).slice(-2)) : ""}`;
                    tsSelectedCarBadge.textContent = "▸ " + vTitle;
                }

                // 1. Tabs de los 4 circuitos
                if (tsTrackTabs) {
                    tsTrackTabs.innerHTML = "";
                    tracks.forEach((tr) => {
                        const btn = document.createElement("button");
                        btn.type = "button";
                        btn.className = "gt-ts-tab" + (tr.id === spec.id ? " active" : "");
                        btn.style.setProperty("--ts-accent", tr.accentColor || "#ef4444");
                        const kmTxt = ((tr.lengthM || 4000) / 1000).toFixed(2) + " km";
                        btn.innerHTML = `<span class="gt-ts-tab-name">${tr.shortName || tr.name}</span><span class="gt-ts-tab-meta">${kmTxt} • ${tr.corners || 12}C</span>`;
                        btn.addEventListener("click", () => {
                            audio.playUiClick();
                            sim.state.set("selectedTrackId", tr.id, true);
                            renderTrackSelector();
                        });
                        tsTrackTabs.appendChild(btn);
                    });
                }

                // 2. Trazado SVG + flecha de largada + paleta
                const accent = spec.accentColor || "#ef4444";
                const dPath = spec.svgPath || "";
                if (tsSvgShadow) tsSvgShadow.setAttribute("d", dPath);
                if (tsSvgGlow) {
                    tsSvgGlow.setAttribute("d", dPath);
                    tsSvgGlow.setAttribute("stroke", accent);
                }
                if (tsSvgPath) tsSvgPath.setAttribute("d", dPath);
                if (Array.isArray(spec.svgStart) && spec.svgStart.length >= 2) {
                    const [sx, sy] = spec.svgStart;
                    if (tsSvgStartHalo) { tsSvgStartHalo.setAttribute("cx", sx); tsSvgStartHalo.setAttribute("cy", sy); }
                    if (tsSvgStartDot)  { tsSvgStartDot.setAttribute("cx", sx);  tsSvgStartDot.setAttribute("cy", sy); }
                    if (tsSvgDirArrow && Array.isArray(spec.svgNext)) {
                        const dx = spec.svgNext[0] - sx;
                        const dy = spec.svgNext[1] - sy;
                        const len = Math.hypot(dx, dy) || 1;
                        const ux = dx / len, uy = dy / len;
                        tsSvgDirArrow.setAttribute("x1", (sx + ux * 6).toFixed(1));
                        tsSvgDirArrow.setAttribute("y1", (sy + uy * 6).toFixed(1));
                        tsSvgDirArrow.setAttribute("x2", (sx + ux * 22).toFixed(1));
                        tsSvgDirArrow.setAttribute("y2", (sy + uy * 22).toFixed(1));
                    }
                }

                // 3. Ficha técnica del circuito + Récord guardado
                if (tsTrackTag)    tsTrackTag.textContent = spec.tag || "CIRCUITO GP";
                if (tsTrackDiff)   tsTrackDiff.textContent = spec.difficulty || "PRO";
                if (tsTrackName)   tsTrackName.textContent = spec.name || "Autódromo Veloz GP";
                if (tsTrackSub)    tsTrackSub.textContent = `${spec.country || "Circuito ONK"} • ${spec.style || spec.pitLabel || "Boxes Activos"}`;
                if (tsTrackDesc)   tsTrackDesc.textContent = spec.description || "";
                if (tsStatLen)     tsStatLen.textContent = `${Number(spec.lengthM || 5793).toLocaleString("es-AR")} m`;
                if (tsStatCorners) tsStatCorners.textContent = String(spec.corners || 11);
                if (tsStatElev)    tsStatElev.textContent = `+${spec.elevationM || 0} m`;

                const savedBest = (typeof sim.state.getBestLap === "function")
                    ? sim.state.getBestLap(spec.id, selVid)
                    : null;
                if (tsStatBest) {
                    tsStatBest.textContent = (savedBest && savedBest.timeSec > 0) ? formatTime(savedBest.timeSec) : "--:--.-";
                }

                // 4. Modo de Juego (1: Contra Reloj [principal] | 2: Jugador vs IA)
                const rMode = sim.state.get("raceMode") || "time_trial";
                const isVsAi = rMode === "vs_ai";
                if (btnModeVsAi) {
                    btnModeVsAi.classList.toggle("active", isVsAi);
                    btnModeVsAi.classList.remove("tt");
                }
                if (btnModeTimeTrial) {
                    btnModeTimeTrial.classList.toggle("active", !isVsAi);
                    btnModeTimeTrial.classList.toggle("tt", !isVsAi);
                }
                if (tsAiConfigRow)    tsAiConfigRow.classList.toggle("hidden", !isVsAi);
                if (tsGhostConfigRow) tsGhostConfigRow.classList.toggle("hidden", isVsAi);

                const aiLvl = isVsAi ? (sim.state.get("aiRivalLevel") !== "off" ? sim.state.get("aiRivalLevel") : (sim.state.get("aiRivalLastDiff") || "medium")) : "off";
                if (btnTsAiEasy) btnTsAiEasy.className = "gt-seg-btn" + (aiLvl === "easy"   ? " active easy" : "");
                if (btnTsAiMed)  btnTsAiMed.className  = "gt-seg-btn" + (aiLvl === "medium" ? " active" : "");
                if (btnTsAiPro)  btnTsAiPro.className  = "gt-seg-btn" + (aiLvl === "pro"    ? " active pro" : "");

                const gOn = sim.state.get("ghostEnabled") !== false;
                if (btnTsGhostToggle) {
                    btnTsGhostToggle.textContent = gOn ? "ON" : "OFF";
                    btnTsGhostToggle.classList.toggle("on", gOn);
                }
                if (btnStartTrack) {
                    btnStartTrack.textContent = isVsAi ? "⚔️ CORRER VS IA" : "⏱️ INICIAR CONTRA RELOJ";
                }
            }

            if (btnModeVsAi) {
                btnModeVsAi.addEventListener("click", () => {
                    audio.playUiClick();
                    const lastDiff = sim.state.get("aiRivalLastDiff") || "medium";
                    sim.state.set("raceMode", "vs_ai", true);
                    sim.state.set("aiRivalLevel", lastDiff, true);
                    renderTrackSelector();
                });
            }
            if (btnModeTimeTrial) {
                btnModeTimeTrial.addEventListener("click", () => {
                    audio.playUiClick();
                    sim.state.set("raceMode", "time_trial", true);
                    sim.state.set("aiRivalLevel", "off", true);
                    renderTrackSelector();
                });
            }
            const bindTsAiBtn = (btn, lvl) => {
                if (!btn) return;
                btn.addEventListener("click", () => {
                    audio.playUiClick();
                    sim.state.set("raceMode", "vs_ai", true);
                    sim.state.set("aiRivalLevel", lvl, true);
                    renderTrackSelector();
                });
            };
            bindTsAiBtn(btnTsAiEasy, "easy");
            bindTsAiBtn(btnTsAiMed, "medium");
            bindTsAiBtn(btnTsAiPro, "pro");
            if (btnTsGhostToggle) {
                btnTsGhostToggle.addEventListener("click", () => {
                    audio.playUiClick();
                    sim.state.set("ghostEnabled", sim.state.get("ghostEnabled") === false, true);
                    renderTrackSelector();
                });
            }

            function openTrackSelector() {
                sim.state.set("mode", "TRACK_SELECT", false);
                renderTrackSelector();
                if (trackSelectOverlay) trackSelectOverlay.classList.remove("hidden");
            }

            const showroom = new GT.VehicleShowroom({
                sim,
                state: sim.state,
                bus: sim.bus,
                onShowLoading: (pct, msg) => showLoading(pct, msg, false),
                onHideLoading: () => hideLoading(),
                onUiClick: () => audio.playUiClick(),
                onStartTrackSelect: () => openTrackSelector()
            });
            showroom.init(sim.getContext());

            if (GT.CockpitOverlay2D) {
                try {
                    cockpit2D = new GT.CockpitOverlay2D({
                        sim,
                        cameraManager: camMgr,
                        vehicleManager: vehMgr,
                        getVehicle: () => vehicle,
                        isShowroomOpen: () => showroom.isOpen() || isPaused || sim.state.get("mode") !== "RACE"
                    });
                    sim.registerModule(cockpit2D);
                } catch (e) {
                    console.warn("[main] CockpitOverlay2D omitido:", e.message || e);
                    cockpit2D = null;
                }
            }

            const _tmpMat  = new BABYLON.Matrix();
            const _tmpFwd  = new BABYLON.Vector3();
            const _tmpUp   = new BABYLON.Vector3();
            const _tmpEye  = new BABYLON.Vector3();
            const _tmpLook = new BABYLON.Vector3();
            let _streamTick = 0;

            sim.registerModule({
                name: "TrackRuntimeCoordinator",
                update() {
                    if (!trackLoaded || !vehicle || isPaused) return;

                    _streamTick++;
                    if ((_streamTick & 3) === 0 && typeof trackMgr.updateSectorStreaming === "function" && vehicle.chassisNode) {
                        const viewDist = sim.graphics && typeof sim.graphics.getViewDistanceM === "function"
                            ? sim.graphics.getViewDistanceM()
                            : 360;
                        trackMgr.updateSectorStreaming(vehicle.chassisNode.position, viewDist);
                    }

                    const a = sim.state.get("assists") || {};
                    lastBrakeAlert = trackMgr.updateRacingLine(vehicle.trackDistM, vehicle.speedKmh, a.racingLine !== false);

                    const mode = camMgr.getCurrentMode ? camMgr.getCurrentMode() : null;
                    if (activeVehId === "aston_vantage_gte" && mode && mode.id === "cockpit" && vehicle.chassisNode && sim.camera) {
                        const sw = (vehMgr && vehMgr.nodes && vehMgr.nodes.steeringWheel) ? vehMgr.nodes.steeringWheel : null;
                        if (sw && (!sw.isDisposed || !sw.isDisposed())) {
                            const q = vehicle.chassisNode.rotationQuaternion || BABYLON.Quaternion.Identity();
                            q.toRotationMatrix(_tmpMat);
                            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Z, _tmpMat, _tmpFwd);
                            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Y, _tmpMat, _tmpUp);

                            const anchor = sw.getAbsolutePosition();
                            _tmpEye.copyFrom(anchor)
                                .addInPlace(_tmpFwd.scale(-0.46))
                                .addInPlace(_tmpUp.scale(0.22));
                            const pitchRad = -5.8 * Math.PI / 180;
                            _tmpLook.copyFrom(_tmpEye)
                                .addInPlace(_tmpFwd.scale(Math.cos(pitchRad) * 16.0))
                                .addInPlace(_tmpUp.scale(Math.sin(pitchRad) * 16.0));

                            sim.camera.position.copyFrom(_tmpEye);
                            sim.camera.setTarget(_tmpLook);
                        }
                    } else if (activeVehId === "gt_f1_apex" && mode && vehicle.chassisNode && sim.camera) {
                        // Ocultar casco del piloto en vista Cabina para visión 100% despejada sobre volante LCD y Halo
                        const wantHelmetVis = (mode.id !== "cockpit");
                        if (vehMgr && vehMgr.visualAnchor && typeof vehMgr.visualAnchor.getChildMeshes === "function") {
                            const kids = vehMgr.visualAnchor.getChildMeshes(false);
                            for (let ki = 0; ki < kids.length; ki++) {
                                const km = kids[ki];
                                if (km && km.name && km.name.indexOf("Body_Interior") !== -1) {
                                    if (km.isVisible !== wantHelmetVis) km.isVisible = wantHelmetVis;
                                }
                            }
                        }
                        if (mode.id === "cockpit") {
                            const sw = (vehMgr && vehMgr.nodes && vehMgr.nodes.steeringWheel) ? vehMgr.nodes.steeringWheel : null;
                            if (sw && (!sw.isDisposed || !sw.isDisposed())) {
                                const q = vehicle.chassisNode.rotationQuaternion || BABYLON.Quaternion.Identity();
                                q.toRotationMatrix(_tmpMat);
                                BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Z, _tmpMat, _tmpFwd);
                                BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Y, _tmpMat, _tmpUp);

                                const anchor = sw.getAbsolutePosition();
                                _tmpEye.copyFrom(anchor)
                                    .addInPlace(_tmpFwd.scale(-0.34))
                                    .addInPlace(_tmpUp.scale(0.185));
                                const pitchRad = -4.2 * Math.PI / 180;
                                _tmpLook.copyFrom(_tmpEye)
                                    .addInPlace(_tmpFwd.scale(Math.cos(pitchRad) * 18.0))
                                    .addInPlace(_tmpUp.scale(Math.sin(pitchRad) * 18.0));

                                sim.camera.position.copyFrom(_tmpEye);
                                sim.camera.setTarget(_tmpLook);
                                sim.camera.fov = 0.94;
                            }
                        } else if (mode.id === "hood") {
                            // Cámara T-Cam oficial F1 sobre el airbox mirando el Halo, casco blanco/dorado y ruedas delanteras
                            const q = vehicle.chassisNode.rotationQuaternion || BABYLON.Quaternion.Identity();
                            q.toRotationMatrix(_tmpMat);
                            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Z, _tmpMat, _tmpFwd);
                            BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Y, _tmpMat, _tmpUp);

                            _tmpEye.copyFrom(vehicle.chassisNode.position)
                                .addInPlace(_tmpUp.scale(0.46))
                                .addInPlace(_tmpFwd.scale(-0.32));
                            const pitchRad = -6.8 * Math.PI / 180;
                            _tmpLook.copyFrom(_tmpEye)
                                .addInPlace(_tmpFwd.scale(Math.cos(pitchRad) * 18.0))
                                .addInPlace(_tmpUp.scale(Math.sin(pitchRad) * 18.0));

                            sim.camera.position.copyFrom(_tmpEye);
                            sim.camera.setTarget(_tmpLook);
                            sim.camera.fov = 0.94;
                        }
                    } else if (activeVehId === "onoki_gt_v12_r01" && mode && mode.id === "cockpit" && vehicle.chassisNode && sim.camera) {
                        // Vista Cabina GT3 despejada sobre parabrisas/capó ONOKI (cero bloqueo de malla interior opaca)
                        const q = vehicle.chassisNode.rotationQuaternion || BABYLON.Quaternion.Identity();
                        q.toRotationMatrix(_tmpMat);
                        BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Z, _tmpMat, _tmpFwd);
                        BABYLON.Vector3.TransformNormalToRef(BABYLON.Axis.Y, _tmpMat, _tmpUp);

                        _tmpEye.copyFrom(vehicle.chassisNode.position)
                            .addInPlace(_tmpUp.scale(0.45))
                            .addInPlace(_tmpFwd.scale(0.26));
                        const pitchRad = -5.2 * Math.PI / 180;
                        _tmpLook.copyFrom(_tmpEye)
                            .addInPlace(_tmpFwd.scale(Math.cos(pitchRad) * 18.0))
                            .addInPlace(_tmpUp.scale(Math.sin(pitchRad) * 18.0));

                        sim.camera.position.copyFrom(_tmpEye);
                        sim.camera.setTarget(_tmpLook);
                        sim.camera.fov = 0.94;
                    }
                }
            });

            const startRaceLoop = () => {
                try { sim.engine.stopRenderLoop(); } catch (e) {}
                sim.running = true;
                lastRaceTs = performance.now();

                raceLoopFn = () => {
                    if (!sim.running) return;
                    const now = performance.now();
                    const dtMs = Math.min(50, Math.max(1, now - lastRaceTs));
                    lastRaceTs = now;
                    const dt = dtMs / 1000;

                    sim.frameMs = dtMs;
                    sim._fpsSmooth = sim._fpsSmooth * 0.88 + (1000 / dtMs) * 0.12;
                    sim.fps = Math.round(sim._fpsSmooth);

                    if (!isPaused) {
                        sim.physics.step(dt, (fixedDt) => {
                            for (let i = 0; i < sim._modules.length; i++) {
                                const m = sim._modules[i];
                                if (typeof m.fixedUpdate === "function") m.fixedUpdate(fixedDt);
                            }
                        });

                        for (let i = 0; i < sim._modules.length; i++) {
                            const m = sim._modules[i];
                            if (typeof m.update === "function") m.update(dt);
                        }
                    }

                    sim.scene.render();
                };
                sim.engine.runRenderLoop(raceLoopFn);
            };

            const stopRaceLoop = () => {
                sim.running = false;
                stopVibrationNow();
                clearWheelFeedback();
                hideBrakeAlertNow();
                closePitUi();
                if (raceLoopFn) {
                    try { sim.engine.stopRenderLoop(raceLoopFn); } catch (e) {}
                    raceLoopFn = null;
                }
                if (cockpit2D && typeof cockpit2D._deactivate === "function" && vehicle) {
                    try { cockpit2D._deactivate(vehicle); } catch (e) {}
                }
            };

            const onViewportEvent = () => {
                syncFullscreenButtons();
                if (sim.running && sim.graphics && typeof sim.graphics.syncCanvasSize === "function") {
                    sim.graphics.syncCanvasSize(false);
                }
            };
            window.addEventListener("resize", onViewportEvent, { passive: true });
            window.addEventListener("orientationchange", () => setTimeout(onViewportEvent, 160), { passive: true });
            document.addEventListener("fullscreenchange", () => setTimeout(onViewportEvent, 140));
            document.addEventListener("webkitfullscreenchange", () => setTimeout(onViewportEvent, 140));

            // Botones globales de Pantalla Completa (arriba a la derecha en Garaje, Selector y Pista) + guía iPhone
            const bindFsBtn = (id) => {
                const btn = document.getElementById(id);
                if (!btn) return;
                btn.addEventListener("click", () => {
                    if (audio && typeof audio.playUiClick === "function") audio.playUiClick();
                    toggleFullscreen();
                });
            };
            bindFsBtn("btnTsFullscreen");
            bindFsBtn("btnHudFullscreen");

            const iosFsModal = document.getElementById("gtIosFsModal");
            const closeIosFsModal = () => {
                if (audio && typeof audio.playUiClick === "function") audio.playUiClick();
                if (iosFsModal) iosFsModal.classList.add("hidden");
            };
            const iosFsCloseX = document.getElementById("gtIosFsCloseX");
            const iosFsCloseBtn = document.getElementById("gtIosFsCloseBtn");
            if (iosFsCloseX) iosFsCloseX.addEventListener("click", closeIosFsModal);
            if (iosFsCloseBtn) iosFsCloseBtn.addEventListener("click", closeIosFsModal);
            if (iosFsModal) {
                iosFsModal.addEventListener("click", (ev) => {
                    if (ev.target === iosFsModal) closeIosFsModal();
                });
            }
            syncFullscreenButtons();

            async function launchRaceOnTrack() {
                if (isLoadingRace) return;
                isLoadingRace = true;

                const targetTid = sim.state.get("selectedTrackId") || "monza_gp";
                const targetTrackSpec = trackRegistry.get(targetTid) || trackRegistry.get("monza_gp") || allTracks[0];
                activeTrackSpec = targetTrackSpec;

                if (trackSelectOverlay) trackSelectOverlay.classList.add("hidden");
                showLoading(12, `Preparando ${targetTrackSpec.name}...`, false);

                try {
                    const vid = ALLOWED_VEHICLES.has(sim.state.get("selectedVehicleId"))
                        ? sim.state.get("selectedVehicleId")
                        : "ferrari_f40";
                    const spec = vehicleRegistry.get(vid) || vehicleRegistry.get("ferrari_f40");
                    const paintId = (spec.modelAsset && spec.modelAsset.defaultPaintId)
                        ? spec.modelAsset.defaultPaintId
                        : ((vid === "aston_vantage_gte" || vid === "gt_f1_apex" || vid === "onoki_gt_v12_r01") ? "factory_livery" : "rosso_corsa");

                    sim.state.set("selectedVehicleId", vid, true);
                    sim.state.set("selectedPaintId", paintId, true);

                    const needTrackBuild = !trackLoaded || activeTrackId !== targetTrackSpec.id;
                    const needVehBuild = !vehicle || activeVehId !== vid;

                    if (needTrackBuild) {
                        if (trackLoaded) {
                            stopRaceLoop();
                            if (GT.TrackSceneryBuilder && typeof GT.TrackSceneryBuilder.dispose === "function") {
                                GT.TrackSceneryBuilder.dispose();
                            }
                        }

                        showLoading(24, `Construyendo ${targetTrackSpec.shortName} y calle de boxes...`);
                        await trackMgr.loadTrack(targetTrackSpec, (m) => showLoading(42, m), spec);

                        showLoading(54, "Construyendo tribunas, puentes y entorno GP...");
                        const sceneryReady = await ensureTrackSceneryScript();
                        if (sceneryReady && GT.TrackSceneryBuilder && typeof GT.TrackSceneryBuilder.build === "function") {
                            try {
                                GT.TrackSceneryBuilder.build(trackMgr, sim.scene);
                            } catch (scErr) {
                                console.warn("[main] TrackSceneryBuilder omitido:", scErr && scErr.message ? scErr.message : scErr);
                            }
                        }

                        bakeStaticMinimap();
                        activeTrackId = targetTrackSpec.id;
                        trackLoaded = true;
                    }

                    const spawn = trackMgr.getSpawnTransform();

                    if (!vehicle) {
                        showLoading(66, "Configurando física de vehículo y neumáticos...");
                        vehicle = sim.registerModule(new GT.VehiclePhysics(spec, spawn.pos));
                        vehicle.setTrackManager(trackMgr);
                        vehicle.reset(spawn.pos, spawn.heading);
                        sim.getContext().vehiclePhysics = vehicle;

                        showLoading(76, "Cargando modelo 3D del vehículo...");
                        await vehMgr.attachToVehicle(vehicle);

                        audio.setTargetVehicle(vehicle);
                        camMgr.setTargetVehicle(vehicle);
                        activeVehId = vid;
                    } else if (needVehBuild) {
                        showLoading(62, "Cambiando vehículo...");
                        vehicle.spec = spec;
                        for (let i = 0; i < 4; i++) {
                            if (vehicle.wheelState[i] && spec.wheels[i]) vehicle.wheelState[i].spec = spec.wheels[i];
                        }
                        vehicle.setTrackManager(trackMgr);
                        vehicle.bestLap = null;
                        vehicle.lap = 1;
                        vehicle.reset(spawn.pos, spawn.heading);
                        sim.getContext().vehiclePhysics = vehicle;

                        showLoading(74, "Cargando modelo 3D del vehículo...");
                        await vehMgr.attachToVehicle(vehicle);
                        activeVehId = vid;

                        if (typeof trackMgr.computeAdaptiveRacingLine === "function") trackMgr.computeAdaptiveRacingLine(spec);
                        audio.setTargetVehicle(vehicle);
                        camMgr.setTargetVehicle(vehicle);
                    } else {
                        vehicle.setTrackManager(trackMgr);
                        vehicle.bestLap = null;
                        vehicle.lap = 1;
                        vehicle.reset(spawn.pos, spawn.heading);
                    }

                    // Configurar Sombra de Mejor Vuelta (Ghost) y Rival IA (mismo auto)
                    if (ghostMgr) {
                        ghostMgr.setContext(activeTrackId, spec);
                        ghostMgr.setEnabled(sim.state.get("ghostEnabled") !== false);
                    }
                    const wantRaceMode = sim.state.get("raceMode") || "time_trial";
                    const wantAiLevel = wantRaceMode === "time_trial"
                        ? "off"
                        : (sim.state.get("aiRivalLevel") !== "off" ? sim.state.get("aiRivalLevel") : (sim.state.get("aiRivalLastDiff") || "medium"));
                    sim.state.set("aiRivalLevel", wantAiLevel, true);
                    if (aiRival) {
                        if (wantAiLevel !== "off") showLoading(81, `Preparando Rival IA (${wantAiLevel.toUpperCase()})...`);
                        await aiRival.setContext(trackMgr, spec, wantAiLevel);
                    }

                    recentLaps = [];
                    bestSessionLap = null;
                    lastSeenLapSec = 0;
                    sessionMaxSpeedKmh = 0;
                    lastBrakeAlert = null;
                    renderLapHistory();
                    syncReverseButton(false);
                    hideBrakeAlertNow();
                    closePitUi();

                    const yieldFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

                    if (vid === "ferrari_f40" && cockpit2D && typeof cockpit2D.preload === "function") {
                        showLoading(87, "Cargando vista de cabina...");
                        await yieldFrame();
                        await cockpit2D.preload("ferrari_f40");
                        if (typeof cockpit2D.warmUp === "function") cockpit2D.warmUp("ferrari_f40");
                    }

                    showLoading(93, "Compilando shaders y gráficos en GPU...");
                    await yieldFrame();
                    sim.scene.activeCamera = sim.camera;
                    sim.graphics.syncCanvasSize(true);
                    if (typeof trackMgr.updateSectorStreaming === "function" && vehicle && vehicle.chassisNode) {
                        trackMgr.updateSectorStreaming(vehicle.chassisNode.position, sim.graphics.getViewDistanceM(), true);
                    }

                    isPaused = false;
                    sim.state.set("mode", "RACE", false);
                    if (hudMenuModal) hudMenuModal.classList.add("hidden");
                    if (pauseModal)   pauseModal.classList.add("hidden");
                    syncHudVisibility();
                    syncPauseModal();
                    if (driveHud) driveHud.classList.remove("hidden");

                    const curAssists = sim.state.get("assists") || {};
                    if (typeof trackMgr.updateRacingLine === "function") {
                        lastBrakeAlert = trackMgr.updateRacingLine(vehicle.trackDistM, vehicle.speedKmh, curAssists.racingLine !== false);
                    }

                    startRaceLoop();
                    startHudTicker();
                    await waitForSceneGpuReady(sim.scene, 3);
                    if (vid === "ferrari_f40" && cockpit2D && typeof cockpit2D.warmUpMirrorGpu === "function") {
                        await cockpit2D.warmUpMirrorGpu(vehicle);
                    }
                    if (sim.graphics && typeof sim.graphics.refreshEnvironmentIBL === "function") {
                        sim.graphics.refreshEnvironmentIBL();
                    }
                    if (sim.graphics && typeof sim.graphics.freezeStaticMaterialsAfterReady === "function") {
                        sim.graphics.freezeStaticMaterialsAfterReady(sim.scene);
                    }

                    window.dispatchEvent(new Event("resize"));
                    audio.unlock();
                    if (typeof audio.setRaceAudioActive === "function") audio.setRaceAudioActive(true);
                    showLoading(100, "Listo");
                    hideLoading();
                } catch (err) {
                    window.__gtBootError(err && err.message ? err.message : String(err));
                } finally {
                    isLoadingRace = false;
                }
            }

            if (btnBackToGarage) {
                btnBackToGarage.addEventListener("click", () => {
                    audio.playUiClick();
                    if (trackSelectOverlay) trackSelectOverlay.classList.add("hidden");
                    sim.state.set("mode", "GARAGE", false);
                    showroom.open({ vehicleId: sim.state.get("selectedVehicleId") });
                });
            }
            if (btnStartTrack) {
                btnStartTrack.addEventListener("click", () => {
                    audio.playUiClick();
                    launchRaceOnTrack();
                });
            }

            const btnCam    = document.getElementById("btnCam");
            const btnCamTxt = document.getElementById("btnCamTxt");
            const syncCamBtn = () => {
                if (!camMgr.getCurrentMode) return;
                const lbl = cleanCamLabel(camMgr.getCurrentMode().label);
                if (btnCamTxt) btnCamTxt.textContent = lbl;
                else if (btnCam) btnCam.textContent = lbl;
            };
            syncCamBtn();
            if (btnCam) {
                btnCam.addEventListener("click", () => {
                    audio.playUiClick();
                    camMgr.cycleMode();
                    syncCamBtn();
                });
            }
            sim.bus.on("camera:changed", syncCamBtn);

            const btnHudMenu          = document.getElementById("btnHudMenu");
            const hudMenuModal        = document.getElementById("hudMenuModal");
            const btnCloseHudMenu     = document.getElementById("btnCloseHudMenu");
            const btnCloseHudMenuFoot = document.getElementById("btnCloseHudMenuFoot");
            const btnTogWheels        = document.getElementById("btnTogWheels");
            const btnTogSpeed         = document.getElementById("btnTogSpeed");
            const btnTogPitHud        = document.getElementById("btnTogPitHud");
            const btnTogMap           = document.getElementById("btnTogMap");
            const btnTogGhostHud      = document.getElementById("btnTogGhostHud");

            const aiBattlePill        = document.getElementById("aiBattlePill");
            const aiBattlePos         = document.getElementById("aiBattlePos");
            const aiBattleLbl         = document.getElementById("aiBattleLbl");
            const aiBattleGap         = document.getElementById("aiBattleGap");

            function patchHudSafe(partial) {
                if (typeof sim.state.patchHud === "function") {
                    sim.state.patchHud(partial);
                } else {
                    const prev = sim.state.get("hud") || { wheelsPhysics: true, speedGear: true, pitStatus: true, minimap: true };
                    sim.state.set("hud", { ...prev, ...partial }, true);
                }
            }

            function setElVisible(el, visible) {
                if (!el) return;
                el.classList.toggle("hidden", !visible);
                el.style.display = visible ? "" : "none";
            }

            function syncHudVisibility() {
                const h = sim.state.get("hud") || { wheelsPhysics: true, speedGear: true, pitStatus: true, minimap: true };
                const wOn = h.wheelsPhysics !== false;
                const sOn = h.speedGear !== false;
                const pOn = h.pitStatus !== false;
                const mOn = h.minimap !== false;
                const gOn = sim.state.get("ghostEnabled") !== false;

                setElVisible(surfPanel, wOn);
                setElVisible(hudSpeedBox, sOn);
                setElVisible(hudPitStatusBox, pOn);
                setElVisible(minimapBox, mOn);

                const setT = (b, on) => {
                    if (!b) return;
                    b.textContent = on ? "ON" : "OFF";
                    b.classList.toggle("on", on);
                };
                setT(btnTogWheels, wOn);
                setT(btnTogSpeed, sOn);
                setT(btnTogPitHud, pOn);
                setT(btnTogMap, mOn);
                setT(btnTogGhostHud, gOn);
            }
            syncHudVisibility();

            const closeHudMenu = () => {
                audio.playUiClick();
                if (hudMenuModal) hudMenuModal.classList.add("hidden");
            };

            if (btnHudMenu && hudMenuModal) {
                btnHudMenu.addEventListener("click", () => {
                    audio.playUiClick();
                    if (pauseModal) pauseModal.classList.add("hidden");
                    syncHudVisibility();
                    hudMenuModal.classList.remove("hidden");
                });
            }
            if (btnCloseHudMenu)     btnCloseHudMenu.addEventListener("click", closeHudMenu);
            if (btnCloseHudMenuFoot) btnCloseHudMenuFoot.addEventListener("click", closeHudMenu);
            if (hudMenuModal) {
                hudMenuModal.addEventListener("click", (ev) => {
                    if (ev.target === hudMenuModal) closeHudMenu();
                });
            }

            if (btnTogWheels)   btnTogWheels.addEventListener("click",   () => { audio.playUiClick(); patchHudSafe({ wheelsPhysics: (sim.state.get("hud") || {}).wheelsPhysics === false }); syncHudVisibility(); });
            if (btnTogSpeed)    btnTogSpeed.addEventListener("click",    () => { audio.playUiClick(); patchHudSafe({ speedGear: (sim.state.get("hud") || {}).speedGear === false }); syncHudVisibility(); });
            if (btnTogPitHud)   btnTogPitHud.addEventListener("click",   () => { audio.playUiClick(); patchHudSafe({ pitStatus: (sim.state.get("hud") || {}).pitStatus === false }); syncHudVisibility(); });
            if (btnTogMap)      btnTogMap.addEventListener("click",      () => { audio.playUiClick(); patchHudSafe({ minimap: (sim.state.get("hud") || {}).minimap === false }); syncHudVisibility(); });
            if (btnTogGhostHud) btnTogGhostHud.addEventListener("click", () => { audio.playUiClick(); sim.state.set("ghostEnabled", sim.state.get("ghostEnabled") === false, true); syncHudVisibility(); syncPauseModal(); });

            const btnPause         = document.getElementById("btnPause");
            const pauseModal       = document.getElementById("pauseModal");
            const btnClosePauseX   = document.getElementById("btnClosePauseX");
            const btnResumeRace    = document.getElementById("btnResumeRace");
            const pauseModeTag     = document.getElementById("pauseModeTag");
            const pauseTrackTitle  = document.getElementById("pauseTrackTitle");
            const pauseCarTitle    = document.getElementById("pauseCarTitle");
            const pStatBest        = document.getElementById("pStatBest");
            const pStatMaxSpd      = document.getElementById("pStatMaxSpd");
            const pStatLap         = document.getElementById("pStatLap");
            const pStatPosLbl      = document.getElementById("pStatPosLbl");
            const pStatPos         = document.getElementById("pStatPos");
            const btnShareWhatsApp = document.getElementById("btnShareWhatsApp");
            const btnPauseAiOff    = document.getElementById("btnPauseAiOff");
            const btnPauseAiEasy   = document.getElementById("btnPauseAiEasy");
            const btnPauseAiMed    = document.getElementById("btnPauseAiMed");
            const btnPauseAiPro    = document.getElementById("btnPauseAiPro");
            const btnPauseGhost    = document.getElementById("btnPauseGhost");
            const btnPauseTracks   = document.getElementById("btnPauseTracks");
            const btnWearMult      = document.getElementById("btnWearMult");
            const btnTeleportPit   = document.getElementById("btnTeleportPit");
            const btnPauseTrans    = document.getElementById("btnPauseTrans");
            const btnPauseSound    = document.getElementById("btnPauseSound");
            const btnPauseEffects  = document.getElementById("btnPauseEffects");
            const btnPauseMusic    = document.getElementById("btnPauseMusic");
            const btnPauseVib      = document.getElementById("btnPauseVib");
            const btnAbs           = document.getElementById("btnAbs");
            const btnTcs           = document.getElementById("btnTcs");
            const btnAsm           = document.getElementById("btnAsm");
            const btnRacingLine    = document.getElementById("btnRacingLine");
            const btnAiGuide       = document.getElementById("btnAiGuide");
            const btnResetRace     = document.getElementById("btnResetRace");
            const btnPauseGarage   = document.getElementById("btnPauseGarage");
            const mtPaddles        = document.getElementById("mtPaddles");

            function getCurrentWearMult() {
                const s = sim.state.get("settings") || {};
                return (typeof s.wearMult === "number" && Number.isFinite(s.wearMult) && s.wearMult >= 0) ? s.wearMult : 1;
            }

            function buildTelemetrySnapshot() {
                const trSpec = activeTrackSpec || trackRegistry.get(activeTrackId || "monza_gp") || {};
                const vSpec = vehicleRegistry.get(activeVehId || sim.state.get("selectedVehicleId") || "ferrari_f40") || {};
                const trackName = trSpec.name || "Autódromo Veloz GP";
                const trackLenM = trSpec.lengthM || 5793;
                const baseCarName = vSpec.name || [vSpec.maker, vSpec.model].filter(Boolean).join(" ") || "Ferrari F40";
                const carName = `${baseCarName}${vSpec.year ? (" '" + String(vSpec.year).slice(-2)) : ""}`;
                const savedBest = (typeof sim.state.getBestLap === "function")
                    ? sim.state.getBestLap(trSpec.id, vSpec.id)
                    : null;
                const bestSec = (bestSessionLap !== null && savedBest && savedBest.timeSec > 0)
                    ? Math.min(bestSessionLap, savedBest.timeSec)
                    : (bestSessionLap !== null ? bestSessionLap : (savedBest && savedBest.timeSec > 0 ? savedBest.timeSec : null));
                const maxKmh = Math.round(Math.max(sessionMaxSpeedKmh, (savedBest && savedBest.maxSpeedKmh) ? savedBest.maxSpeedKmh : 0));
                const curLap = vehicle ? (vehicle.lap || 1) : 1;
                const curLapSec = vehicle ? (vehicle.lapTime || 0) : 0;
                const aiLvl = sim.state.get("aiRivalLevel") || "off";
                const battle = (aiRival && vehicle) ? aiRival.getBattleStatus(vehicle) : { active: false };
                return { trackName, trackLenM, carName, bestSec, maxKmh, curLap, curLapSec, aiLvl, battle };
            }

            function shareTelemetryWhatsApp() {
                const snap = buildTelemetrySnapshot();
                const bestStr = snap.bestSec !== null
                    ? formatTime(snap.bestSec)
                    : (snap.curLapSec > 2 ? `${formatTime(snap.curLapSec)} (en curso)` : "Sin vuelta cerrada aún");
                let modeLine = "⏱ Modo: Jugador vs Contra Reloj";
                if (snap.battle && snap.battle.active) {
                    const gapAbs = Math.abs(snap.battle.gapSec || 0).toFixed(1);
                    const sign = snap.battle.playerPos === 1 ? `-${gapAbs}s` : `+${gapAbs}s`;
                    modeLine = `⚔ Modo: Jugador vs IA (${snap.battle.levelLabel}) · P${snap.battle.playerPos} (${sign})`;
                }
                const playUrl = "https://enzocestari.github.io/GTSIMULATOR/";
                const msg = [
                    "★ *GTsimulation • Telemetría Oficial*",
                    `▸ Circuito: *${snap.trackName}* (${Number(snap.trackLenM).toLocaleString("es-AR")} m)`,
                    `▸ Auto: *${snap.carName}*`,
                    `⏱ Mejor Vuelta: *${bestStr}*`,
                    `⚡ Vel. Máxima: *${snap.maxKmh} km/h*`,
                    modeLine,
                    "",
                    "¿Podés bajar mi tiempo? Jugá gratis desde el celu:",
                    playUrl
                ].join("\n");

                try {
                    if (navigator && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                        navigator.clipboard.writeText(msg).catch(() => {});
                    }
                } catch (e) {}

                const waUrl = "https://api.whatsapp.com/send?text=" + encodeURIComponent(msg);
                try {
                    window.open(waUrl, "_blank", "noopener,noreferrer");
                } catch (e) {
                    window.location.href = waUrl;
                }

                if (btnShareWhatsApp) {
                    const orig = btnShareWhatsApp.innerHTML;
                    btnShareWhatsApp.innerHTML = "<span>✓ LISTO PARA WHATSAPP · COPIADO</span>";
                    setTimeout(() => { btnShareWhatsApp.innerHTML = orig; }, 2200);
                }
            }

            function syncPauseModal() {
                const snap = buildTelemetrySnapshot();
                if (pauseTrackTitle) pauseTrackTitle.textContent = snap.trackName;
                if (pauseCarTitle)   pauseCarTitle.textContent = snap.carName;
                if (pauseModeTag) {
                    pauseModeTag.textContent = snap.aiLvl !== "off"
                        ? ("VS IA • " + (snap.battle.levelLabel || snap.aiLvl.toUpperCase()))
                        : "CONTRA RELOJ";
                }
                if (pStatBest)   pStatBest.textContent = snap.bestSec !== null ? formatTime(snap.bestSec) : "--:--.-";
                if (pStatMaxSpd) pStatMaxSpd.textContent = `${Math.round(sessionMaxSpeedKmh || snap.maxKmh)} km/h`;
                if (pStatLap)    pStatLap.textContent = String(snap.curLap);
                if (pStatPosLbl && pStatPos) {
                    if (snap.battle && snap.battle.active) {
                        pStatPosLbl.textContent = "VS IA";
                        pStatPos.textContent = `P${snap.battle.playerPos}`;
                        pStatPos.style.color = snap.battle.playerPos === 1 ? "#4ade80" : "#f87171";
                    } else {
                        pStatPosLbl.textContent = "GHOST";
                        const hasGh = ghostMgr && ghostMgr.hasGhost();
                        pStatPos.textContent = hasGh ? "ACTIVO" : "LISTO";
                        pStatPos.style.color = "#38bdf8";
                    }
                }

                // Selector en vivo de Rival IA (OFF / NOV / EXP / PRO)
                const aiLvl = sim.state.get("aiRivalLevel") || "off";
                if (btnPauseAiOff)  btnPauseAiOff.className  = "gt-seg-btn" + (aiLvl === "off"    ? " active" : "");
                if (btnPauseAiEasy) btnPauseAiEasy.className = "gt-seg-btn" + (aiLvl === "easy"   ? " active easy" : "");
                if (btnPauseAiMed)  btnPauseAiMed.className  = "gt-seg-btn" + (aiLvl === "medium" ? " active" : "");
                if (btnPauseAiPro)  btnPauseAiPro.className  = "gt-seg-btn" + (aiLvl === "pro"    ? " active pro" : "");

                const gOn = sim.state.get("ghostEnabled") !== false;
                if (btnPauseGhost) {
                    btnPauseGhost.textContent = gOn ? "ON" : "OFF";
                    btnPauseGhost.classList.toggle("on", gOn);
                }

                const wm = getCurrentWearMult();
                if (btnWearMult) {
                    btnWearMult.textContent = wm === 0 ? "OFF" : ("x" + wm);
                    btnWearMult.classList.toggle("on", wm > 0);
                }
                if (btnTeleportPit) {
                    const pitOk = !!(trackMgr && trackMgr.pitConfig && trackMgr.pitConfig.enabled);
                    btnTeleportPit.disabled = !pitOk;
                    btnTeleportPit.style.opacity = pitOk ? "1" : "0.45";
                }

                const mode = sim.state.get("transmission") || "AT";
                if (btnPauseTrans) {
                    btnPauseTrans.textContent = mode === "MT" ? "MANUAL (MT)" : "AUTO (AT)";
                    btnPauseTrans.classList.toggle("on", mode === "MT");
                }
                if (mtPaddles) mtPaddles.classList.toggle("hidden", mode !== "MT");

                const s = sim.state.get("settings") || { sound: true, effects: true, music: true, vibration: true };
                const setOnOff = (b, v) => {
                    if (!b) return;
                    const on = v !== false;
                    b.textContent = on ? "ON" : "OFF";
                    b.classList.toggle("on", on);
                };
                setOnOff(btnPauseSound, s.sound);
                setOnOff(btnPauseEffects, s.effects);
                setOnOff(btnPauseMusic, s.music);
                setOnOff(btnPauseVib, s.vibration);

                const a = sim.state.get("assists") || {};
                if (btnAbs) { btnAbs.textContent = "ABS: " + (a.abs ? "ON" : "OFF"); btnAbs.classList.toggle("on", !!a.abs); }
                if (btnTcs) { btnTcs.textContent = "TCS: " + (a.tcs || 0) + "%"; btnTcs.classList.toggle("on", (a.tcs || 0) > 0); }
                if (btnAsm) { btnAsm.textContent = "ESC: " + (a.asm || 0) + "%"; btnAsm.classList.toggle("on", (a.asm || 0) > 0); }
                if (btnRacingLine) setOnOff(btnRacingLine, a.racingLine !== false);
                if (btnAiGuide) {
                    const g = a.aiGuide || 0;
                    btnAiGuide.textContent = g > 0 ? (g + "%") : "OFF";
                    btnAiGuide.classList.toggle("on", g > 0);
                }
            }
            syncPauseModal();

            if (btnShareWhatsApp) {
                btnShareWhatsApp.addEventListener("click", () => {
                    audio.playUiClick();
                    shareTelemetryWhatsApp();
                });
            }

            const bindPauseAiBtn = (btn, lvl) => {
                if (!btn) return;
                btn.addEventListener("click", () => {
                    audio.playUiClick();
                    sim.state.set("raceMode", lvl === "off" ? "time_trial" : "vs_ai", true);
                    sim.state.set("aiRivalLevel", lvl, true);
                    syncPauseModal();
                });
            };
            bindPauseAiBtn(btnPauseAiOff,  "off");
            bindPauseAiBtn(btnPauseAiEasy, "easy");
            bindPauseAiBtn(btnPauseAiMed,  "medium");
            bindPauseAiBtn(btnPauseAiPro,  "pro");

            if (btnPauseGhost) {
                btnPauseGhost.addEventListener("click", () => {
                    audio.playUiClick();
                    sim.state.set("ghostEnabled", sim.state.get("ghostEnabled") === false, true);
                    syncPauseModal();
                    syncHudVisibility();
                });
            }

            function setPaused(paused) {
                isPaused = !!paused;
                if (pauseModal) pauseModal.classList.toggle("hidden", !isPaused);
                if (hudMenuModal && isPaused) hudMenuModal.classList.add("hidden");

                if (isPaused) {
                    if (pitStopModal && !pitStopModal.classList.contains("hidden")) {
                        pitModalSuspendedByPause = true;
                        pitStopModal.classList.add("hidden");
                    }
                    stopVibrationNow();
                    clearWheelFeedback();
                    hideBrakeAlertNow();
                    silencePitAudio();
                    if (touchCtrl && typeof touchCtrl.reset === "function") touchCtrl.reset();
                    if (cockpit2D && typeof cockpit2D._deactivate === "function" && vehicle) {
                        try { cockpit2D._deactivate(vehicle); } catch (e) {}
                    }
                } else if (pitModalSuspendedByPause) {
                    pitModalSuspendedByPause = false;
                    if (vehicle && vehicle.pitStopState === "READY" && pitStopModal) {
                        syncPitModalUi();
                        pitStopModal.classList.remove("hidden");
                    }
                }

                sim.state.set("mode", isPaused ? "PAUSED" : "RACE", false);
                if (typeof audio.setRaceAudioActive === "function") audio.setRaceAudioActive(!isPaused);
                syncPauseModal();
            }

            if (btnPause)       btnPause.addEventListener("click", () => { audio.playUiClick(); setPaused(true); });
            if (btnResumeRace)  btnResumeRace.addEventListener("click", () => { audio.playUiClick(); setPaused(false); });
            if (btnClosePauseX) btnClosePauseX.addEventListener("click", () => { audio.playUiClick(); setPaused(false); });
            if (pauseModal) {
                pauseModal.addEventListener("click", (ev) => {
                    if (ev.target === pauseModal) { audio.playUiClick(); setPaused(false); }
                });
            }

            window.addEventListener("keydown", (ev) => {
                if (ev.repeat) return;
                const mode = sim.state.get("mode");
                if (mode !== "RACE" && mode !== "PAUSED") return;
                if (ev.key === "Escape" || ev.key === "p" || ev.key === "P") {
                    if (hudMenuModal && !hudMenuModal.classList.contains("hidden")) closeHudMenu();
                    else { audio.playUiClick(); setPaused(!isPaused); }
                } else if ((ev.key === "c" || ev.key === "C") && mode === "RACE" && !isPaused) {
                    audio.playUiClick();
                    camMgr.cycleMode();
                    syncCamBtn();
                }
            });

            if (btnWearMult) {
                btnWearMult.addEventListener("click", () => {
                    audio.playUiClick();
                    const cur = getCurrentWearMult();
                    const idx = WEAR_MULT_CYCLE.indexOf(cur);
                    sim.state.patchSettings({ wearMult: WEAR_MULT_CYCLE[(idx + 1) % WEAR_MULT_CYCLE.length] });
                    syncPauseModal();
                });
            }

            if (btnTeleportPit) {
                btnTeleportPit.addEventListener("click", () => {
                    if (!trackMgr || !trackMgr.pitConfig || !trackMgr.pitConfig.enabled) return;
                    audio.playUiClick();
                    closePitUi();
                    if (vehicle && typeof vehicle.teleportToPitEntry === "function") {
                        vehicle.teleportToPitEntry();
                        if (typeof trackMgr.updateSectorStreaming === "function" && vehicle.chassisNode) {
                            trackMgr.updateSectorStreaming(vehicle.chassisNode.position, sim.graphics.getViewDistanceM(), true);
                        }
                    }
                    setPaused(false);
                });
            }

            if (btnPauseTrans) {
                btnPauseTrans.addEventListener("click", () => {
                    audio.playUiClick();
                    sim.state.set("transmission", sim.state.get("transmission") === "MT" ? "AT" : "MT", true);
                    syncPauseModal();
                });
            }

            const bindPauseSetting = (btn, key) => {
                if (!btn) return;
                btn.addEventListener("click", () => {
                    const cur = (sim.state.get("settings") || {})[key] !== false;
                    sim.state.patchSettings({ [key]: !cur });
                    if (key === "vibration" && cur) stopVibrationNow();
                    syncPauseModal();
                    audio.playUiClick();
                });
            };
            bindPauseSetting(btnPauseSound, "sound");
            bindPauseSetting(btnPauseEffects, "effects");
            bindPauseSetting(btnPauseMusic, "music");
            bindPauseSetting(btnPauseVib, "vibration");

            if (btnAbs) btnAbs.addEventListener("click", () => { audio.playUiClick(); sim.state.patchAssists({ abs: !sim.state.get("assists").abs }); syncPauseModal(); });
            if (btnTcs) btnTcs.addEventListener("click", () => { audio.playUiClick(); sim.state.patchAssists({ tcs: ((sim.state.get("assists").tcs || 0) + 20) % 120 }); syncPauseModal(); });
            if (btnAsm) btnAsm.addEventListener("click", () => { audio.playUiClick(); sim.state.patchAssists({ asm: ((sim.state.get("assists").asm || 0) + 20) % 120 }); syncPauseModal(); });
            if (btnRacingLine) {
                btnRacingLine.addEventListener("click", () => {
                    audio.playUiClick();
                    const nextVal = sim.state.get("assists").racingLine === false;
                    sim.state.patchAssists({ racingLine: nextVal });
                    if (!nextVal) hideBrakeAlertNow();
                    if (trackLoaded && vehicle && typeof trackMgr.updateRacingLine === "function") {
                        lastBrakeAlert = trackMgr.updateRacingLine(vehicle.trackDistM, vehicle.speedKmh, nextVal);
                    }
                    syncPauseModal();
                });
            }
            if (btnAiGuide) btnAiGuide.addEventListener("click", () => { audio.playUiClick(); sim.state.patchAssists({ aiGuide: ((sim.state.get("assists").aiGuide || 0) + 25) % 100 }); syncPauseModal(); });

            if (btnResetRace) {
                btnResetRace.addEventListener("click", () => {
                    audio.playUiClick();
                    recentLaps = [];
                    lastSeenLapSec = 0;
                    sessionMaxSpeedKmh = 0;
                    lastBrakeAlert = null;
                    renderLapHistory();
                    syncReverseButton(false);
                    hideBrakeAlertNow();
                    closePitUi();
                    sim.bus.emit("vehicle:reset");
                    setPaused(false);
                });
            }
            if (btnPauseTracks) {
                btnPauseTracks.addEventListener("click", () => {
                    audio.playUiClick();
                    isPaused = false;
                    stopVibrationNow();
                    clearWheelFeedback();
                    hideBrakeAlertNow();
                    closePitUi();
                    if (pauseModal) pauseModal.classList.add("hidden");
                    if (hudMenuModal) hudMenuModal.classList.add("hidden");
                    if (typeof audio.setRaceAudioActive === "function") audio.setRaceAudioActive(false);
                    stopRaceLoop();
                    if (driveHud) driveHud.classList.add("hidden");
                    openTrackSelector();
                });
            }
            if (btnPauseGarage) {
                btnPauseGarage.addEventListener("click", () => {
                    audio.playUiClick();
                    isPaused = false;
                    stopVibrationNow();
                    clearWheelFeedback();
                    hideBrakeAlertNow();
                    closePitUi();
                    if (pauseModal) pauseModal.classList.add("hidden");
                    if (hudMenuModal) hudMenuModal.classList.add("hidden");
                    if (typeof audio.setRaceAudioActive === "function") audio.setRaceAudioActive(false);
                    stopRaceLoop();
                    if (driveHud) driveHud.classList.add("hidden");
                    sim.state.set("mode", "GARAGE", false);
                    showroom.open({ vehicleId: sim.state.get("selectedVehicleId") });
                });
            }

            function startHudTicker() {
                if (hudIntervalId) return;
                hudIntervalId = setInterval(() => {
                    if (!sim.running || !trackLoaded || !vehicle || isPaused || showroom.isOpen()) return;
                    const t = vehicle.getTelemetry();

                    _setText(lapTimeEl, formatTime(t.lapTime));
                    const isRev = t.gear === -1;
                    if (btnReverse && btnReverse._gtRev !== isRev) {
                        btnReverse._gtRev = isRev;
                        syncReverseButton(isRev);
                    }

                    if (hudSpeedBox && !hudSpeedBox.classList.contains("hidden")) {
                        _setText(gearEl, t.gear === -1 ? "R" : (t.gear === 0 ? "N" : String(t.gear)));
                        _setText(kmhEl, String(Math.round(t.speedKmh)));
                        updateRpmLedsAndAssists(t);
                    }

                    // Píldora en vivo de duelo vs Rival IA (P1/P2 + diferencia en segundos)
                    if (aiBattlePill) {
                        const battle = aiRival ? aiRival.getBattleStatus(vehicle) : null;
                        if (battle && battle.active) {
                            aiBattlePill.classList.remove("hidden");
                            if (aiBattlePos) {
                                _setText(aiBattlePos, "P" + battle.playerPos);
                                aiBattlePos.classList.toggle("p2", battle.playerPos !== 1);
                            }
                            if (aiBattleLbl) _setText(aiBattleLbl, "IA " + battle.levelLabel);
                            if (aiBattleGap) {
                                const absS = Math.abs(battle.gapSec || 0).toFixed(1);
                                _setText(aiBattleGap, battle.playerPos === 1 ? `-${absS}s` : `+${absS}s`);
                                _setStyle(aiBattleGap, "color", battle.playerPos === 1 ? "#4ade80" : "#fb7185");
                            }
                        } else {
                            aiBattlePill.classList.add("hidden");
                        }
                    }

                    updatePitStatusHud(t);
                    updatePitBannerUi(t);

                    const assists = sim.state.get("assists") || {};
                    const showBrakeAlert = (assists.racingLine !== false) && (t.gear >= 1) && !t.inPitLane && !t.pitAutopilotActive && (t.pitStopState === "NONE");
                    updateBrakeAlertUi(lastBrakeAlert, showBrakeAlert);

                    if (minimapBox && !minimapBox.classList.contains("hidden")) {
                        drawMinimap(t.x, t.z, vehicle.heading || 0);
                    }

                    if (surfPanel && !surfPanel.classList.contains("hidden")) {
                        let uniqueSurfCount = 0;
                        const firstSurfId = t.wheels[0] ? t.wheels[0].surfaceId : "asphalt_dry";
                        for (let i = 0; i < 4; i++) {
                            const ws = t.wheels[i];
                            if (ws.surfaceId !== firstSurfId) uniqueSurfCount++;
                            const ui = tsWheels[i];
                            const lossPct = Math.max(0, Math.min(100, Math.round((ws.tractionLoss || 0) * 100)));
                            const gripPct = Math.max(0, Math.min(110, Math.round(ws.gripPct !== undefined ? ws.gripPct : 100)));
                            const suspPct = Math.max(0, Math.min(100, Math.round(ws.suspPct || 0)));
                            if (ui.surf) {
                                _setText(ui.surf, ws.surfaceShort || "ASF");
                                _setStyle(ui.surf, "background", ws.surfaceColor || "#94a3b8");
                            }
                            if (ui.grip) {
                                _setText(ui.grip, `G:${gripPct}`);
                                _setStyle(ui.grip, "color", gripPct < 48 ? "#ff4d5a" : (gripPct < 80 ? "#facc15" : "#22e58b"));
                            }
                            if (ui.loss) {
                                _setText(ui.loss, `P:${lossPct}`);
                                _setStyle(ui.loss, "color", lossPct > 35 ? "#ff4d5a" : (lossPct > 12 ? "#facc15" : "#cbd5e1"));
                            }
                            _setText(ui.spd, `${Math.round(ws.wheelSpeedKmh || 0)}`);
                            _setText(ui.susp, `S:${suspPct}`);
                            _setText(ui.force, `${fmtForceKn(ws.fLongN)}/${fmtForceKn(ws.fLatN)}`);
                            if (ui.lossBar) {
                                _setStyle(ui.lossBar, "width", lossPct + "%");
                                _setStyle(ui.lossBar, "background", ws.locked ? "#ef4444" : (lossPct > 35 ? "#f97316" : "#facc15"));
                            }
                        }
                        if (stSummaryEl) {
                            let sumTxt = "ASFALTO SECO", sumCol = "#22e58b";
                            if (t.pitStopState === "SERVICING") {
                                sumTxt = "SERVICIO BOXES"; sumCol = "#4ade80";
                            } else if (t.brakeFadePct >= 8) {
                                sumTxt = `FRENOS ${Math.round(t.brakeTempFrontC)}°C`; sumCol = "#f97316";
                            } else if (t.pitAutopilotActive) {
                                sumTxt = "PILOTO AUTO BOXES"; sumCol = "#facc15";
                            } else if (t.inPitLane) {
                                sumTxt = "CALLE DE BOXES"; sumCol = "#facc15";
                            } else if (uniqueSurfCount > 0) {
                                sumTxt = "MIXTO (SPLIT-μ)"; sumCol = "#facc15";
                            } else if (t.offroadWheelCount >= 3) {
                                sumTxt = (t.wheels[0] && t.wheels[0].surfaceLabel ? t.wheels[0].surfaceLabel : "CÉSPED").toUpperCase();
                                sumCol = "#f97316";
                            } else if (t.onKerb) {
                                sumTxt = t.kerbSausage ? "PIANO DISUASOR" : "PIANO GP"; sumCol = "#ff4d5a";
                            }
                            _setText(stSummaryEl, sumTxt);
                            _setStyle(stSummaryEl, "color", sumCol);
                        }
                    }
                }, 66);
            }

            showLoading(100, "Sistema listo", true);
            if (bootOverlay) {
                let started = false;
                const onStartTouch = (e) => {
                    if (started) return;
                    started = true;
                    if (e && e.preventDefault) e.preventDefault();
                    requestFullscreenSync();
                    audio.unlock();
                    if (typeof audio.setRaceAudioActive === "function") audio.setRaceAudioActive(false);
                    sim.state.set("mode", "GARAGE", false);
                    showroom.open({ vehicleId: sim.state.get("selectedVehicleId") });
                };
                bootOverlay.addEventListener("touchend", onStartTouch, { once: true, passive: false });
                bootOverlay.addEventListener("click", onStartTouch, { once: true });
            }
        } catch (err) {
            window.__gtBootError(err && err.message ? err.message : String(err));
        }
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootstrap);
    else bootstrap();
})(window.GT = window.GT || {});
