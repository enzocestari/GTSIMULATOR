// src/core/SimEngine.js — Motor Central del Simulador GTsimulation (v1.1)
(function (GT) {
    "use strict";

    class SimEngine {
        constructor(canvas) {
            this.canvas = canvas;
            this.bus = new GT.EventBus();
            this.state = new GT.StateStore(this.bus);

            this.engine = null;
            this.scene = null;
            this.camera = null;
            this.graphics = null;
            this.physics = null;

            this.backendName = "WebGL2";
            this.isWebGPU = false;
            this.running = false;
            this._modules = [];
            this._sharedCtx = null;

            this.fps = 60;
            this.frameMs = 16.6;
            this._fpsSmooth = 60;
        }

        async boot(onProgress = () => {}) {
            if (typeof BABYLON === "undefined") {
                throw new Error("Babylon.js no se cargó. Revisá conexión a internet o el CDN.");
            }

            onProgress(18, "Inicializando motor gráfico Babylon.js...");
            await this._createBabylonEngine();
            this.engine.enableOfflineSupport = false;

            this.scene = new BABYLON.Scene(this.engine);
            this.scene.skipPointerMovePicking = true;
            this.scene.autoClear = false;
            this.scene.autoClearDepthAndStencil = true;
            this.camera = new BABYLON.FreeCamera("gtMainCamera", new BABYLON.Vector3(0, 2.5, -6), this.scene);
            this.camera.minZ = 0.20;
            this.camera.maxZ = 4500;
            this.camera.fov = 0.86;

            onProgress(45, "Compilando iluminación HDR, IBL y sombras...");
            this.graphics = new GT.GraphicsManager(this.engine, this.scene, this.bus, this.state);
            this.graphics.init(this.camera);

            onProgress(68, "Cargando motor de física Rapier3D (WASM 120 Hz)...");
            this.physics = new GT.RapierWorld(this.bus);
            await this.physics.init({ x: 0, y: -9.81, z: 0 }, (msg) => onProgress(78, msg));

            const onResize = () => this.graphics.handleResize();
            window.addEventListener("resize", onResize, { passive: true });
            window.addEventListener("orientationchange", () => setTimeout(onResize, 160), { passive: true });
            document.addEventListener("fullscreenchange", () => setTimeout(onResize, 120));

            onProgress(100, "Núcleo GTsimulation operativo.");
            this.bus.emit("engine:ready", {
                backend: this.backendName,
                rapierVersion: this.physics.version
            });
        }

        async _createBabylonEngine() {
            try {
                if (navigator.gpu && BABYLON.WebGPUEngine) {
                    const supported = await BABYLON.WebGPUEngine.IsSupportedAsync;
                    if (supported) {
                        const gpuEngine = new BABYLON.WebGPUEngine(this.canvas, {
                            antialias: true,
                            powerPreference: "high-performance"
                        });
                        await gpuEngine.initAsync();
                        this.engine = gpuEngine;
                        this.isWebGPU = true;
                        this.backendName = "WebGPU";
                        return;
                    }
                }
            } catch (err) {
                console.warn("[SimEngine] WebGPU fallback a WebGL2:", err.message || err);
            }

            this.engine = new BABYLON.Engine(this.canvas, true, {
                powerPreference: "high-performance",
                preserveDrawingBuffer: false,
                stencil: false,
                failIfMajorPerformanceCaveat: false
            });
            this.isWebGPU = false;
            this.backendName = "WebGL2";
        }

        registerModule(mod) {
            if (!mod || !mod.name) throw new Error("Todo módulo debe declarar una propiedad 'name'.");
            this._modules.push(mod);
            if (typeof mod.init === "function") {
                mod.init(this.getContext());
            }
            return mod;
        }

        getContext() {
            if (!this._sharedCtx) {
                this._sharedCtx = {
                    engine: this.engine,
                    scene: this.scene,
                    camera: this.camera,
                    bus: this.bus,
                    state: this.state,
                    graphics: this.graphics,
                    physics: this.physics,
                    input: { steer: 0, throttle: 0, brake: 0, handbrake: false }
                };
            }
            return this._sharedCtx;
        }

        start() {
            if (this.running) return;
            this.running = true;

            this.engine.runRenderLoop(() => {
                if (!this.running) return;
                const rawMs = this.engine.getDeltaTime ? this.engine.getDeltaTime() : 16.66;
                const safeMs = (Number.isFinite(rawMs) && rawMs > 0.1) ? Math.min(50, rawMs) : 16.66;
                const dt = safeMs / 1000;

                this.frameMs = safeMs;
                const instantFps = 1000 / safeMs;
                this._fpsSmooth = this._fpsSmooth * 0.90 + instantFps * 0.10;
                this.fps = Math.round(this._fpsSmooth);

                this.physics.step(dt, (fixedDt) => {
                    for (let i = 0; i < this._modules.length; i++) {
                        const m = this._modules[i];
                        if (typeof m.fixedUpdate === "function") m.fixedUpdate(fixedDt);
                    }
                });

                for (let i = 0; i < this._modules.length; i++) {
                    const m = this._modules[i];
                    if (typeof m.update === "function") m.update(dt);
                }

                this.scene.render();
            });
        }

        async requestFullscreenLandscape() {
            try {
                if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
                    await document.documentElement.requestFullscreen({ navigationUI: "hide" });
                }
            } catch (e) {}
            try {
                if (screen.orientation && screen.orientation.lock) {
                    await screen.orientation.lock("landscape");
                }
            } catch (e) {}
        }
    }

    GT.SimEngine = SimEngine;
})(window.GT = window.GT || {});
