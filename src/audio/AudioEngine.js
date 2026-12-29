// src/audio/AudioEngine.js — Motor de Audio Multicapa PRO (v3.3 — Neumáticos 2 Capas Asfalto/Césped Real + Suite Boxes + Zero-GC)
// - v3.3:
//   * Separación física por rueda entre asfalto/piano y césped/tierra/grava: silencia 100% el chirrido de goma sobre césped y activa roce orgánico grave-medio de pasto/tierra
//   * Neumático en asfalto de 2 capas: roce grave-medio de deformación de caucho (540–840 Hz) + chillido cálido orgánico al límite real (980–1920 Hz, Q moderado sin pitido artificial)
//   * Conserva intactos: crossfade equal-power en .wav (sin costura en ralentí), perfiles F40/V8/V12/I4, limitador boxes discreto 14–18 Hz, pistolas neumáticas estéreo, gato, manguera, pianos estéreo y piano de menú
(function (GT) {
    "use strict";

    function clamp(v, min, max) {
        return v < min ? min : (v > max ? max : v);
    }

    function createPannerSafe(ac) {
        if (ac && typeof ac.createStereoPanner === "function") {
            return ac.createStereoPanner();
        }
        const g = ac.createGain();
        g.pan = null;
        return g;
    }

    // Elimina clics/costuras de loop en archivos .wav con crossfade equal-power en memoria
    function makeSeamlessLoopBuffer(ac, srcBuf, fadeSec = 0.075) {
        if (!ac || !srcBuf) return srcBuf;
        const sr = srcBuf.sampleRate;
        const total = srcBuf.length;
        const fadeLen = Math.min(Math.floor(sr * fadeSec), Math.floor(total * 0.18));
        if (fadeLen < 64 || total <= fadeLen * 2) return srcBuf;

        const outLen = total - fadeLen;
        const chCount = srcBuf.numberOfChannels;
        const outBuf = ac.createBuffer(chCount, outLen, sr);

        for (let ch = 0; ch < chCount; ch++) {
            const inp = srcBuf.getChannelData(ch);
            const out = outBuf.getChannelData(ch);
            for (let i = 0; i < outLen; i++) {
                if (i < fadeLen) {
                    const t = i / fadeLen;
                    const gIn  = Math.sin(t * Math.PI * 0.5);
                    const gOut = Math.cos(t * Math.PI * 0.5);
                    out[i] = inp[i] * gIn + inp[outLen + i] * gOut;
                } else {
                    out[i] = inp[i];
                }
            }
        }
        return outBuf;
    }

    // Secuencia de acordes suaves para piano de menú/garaje (estilo simulador clásico)
    const MENU_CHORDS = [
        [261.63, 329.63, 392.00, 493.88], // Cmaj7
        [220.00, 261.63, 329.63, 392.00], // Am7
        [174.61, 220.00, 261.63, 329.63], // Fmaj7
        [196.00, 246.94, 293.66, 392.00]  // G6
    ];

    class AudioEngine {
        constructor() {
            this.name = "AudioEngine";
            this.ctx = null;
            this.vehiclePhysics = null;
            this.engineProfile = "ferrari_f40";

            this.ac = null;
            this.unlocked = false;
            this.muted = false;
            this.soundEnabled = true;
            this.effectsEnabled = true;
            this.musicEnabled = true;
            this.raceAudioActive = false;
            this.menuMusicActive = false;

            // Buses principales
            this.masterGain = null;
            this.raceBus = null;
            this.engineBus = null;
            this.effectsBus = null;
            this.musicBus = null;
            this.pitLimiterGain = null;
            this.pitLimiterFilter = null;
            this.duckGain = null;

            // Motor por samples (.ogg F40 y .ogg F1 V10 4 bandas) + sintetizador multi-perfil (V8/V12/I4)
            this.usingSamples = false;
            this.sampleNodes = [];
            this.sampleFilter = null;
            this.sampleMaster = null;

            this.usingF1Samples = false;
            this.f1SampleNodes = [];
            this.f1SampleFilter = null;
            this.f1ExhaustPeak = null;
            this.f1SampleMaster = null;

            this.aeroWindFilter = null;
            this.aeroWindGain = null;

            this.synthBus = null;
            this.oscMain = null;
            this.oscHarm = null;
            this.oscSub = null;
            this.oscPulse = null;
            this.synthFilter = null;
            this.exhaustRes = null;

            // Turbo + Neumáticos 2 capas en asfalto (scrub + dual squeal)
            this.turboOsc = null;
            this.turboGain = null;

            this.tireScrubFilter = null;
            this.tireScrubGain = null;
            this.tireSquealFilterA = null;
            this.tireSquealGainA = null;
            this.tireSquealFilterB = null;
            this.tireSquealGainB = null;
            this.tirePanner = null;

            // Césped / Tierra / Grava (2 bandas orgánicas sin chillido)
            this.grassLowFilter = null;
            this.grassLowGain = null;
            this.grassMidFilter = null;
            this.grassMidGain = null;

            // Pianos estéreo + Raspado de guardarraíl
            this.kerbOsc = null;
            this.kerbLfo = null;
            this.kerbGain = null;
            this.kerbNoiseFilter = null;
            this.kerbNoiseGain = null;
            this.kerbPanner = null;
            this.scrapeFilter = null;
            this.scrapeGain = null;

            // Manguera de combustible en boxes
            this.fuelFlowFilter = null;
            this.fuelFlowGain = null;
            this._fuelFlowActive = false;

            // Motor 3D espacial del Rival IA (paneo estéreo + atenuación por distancia + Doppler real)
            this.aiOscMain = null;
            this.aiOscHarm = null;
            this.aiOscSub = null;
            this.aiFilter = null;
            this.aiRes = null;
            this.aiGain = null;
            this.aiPanner = null;

            // Estado Zero-GC para limitador discreto 14-18 Hz, corte F1 V10 y música de menú
            this._noiseBuf = null;
            this._pitCutTimer = 0;
            this._pitCutOpen = true;
            this._pitPopCooldown = 0;
            this._f1LimPhase = 0;
            this._duckLevel = 1.0;

            this._musicTimer = null;
            this._musicStep = 0;
            this._musicChordIdx = 0;
            this._musicDelay = null;
            this._musicFeedback = null;
        }

        init(ctx) {
            this.ctx = ctx;
            this.muted = !!(ctx && ctx.state && ctx.state.get("audioMuted"));
            const st = (ctx && ctx.state && ctx.state.get("settings")) || {};
            this.applySettings(st);

            const tryUnlock = () => this.unlock();
            window.addEventListener("touchstart", tryUnlock, { passive: true });
            window.addEventListener("pointerdown", tryUnlock, { passive: true });
            window.addEventListener("keydown", tryUnlock, { passive: true });

            if (ctx && ctx.bus) {
                ctx.bus.on("state:audioMuted", (ev) => this.setMuted(!!(ev && ev.value)));
                ctx.bus.on("state:settings", (ev) => this.applySettings((ev && ev.value) || ev || {}));
                ctx.bus.on("audio:settingsChanged", (ev) => this.applySettings(ev || {}));

                ctx.bus.on("vehicle:shift", (ev) => {
                    if (!this.raceAudioActive) return;
                    const veh = this.vehiclePhysics;
                    if (ev && ev.dir > 0) {
                        const hasTurbo = !!(veh && veh.spec && veh.spec.engine && veh.spec.engine.turbo && veh.spec.engine.turbo.enabled);
                        if (hasTurbo && !(veh && veh.pitLimiterActive) && (veh ? veh.boostBar : 0) > 0.22) {
                            this.playBlowOff(clamp((veh.boostBar || 0.4) / 1.1, 0.3, 1.0));
                        }
                    } else if (ev && ev.dir < 0) {
                        if (!(veh && veh.pitLimiterActive)) {
                            if (this.engineProfile === "gt_f1_apex") {
                                this.playF1DownshiftBlip(veh ? veh.rpm : 13000);
                            } else {
                                this.playBackfire(0.68);
                            }
                        }
                    }
                });

                ctx.bus.on("vehicle:backfire", (ev) => {
                    if (this.raceAudioActive) this.playBackfire((ev && ev.intensity) || 0.7);
                });
                ctx.bus.on("vehicle:wallImpact", (ev) => {
                    if (this.raceAudioActive) this.playWallImpact((ev && ev.intensity) || 0.5, !!(ev && ev.isTecPro));
                });
                ctx.bus.on("vehicle:kerbEntry", (ev) => {
                    if (this.raceAudioActive) this.playKerbEntry(ev);
                });
                ctx.bus.on("vehicle:reset", () => this.setFuelFlowActive(false));

                // Eventos de la Suite DSP de Boxes
                ctx.bus.on("pit:wheelGun", (ev) => this.playWheelGun(ev ? ev.wheelIndex : 0));
                ctx.bus.on("pit:jackUp", () => this.playJackUp());
                ctx.bus.on("pit:jackDown", () => this.playJackDown());
                ctx.bus.on("pit:fuelStart", () => this.setFuelFlowActive(true));
                ctx.bus.on("pit:fuelEnd", () => this.setFuelFlowActive(false));
                ctx.bus.on("pit:serviceCancelled", () => this.setFuelFlowActive(false));
                ctx.bus.on("pit:serviceComplete", () => {
                    this.setFuelFlowActive(false);
                    this.playPitReleaseBeep();
                });
            }
        }

        setTargetVehicle(vehiclePhysics) {
            this.vehiclePhysics = vehiclePhysics;
            const id = (vehiclePhysics && vehiclePhysics.spec && vehiclePhysics.spec.id) || "ferrari_f40";
            this.setEngineProfile(id);
        }

        setEngineProfile(vehicleId) {
            this.engineProfile = vehicleId || "ferrari_f40";
            if (!this.unlocked || !this.ac) return;

            const useF40Samples = (this.engineProfile === "ferrari_f40" || this.engineProfile === "onoki_gt_v12_r01") && this.usingSamples && this.sampleNodes.length > 0;
            const useF1Samples  = (this.engineProfile === "gt_f1_apex") && this.usingF1Samples && this.f1SampleNodes.length > 0;
            if (this.sampleMaster) {
                this._safeSet(this.sampleMaster.gain, useF40Samples ? 0.68 : 0.0, 0.08);
            }
            if (this.f1SampleMaster) {
                this._safeSet(this.f1SampleMaster.gain, useF1Samples ? 0.88 : 0.0, 0.08);
            }
            if (this.synthBus) {
                this._safeSet(this.synthBus.gain, (useF40Samples || useF1Samples) ? 0.0 : 0.22, 0.08);
            }
        }

        setProfile(vehicleId) { this.setEngineProfile(vehicleId); }

        applySettings(st) {
            if (!st || typeof st !== "object") return;
            if (st.sound !== undefined) this.soundEnabled = !!st.sound;
            if (st.soundEnabled !== undefined) this.soundEnabled = !!st.soundEnabled;
            if (st.effects !== undefined) this.effectsEnabled = !!st.effects;
            if (st.effectsEnabled !== undefined) this.effectsEnabled = !!st.effectsEnabled;
            if (st.music !== undefined) this.musicEnabled = !!st.music;
            if (st.musicEnabled !== undefined) this.musicEnabled = !!st.musicEnabled;
            this._refreshBusGains();
        }

        setSettings(st) { this.applySettings(st); }

        setMuted(flag) {
            this.muted = !!flag;
            this._refreshBusGains();
        }

        setRaceAudioActive(active) {
            this.raceAudioActive = !!active;
            if (!this.raceAudioActive) {
                this.setFuelFlowActive(false);
                if (this.aiGain) this._safeSet(this.aiGain.gain, 0.0, 0.05);
            }
            this._refreshBusGains();
        }

        setDrivingActive(active) { this.setRaceAudioActive(active); }
        setInRace(active) { this.setRaceAudioActive(active); }

        setMenuMusicActive(active) {
            this.menuMusicActive = !!active;
            this._refreshBusGains();
            if (this.menuMusicActive && this.unlocked) {
                this._startMenuPianoLoop();
            } else if (!this.menuMusicActive) {
                this._stopMenuPianoLoop();
            }
        }

        setMusicMode(mode) {
            const isMenu = (mode === "menu" || mode === "garage" || mode === true);
            this.setMenuMusicActive(isMenu);
        }

        startMenuMusic() { this.setMenuMusicActive(true); }
        stopMenuMusic()  { this.setMenuMusicActive(false); }

        _refreshBusGains() {
            if (!this.ac || !this.unlocked) return;
            const globalOn = !this.muted && this.soundEnabled;
            if (this.masterGain) {
                this._safeSet(this.masterGain.gain, globalOn ? 0.46 : 0.0, 0.04);
            }
            if (this.raceBus) {
                this._safeSet(this.raceBus.gain, (globalOn && this.raceAudioActive) ? 1.0 : 0.0, 0.06);
            }
            if (this.effectsBus) {
                this._safeSet(this.effectsBus.gain, (globalOn && this.effectsEnabled) ? 1.0 : 0.0, 0.04);
            }
            if (this.musicBus) {
                const wantMusic = globalOn && this.musicEnabled && this.menuMusicActive && !this.raceAudioActive;
                this._safeSet(this.musicBus.gain, wantMusic ? 0.34 : 0.0, 0.14);
            }
        }

        unlock() {
            if (this.unlocked) {
                if (this.ac && this.ac.state === "suspended") {
                    try { this.ac.resume(); } catch (e) {}
                }
                if (this.menuMusicActive) this._startMenuPianoLoop();
                return;
            }
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;

            try {
                this.ac = new AudioCtx();
                const ac = this.ac;

                this.masterGain = ac.createGain();
                this.masterGain.gain.value = 0.0;

                const shelf = ac.createBiquadFilter();
                shelf.type = "highshelf";
                shelf.frequency.value = 3200;
                shelf.gain.value = -4.5;

                const comp = ac.createDynamicsCompressor();
                comp.threshold.value = -7;
                comp.knee.value = 7;
                comp.ratio.value = 12;
                comp.attack.value = 0.004;
                comp.release.value = 0.14;

                this.masterGain.connect(shelf);
                shelf.connect(comp);
                comp.connect(ac.destination);

                // Buses jerárquicos: Race (Engine + Effects) y Música de Menú
                this.raceBus = ac.createGain();
                this.raceBus.gain.value = 0.0;
                this.raceBus.connect(this.masterGain);

                this.duckGain = ac.createGain();
                this.duckGain.gain.value = 1.0;
                this.duckGain.connect(this.raceBus);

                this.engineBus = ac.createGain();
                this.engineBus.gain.value = 1.0;

                this.pitLimiterFilter = ac.createBiquadFilter();
                this.pitLimiterFilter.type = "lowpass";
                this.pitLimiterFilter.frequency.value = 14000;
                this.pitLimiterFilter.Q.value = 0.7;

                this.pitLimiterGain = ac.createGain();
                this.pitLimiterGain.gain.value = 1.0;

                this.engineBus.connect(this.pitLimiterFilter);
                this.pitLimiterFilter.connect(this.pitLimiterGain);
                this.pitLimiterGain.connect(this.duckGain);

                this.effectsBus = ac.createGain();
                this.effectsBus.gain.value = 1.0;
                this.effectsBus.connect(this.raceBus);

                this.musicBus = ac.createGain();
                this.musicBus.gain.value = 0.0;
                this.musicBus.connect(this.masterGain);

                // Buffer compartido de ruido blanco (2 s, Zero-GC para todos los canales continuos y FX)
                const sr = ac.sampleRate;
                this._noiseBuf = ac.createBuffer(1, sr * 2, sr);
                const data = this._noiseBuf.getChannelData(0);
                for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

                this._initSynthEngine();
                this._initTurboAndTires();
                this._initSurfaceAudio();
                this._initPitAudio();
                this._initRivalAudio();
                this._initMenuPianoReverb();
                this._tryLoadRealSamples();
                this._tryLoadF1Samples();

                // Viento aerodinámico de alta velocidad (F1 y GT > 150 km/h)
                const windSrc = ac.createBufferSource();
                windSrc.buffer = this._noiseBuf;
                windSrc.loop = true;
                this.aeroWindFilter = ac.createBiquadFilter();
                this.aeroWindFilter.type = "bandpass";
                this.aeroWindFilter.frequency.value = 520;
                this.aeroWindFilter.Q.value = 0.75;
                this.aeroWindGain = ac.createGain();
                this.aeroWindGain.gain.value = 0.0;
                windSrc.connect(this.aeroWindFilter);
                this.aeroWindFilter.connect(this.aeroWindGain);
                this.aeroWindGain.connect(this.effectsBus);
                windSrc.start();

                this.unlocked = true;
                this._refreshBusGains();
                if (this.menuMusicActive) this._startMenuPianoLoop();
            } catch (e) {
                console.warn("[AudioEngine] Web Audio no disponible:", e.message || e);
            }
        }

        _initSynthEngine() {
            const ac = this.ac;
            this.synthBus = ac.createGain();
            this.synthBus.gain.value = 0.22;

            this.synthFilter = ac.createBiquadFilter();
            this.synthFilter.type = "lowpass";
            this.synthFilter.frequency.value = 460;
            this.synthFilter.Q.value = 1.6;

            this.exhaustRes = ac.createBiquadFilter();
            this.exhaustRes.type = "peaking";
            this.exhaustRes.frequency.value = 190;
            this.exhaustRes.Q.value = 2.4;
            this.exhaustRes.gain.value = 5.5;

            this.oscMain = ac.createOscillator();
            this.oscMain.type = "sawtooth";
            this.oscMain.frequency.value = 78;

            this.oscHarm = ac.createOscillator();
            this.oscHarm.type = "triangle";
            this.oscHarm.frequency.value = 156;

            this.oscSub = ac.createOscillator();
            this.oscSub.type = "sine";
            this.oscSub.frequency.value = 39;

            this.oscPulse = ac.createOscillator();
            this.oscPulse.type = "sawtooth";
            this.oscPulse.frequency.value = 58.5;

            const gHarm  = ac.createGain(); gHarm.gain.value  = 0.40;
            const gSub   = ac.createGain(); gSub.gain.value   = 0.52;
            const gPulse = ac.createGain(); gPulse.gain.value = 0.28;

            this.oscMain.connect(this.synthFilter);
            this.oscHarm.connect(gHarm);   gHarm.connect(this.synthFilter);
            this.oscSub.connect(gSub);     gSub.connect(this.synthFilter);
            this.oscPulse.connect(gPulse); gPulse.connect(this.synthFilter);

            this.synthFilter.connect(this.exhaustRes);
            this.exhaustRes.connect(this.synthBus);
            this.synthBus.connect(this.engineBus);

            this.oscMain.start();
            this.oscHarm.start();
            this.oscSub.start();
            this.oscPulse.start();
        }

        // Neumáticos realistas en 2 capas (Asfalto) + Turbo sutil
        _initTurboAndTires() {
            const ac = this.ac;

            // Silbido sutil de turbina (alta frecuencia limpia)
            this.turboOsc = ac.createOscillator();
            this.turboOsc.type = "sine";
            this.turboOsc.frequency.value = 2500;
            this.turboGain = ac.createGain();
            this.turboGain.gain.value = 0.0;
            this.turboOsc.connect(this.turboGain);
            this.turboGain.connect(this.engineBus);
            this.turboOsc.start();

            this.tirePanner = createPannerSafe(ac);
            this.tirePanner.connect(this.effectsBus);

            // Capa 1 (Asfalto): Roce grave-medio de deformación de caucho (avisa antes de perder agarre)
            const scrubSrc = ac.createBufferSource();
            scrubSrc.buffer = this._noiseBuf;
            scrubSrc.loop = true;
            this.tireScrubFilter = ac.createBiquadFilter();
            this.tireScrubFilter.type = "bandpass";
            this.tireScrubFilter.frequency.value = 640;
            this.tireScrubFilter.Q.value = 1.15;
            this.tireScrubGain = ac.createGain();
            this.tireScrubGain.gain.value = 0.0;
            scrubSrc.connect(this.tireScrubFilter);
            this.tireScrubFilter.connect(this.tireScrubGain);
            this.tireScrubGain.connect(this.tirePanner);
            scrubSrc.start();

            // Capa 2A (Asfalto al límite): Banda cálida principal de deslizamiento de caucho (Q moderado, cero pitido)
            const sqSrcA = ac.createBufferSource();
            sqSrcA.buffer = this._noiseBuf;
            sqSrcA.loop = true;
            this.tireSquealFilterA = ac.createBiquadFilter();
            this.tireSquealFilterA.type = "bandpass";
            this.tireSquealFilterA.frequency.value = 1080;
            this.tireSquealFilterA.Q.value = 2.6;
            this.tireSquealGainA = ac.createGain();
            this.tireSquealGainA.gain.value = 0.0;
            sqSrcA.connect(this.tireSquealFilterA);
            this.tireSquealFilterA.connect(this.tireSquealGainA);
            this.tireSquealGainA.connect(this.tirePanner);
            sqSrcA.start();

            // Capa 2B (Asfalto bloqueo / sobreviraje fuerte): Armónico secundario cálido
            const sqSrcB = ac.createBufferSource();
            sqSrcB.buffer = this._noiseBuf;
            sqSrcB.loop = true;
            this.tireSquealFilterB = ac.createBiquadFilter();
            this.tireSquealFilterB.type = "bandpass";
            this.tireSquealFilterB.frequency.value = 1660;
            this.tireSquealFilterB.Q.value = 3.1;
            this.tireSquealGainB = ac.createGain();
            this.tireSquealGainB.gain.value = 0.0;
            sqSrcB.connect(this.tireSquealFilterB);
            this.tireSquealFilterB.connect(this.tireSquealGainB);
            this.tireSquealGainB.connect(this.tirePanner);
            sqSrcB.start();
        }

        // Pianos estéreo + Césped/Tierra 2 bandas (sin chirrido) + Guardarraíl
        _initSurfaceAudio() {
            const ac = this.ac;

            this.kerbPanner = createPannerSafe(ac);
            this.kerbPanner.connect(this.effectsBus);

            this.kerbOsc = ac.createOscillator();
            this.kerbOsc.type = "triangle";
            this.kerbOsc.frequency.value = 78;

            const kerbModGain = ac.createGain();
            kerbModGain.gain.value = 0.5;

            this.kerbLfo = ac.createOscillator();
            this.kerbLfo.type = "sine";
            this.kerbLfo.frequency.value = 18;

            const lfoDepth = ac.createGain();
            lfoDepth.gain.value = 0.48;
            this.kerbLfo.connect(lfoDepth);
            lfoDepth.connect(kerbModGain.gain);

            this.kerbGain = ac.createGain();
            this.kerbGain.gain.value = 0.0;

            this.kerbOsc.connect(kerbModGain);
            kerbModGain.connect(this.kerbGain);
            this.kerbGain.connect(this.kerbPanner);
            this.kerbOsc.start();
            this.kerbLfo.start();

            const kerbNoise = ac.createBufferSource();
            kerbNoise.buffer = this._noiseBuf;
            kerbNoise.loop = true;
            this.kerbNoiseFilter = ac.createBiquadFilter();
            this.kerbNoiseFilter.type = "bandpass";
            this.kerbNoiseFilter.frequency.value = 240;
            this.kerbNoiseFilter.Q.value = 1.9;
            this.kerbNoiseGain = ac.createGain();
            this.kerbNoiseGain.gain.value = 0.0;
            kerbNoise.connect(this.kerbNoiseFilter);
            this.kerbNoiseFilter.connect(this.kerbNoiseGain);
            this.kerbNoiseGain.connect(this.kerbPanner);
            kerbNoise.start();

            // Césped / Tierra / Grava: Capa grave de suelo blando (170-320 Hz)
            const grassLowSrc = ac.createBufferSource();
            grassLowSrc.buffer = this._noiseBuf;
            grassLowSrc.loop = true;
            this.grassLowFilter = ac.createBiquadFilter();
            this.grassLowFilter.type = "bandpass";
            this.grassLowFilter.frequency.value = 210;
            this.grassLowFilter.Q.value = 0.85;
            this.grassLowGain = ac.createGain();
            this.grassLowGain.gain.value = 0.0;
            grassLowSrc.connect(this.grassLowFilter);
            this.grassLowFilter.connect(this.grassLowGain);
            this.grassLowGain.connect(this.effectsBus);
            grassLowSrc.start();

            // Césped / Tierra / Grava: Capa media de rozamiento de pasto/piedritas (520-940 Hz)
            const grassMidSrc = ac.createBufferSource();
            grassMidSrc.buffer = this._noiseBuf;
            grassMidSrc.loop = true;
            this.grassMidFilter = ac.createBiquadFilter();
            this.grassMidFilter.type = "bandpass";
            this.grassMidFilter.frequency.value = 620;
            this.grassMidFilter.Q.value = 0.85;
            this.grassMidGain = ac.createGain();
            this.grassMidGain.gain.value = 0.0;
            grassMidSrc.connect(this.grassMidFilter);
            this.grassMidFilter.connect(this.grassMidGain);
            this.grassMidGain.connect(this.effectsBus);
            grassMidSrc.start();

            // Raspado metálico contra guardarraíl
            const scSrc = ac.createBufferSource();
            scSrc.buffer = this._noiseBuf;
            scSrc.loop = true;
            this.scrapeFilter = ac.createBiquadFilter();
            this.scrapeFilter.type = "bandpass";
            this.scrapeFilter.frequency.value = 1750;
            this.scrapeFilter.Q.value = 2.8;
            this.scrapeGain = ac.createGain();
            this.scrapeGain.gain.value = 0.0;
            scSrc.connect(this.scrapeFilter);
            this.scrapeFilter.connect(this.scrapeGain);
            this.scrapeGain.connect(this.effectsBus);
            scSrc.start();
        }

        _initPitAudio() {
            const ac = this.ac;
            const fuelSrc = ac.createBufferSource();
            fuelSrc.buffer = this._noiseBuf;
            fuelSrc.loop = true;

            this.fuelFlowFilter = ac.createBiquadFilter();
            this.fuelFlowFilter.type = "bandpass";
            this.fuelFlowFilter.frequency.value = 520;
            this.fuelFlowFilter.Q.value = 1.6;

            this.fuelFlowGain = ac.createGain();
            this.fuelFlowGain.gain.value = 0.0;

            fuelSrc.connect(this.fuelFlowFilter);
            this.fuelFlowFilter.connect(this.fuelFlowGain);
            this.fuelFlowGain.connect(this.effectsBus);
            fuelSrc.start();
        }

        // Motor 3D espacial del Rival IA (V8 biturbo con paneo estéreo izquierda/derecha y efecto Doppler)
        _initRivalAudio() {
            const ac = this.ac;
            this.aiPanner = createPannerSafe(ac);
            this.aiPanner.connect(this.effectsBus);

            this.aiGain = ac.createGain();
            this.aiGain.gain.value = 0.0;
            this.aiGain.connect(this.aiPanner);

            this.aiRes = ac.createBiquadFilter();
            this.aiRes.type = "peaking";
            this.aiRes.frequency.value = 185;
            this.aiRes.Q.value = 2.2;
            this.aiRes.gain.value = 6.0;
            this.aiRes.connect(this.aiGain);

            this.aiFilter = ac.createBiquadFilter();
            this.aiFilter.type = "lowpass";
            this.aiFilter.frequency.value = 720;
            this.aiFilter.Q.value = 1.5;
            this.aiFilter.connect(this.aiRes);

            this.aiOscMain = ac.createOscillator();
            this.aiOscMain.type = "sawtooth";
            this.aiOscMain.frequency.value = 82;

            this.aiOscHarm = ac.createOscillator();
            this.aiOscHarm.type = "triangle";
            this.aiOscHarm.frequency.value = 164;

            this.aiOscSub = ac.createOscillator();
            this.aiOscSub.type = "sine";
            this.aiOscSub.frequency.value = 41;

            const gH = ac.createGain(); gH.gain.value = 0.44;
            const gS = ac.createGain(); gS.gain.value = 0.56;

            this.aiOscMain.connect(this.aiFilter);
            this.aiOscHarm.connect(gH); gH.connect(this.aiFilter);
            this.aiOscSub.connect(gS);  gS.connect(this.aiFilter);

            this.aiOscMain.start();
            this.aiOscHarm.start();
            this.aiOscSub.start();
        }

        _initMenuPianoReverb() {
            const ac = this.ac;
            this._musicDelay = ac.createDelay(1.0);
            this._musicDelay.delayTime.value = 0.34;
            this._musicFeedback = ac.createGain();
            this._musicFeedback.gain.value = 0.32;

            const revLp = ac.createBiquadFilter();
            revLp.type = "lowpass";
            revLp.frequency.value = 1900;

            this._musicDelay.connect(revLp);
            revLp.connect(this._musicFeedback);
            this._musicFeedback.connect(this._musicDelay);
            revLp.connect(this.musicBus);
        }

        _startMenuPianoLoop() {
            if (this._musicTimer) return;
            this._musicTimer = window.setInterval(() => {
                if (!this.unlocked || !this.ac || !this.menuMusicActive || this.raceAudioActive || !this.musicEnabled || !this.soundEnabled || this.muted) {
                    return;
                }
                const chord = MENU_CHORDS[this._musicChordIdx % MENU_CHORDS.length];
                const noteIdx = this._musicStep % 8;
                const freq = chord[noteIdx % chord.length] * (noteIdx >= 4 ? 2.0 : 1.0);
                this._playPianoNote(freq, noteIdx === 0 ? 0.22 : 0.13, noteIdx === 0 ? 2.4 : 1.6);

                if (noteIdx === 0) {
                    this._playPianoNote(chord[0] * 0.5, 0.18, 2.8);
                }

                this._musicStep++;
                if (this._musicStep % 8 === 0) {
                    this._musicChordIdx = (this._musicChordIdx + 1) % MENU_CHORDS.length;
                }
            }, 680);
        }

        _stopMenuPianoLoop() {
            if (this._musicTimer) {
                window.clearInterval(this._musicTimer);
                this._musicTimer = null;
            }
        }

        _playPianoNote(freq, vol, dur) {
            if (!this.ac || !this.musicBus) return;
            try {
                const now = this.ac.currentTime;
                const osc1 = this.ac.createOscillator();
                const osc2 = this.ac.createOscillator();
                osc1.type = "triangle";
                osc2.type = "sine";
                osc1.frequency.setValueAtTime(freq, now);
                osc2.frequency.setValueAtTime(freq * 2.0, now);

                const lp = this.ac.createBiquadFilter();
                lp.type = "lowpass";
                lp.frequency.setValueAtTime(Math.min(2800, freq * 5.2), now);
                lp.frequency.exponentialRampToValueAtTime(Math.max(360, freq * 1.4), now + dur);

                const g = this.ac.createGain();
                g.gain.setValueAtTime(0.0001, now);
                g.gain.linearRampToValueAtTime(vol, now + 0.018);
                g.gain.exponentialRampToValueAtTime(0.0008, now + dur);

                const g2 = this.ac.createGain();
                g2.gain.value = 0.22;

                osc1.connect(lp);
                osc2.connect(g2);
                g2.connect(lp);
                lp.connect(g);
                g.connect(this.musicBus);
                if (this._musicDelay) g.connect(this._musicDelay);

                osc1.start(now);
                osc2.start(now);
                osc1.stop(now + dur + 0.05);
                osc2.stop(now + dur + 0.05);
            } catch (e) {}
        }

        async _tryLoadRealSamples() {
            const bands = [
                { urls: ["./assets/sounds/f40_idle.ogg", "./assets/sounds/f40_idle.wav"], refRpm: 1300, lo: 800,  peak: 1400, hi: 3600 },
                { urls: ["./assets/sounds/f40_mid.ogg",  "./assets/sounds/f40_mid.wav"],  refRpm: 3800, lo: 2000, peak: 4000, hi: 6200 },
                { urls: ["./assets/sounds/f40_high.ogg", "./assets/sounds/f40_high.wav"], refRpm: 6600, lo: 4500, peak: 6800, hi: 9500 }
            ];

            try {
                const decoded = [];
                for (const b of bands) {
                    let rawBuf = null;
                    for (const url of b.urls) {
                        try {
                            const resp = await fetch(url);
                            if (!resp.ok) continue;
                            const buf = await resp.arrayBuffer();
                            rawBuf = await this.ac.decodeAudioData(buf);
                            if (rawBuf) break;
                        } catch (e) {}
                    }
                    if (!rawBuf) return;
                    const smoothBuf = makeSeamlessLoopBuffer(this.ac, rawBuf, 0.08);
                    decoded.push({ ...b, buffer: smoothBuf });
                }

                this.sampleFilter = this.ac.createBiquadFilter();
                this.sampleFilter.type = "lowpass";
                this.sampleFilter.frequency.value = 1600;

                this.sampleMaster = this.ac.createGain();
                this.sampleMaster.gain.value = (this.engineProfile === "ferrari_f40" || this.engineProfile === "onoki_gt_v12_r01") ? 0.68 : 0.0;
                this.sampleFilter.connect(this.sampleMaster);
                this.sampleMaster.connect(this.engineBus);

                this.sampleNodes = decoded.map((b) => {
                    const src = this.ac.createBufferSource();
                    src.buffer = b.buffer;
                    src.loop = true;
                    const g = this.ac.createGain();
                    g.gain.value = 0.0;
                    src.connect(g);
                    g.connect(this.sampleFilter);
                    src.start();
                    return { src, gain: g, refRpm: b.refRpm, lo: b.lo, peak: b.peak, hi: b.hi };
                });

                this.usingSamples = true;
                this.setEngineProfile(this.engineProfile);
            } catch (e) {}
        }

        async _tryLoadF1Samples() {
            const bands = [
                { url: "./assets/sounds/f1_v10_idle.ogg", refRpm: 4500,  lo: 2600,  peak: 4600,  hi: 9800  },
                { url: "./assets/sounds/f1_v10_low.ogg",  refRpm: 8800,  lo: 5400,  peak: 8900,  hi: 14600 },
                { url: "./assets/sounds/f1_v10_mid.ogg",  refRpm: 13400, lo: 9800,  peak: 13500, hi: 18600 },
                { url: "./assets/sounds/f1_v10_high.ogg", refRpm: 17600, lo: 13200, peak: 17800, hi: 23000 }
            ];

            try {
                const decoded = [];
                for (const b of bands) {
                    const resp = await fetch(b.url);
                    if (!resp.ok) return;
                    const buf = await resp.arrayBuffer();
                    const rawBuf = await this.ac.decodeAudioData(buf);
                    if (!rawBuf) return;
                    const smoothBuf = makeSeamlessLoopBuffer(this.ac, rawBuf, 0.045);
                    decoded.push({ ...b, buffer: smoothBuf });
                }

                this.f1SampleFilter = this.ac.createBiquadFilter();
                this.f1SampleFilter.type = "lowpass";
                this.f1SampleFilter.frequency.value = 3800;
                this.f1SampleFilter.Q.value = 0.85;

                this.f1ExhaustPeak = this.ac.createBiquadFilter();
                this.f1ExhaustPeak.type = "peaking";
                this.f1ExhaustPeak.frequency.value = 1950;
                this.f1ExhaustPeak.Q.value = 1.55;
                this.f1ExhaustPeak.gain.value = 4.6;

                this.f1AirShelf = this.ac.createBiquadFilter();
                this.f1AirShelf.type = "highshelf";
                this.f1AirShelf.frequency.value = 3200;
                this.f1AirShelf.gain.value = 3.2;

                this.f1SampleMaster = this.ac.createGain();
                this.f1SampleMaster.gain.value = (this.engineProfile === "gt_f1_apex") ? 0.88 : 0.0;

                this.f1SampleFilter.connect(this.f1ExhaustPeak);
                this.f1ExhaustPeak.connect(this.f1AirShelf);
                this.f1AirShelf.connect(this.f1SampleMaster);
                this.f1SampleMaster.connect(this.engineBus);

                this.f1SampleNodes = decoded.map((b) => {
                    const src = this.ac.createBufferSource();
                    src.buffer = b.buffer;
                    src.loop = true;
                    const g = this.ac.createGain();
                    g.gain.value = 0.0;
                    src.connect(g);
                    g.connect(this.f1SampleFilter);
                    src.start();
                    return { src, gain: g, refRpm: b.refRpm, lo: b.lo, peak: b.peak, hi: b.hi };
                });

                this.usingF1Samples = true;
                this.setEngineProfile(this.engineProfile);
            } catch (e) {}
        }

        playF1DownshiftBlip(rpm = 13500) {
            if (!this._canPlayFx() || !this.engineBus) return;
            try {
                const now = this.ac.currentTime;
                const baseHz = clamp((rpm / 12.0) * 1.14, 340, 1480);

                // Ladrido metálico corto de rev-match V10 (65 ms) + golpe seco de escape de titanio
                const osc = this.ac.createOscillator();
                osc.type = "sawtooth";
                osc.frequency.setValueAtTime(baseHz * 0.84, now);
                osc.frequency.exponentialRampToValueAtTime(baseHz * 1.18, now + 0.032);
                osc.frequency.exponentialRampToValueAtTime(baseHz * 0.92, now + 0.095);

                const bp = this.ac.createBiquadFilter();
                bp.type = "bandpass";
                bp.frequency.setValueAtTime(clamp(baseHz * 1.65, 650, 3200), now);
                bp.Q.value = 1.9;

                const g = this.ac.createGain();
                g.gain.setValueAtTime(0.0001, now);
                g.gain.linearRampToValueAtTime(0.18, now + 0.012);
                g.gain.exponentialRampToValueAtTime(0.0008, now + 0.105);

                osc.connect(bp);
                bp.connect(g);
                g.connect(this.engineBus);
                osc.start(now);
                osc.stop(now + 0.115);

                // Micro-estallido seco en admisión/escape
                const nSrc = this.ac.createBufferSource();
                nSrc.buffer = this._noiseBuf;
                const nBp = this.ac.createBiquadFilter();
                nBp.type = "bandpass";
                nBp.frequency.setValueAtTime(920, now);
                nBp.Q.value = 1.4;
                const ng = this.ac.createGain();
                ng.gain.setValueAtTime(0.0001, now);
                ng.gain.linearRampToValueAtTime(0.15, now + 0.008);
                ng.gain.exponentialRampToValueAtTime(0.0008, now + 0.075);
                nSrc.connect(nBp);
                nBp.connect(ng);
                ng.connect(this.effectsBus);
                nSrc.start(now, Math.random() * 1.4, 0.085);
            } catch (e) {}
        }

        _safeSet(param, val, tc = 0.04) {
            if (!param || !this.ac || !Number.isFinite(val)) return;
            try { param.setTargetAtTime(val, this.ac.currentTime, tc); } catch (e) {}
        }

        _canPlayFx() {
            return !!(this.unlocked && this.ac && !this.muted && this.soundEnabled && this.effectsEnabled && this._noiseBuf);
        }

        playUiClick() {
            if (!this.unlocked || !this.ac || this.muted || !this.soundEnabled) return;
            try {
                const now = this.ac.currentTime;
                const osc = this.ac.createOscillator();
                osc.type = "sine";
                osc.frequency.setValueAtTime(640, now);
                osc.frequency.exponentialRampToValueAtTime(320, now + 0.045);
                const g = this.ac.createGain();
                g.gain.setValueAtTime(0.10, now);
                g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
                osc.connect(g);
                g.connect(this.masterGain);
                osc.start(now);
                osc.stop(now + 0.055);
            } catch (e) {}
        }

        // Golpe sordo al subir al piano (eje delantero + retraso real del eje trasero según batalla)
        playKerbEntry(ev) {
            if (!this._canPlayFx()) return;
            const side = (ev && ev.side) ? clamp(ev.side, -1, 1) : 0;
            const intensity = clamp((ev && ev.intensity) || 0.6, 0.25, 1.25);
            const isSausage = !!(ev && ev.isSausage);
            const speedMs = Math.max(4, (ev && ev.speedMs) || 18);
            const wheelbase = (ev && ev.wheelbase) || 2.45;
            const rearDelay = clamp(wheelbase / speedMs, 0.04, 0.45);

            const fireThump = (when, gainMult, baseHz) => {
                try {
                    const ac = this.ac;
                    const pan = createPannerSafe(ac);
                    if (pan.pan) pan.pan.setValueAtTime(side * 0.72, when);
                    pan.connect(this.effectsBus);

                    const osc = ac.createOscillator();
                    osc.type = "sine";
                    osc.frequency.setValueAtTime(baseHz, when);
                    osc.frequency.exponentialRampToValueAtTime(38, when + 0.085);

                    const g = ac.createGain();
                    g.gain.setValueAtTime(0.001, when);
                    g.gain.linearRampToValueAtTime(0.26 * intensity * gainMult, when + 0.006);
                    g.gain.exponentialRampToValueAtTime(0.001, when + 0.095);

                    osc.connect(g);
                    g.connect(pan);
                    osc.start(when);
                    osc.stop(when + 0.105);
                } catch (e) {}
            };

            const now = this.ac.currentTime;
            fireThump(now, 1.0, isSausage ? 128 : 102);
            fireThump(now + rearDelay, 0.82, isSausage ? 114 : 92);
        }

        // Pistola neumática de aire comprimido real (percutor mecánico 34-40 Hz + aire filtrado en 2 tiempos)
        playWheelGun(wheelIndex = 0) {
            if (!this._canPlayFx()) return;
            try {
                const ac = this.ac;
                const now = ac.currentTime;
                const panVal = (wheelIndex === 0 || wheelIndex === 2) ? -0.68 : 0.68;
                const pan = createPannerSafe(ac);
                if (pan.pan) pan.pan.setValueAtTime(panVal, now);
                pan.connect(this.effectsBus);

                const scheduleBurst = (tStart, durSec, rateHz, baseFreq) => {
                    // 1. Ráfaga de aire comprimido
                    const air = ac.createBufferSource();
                    air.buffer = this._noiseBuf;
                    const airBp = ac.createBiquadFilter();
                    airBp.type = "bandpass";
                    airBp.frequency.setValueAtTime(2400, tStart);
                    airBp.frequency.exponentialRampToValueAtTime(1650, tStart + durSec);
                    airBp.Q.value = 1.8;

                    const airG = ac.createGain();
                    airG.gain.setValueAtTime(0.001, tStart);
                    airG.gain.linearRampToValueAtTime(0.14, tStart + 0.015);
                    airG.gain.setValueAtTime(0.12, tStart + durSec - 0.03);
                    airG.gain.exponentialRampToValueAtTime(0.001, tStart + durSec);

                    air.connect(airBp);
                    airBp.connect(airG);
                    airG.connect(pan);
                    air.start(tStart);
                    air.stop(tStart + durSec + 0.02);

                    // 2. Tren de impactos mecánicos del percutor
                    const step = 1.0 / rateHz;
                    const hits = Math.max(3, Math.floor(durSec * rateHz));
                    for (let h = 0; h < hits; h++) {
                        const th = tStart + h * step;
                        const osc = ac.createOscillator();
                        osc.type = "triangle";
                        osc.frequency.setValueAtTime(baseFreq + (h % 2) * 35, th);
                        osc.frequency.exponentialRampToValueAtTime(115, th + 0.016);

                        const hg = ac.createGain();
                        hg.gain.setValueAtTime(0.22, th);
                        hg.gain.exponentialRampToValueAtTime(0.001, th + 0.018);

                        osc.connect(hg);
                        hg.connect(pan);
                        osc.start(th);
                        osc.stop(th + 0.022);
                    }
                };

                // Tiempo 1: aflojar tuerca + Tiempo 2: apretar rueda nueva
                scheduleBurst(now,        0.18, 36, 480);
                scheduleBurst(now + 0.25, 0.20, 40, 540);
            } catch (e) {}
        }

        playJackUp() {
            if (!this._canPlayFx()) return;
            try {
                const ac = this.ac;
                const now = ac.currentTime;

                const air = ac.createBufferSource();
                air.buffer = this._noiseBuf;
                const bp = ac.createBiquadFilter();
                bp.type = "bandpass";
                bp.frequency.setValueAtTime(1400, now);
                bp.frequency.exponentialRampToValueAtTime(2800, now + 0.16);
                bp.Q.value = 1.4;
                const g = ac.createGain();
                g.gain.setValueAtTime(0.001, now);
                g.gain.linearRampToValueAtTime(0.18, now + 0.015);
                g.gain.exponentialRampToValueAtTime(0.001, now + 0.20);
                air.connect(bp); bp.connect(g); g.connect(this.effectsBus);
                air.start(now); air.stop(now + 0.22);

                const clank = ac.createOscillator();
                clank.type = "triangle";
                clank.frequency.setValueAtTime(175, now + 0.04);
                clank.frequency.exponentialRampToValueAtTime(62, now + 0.15);
                const cg = ac.createGain();
                cg.gain.setValueAtTime(0.24, now + 0.04);
                cg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
                clank.connect(cg); cg.connect(this.effectsBus);
                clank.start(now + 0.04); clank.stop(now + 0.18);
            } catch (e) {}
        }

        playJackDown() {
            if (!this._canPlayFx()) return;
            try {
                const ac = this.ac;
                const now = ac.currentTime;

                // Descarga de válvula de aire
                const air = ac.createBufferSource();
                air.buffer = this._noiseBuf;
                const bp = ac.createBiquadFilter();
                bp.type = "bandpass";
                bp.frequency.setValueAtTime(2200, now);
                bp.frequency.exponentialRampToValueAtTime(900, now + 0.14);
                bp.Q.value = 1.5;
                const g = ac.createGain();
                g.gain.setValueAtTime(0.15, now);
                g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
                air.connect(bp); bp.connect(g); g.connect(this.effectsBus);
                air.start(now); air.stop(now + 0.18);

                // Golpe grave de caída del chasis sobre las 4 suspensiones
                const thud = ac.createOscillator();
                thud.type = "sine";
                thud.frequency.setValueAtTime(112, now + 0.07);
                thud.frequency.exponentialRampToValueAtTime(34, now + 0.24);
                const tg = ac.createGain();
                tg.gain.setValueAtTime(0.36, now + 0.07);
                tg.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
                thud.connect(tg); tg.connect(this.effectsBus);
                thud.start(now + 0.07); thud.stop(now + 0.27);
            } catch (e) {}
        }

        setFuelFlowActive(active) {
            const next = !!active;
            if (next === this._fuelFlowActive) return;
            this._fuelFlowActive = next;
            if (!this.unlocked || !this.ac || !this.fuelFlowGain) return;

            this._safeSet(this.fuelFlowGain.gain, next ? 0.13 : 0.0, 0.08);
            if (this._canPlayFx()) {
                try {
                    const now = this.ac.currentTime;
                    const osc = this.ac.createOscillator();
                    osc.type = "triangle";
                    osc.frequency.setValueAtTime(next ? 320 : 240, now);
                    osc.frequency.exponentialRampToValueAtTime(next ? 140 : 95, now + 0.07);
                    const g = this.ac.createGain();
                    g.gain.setValueAtTime(0.16, now);
                    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
                    osc.connect(g); g.connect(this.effectsBus);
                    osc.start(now); osc.stop(now + 0.09);
                } catch (e) {}
            }
        }

        playPitReleaseBeep() {
            if (!this._canPlayFx()) return;
            try {
                const now = this.ac.currentTime;
                const osc = this.ac.createOscillator();
                osc.type = "sine";
                osc.frequency.setValueAtTime(880, now);
                osc.frequency.setValueAtTime(1174.66, now + 0.09);
                const g = this.ac.createGain();
                g.gain.setValueAtTime(0.11, now);
                g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
                osc.connect(g); g.connect(this.effectsBus);
                osc.start(now); osc.stop(now + 0.24);
            } catch (e) {}
        }

        playWallImpact(intensity = 0.5, isTecPro = false) {
            if (!this._canPlayFx()) return;
            try {
                const now = this.ac.currentTime;
                const lvl = clamp(intensity, 0.15, 1.0);
                this._duckLevel = Math.min(this._duckLevel, 1.0 - lvl * 0.42);

                const thud = this.ac.createOscillator();
                thud.type = "sine";
                thud.frequency.setValueAtTime(isTecPro ? 92 : 132, now);
                thud.frequency.exponentialRampToValueAtTime(30, now + 0.19);
                const tg = this.ac.createGain();
                tg.gain.setValueAtTime(0.52 * lvl, now);
                tg.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
                thud.connect(tg); tg.connect(this.effectsBus);
                thud.start(now); thud.stop(now + 0.23);

                const n = this.ac.createBufferSource();
                n.buffer = this._noiseBuf;
                const bp = this.ac.createBiquadFilter();
                bp.type = "bandpass";
                bp.frequency.setValueAtTime(isTecPro ? 480 : 1180, now);
                bp.Q.value = isTecPro ? 1.1 : 2.3;
                const ng = this.ac.createGain();
                ng.gain.setValueAtTime(0.42 * lvl, now);
                ng.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
                n.connect(bp); bp.connect(ng); ng.connect(this.effectsBus);
                n.start(now); n.stop(now + 0.26);
            } catch (e) {}
        }

        // Válvula de descarga suavizada (1750 -> 680 Hz, sin silbido agudo estridente)
        playBlowOff(level = 0.7) {
            if (!this._canPlayFx()) return;
            try {
                const now = this.ac.currentTime;
                const lvl = clamp(level, 0.25, 1.0);
                const src = this.ac.createBufferSource();
                src.buffer = this._noiseBuf;
                const bp = this.ac.createBiquadFilter();
                bp.type = "bandpass";
                bp.frequency.setValueAtTime(1750, now);
                bp.frequency.exponentialRampToValueAtTime(680, now + 0.19);
                bp.Q.value = 2.0;

                const g = this.ac.createGain();
                g.gain.setValueAtTime(0.001, now);
                g.gain.linearRampToValueAtTime(0.11 * lvl, now + 0.018);
                g.gain.exponentialRampToValueAtTime(0.001, now + 0.21);

                src.connect(bp); bp.connect(g); g.connect(this.effectsBus);
                src.start(now); src.stop(now + 0.23);
            } catch (e) {}
        }

        playBackfire(intensity = 0.7) {
            if (!this._canPlayFx()) return;
            try {
                const now = this.ac.currentTime;
                const lvl = clamp(intensity, 0.2, 1.0);

                const osc = this.ac.createOscillator();
                osc.type = "triangle";
                osc.frequency.setValueAtTime(148, now);
                osc.frequency.exponentialRampToValueAtTime(40, now + 0.11);
                const og = this.ac.createGain();
                og.gain.setValueAtTime(0.28 * lvl, now);
                og.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
                osc.connect(og); og.connect(this.effectsBus);
                osc.start(now); osc.stop(now + 0.13);

                const n = this.ac.createBufferSource();
                n.buffer = this._noiseBuf;
                const bp = this.ac.createBiquadFilter();
                bp.type = "bandpass";
                bp.frequency.value = 1150;
                bp.Q.value = 1.2;
                const ng = this.ac.createGain();
                ng.gain.setValueAtTime(0.24 * lvl, now);
                ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
                n.connect(bp); bp.connect(ng); ng.connect(this.effectsBus);
                n.start(now); n.stop(now + 0.10);
            } catch (e) {}
        }

        // 100% Zero-GC
        update(dt) {
            if (!this.unlocked || !this.ac || !this.vehiclePhysics) return;
            const veh = this.vehiclePhysics;
            const d = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);

            // Recuperación suave del ducking tras impactos
            if (this._duckLevel < 0.999) {
                this._duckLevel += (1.0 - this._duckLevel) * Math.min(1, d * 6.5);
                this._safeSet(this.duckGain.gain, this._duckLevel, 0.02);
            }

            if (!this.raceAudioActive) return;

            const input = this.ctx.input || { throttle: 0 };
            const maxEngineRpm = (veh.spec && veh.spec.engine && veh.spec.engine.revLimiterRpm)
                ? Math.max(9600, veh.spec.engine.revLimiterRpm + 500)
                : 9600;
            const rpm = Number.isFinite(veh.rpm) ? clamp(veh.rpm, 850, maxEngineRpm) : 1200;
            const thr = Number.isFinite(input.throttle) ? clamp(input.throttle, 0, 1) : 0;
            const effThr = veh.pitAutopilotActive ? (veh.speedKmh > 6 ? 0.30 : 0.12) : thr;
            const boost = Number.isFinite(veh.boostBar) ? clamp(veh.boostBar, 0, 1.8) : 0;
            const absMs = Math.abs(veh.speedMs || 0);
            const kmh = veh.speedKmh || 0;

            // 1. Motor (Samples F40 sin costura —incluyendo ONOKI afinado a RPM V10—, Samples F1 V10 4 bandas, o Sintetizador Multi-Perfil)
            const isOnokiV10Sound = (this.engineProfile === "onoki_gt_v12_r01");
            const useF40Samples = (this.engineProfile === "ferrari_f40" || isOnokiV10Sound) && this.usingSamples && this.sampleNodes.length > 0;
            const useF1Samples  = (this.engineProfile === "gt_f1_apex") && this.usingF1Samples && this.f1SampleNodes.length > 0;
            if (useF40Samples) {
                // ONOKI usa el banco real F40 mapeado a su rango V10 (1.550–10.500 RPM ÷ 1.35) con pitch 1.28x (orden de encendido V10 vs V8)
                const sampleRpm = isOnokiV10Sound ? (rpm / 1.35) : rpm;
                const pitchMult = isOnokiV10Sound ? 1.28 : 1.0;
                const brightBoost = isOnokiV10Sound ? 950 : 0;
                for (let i = 0; i < this.sampleNodes.length; i++) {
                    const b = this.sampleNodes[i];
                    const rate = clamp((sampleRpm / b.refRpm) * pitchMult, 0.45, 2.35);
                    this._safeSet(b.src.playbackRate, rate, 0.03);

                    let w = 0;
                    if (sampleRpm >= b.lo && sampleRpm <= b.peak) w = (sampleRpm - b.lo) / Math.max(1, b.peak - b.lo);
                    else if (sampleRpm > b.peak && sampleRpm <= b.hi) w = 1 - (sampleRpm - b.peak) / Math.max(1, b.hi - b.peak);
                    w = Math.sqrt(clamp(w, 0, 1));
                    this._safeSet(b.gain.gain, w * (0.42 + effThr * 0.48), 0.04);
                }
                this._safeSet(this.sampleFilter.frequency, 1050 + brightBoost + effThr * 4600 + (sampleRpm / 8000) * 1750, 0.05);
            } else if (useF1Samples) {
                const rpmFrac = clamp((rpm - 4000) / 14800, 0.0, 1.05);
                // Corte de encendido rápido y agresivo de F1 V10 (~26 Hz) al tocar el limitador a 18.800 RPM
                let limGate = 1.0;
                const f1LimRpm = (veh.spec && veh.spec.engine && veh.spec.engine.revLimiterRpm) || 19000;
                if (rpm >= f1LimRpm - 180 && effThr > 0.35 && !veh.pitLimiterCutting) {
                    this._f1LimPhase += d * 165.0;
                    limGate = Math.sin(this._f1LimPhase) > -0.15 ? 1.0 : 0.28;
                }
                for (let i = 0; i < this.f1SampleNodes.length; i++) {
                    const b = this.f1SampleNodes[i];
                    const rate = clamp(rpm / b.refRpm, 0.55, 1.68);
                    this._safeSet(b.src.playbackRate, rate, 0.020);

                    let w = 0;
                    if (rpm >= b.lo && rpm <= b.peak) w = (rpm - b.lo) / Math.max(1, b.peak - b.lo);
                    else if (rpm > b.peak && rpm <= b.hi) w = 1 - (rpm - b.peak) / Math.max(1, b.hi - b.peak);
                    w = Math.sqrt(clamp(w, 0, 1));
                    // Dinámica carga/descarga: al soltar gas baja el volumen y cierra filtro (retención ronca)
                    this._safeSet(b.gain.gain, w * (0.38 + effThr * 0.58) * limGate, 0.026);
                }
                this._safeSet(this.f1SampleFilter.frequency, 1650 + effThr * 5600 + rpmFrac * 4400, 0.032);
                if (this.f1ExhaustPeak) {
                    this._safeSet(this.f1ExhaustPeak.frequency, 960 + rpmFrac * 2650, 0.038);
                    this._safeSet(this.f1ExhaustPeak.gain, 3.0 + effThr * 3.8, 0.038);
                }
                if (this.f1AirShelf) {
                    this._safeSet(this.f1AirShelf.gain, 1.2 + effThr * 2.4 + rpmFrac * 2.2, 0.045);
                }
            } else if (this.oscMain) {
                let div = 15.0;
                let pulseMult = 0.75;
                let resHz = 190;
                let maxFiringHz = 760;
                let rpmRef = 8500;
                let filterBright = 1.0;
                if (this.engineProfile === "gt_f1_apex") {
                    div = 12.0; pulseMult = 1.5; resHz = 420; maxFiringHz = 1680; rpmRef = 18500; filterBright = 1.55;
                } else if (this.engineProfile === "onoki_gt_v12_r01") {
                    div = 12.0; pulseMult = 1.5; resHz = 340; maxFiringHz = 1100; rpmRef = 10500; filterBright = 1.25;
                } else if (this.engineProfile === "onoki_street_gt" || this.engineProfile === "onoki_wr4_rally") {
                    div = 30.0; pulseMult = 1.5; resHz = 165;
                } else if (this.engineProfile === "aston_vantage_gte") {
                    div = 15.0; pulseMult = 0.75; resHz = 145;
                }
                const firingHz = clamp(rpm / div, 42, maxFiringHz);
                const rpmFrac = clamp(rpm / rpmRef, 0, 1.12);
                this._safeSet(this.oscMain.frequency,  firingHz, 0.025);
                this._safeSet(this.oscHarm.frequency,  firingHz * 2.0, 0.025);
                this._safeSet(this.oscSub.frequency,   firingHz * 0.5, 0.025);
                this._safeSet(this.oscPulse.frequency, firingHz * pulseMult, 0.025);
                this._safeSet(this.exhaustRes.frequency, resHz + rpmFrac * (this.engineProfile === "gt_f1_apex" ? 560 : (this.engineProfile === "onoki_gt_v12_r01" ? 310 : 140)), 0.04);
                this._safeSet(this.synthFilter.frequency, (320 + effThr * 1450 + rpmFrac * 1150) * filterBright, 0.035);
                this._safeSet(this.synthBus.gain, (0.14 + effThr * 0.16) * (this.engineProfile === "gt_f1_apex" ? 1.12 : (this.engineProfile === "onoki_gt_v12_r01" ? 1.06 : 1.0)), 0.04);
            }

            // 1B. Soplido aerodinámico de aire a alta velocidad (> 145 km/h, más presente en F1 cockpit abierto)
            if (this.aeroWindGain && this.aeroWindFilter) {
                const windNorm = clamp((kmh - 145.0) / 210.0, 0.0, 1.0);
                const windMult = (this.engineProfile === "gt_f1_apex") ? 0.115 : 0.055;
                this._safeSet(this.aeroWindGain.gain, windNorm * windNorm * windMult, 0.08);
                this._safeSet(this.aeroWindFilter.frequency, 420 + windNorm * 980, 0.08);
            }

            // 2. Limitador de boxes discreto (14–18 Hz con filtro sincronizado + micro-petardeo grave)
            if (this._pitPopCooldown > 0) this._pitPopCooldown = Math.max(0, this._pitPopCooldown - d);
            if (veh.pitLimiterCutting && absMs > 5.0) {
                this._pitCutTimer -= d;
                if (this._pitCutTimer <= 0) {
                    this._pitCutOpen = !this._pitCutOpen;
                    const jitter = 0.85 + Math.random() * 0.30;
                    this._pitCutTimer = (this._pitCutOpen ? 0.034 : 0.026) * jitter;
                    if (!this._pitCutOpen && this._pitPopCooldown <= 0 && Math.random() < 0.30) {
                        this._pitPopCooldown = 0.24;
                        this.playBackfire(0.24);
                    }
                }
                this._safeSet(this.pitLimiterGain.gain, this._pitCutOpen ? 1.0 : 0.34, 0.008);
                this._safeSet(this.pitLimiterFilter.frequency, this._pitCutOpen ? 11000 : 720, 0.010);
            } else {
                this._pitCutOpen = true;
                this._safeSet(this.pitLimiterGain.gain, 1.0, 0.03);
                this._safeSet(this.pitLimiterFilter.frequency, 14000, 0.04);
            }

            // 3. Turbina
            if (this.turboOsc && this.turboGain) {
                this._safeSet(this.turboOsc.frequency, 2100 + boost * 2900, 0.05);
                this._safeSet(this.turboGain.gain, boost > 0.18 ? (boost * 0.016) : 0.0, 0.06);
            }

            // 4. Neumáticos (Asfalto 2 capas) vs Césped/Tierra/Grava — evaluación por rueda (Zero-GC)
            if (veh.wheelState && veh.wheelState.length === 4) {
                let asphaltScrubMax = 0;
                let asphaltSquealMax = 0;
                let asphaltPanSum = 0;
                let asphaltWeightSum = 0;

                let offroadWheels = 0;
                let offroadSlideMax = 0;
                let gravelRatio = 0;

                const spdMask = clamp((kmh - 8.0) / 22.0, 0.0, 1.0);
                const spinMask = clamp(Math.max(kmh / 18.0, veh.isPowerBrake ? 0.85 : 0.0), 0.0, 1.0);

                for (let i = 0; i < 4; i++) {
                    const ws = veh.wheelState[i];
                    if (!ws || !ws.grounded) continue;
                    const sid = ws.surfaceId || "asphalt_dry";
                    const isOff = (sid === "grass" || sid === "dirt" || sid === "gravel");

                    const sat = ws.saturation || 0;
                    const slipDeg = Math.abs(ws.slipAngleDeg || 0);
                    const slipRat = Math.abs(ws.slipRatio || 0);
                    const tLoss = ws.tractionLoss || 0;

                    if (isOff) {
                        offroadWheels++;
                        if (sid === "gravel") gravelRatio += 0.25;
                        const slideAmt = clamp((slipDeg - 2.5) / 18.0 + slipRat * 0.75 + (ws.locked ? 0.65 : 0.0), 0.0, 1.2);
                        if (slideAmt > offroadSlideMax) offroadSlideMax = slideAmt;
                    } else {
                        // Asfalto o piano: capa 1 (roce progresivo) y capa 2 (chillido orgánico solo al límite real)
                        const wetDamp = (sid === "asphalt_wet") ? 0.45 : 1.0;

                        const scrubSat = clamp((sat - 0.62) / 0.38, 0.0, 1.0);
                        const scrubAng = clamp((slipDeg - 3.2) / 9.5, 0.0, 1.0);
                        const scrubVal = Math.max(scrubSat, scrubAng, ws.locked ? 0.9 : 0.0) * wetDamp;
                        if (scrubVal > asphaltScrubMax) asphaltScrubMax = scrubVal;

                        const sqSat  = clamp((sat - 0.88) / 0.28, 0.0, 1.0);
                        const sqLoss = clamp((tLoss - 0.22) / 0.58, 0.0, 1.0);
                        const sqAng  = clamp((slipDeg - 7.8) / 11.5, 0.0, 1.0);
                        const sqSpin = (ws.spinning || veh.isPowerBrake) ? clamp((slipRat - 0.16) / 0.60, 0.0, 1.0) : 0.0;
                        const sqLock = ws.locked ? 0.95 : (veh.absActive && veh.isBraking ? 0.36 : 0.0);
                        const sqVal  = Math.max(sqSat * 0.85, sqLoss * 0.92, sqAng * 0.88, sqSpin * 0.90, sqLock) * wetDamp;

                        if (sqVal > asphaltSquealMax) asphaltSquealMax = sqVal;
                        if (scrubVal > 0.05) {
                            asphaltPanSum += (ws.spec ? ws.spec.side : 0) * scrubVal;
                            asphaltWeightSum += scrubVal;
                        }
                    }
                }

                // En asfalto: roce suave primero, chillido cálido después; en césped cae a 0 al instante
                const scrubGainTarget = clamp(asphaltScrubMax * 0.115 * Math.max(spdMask, spinMask * 0.65), 0.0, 0.13);
                const sqGainATarget   = clamp(Math.pow(asphaltSquealMax, 1.35) * 0.135 * spinMask, 0.0, 0.145);
                const sqGainBTarget   = clamp(Math.pow(Math.max(0, asphaltSquealMax - 0.18) / 0.82, 1.45) * 0.072 * spinMask, 0.0, 0.078);

                this._safeSet(this.tireScrubGain.gain, scrubGainTarget, 0.04);
                this._safeSet(this.tireScrubFilter.frequency, 540 + clamp(kmh * 1.4, 0, 260) + asphaltScrubMax * 90, 0.05);

                this._safeSet(this.tireSquealGainA.gain, sqGainATarget, 0.045);
                this._safeSet(this.tireSquealFilterA.frequency, 980 + clamp(kmh * 1.15, 0, 210) + asphaltSquealMax * 110, 0.055);

                this._safeSet(this.tireSquealGainB.gain, sqGainBTarget, 0.05);
                this._safeSet(this.tireSquealFilterB.frequency, 1520 + clamp(kmh * 1.35, 0, 260) + asphaltSquealMax * 140, 0.06);

                if (this.tirePanner && this.tirePanner.pan) {
                    const tirePan = asphaltWeightSum > 0.05 ? clamp((asphaltPanSum / asphaltWeightSum) * 0.45, -0.55, 0.55) : 0.0;
                    this._safeSet(this.tirePanner.pan, tirePan, 0.06);
                }

                // Césped / Tierra / Grava: roce grave y textura orgánica real (nunca chillido)
                if (offroadWheels > 0 && absMs > 1.2) {
                    const offFrac = offroadWheels * 0.25;
                    const offSpd = clamp(absMs / 28.0, 0.0, 1.0);
                    const slideBoost = 1.0 + offroadSlideMax * 0.72;
                    const gravelBoost = 1.0 + gravelRatio * 0.52;
                    this._safeSet(this.grassLowGain.gain, clamp(offFrac * offSpd * 0.22 * slideBoost * gravelBoost, 0.0, 0.34), 0.05);
                    this._safeSet(this.grassLowFilter.frequency, 175 + offSpd * 115 + gravelRatio * 95, 0.06);
                    this._safeSet(this.grassMidGain.gain, clamp(offFrac * offSpd * 0.145 * slideBoost * (1.0 + gravelRatio * 0.75), 0.0, 0.28), 0.05);
                    this._safeSet(this.grassMidFilter.frequency, 520 + offSpd * 290 + gravelRatio * 340, 0.06);
                } else {
                    this._safeSet(this.grassLowGain.gain, 0.0, 0.06);
                    this._safeSet(this.grassMidGain.gain, 0.0, 0.06);
                }
            }

            // 5. Pianos estéreo sincronizados con frecuencia real de dientes
            if (this.kerbGain && this.kerbOsc && this.kerbLfo) {
                const kInt = veh.kerbIntensity || 0;
                if (kInt > 0.08 && absMs > 2.0) {
                    const spdFactor = clamp(absMs / 28.0, 0.0, 1.0);
                    const ribHz = clamp(veh.kerbFreqHz || (absMs / 0.52), 8, 56);
                    const sausageMult = veh.kerbSausage ? 1.22 : 1.0;
                    this._safeSet(this.kerbOsc.frequency, (veh.kerbSausage ? 62 : 72) + spdFactor * 46, 0.02);
                    this._safeSet(this.kerbLfo.frequency, ribHz, 0.02);
                    this._safeSet(this.kerbGain.gain, clamp(0.24 * kInt * sausageMult, 0.0, 0.30), 0.02);
                    this._safeSet(this.kerbNoiseGain.gain, clamp(0.16 * kInt * sausageMult, 0.0, 0.22), 0.02);
                    if (this.kerbPanner && this.kerbPanner.pan) {
                        this._safeSet(this.kerbPanner.pan, clamp((veh.kerbPan || 0) * 0.78, -0.82, 0.82), 0.03);
                    }
                } else {
                    this._safeSet(this.kerbGain.gain, 0.0, 0.04);
                    this._safeSet(this.kerbNoiseGain.gain, 0.0, 0.04);
                }
            }

            // 6. Raspado de guardarraíl / roce chapa con chapa
            if (this.scrapeGain) {
                const sc = clamp(veh.wallScrapeIntensity || 0, 0, 1);
                this._safeSet(this.scrapeGain.gain, sc * 0.22, 0.03);
            }

            // 7. Motor 3D espacial del Rival IA (distancia real + paneo estéreo + Doppler + corte de cambio)
            if (this.aiGain && this.aiOscMain) {
                const ai = this.ctx && this.ctx.aiRival;
                if (ai && ai.isActive() && ai._isVisible) {
                    const dx = (ai.x || 0) - (veh.x || 0);
                    const dz = (ai.z || 0) - (veh.z || 0);
                    const dist = Math.hypot(dx, dz);

                    if (dist < 115.0) {
                        const prox = 1.0 / (1.0 + Math.pow(dist / 13.5, 1.55));
                        const isF1Ai = !!(ai.vehicleSpec && ai.vehicleSpec.id === "gt_f1_apex");
                        const isAstonAi = !!(ai.vehicleSpec && ai.vehicleSpec.id === "aston_vantage_gte");
                        const isOnokiV10Ai = !!(ai.vehicleSpec && ai.vehicleSpec.id === "onoki_gt_v12_r01");
                        const aiRpm = clamp(ai._rpm || (isF1Ai ? 4200 : (isOnokiV10Ai ? 1550 : 1200)), 950, isF1Ai ? 19200 : (isOnokiV10Ai ? 10900 : 8600));
                        const aiThr = clamp(ai._throttleCmd || 0, 0, 1);
                        const shiftDip = (ai._shiftTimer || 0) > 0 ? 0.36 : 1.0;

                        // Efecto Doppler real por velocidad relativa radial (acercándose = más agudo, pasando = cae el tono!)
                        const pSin = Math.sin(veh.heading || 0);
                        const pCos = Math.cos(veh.heading || 0);
                        const pvx = (veh.vLong || 0) * pSin + (veh.vLat || 0) * pCos;
                        const pvz = (veh.vLong || 0) * pCos - (veh.vLat || 0) * pSin;
                        const aSin = Math.sin(ai.heading || 0);
                        const aCos = Math.cos(ai.heading || 0);
                        const avx = (ai.speedMs || 0) * aSin;
                        const avz = (ai.speedMs || 0) * aCos;
                        const invD = 1.0 / Math.max(1.0, dist);
                        const closingMs = ((pvx - avx) * dx + (pvz - avz) * dz) * invD;
                        const doppler = clamp(1.0 + closingMs / 340.0, 0.85, 1.18);

                        const div = isF1Ai ? 12.0 : (isOnokiV10Ai ? 12.0 : (isAstonAi ? 15.4 : 14.2)); // F1 V10 / ONOKI V10 / Aston V8 / F40 V8
                        const firingHz = clamp((aiRpm / div) * doppler, 38, isF1Ai ? 1680 : (isOnokiV10Ai ? 1100 : 820));
                        const aiRpmFrac = clamp(aiRpm / (isF1Ai ? 18500 : (isOnokiV10Ai ? 10500 : 8200)), 0, 1.12);

                        this._safeSet(this.aiOscMain.frequency, firingHz, 0.025);
                        this._safeSet(this.aiOscHarm.frequency, firingHz * ((isAstonAi || isF1Ai || isOnokiV10Ai) ? 1.5 : 2.0), 0.025);
                        this._safeSet(this.aiOscSub.frequency,  firingHz * 0.5, 0.025);
                        this._safeSet(this.aiRes.frequency, (isF1Ai ? 420 : (isOnokiV10Ai ? 340 : (isAstonAi ? 145 : 205))) + aiRpmFrac * (isF1Ai ? 540 : (isOnokiV10Ai ? 310 : 145)), 0.04);

                        // Absorción atmosférica por distancia: cerca suena filoso/presente, lejos más grave/cálido
                        const airBright = (isF1Ai ? 650 : 420) + prox * (1450 + aiThr * 1650) + aiRpmFrac * (isF1Ai ? 1450 : 650) * prox;
                        this._safeSet(this.aiFilter.frequency, clamp(airBright, 320, isF1Ai ? 5800 : 4200), 0.035);

                        const targetVol = clamp(prox * (0.14 + aiThr * 0.16) * shiftDip * (isF1Ai ? 1.12 : 1.0), 0.0, 0.34);
                        this._safeSet(this.aiGain.gain, targetVol, 0.035);

                        // Paneo estéreo izquierda/derecha según posición del rival respecto a tu auto
                        if (this.aiPanner && this.aiPanner.pan) {
                            const relRight = dx * pCos - dz * pSin;
                            const pan = clamp(relRight / Math.max(3.0, dist), -0.88, 0.88);
                            this._safeSet(this.aiPanner.pan, pan, 0.04);
                        }
                    } else {
                        this._safeSet(this.aiGain.gain, 0.0, 0.06);
                    }
                } else {
                    this._safeSet(this.aiGain.gain, 0.0, 0.06);
                }
            }
        }

        dispose() {
            this._stopMenuPianoLoop();
            if (this.ac) {
                try { this.ac.close(); } catch (e) {}
                this.ac = null;
            }
            this.unlocked = false;
        }
    }

    GT.AudioEngine = AudioEngine;
})(window.GT = window.GT || {});
