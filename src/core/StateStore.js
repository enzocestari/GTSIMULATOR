// src/core/StateStore.js — Estado reactivo centralizado con persistencia en localStorage (v2.0)
// - Solo Ferrari F40 y Aston Martin Vantage GTE (sanea automáticamente IDs viejos guardados)
// - Suma opciones independientes de Sonido, Efectos, Música, Vibración y toggles ON/OFF del HUD en pista
(function (GT) {
    "use strict";

    const STORAGE_KEY = "gtsim_state_v2";
    const ALLOWED_VEHICLES = ["ferrari_f40", "aston_vantage_gte"];

    const DEFAULT_STATE = {
        mode: "BOOT",                  // BOOT | GARAGE | TRACK_SELECT | LOADING | RACE | PAUSED
        selectedVehicleId: "ferrari_f40",
        selectedTrackId: "monza_gp",
        selectedPaintId: "rosso_corsa",
        graphicsPreset: "high",        // low | medium | high | ultra
        transmission: "AT",            // AT | MT
        cameraMode: "chase_gt7",       // chase_gt7 | chase | cockpit | hood | bumper | fixed_rear
        audioMuted: false,
        settings: {
            sound: true,
            effects: true,
            music: true,
            vibration: true
        },
        hud: {
            wheelsPhysics: false,
            speedGear: true,
            minimap: true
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
                const safePaint = safeVid === "aston_vantage_gte" ? "factory_livery" : "rosso_corsa";

                const mergedSettings = { ...base.settings, ...(parsed.settings || {}) };
                if (typeof parsed.audioMuted === "boolean" && !parsed.settings) {
                    mergedSettings.sound = !parsed.audioMuted;
                }

                return {
                    ...base,
                    selectedVehicleId: safeVid,
                    selectedTrackId: "monza_gp",
                    selectedPaintId: safePaint,
                    graphicsPreset: parsed.graphicsPreset || base.graphicsPreset,
                    transmission: parsed.transmission === "MT" ? "MT" : "AT",
                    cameraMode: parsed.cameraMode || base.cameraMode,
                    audioMuted: !mergedSettings.sound,
                    mode: "BOOT",
                    settings: mergedSettings,
                    hud: { ...base.hud, ...(parsed.hud || {}) },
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
                    graphicsPreset: this._state.graphicsPreset,
                    transmission: this._state.transmission,
                    cameraMode: this._state.cameraMode,
                    audioMuted: !this._state.settings.sound,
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
            const prev = this._state[key];
            if (prev === value) return;
            this._state[key] = value;
            if (key === "audioMuted") {
                this._state.settings.sound = !value;
            }
            if (persist) this._savePersisted();
            if (this.bus) {
                this.bus.emit("state:" + key, { key, value, prev });
                this.bus.emit("state:changed", { key, value, prev });
            }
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
