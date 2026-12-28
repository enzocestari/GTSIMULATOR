// src/core/StateStore.js — Estado reactivo centralizado con persistencia en localStorage (v2.0)
// - Solo Ferrari F40 y Aston Martin Vantage GTE (sanea automáticamente IDs viejos guardados)
// - Suma opciones independientes de Sonido, Efectos, Música, Vibración y toggles ON/OFF del HUD en pista
(function (GT) {
    "use strict";

    const STORAGE_KEY = "gtsim_state_v2";
    const ALLOWED_VEHICLES = ["ferrari_f40", "aston_vantage_gte", "gt_f1_apex", "onoki_gt_v12_r01"];
    const ALLOWED_TRACKS = ["monza_gp", "interlagos_gp", "laguna_seca", "spa_gp"];
    const ALLOWED_RACE_MODES = ["time_trial", "vs_ai"];
    const ALLOWED_AI_LEVELS = ["off", "easy", "medium", "pro"];

    const DEFAULT_STATE = {
        mode: "BOOT",                  // BOOT | GARAGE | TRACK_SELECT | LOADING | RACE | PAUSED
        selectedVehicleId: "ferrari_f40",
        selectedTrackId: "monza_gp",
        selectedPaintId: "rosso_corsa",
        raceMode: "time_trial",        // time_trial (principal) | vs_ai
        raceModeVer: 2,
        aiRivalLevel: "off",           // off | easy | medium | pro
        aiRivalLastDiff: "medium",     // easy | medium | pro
        ghostEnabled: true,            // Sombra de mejor vuelta ON/OFF
        graphicsPreset: "high",        // low | medium | high | ultra
        transmission: "AT",            // AT | MT
        cameraMode: "chase_gt7",       // chase_gt7 | chase | cockpit | hood | bumper | fixed_rear
        audioMuted: false,
        bestLaps: {},                  // { "trackId__vehicleId": { timeSec, maxSpeedKmh, updatedAt } }
        settings: {
            sound: true,
            effects: true,
            music: true,
            vibration: true
        },
        hud: {
            wheelsPhysics: true,
            speedGear: true,
            minimap: true,
            hudLayoutVer: 2
        },
        assists: {
            abs: true,
            tcs: 20,
            asm: 20,
            racingLine: true,
            aiGuide: 0
        }
    };

    class StateStore {
        constructor(eventBus) {
            this.bus = eventBus;
            this._state = this._loadPersisted();
        }

        _loadPersisted() {
            const base = JSON.parse(JSON.stringify(DEFAULT_STATE));
            try {
                const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem("gtsim_state_v1");
                if (!raw) return base;
                const parsed = JSON.parse(raw);

                const safeVid = ALLOWED_VEHICLES.includes(parsed.selectedVehicleId)
                    ? parsed.selectedVehicleId
                    : "ferrari_f40";
                const safeTid = ALLOWED_TRACKS.includes(parsed.selectedTrackId)
                    ? parsed.selectedTrackId
                    : "monza_gp";
                const safePaint = (safeVid === "aston_vantage_gte" || safeVid === "gt_f1_apex" || safeVid === "onoki_gt_v12_r01") ? "factory_livery" : "rosso_corsa";
                let safeRaceMode = ALLOWED_RACE_MODES.includes(parsed.raceMode)
                    ? parsed.raceMode
                    : base.raceMode;
                if (parsed.raceModeVer !== 2) {
                    // Migración única: Contra Reloj pasa a ser el modo de juego principal por defecto
                    safeRaceMode = "time_trial";
                }
                const safeAiLast = ["easy", "medium", "pro"].includes(parsed.aiRivalLastDiff)
                    ? parsed.aiRivalLastDiff
                    : base.aiRivalLastDiff;
                let safeAiLevel = ALLOWED_AI_LEVELS.includes(parsed.aiRivalLevel)
                    ? parsed.aiRivalLevel
                    : (safeRaceMode === "vs_ai" ? safeAiLast : "off");
                if (safeRaceMode === "time_trial") safeAiLevel = "off";
                const safeGhost = typeof parsed.ghostEnabled === "boolean" ? parsed.ghostEnabled : base.ghostEnabled;

                const mergedSettings = { ...base.settings, ...(parsed.settings || {}) };
                if (typeof parsed.audioMuted === "boolean" && !parsed.settings) {
                    mergedSettings.sound = !parsed.audioMuted;
                }

                const safeBestLaps = (parsed.bestLaps && typeof parsed.bestLaps === "object")
                    ? parsed.bestLaps
                    : {};

                const mergedHud = { ...base.hud, ...(parsed.hud || {}) };
                if (!parsed.hud || parsed.hud.hudLayoutVer !== 2) {
                    // Migración única: el nuevo HUD superior central muestra la telemetría de 4 ruedas encendida por defecto
                    mergedHud.wheelsPhysics = true;
                    mergedHud.hudLayoutVer = 2;
                }

                return {
                    ...base,
                    selectedVehicleId: safeVid,
                    selectedTrackId: safeTid,
                    selectedPaintId: safePaint,
                    raceMode: safeRaceMode,
                    raceModeVer: 2,
                    aiRivalLevel: safeAiLevel,
                    aiRivalLastDiff: safeAiLast,
                    ghostEnabled: safeGhost,
                    graphicsPreset: parsed.graphicsPreset || base.graphicsPreset,
                    transmission: parsed.transmission === "MT" ? "MT" : "AT",
                    cameraMode: parsed.cameraMode || base.cameraMode,
                    audioMuted: !mergedSettings.sound,
                    bestLaps: safeBestLaps,
                    mode: "BOOT",
                    settings: mergedSettings,
                    hud: mergedHud,
                    assists: { ...base.assists, ...(parsed.assists || {}) }
                };
            } catch (e) {
                return base;
            }
        }

        _savePersisted() {
            try {
                const toSave = {
                    selectedVehicleId: this._state.selectedVehicleId,
                    selectedTrackId: this._state.selectedTrackId,
                    selectedPaintId: this._state.selectedPaintId,
                    raceMode: this._state.raceMode,
                    raceModeVer: 2,
                    aiRivalLevel: this._state.aiRivalLevel,
                    aiRivalLastDiff: this._state.aiRivalLastDiff,
                    ghostEnabled: this._state.ghostEnabled,
                    graphicsPreset: this._state.graphicsPreset,
                    transmission: this._state.transmission,
                    cameraMode: this._state.cameraMode,
                    audioMuted: !this._state.settings.sound,
                    bestLaps: this._state.bestLaps,
                    settings: this._state.settings,
                    hud: this._state.hud,
                    assists: this._state.assists
                };
                localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
            } catch (e) {}
        }

        get(key) {
            return key ? this._state[key] : this._state;
        }

        set(key, value, persist = true) {
            if (key === "selectedVehicleId" && !ALLOWED_VEHICLES.includes(value)) {
                value = "ferrari_f40";
            }
            if (key === "selectedTrackId" && !ALLOWED_TRACKS.includes(value)) {
                value = "monza_gp";
            }
            if (key === "raceMode" && !ALLOWED_RACE_MODES.includes(value)) {
                value = "time_trial";
            }
            if (key === "aiRivalLevel" && !ALLOWED_AI_LEVELS.includes(value)) {
                value = "off";
            }
            const prev = this._state[key];
            if (prev === value) return;
            this._state[key] = value;
            if (key === "audioMuted") {
                this._state.settings.sound = !value;
            }
            if (key === "aiRivalLevel" && value !== "off") {
                this._state.aiRivalLastDiff = value;
            }
            if (persist) this._savePersisted();
            if (this.bus) {
                this.bus.emit("state:" + key, { key, value, prev });
                this.bus.emit("state:changed", { key, value, prev });
            }
        }

        getBestLap(trackId, vehicleId) {
            if (!trackId) return null;
            const map = this._state.bestLaps || {};
            if (vehicleId) {
                const exact = map[`${trackId}__${vehicleId}`];
                if (exact && Number.isFinite(exact.timeSec) && exact.timeSec > 0) return exact;
            }
            // Fallback: mejor vuelta histórica de cualquier auto en esa pista
            let best = null;
            const prefix = `${trackId}__`;
            Object.keys(map).forEach((k) => {
                if (k.startsWith(prefix)) {
                    const entry = map[k];
                    if (entry && Number.isFinite(entry.timeSec) && entry.timeSec > 0) {
                        if (!best || entry.timeSec < best.timeSec) best = entry;
                    }
                }
            });
            return best;
        }

        recordBestLap(trackId, vehicleId, timeSec, maxSpeedKmh = 0) {
            if (!trackId || !vehicleId || !Number.isFinite(timeSec) || timeSec < 12) {
                return { isNewBest: false, best: this.getBestLap(trackId, vehicleId) };
            }
            const key = `${trackId}__${vehicleId}`;
            const prev = this._state.bestLaps[key];
            const isNewBest = !prev || !Number.isFinite(prev.timeSec) || timeSec < prev.timeSec;
            if (isNewBest) {
                this._state.bestLaps[key] = {
                    timeSec: Number(timeSec.toFixed(3)),
                    maxSpeedKmh: Math.round(Math.max(0, maxSpeedKmh || 0)),
                    updatedAt: new Date().toISOString()
                };
                this._savePersisted();
                if (this.bus) {
                    this.bus.emit("state:bestLaps", { trackId, vehicleId, best: this._state.bestLaps[key] });
                }
            }
            return { isNewBest, best: this._state.bestLaps[key] };
        }

        patchSettings(partial) {
            this._state.settings = { ...this._state.settings, ...partial };
            this._state.audioMuted = !this._state.settings.sound;
            this._savePersisted();
            if (this.bus) {
                this.bus.emit("state:settings", this._state.settings);
                this.bus.emit("state:audioMuted", { key: "audioMuted", value: this._state.audioMuted });
            }
        }

        patchHud(partial) {
            this._state.hud = { ...this._state.hud, ...partial };
            this._savePersisted();
            if (this.bus) {
                this.bus.emit("state:hud", this._state.hud);
            }
        }

        patchAssists(partial) {
            this._state.assists = { ...this._state.assists, ...partial };
            this._savePersisted();
            if (this.bus) {
                this.bus.emit("state:assists", this._state.assists);
            }
        }
    }

    GT.StateStore = StateStore;
})(window.GT = window.GT || {});
