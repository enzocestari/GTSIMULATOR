// src/vehicles/VehicleManager.js — Sistema Independiente de Vehículos GLB Pro (v2.2 — Realismo Pit Stop, Droop en Gato y Humo Calibrado)
// - Conserva 100% intactos: rig GT7, medición local del volante, sockets de cámara, proyección calibrada de `driver_gloves.png`,
//   suspensión 2-DOF, discos incandescentes, llamaradas doble núcleo, pintura ACES y `dispose()` limpio
// - v2.2 (Auditoría AAA de Realismo):
//   * Sombra de contacto AO y reflejo de freno anclados al piso durante la elevación del gato neumático (`pitJackHeight`)
//   * Extensión real de suspensión (*droop* hasta 6.4 cm) con las 4 ruedas colgadas en el aire durante el servicio + micro-sacudida al disparar `pit:wheelGun`
//   * Humo de neumáticos más fino, bajo y translúcido (gris caucho, sin nube blanca densa que tape difusor ni luces) y 0 emisión en boxes
//   * Encendido progresivo realista de luces de freno en rojo carmesí puro también bajo frenado de piloto automático y detención en cajón
(function (GT) {
    "use strict";

    function clamp(v, min, max) {
        return v < min ? min : (v > max ? max : v);
    }

    const EXCLUDE_NON_LIGHT_RE = /detail|tailgate|rotor|disc|caliper|pedal|body|paint|mirror|engine|trim|frame|strut|vent|interior|carbon|chassis|door|hood|wing|grill|grille|exhaust|wheel|rim|tire|tyre|glass|window|seat|dash/i;
    const STRICT_BRAKE_LIGHT_RE = /(^|[_\-\s])(brake.?light|tail.?light|rear.?light|stop.?light|rain.?light|light.?brake|brake.?lamp|tail.?lamp|brake.?led)([_\-\s]|$)/i;
    const STRICT_REV_LIGHT_RE = /(^|[_\-\s])(reverse.?light|rev.?light|reverse.?lamp|light.?reverse)([_\-\s]|$)/i;

    class VehicleManager {
        constructor() {
            this.name = "VehicleManager";
            this.ctx = null;
            this.vehiclePhysics = null;

            this.visualAnchor = null;
            this.activeLoadedRoot = null;
            this.isGLBLoaded = false;
            this.isGT7Rig = false;
            this.currentSpec = null;

            this.nodes = {
                bodySusp: null, doorL: null, doorR: null, hood: null, engineCover: null,
                popUpL: null, popUpR: null, steeringWheel: null, pedalGas: null, pedalBrake: null,
                hubs: [null, null, null, null],
                wheels: [null, null, null, null],
                rotors: [null, null, null, null]
            };
            this.baseHubY = [0.32, 0.32, 0.335, 0.335];
            this.baseBodyY = 0;
            this.hingeAngles = { doorL: -56, doorR: 56, hood: 38, engineCover: -46, popUpL: -32, popUpR: -32 };
            this.sockets = { cockpit: null, hood: null, bumper: null, exhaustL: null, exhaustC: null, exhaustR: null };
            this.mats = {
                paint: null, caliper: null, brake: null, turnL: null, turnR: null,
                reverse: null, headLow: null, headHigh: null, gauges: null, rotorFront: null, rotorRear: null
            };
            this._brakeMats = [];
            this._reverseMats = [];
            this._brakeLightSmooth = 0.0;

            // Micro-sacudida mecánica por rueda al recibir impacto de pistola neumática en boxes (Zero-GC)
            this._wheelGunJolt = [0, 0, 0, 0];
            this._wheelGunSpinOff = [0, 0, 0, 0];

            this.rigControls = { doorsOpen: false, engineOpen: false, hoodOpen: false, lowBeams: true, highBeams: false };
            this._animPos = { doors: 0, engine: 0, hood: 0, popUp: 0 };
            this._swBaseQuat = null;
            this._swRadiusM = 0.156;
            this._tmpQuat = new BABYLON.Quaternion();
            this._wheelVisualDeg = 0;

            this._projCenter = new BABYLON.Vector3();
            this._projRimPt  = new BABYLON.Vector3();
            this._projRim3D  = new BABYLON.Vector3();
            this._camRight   = new BABYLON.Vector3();
            this._projVp     = new BABYLON.Viewport(0, 0, 1, 1);

            this.flameMeshes = [];
            this._flameOuterMat = null;
            this._flameCoreMat = null;
            this.exhaustLight = null;
            this.popFlashTimer = 0;

            this._contactShadowMesh = null;
            this._contactShadowMat = null;
            this._contactShadowBaseW = 2.55;
            this._contactShadowBaseL = 4.95;

            this._brakeGroundGlowMesh = null;
            this._brakeGroundGlowMat = null;

            this._puffRoot = null;
            this._puffSmokeMat = null;
            this._puffDustMat = null;
            this._puffPool = [];
            this._puffCursor = 0;
            this._puffEmitAccum = 0;

            this._glovesWrap = null;
            this._glovesImg = null;
            this._glovesAvailable = false;
            this._glovesAspect = 16 / 9;
            this._afterRenderObs = null;
        }

        get partState() {
            return this.rigControls;
        }

        init(ctx) {
            this.ctx = ctx;
            ctx.bus.on("vehicle:shift", (ev) => {
                const v = this.vehiclePhysics;
                if (!v || !ev || ev.gear < 1) return;
                if (v.rpm >= 5200 || (ev.dir < 0 && v.rpm >= 4400)) {
                    this.popFlashTimer = ev.dir < 0 ? 0.15 : 0.10;
                }
            });
            ctx.bus.on("vehicle:backfire", (ev) => {
                const v = this.vehiclePhysics;
                if (!v || v.rpm < 4200) return;
                this.popFlashTimer = Math.max(this.popFlashTimer, (ev && ev.intensity > 0.6) ? 0.16 : 0.11);
            });
            ctx.bus.on("pit:wheelGun", (ev) => {
                const idx = (ev && Number.isFinite(ev.wheelIndex)) ? ev.wheelIndex : -1;
                if (idx >= 0 && idx < 4) {
                    this._wheelGunJolt[idx] = 0.42;
                    this._wheelGunSpinOff[idx] += (idx % 2 === 0 ? 0.38 : -0.38);
                }
            });
            ctx.bus.on("vehicle:reset", () => {
                for (let i = 0; i < 4; i++) {
                    this._wheelGunJolt[i] = 0;
                    this._wheelGunSpinOff[i] = 0;
                }
                this._clearActivePuffs();
            });

            this._initGlovesOverlay();

            if (ctx.scene && ctx.scene.onAfterRenderObservable) {
                this._afterRenderObs = ctx.scene.onAfterRenderObservable.add(() => {
                    this._syncProjectedGloves();
                });
            }
        }

        _initGlovesOverlay() {
            const old = document.getElementById("gtCockpitGlovesWrap");
            if (old) old.remove();

            const wrap = document.createElement("div");
            wrap.id = "gtCockpitGlovesWrap";
            wrap.style.cssText = [
                "position:fixed",
                "inset:0",
                "z-index:12",
                "pointer-events:none",
                "overflow:hidden",
                "display:none"
            ].join(";");

            const img = document.createElement("img");
            img.alt = "";
            img.decoding = "async";
            img.style.cssText = [
                "position:absolute",
                "left:0px",
                "top:0px",
                "width:1000px",
                "height:auto",
                "max-width:none",
                "transform-origin:0 0",
                "will-change:transform"
            ].join(";");

            img.onload = () => {
                this._glovesAvailable = true;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    this._glovesAspect = img.naturalWidth / img.naturalHeight;
                }
            };
            img.onerror = () => {
                if (!img.dataset.fbTried && img.src.endsWith(".webp")) {
                    img.dataset.fbTried = "1";
                    img.src = "./assets/textures/driver_gloves.png";
                    return;
                }
                this._glovesAvailable = false;
                wrap.style.display = "none";
            };

            wrap.appendChild(img);
            document.body.appendChild(wrap);
            this._glovesWrap = wrap;
            this._glovesImg = img;
            this._glovesLoadStarted = false;
            this._lastGloveTransform = "";
        }

        _syncProjectedGloves() {
            if (!this._glovesWrap || !this._glovesImg || !this.ctx || !this.vehiclePhysics) return;
            const wantCockpit = this.ctx.state.get("cameraMode") === "cockpit";
            const need3dGloves = wantCockpit && (!this.currentSpec || this.currentSpec.id !== "ferrari_f40");
            // Carga diferida: no descarga driver_gloves.webp en el F40 (que usa CockpitOverlay2D) ni fuera de cabina 3D
            if (need3dGloves && !this._glovesLoadStarted) {
                this._glovesLoadStarted = true;
                this._glovesImg.decoding = "async";
                this._glovesImg.src = "./assets/textures/driver_gloves.webp";
            }
            const isCockpit = this._glovesAvailable && need3dGloves;
            if (!isCockpit) {
                if (this._glovesWrap.style.display !== "none") this._glovesWrap.style.display = "none";
                return;
            }
            if (this._glovesWrap.style.display !== "block") this._glovesWrap.style.display = "block";

            const canvas = this.ctx.engine.getRenderingCanvas();
            const cam = this.ctx.camera;
            const sw = this.nodes.steeringWheel;
            if (!canvas || !cam || !sw) return;

            const vw = canvas.clientWidth || window.innerWidth;
            const vh = canvas.clientHeight || window.innerHeight;
            if (vw < 50 || vh < 50) return;

            this._projVp.width = vw;
            this._projVp.height = vh;

            sw.computeWorldMatrix(true);
            const swCenter3D = sw.getAbsolutePosition();

            cam.getDirectionToRef(BABYLON.Axis.X, this._camRight);
            this._projRim3D.set(
                swCenter3D.x + this._camRight.x * this._swRadiusM,
                swCenter3D.y + this._camRight.y * this._swRadiusM,
                swCenter3D.z + this._camRight.z * this._swRadiusM
            );

            const transformMat = this.ctx.scene.getTransformMatrix();
            BABYLON.Vector3.ProjectToRef(swCenter3D, BABYLON.Matrix.IdentityReadOnly, transformMat, this._projVp, this._projCenter);
            BABYLON.Vector3.ProjectToRef(this._projRim3D, BABYLON.Matrix.IdentityReadOnly, transformMat, this._projVp, this._projRimPt);

            const cx = Number.isFinite(this._projCenter.x) ? this._projCenter.x : vw * 0.5;
            const cy = Number.isFinite(this._projCenter.y) ? this._projCenter.y : vh * 0.79;
            let rimPx = Math.hypot(this._projRimPt.x - cx, this._projRimPt.y - cy);
            if (!Number.isFinite(rimPx)) rimPx = vh * 0.22;
            rimPx = Math.max(vh * 0.16, Math.min(vh * 0.28, rimPx));

            const imgW = (rimPx * 2.02) / 0.416;
            const scale = imgW / 1000.0;
            const baseH = 1000.0 / this._glovesAspect;
            // 100% GPU-composited transform (cero layout reflow por frame)
            const tf = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) rotate(${this._wheelVisualDeg.toFixed(1)}deg) scale(${scale.toFixed(4)}) translate3d(-500px, ${(-baseH * 0.507).toFixed(1)}px, 0)`;
            if (tf !== this._lastGloveTransform) {
                this._lastGloveTransform = tf;
                this._glovesImg.style.transform = tf;
            }
        }

        async attachToVehicle(vehiclePhysics) {
            this.vehiclePhysics = vehiclePhysics;
            this.currentSpec = vehiclePhysics.spec;
            const scene = this.ctx.scene;

            this._disposeCurrentVisuals();

            this.visualAnchor = new BABYLON.TransformNode("vehicleVisualAnchor", scene);
            this.visualAnchor.parent = vehiclePhysics.chassisNode;
            this.visualAnchor.position.set(0, -0.67, 0);

            let loaded = false;
            const asset = this.currentSpec.modelAsset;
            if (asset && asset.file && BABYLON.SceneLoader) {
                loaded = await this._tryLoadGLB(scene, asset.folder || "./assets/vehicles/", asset.file);
                if (!loaded) {
                    loaded = await this._tryLoadGLB(scene, "./assets/models/", asset.file);
                }
            }
            if (!loaded) {
                this.visualAnchor.position.set(0, 0, 0);
                this._buildFallbackMule(scene, this.ctx.graphics);
            }

            this._measureSteeringWheelRadius();
            this._setupContactShadow(scene);
            this._setupBrakeGroundGlow(scene);
            this._setupExhaustFlamesAndLights(scene);
            this._setupTireSmokePool(scene);
            vehiclePhysics.setVisualSockets(this.sockets);

            const savedPaint = this.ctx.state.get("selectedPaintId") || (asset ? asset.defaultPaintId : "rosso_corsa");
            this.applyPaint(savedPaint, false);

            this.ctx.bus.emit("vehicle:visualReady", {
                id: this.currentSpec.id,
                isGLB: this.isGLBLoaded,
                isGT7Rig: this.isGT7Rig
            });
            return this.isGLBLoaded;
        }

        _measureSteeringWheelRadius() {
            const sw = this.nodes.steeringWheel;
            this._swRadiusM = 0.156;
            if (!sw) return;
            try {
                const meshes = (typeof sw.getChildMeshes === "function")
                    ? sw.getChildMeshes(false).filter((m) => m.getTotalVertices && m.getTotalVertices() > 0)
                    : [];
                if (sw.getTotalVertices && sw.getTotalVertices() > 0) meshes.push(sw);
                if (!meshes.length) return;

                let maxR = 0;
                meshes.forEach((m) => {
                    const bb = m.getBoundingInfo().boundingBox;
                    const ext = bb.extendSize;
                    const r = Math.max(ext.x, ext.y);
                    if (r > maxR && r < 0.24) maxR = r;
                });
                if (maxR >= 0.12 && maxR <= 0.20) {
                    this._swRadiusM = maxR * 0.91;
                }
            } catch (e) {}
        }

        _clearActivePuffs() {
            for (let i = 0; i < this._puffPool.length; i++) {
                const p = this._puffPool[i];
                p.active = false;
                if (p.mesh && !p.mesh.isDisposed()) {
                    p.mesh.isVisible = false;
                    p.mesh.visibility = 0;
                }
            }
        }

        _disposeCurrentVisuals() {
            if (this._puffRoot) {
                try { this._puffRoot.dispose(false, true); } catch (e) {}
                this._puffRoot = null;
            }
            if (this._puffSmokeMat) { try { this._puffSmokeMat.dispose(true, true); } catch (e) {} this._puffSmokeMat = null; }
            if (this._puffDustMat)  { try { this._puffDustMat.dispose(true, true); } catch (e) {} this._puffDustMat = null; }
            this._puffPool = [];
            this._puffCursor = 0;

            if (this._flameOuterMat) { try { this._flameOuterMat.dispose(true, true); } catch (e) {} this._flameOuterMat = null; }
            if (this._flameCoreMat)  { try { this._flameCoreMat.dispose(true, true); } catch (e) {} this._flameCoreMat = null; }

            if (this._contactShadowMesh) {
                try { this._contactShadowMesh.dispose(false, true); } catch (e) {}
                this._contactShadowMesh = null;
            }
            if (this._contactShadowMat) {
                try { this._contactShadowMat.dispose(true, true); } catch (e) {}
                this._contactShadowMat = null;
            }

            if (this._brakeGroundGlowMesh) {
                try { this._brakeGroundGlowMesh.dispose(false, true); } catch (e) {}
                this._brakeGroundGlowMesh = null;
            }
            if (this._brakeGroundGlowMat) {
                try { this._brakeGroundGlowMat.dispose(true, true); } catch (e) {}
                this._brakeGroundGlowMat = null;
            }

            if (this.visualAnchor) {
                try { this.visualAnchor.dispose(false, true); } catch (e) {}
                this.visualAnchor = null;
            }
            this.activeLoadedRoot = null;
            this.isGLBLoaded = false;
            this.isGT7Rig = false;
            this._swBaseQuat = null;
            this.flameMeshes = [];
            this.exhaustLight = null;
            this._brakeMats = [];
            this._reverseMats = [];
            this._brakeLightSmooth = 0.0;
            for (let i = 0; i < 4; i++) {
                this._wheelGunJolt[i] = 0;
                this._wheelGunSpinOff[i] = 0;
            }
            Object.keys(this.sockets).forEach((k) => { this.sockets[k] = null; });
            Object.keys(this.mats).forEach((k) => { this.mats[k] = null; });
            this.nodes.hubs = [null, null, null, null];
            this.nodes.wheels = [null, null, null, null];
            this.nodes.rotors = [null, null, null, null];
            this.nodes.bodySusp = this.nodes.doorL = this.nodes.doorR = this.nodes.hood = this.nodes.engineCover = null;
            this.nodes.popUpL = this.nodes.popUpR = this.nodes.steeringWheel = this.nodes.pedalGas = this.nodes.pedalBrake = null;
        }

        dispose() {
            this._disposeCurrentVisuals();
            if (this._afterRenderObs && this.ctx && this.ctx.scene && this.ctx.scene.onAfterRenderObservable) {
                try { this.ctx.scene.onAfterRenderObservable.remove(this._afterRenderObs); } catch (e) {}
                this._afterRenderObs = null;
            }
            if (this._glovesWrap) {
                try { this._glovesWrap.remove(); } catch (e) {}
                this._glovesWrap = null;
                this._glovesImg = null;
            }
        }

        async _tryLoadGLB(scene, folder, file) {
            try {
                const runGlb = GT.enqueueGlbLoad || ((fn) => fn());
                const res = await runGlb(() => BABYLON.SceneLoader.ImportMeshAsync("", folder, file, scene));
                if (!res || !Array.isArray(res.meshes) || res.meshes.length === 0) return false;

                if (res.animationGroups) res.animationGroups.forEach((ag) => ag.stop());

                const gltfRoot = res.meshes[0];
                gltfRoot.parent = this.visualAnchor;
                this.activeLoadedRoot = gltfRoot;
                this.isGLBLoaded = true;

                const SHADOW_SKIP_RE = /light_|glass|window|interior|dash|gauge|pedal|steering|seat|badge|caliper|rotor|headliner|racenumber|licenseplate|housing|grille|kevlar|engine_v8|underbody/i;
                this._exhaustLitMeshes = [];
                res.meshes.forEach((m) => {
                    if (!m.getTotalVertices || m.getTotalVertices() === 0) return;
                    m.isPickable = false;
                    m.receiveShadows = false;
                    const nm = (m.name || "").toLowerCase();
                    const matNm = (m.material && m.material.name ? m.material.name : "").toLowerCase();
                    if (!SHADOW_SKIP_RE.test(nm) && !SHADOW_SKIP_RE.test(matNm)) {
                        this.ctx.graphics.registerShadowCaster(m);
                    }
                    if (/chassis|body_paint|body_carbon|body_coloured|body_base|enginecover/i.test(nm)) {
                        this._exhaustLitMeshes.push(m);
                    }
                });

                const allNodes = [];
                if (res.transformNodes) allNodes.push(...res.transformNodes);
                if (res.meshes) allNodes.push(...res.meshes);
                const find = (name) => allNodes.find((n) => n.name === name) || null;

                const STD = GT.GLB_STANDARD;
                const bodySusp = find(STD.nodes.bodySuspension);
                const hubFL = find(STD.nodes.wheelHubs[0]);

                if (bodySusp && hubFL) {
                    this.isGT7Rig = true;
                    this._bindGT7Rig(find, res.meshes);
                } else {
                    this.isGT7Rig = false;
                    this._upgradeGenericMaterials(res.meshes);
                }
                return true;
            } catch (err) {
                return false;
            }
        }

        _registerBrakeMaterial(mat) {
            if (!mat || this._brakeMats.indexOf(mat) !== -1) return;
            this._brakeMats.push(mat);
            if (!this.mats.brake) this.mats.brake = mat;
            // Tono rojo carmesí puro calibrado bajo ACES Filmic (evita viraje naranja/amarillo)
            if (mat.albedoColor) mat.albedoColor.set(0.42, 0.006, 0.006);
            if (mat.emissiveColor) mat.emissiveColor.set(0.82, 0.0, 0.003);
            mat.emissiveIntensity = 0.14;
        }

        _registerReverseMaterial(mat) {
            if (!mat || this._reverseMats.indexOf(mat) !== -1) return;
            this._reverseMats.push(mat);
            if (!this.mats.reverse) this.mats.reverse = mat;
            if (mat.emissiveColor) mat.emissiveColor.set(1.0, 0.98, 0.92);
            mat.emissiveIntensity = 0.0;
        }

        _bindGT7Rig(find, meshes) {
            const STD = GT.GLB_STANDARD;
            const toEuler = (node) => {
                if (!node) return null;
                if (node.rotationQuaternion) {
                    node.rotation = node.rotationQuaternion.toEulerAngles();
                    node.rotationQuaternion = null;
                }
                return node;
            };
            const readDeg = (node, fb) => {
                const d = node?.metadata?.gltf?.extras?.open_deg;
                return (typeof d === "number" && Number.isFinite(d)) ? d : fb;
            };

            this.nodes.bodySusp    = toEuler(find(STD.nodes.bodySuspension));
            this.nodes.doorL       = toEuler(find(STD.nodes.doorL));
            this.nodes.doorR       = toEuler(find(STD.nodes.doorR));
            this.nodes.hood        = toEuler(find(STD.nodes.hood));
            this.nodes.engineCover = toEuler(find(STD.nodes.engineCover));
            this.nodes.popUpL      = toEuler(find(STD.nodes.popUpL));
            this.nodes.popUpR      = toEuler(find(STD.nodes.popUpR));
            this.nodes.pedalGas    = toEuler(find(STD.nodes.pedalGas));
            this.nodes.pedalBrake  = toEuler(find(STD.nodes.pedalBrake));

            const isF1 = !!(this.currentSpec && this.currentSpec.id === "gt_f1_apex");
            if (this.nodes.bodySusp) {
                this.baseBodyY = this.nodes.bodySusp.position.y + (isF1 ? 0.0 : 0.042);
                this.nodes.bodySusp.position.y = this.baseBodyY;
            }

            this.hingeAngles.doorL       = readDeg(this.nodes.doorL, -56);
            this.hingeAngles.doorR       = readDeg(this.nodes.doorR, 56);
            this.hingeAngles.hood        = readDeg(this.nodes.hood, 38);
            this.hingeAngles.engineCover = readDeg(this.nodes.engineCover, -46);
            this.hingeAngles.popUpL      = readDeg(this.nodes.popUpL, -32);
            this.hingeAngles.popUpR      = readDeg(this.nodes.popUpR, -32);

            const sw = find(STD.nodes.steeringWheel);
            if (sw) {
                this.nodes.steeringWheel = sw;
                if (!sw.rotationQuaternion) sw.rotationQuaternion = BABYLON.Quaternion.FromEulerVector(sw.rotation);
                this._swBaseQuat = sw.rotationQuaternion.clone();
            }

            for (let i = 0; i < 4; i++) {
                const hub   = toEuler(find(STD.nodes.wheelHubs[i]));
                const wheel = toEuler(find(STD.nodes.wheels[i]));
                const rotor = toEuler(find(STD.nodes.rotors[i]));

                this.nodes.hubs[i]   = hub;
                this.nodes.wheels[i] = wheel;
                this.nodes.rotors[i] = rotor;

                if (hub) {
                    if (!isF1) {
                        if (i < 2) {
                            hub.position.x *= 0.972;
                            hub.position.y -= 0.018;
                        } else {
                            hub.position.y -= 0.015;
                        }
                    }
                    this.baseHubY[i] = hub.position.y;
                }
                if (!isF1) {
                    if (wheel) wheel.scaling.set(0.91, 0.91, 0.91);
                    if (rotor) rotor.scaling.set(0.91, 0.91, 0.91);
                }
            }

            Object.keys(STD.sockets).forEach((k) => { this.sockets[k] = find(STD.sockets[k]); });

            const seen = new Set();
            const matchMat = (nm, list) => Array.isArray(list) && list.indexOf(nm) >= 0;
            const uniqueMats = [];

            meshes.forEach((m) => {
                if (!m.material || seen.has(m.material)) return;
                seen.add(m.material);
                const mat = m.material;
                if (!(mat instanceof BABYLON.PBRMaterial)) return;
                uniqueMats.push({ mat, nm: mat.name || "", meshNm: m.name || "" });

                const nm = mat.name || "";
                mat.environmentIntensity = 0.92;

                if (matchMat(nm, STD.materials.paint)) {
                    this.mats.paint = mat;
                    mat.environmentIntensity = 0.95;
                } else if (matchMat(nm, STD.materials.caliper)) {
                    this.mats.caliper = mat;
                    mat.environmentIntensity = 0.95;
                    mat.clearCoat.isEnabled = true;
                    mat.clearCoat.intensity = 0.65;
                } else if (matchMat(nm, STD.materials.glass)) {
                    mat.environmentIntensity = 1.45;
                    mat.roughness = 0.04;
                    mat.alpha = 0.26;
                    mat.clearCoat.isEnabled = true;
                    mat.clearCoat.intensity = 0.85;
                } else if (matchMat(nm, STD.materials.rim)) {
                    mat.metallic = Math.max(mat.metallic || 0, 0.78);
                    mat.roughness = clamp(mat.roughness || 0.28, 0.20, 0.36);
                    mat.environmentIntensity = 1.25;
                } else if (matchMat(nm, STD.materials.tire)) {
                    mat.environmentIntensity = 0.55;
                    mat.roughness = Math.max(mat.roughness || 0.85, 0.86);
                } else if (matchMat(nm, STD.materials.rotorFront))   { this.mats.rotorFront = mat; mat.environmentIntensity = 1.15; }
                else if (matchMat(nm, STD.materials.rotorRear))    { this.mats.rotorRear = mat; mat.environmentIntensity = 1.15; }
                else if (matchMat(nm, STD.materials.brakeLight))   { this._registerBrakeMaterial(mat); }
                else if (matchMat(nm, STD.materials.turnL))        { this.mats.turnL = mat; }
                else if (matchMat(nm, STD.materials.turnR))        { this.mats.turnR = mat; }
                else if (matchMat(nm, STD.materials.reverseLight)) { this._registerReverseMaterial(mat); }
                else if (matchMat(nm, STD.materials.headLow))      { this.mats.headLow = mat; }
                else if (matchMat(nm, STD.materials.headHigh))     { this.mats.headHigh = mat; }
                else if (matchMat(nm, STD.materials.gauges))       { this.mats.gauges = mat; }
            });

            if (this._brakeMats.length === 0) {
                for (let i = 0; i < uniqueMats.length; i++) {
                    const { mat, nm, meshNm } = uniqueMats[i];
                    if (EXCLUDE_NON_LIGHT_RE.test(nm)) continue;
                    if (STRICT_BRAKE_LIGHT_RE.test(nm) || (!EXCLUDE_NON_LIGHT_RE.test(meshNm) && STRICT_BRAKE_LIGHT_RE.test(meshNm))) {
                        this._registerBrakeMaterial(mat);
                    }
                }
            }
            if (this._reverseMats.length === 0) {
                for (let i = 0; i < uniqueMats.length; i++) {
                    const { mat, nm } = uniqueMats[i];
                    if (!EXCLUDE_NON_LIGHT_RE.test(nm) && STRICT_REV_LIGHT_RE.test(nm)) {
                        this._registerReverseMaterial(mat);
                    }
                }
            }

            // Marcar materiales estáticos del vehículo como congelables (WebGPU-safe tras warmup)
            const dynamicMats = new Set([
                this.mats.paint, this.mats.caliper, this.mats.rotorFront, this.mats.rotorRear,
                this.mats.headHigh, this.mats.turnL, this.mats.turnR,
                ...this._brakeMats, ...this._reverseMats
            ]);
            for (let i = 0; i < uniqueMats.length; i++) {
                const mat = uniqueMats[i].mat;
                if (mat && !dynamicMats.has(mat)) {
                    mat.metadata = Object.assign(mat.metadata || {}, { gtStaticFreezable: true });
                }
            }
        }

        _upgradeGenericMaterials(meshes) {
            const seen = new Set();
            meshes.forEach((m) => {
                if (!m.material || !(m.material instanceof BABYLON.PBRMaterial) || seen.has(m.material)) return;
                seen.add(m.material);
                const mat = m.material;
                const nm = mat.name || "";
                const meshNm = m.name || "";
                mat.environmentIntensity = 0.92;

                if (!EXCLUDE_NON_LIGHT_RE.test(nm) && (STRICT_BRAKE_LIGHT_RE.test(nm) || (!EXCLUDE_NON_LIGHT_RE.test(meshNm) && STRICT_BRAKE_LIGHT_RE.test(meshNm)))) {
                    this._registerBrakeMaterial(mat);
                } else if (!EXCLUDE_NON_LIGHT_RE.test(nm) && STRICT_REV_LIGHT_RE.test(nm)) {
                    this._registerReverseMaterial(mat);
                } else if (/rim|alloy|spoke/i.test(nm)) {
                    mat.metallic = Math.max(mat.metallic || 0, 0.78);
                    mat.roughness = clamp(mat.roughness || 0.28, 0.20, 0.36);
                    mat.environmentIntensity = 1.25;
                } else if (/tire|tyre|rubber/i.test(nm)) {
                    mat.environmentIntensity = 0.55;
                    mat.roughness = Math.max(mat.roughness || 0.85, 0.86);
                } else {
                    const c = mat.albedoColor;
                    if (!this.mats.paint && c && c.r > 0.5 && c.r > c.g * 2.0) this.mats.paint = mat;
                }
            });
        }

        _buildFallbackMule(scene, graphics) {
            const paintMat = new BABYLON.PBRMaterial("mulePaintMat", scene);
            paintMat.albedoColor = new BABYLON.Color3(0.76, 0.016, 0.012);
            paintMat.metallic = 0.14; paintMat.roughness = 0.18; paintMat.environmentIntensity = 0.92;
            paintMat.clearCoat.isEnabled = true; paintMat.clearCoat.intensity = 0.72; paintMat.clearCoat.roughness = 0.09;
            this.mats.paint = paintMat;

            const dashMat = new BABYLON.PBRMaterial("muleDashMat", scene);
            dashMat.albedoColor = new BABYLON.Color3(0.09, 0.10, 0.12); dashMat.roughness = 0.78;
            const stripeMat = new BABYLON.PBRMaterial("muleStripeMat", scene);
            stripeMat.albedoColor = new BABYLON.Color3(0.95, 0.12, 0.10); stripeMat.emissiveColor = new BABYLON.Color3(0.55, 0.05, 0.04);
            const brakeLightMat = new BABYLON.PBRMaterial("muleBrakeLightMat", scene);
            brakeLightMat.albedoColor = new BABYLON.Color3(0.45, 0.01, 0.01);
            this._registerBrakeMaterial(brakeLightMat);
            const tireMat = new BABYLON.PBRMaterial("muleTireMat", scene);
            tireMat.albedoColor = new BABYLON.Color3(0.07, 0.075, 0.085); tireMat.roughness = 0.88; tireMat.environmentIntensity = 0.55;
            const rimMat = new BABYLON.PBRMaterial("muleRimMat", scene);
            rimMat.albedoColor = new BABYLON.Color3(0.72, 0.75, 0.80); rimMat.metallic = 0.85; rimMat.roughness = 0.24; rimMat.environmentIntensity = 1.25;

            const body = BABYLON.MeshBuilder.CreateBox("muleBody", { width: 1.88, height: 0.42, depth: 4.18 }, scene);
            body.position.set(0, -0.10, 0.14); body.material = paintMat; body.parent = this.visualAnchor;
            graphics.registerShadowCaster(body);

            const swPivot = new BABYLON.TransformNode("muleSwPivot", scene);
            swPivot.parent = this.visualAnchor; swPivot.position.set(-0.34, 0.29, 0.40); swPivot.rotation.x = -0.34;
            const swWheel = new BABYLON.TransformNode("muleSwWheel", scene);
            swWheel.parent = swPivot; this.nodes.steeringWheel = swWheel;

            const swRim = BABYLON.MeshBuilder.CreateTorus("muleSwRim", { diameter: 0.31, thickness: 0.032, tessellation: 28 }, scene);
            swRim.rotation.x = Math.PI * 0.5; swRim.material = dashMat; swRim.parent = swWheel;
            const swMark = BABYLON.MeshBuilder.CreateBox("muleSwMark", { width: 0.024, height: 0.038, depth: 0.038 }, scene);
            swMark.position.set(0, 0.155, 0); swMark.material = stripeMat; swMark.parent = swWheel;

            this.currentSpec.wheels.forEach((wSpec, i) => {
                const hub = new BABYLON.TransformNode("muleHub_" + wSpec.id, scene);
                hub.parent = this.visualAnchor; hub.position.set(wSpec.pos.x, wSpec.pos.y - 0.28, wSpec.pos.z);
                const spin = new BABYLON.TransformNode("muleSpin_" + wSpec.id, scene); spin.parent = hub;
                const tire = BABYLON.MeshBuilder.CreateCylinder("muleTire_" + wSpec.id, { diameter: wSpec.radiusM * 2, height: wSpec.widthM, tessellation: 24 }, scene);
                tire.rotation.z = Math.PI * 0.5; tire.material = tireMat; tire.parent = spin;
                const rim = BABYLON.MeshBuilder.CreateCylinder("muleRim_" + wSpec.id, { diameter: wSpec.radiusM * 1.28, height: wSpec.widthM + 0.015, tessellation: 16 }, scene);
                rim.rotation.z = Math.PI * 0.5; rim.material = rimMat; rim.parent = spin;
                this.nodes.hubs[i] = hub; this.nodes.wheels[i] = spin;
            });
        }

        _setupContactShadow(scene) {
            try {
                const tex = new BABYLON.DynamicTexture("gtCarAoTex", { width: 256, height: 256 }, scene, true);
                const c = tex.getContext();
                c.clearRect(0, 0, 256, 256);

                const gOuter = c.createRadialGradient(128, 128, 16, 128, 128, 122);
                gOuter.addColorStop(0.00, "rgba(0, 0, 0, 0.82)");
                gOuter.addColorStop(0.55, "rgba(0, 0, 0, 0.48)");
                gOuter.addColorStop(0.80, "rgba(0, 0, 0, 0.16)");
                gOuter.addColorStop(1.00, "rgba(0, 0, 0, 0.00)");
                c.fillStyle = gOuter;
                c.fillRect(0, 0, 256, 256);
                tex.hasAlpha = true;
                tex.update();

                const mat = new BABYLON.PBRMaterial("gtCarAoMat", scene);
                mat.unlit = true;
                mat.albedoTexture = tex;
                mat.albedoColor = BABYLON.Color3.White();
                mat.useAlphaFromAlbedoTexture = true;
                mat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
                mat.disableDepthWrite = true;
                mat.backFaceCulling = false;
                mat.zOffset = -2.2;
                mat.alpha = 0.64;

                const ch = this.currentSpec && this.currentSpec.chassis;
                const w = (ch && ch.widthM ? ch.widthM : 1.98) * 1.28;
                const l = (ch && ch.lengthM ? ch.lengthM : 4.42) * 1.12;
                this._contactShadowBaseW = w;
                this._contactShadowBaseL = l;

                const plane = BABYLON.MeshBuilder.CreateGround("gtCarContactAO", { width: w, height: l, subdivisions: 1 }, scene);
                plane.material = mat;
                plane.parent = this.visualAnchor;
                plane.position.set(0, 0.024, 0.04);
                plane.isPickable = false;
                plane.receiveShadows = false;
                plane.alphaIndex = 20;

                this._contactShadowMesh = plane;
                this._contactShadowMat = mat;
            } catch (e) {}
        }

        _setupBrakeGroundGlow(scene) {
            try {
                const tex = new BABYLON.DynamicTexture("gtBrakeGroundTex", { width: 128, height: 128 }, scene, true);
                const c = tex.getContext();
                c.clearRect(0, 0, 128, 128);

                const drawBeam = (cx) => {
                    const gr = c.createRadialGradient(cx, 54, 4, cx, 64, 52);
                    gr.addColorStop(0.00, "rgba(255, 16, 12, 0.50)");
                    gr.addColorStop(0.45, "rgba(210, 8, 6, 0.20)");
                    gr.addColorStop(1.00, "rgba(160, 0, 0, 0.00)");
                    c.fillStyle = gr;
                    c.beginPath();
                    c.arc(cx, 64, 52, 0, Math.PI * 2);
                    c.fill();
                };
                drawBeam(40);
                drawBeam(88);
                tex.hasAlpha = true;
                tex.update();

                const mat = new BABYLON.PBRMaterial("gtBrakeGroundMat", scene);
                mat.unlit = true;
                mat.albedoTexture = tex;
                mat.albedoColor = BABYLON.Color3.White();
                mat.useAlphaFromAlbedoTexture = true;
                mat.alphaMode = BABYLON.Engine.ALPHA_ADD;
                mat.disableDepthWrite = true;
                mat.backFaceCulling = false;
                mat.zOffset = -2.6;
                mat.alpha = 0.0;

                const ch = this.currentSpec && this.currentSpec.chassis;
                const w = (ch && ch.widthM ? ch.widthM : 1.98) * 1.05;
                const rearZ = -((ch && ch.lengthM ? ch.lengthM * 0.50 : 2.20) + 0.58);

                const plane = BABYLON.MeshBuilder.CreateGround("gtBrakeGroundGlow", { width: w, height: 1.55, subdivisions: 1 }, scene);
                plane.material = mat;
                plane.parent = this.visualAnchor;
                plane.position.set(0, 0.032, rearZ);
                plane.isPickable = false;
                plane.receiveShadows = false;
                plane.isVisible = false;
                plane.alphaIndex = 24;

                this._brakeGroundGlowMesh = plane;
                this._brakeGroundGlowMat = mat;
            } catch (e) {}
        }

        _createSoftPuffMaterial(scene, name, rgbArr, peakAlpha = 0.52) {
            const dt = new BABYLON.DynamicTexture(name + "_tex", { width: 128, height: 128 }, scene, true);
            const c = dt.getContext();
            c.clearRect(0, 0, 128, 128);
            const [r, g, b] = rgbArr;
            const gr = c.createRadialGradient(64, 64, 6, 64, 64, 60);
            gr.addColorStop(0.00, `rgba(${r},${g},${b},${peakAlpha.toFixed(2)})`);
            gr.addColorStop(0.42, `rgba(${r},${g},${b},${(peakAlpha * 0.54).toFixed(2)})`);
            gr.addColorStop(0.76, `rgba(${r},${g},${b},${(peakAlpha * 0.16).toFixed(2)})`);
            gr.addColorStop(1.00, `rgba(${r},${g},${b},0.00)`);
            c.fillStyle = gr;
            c.beginPath();
            c.arc(64, 64, 60, 0, Math.PI * 2);
            c.fill();
            dt.hasAlpha = true;
            dt.update();

            const mat = new BABYLON.PBRMaterial(name, scene);
            mat.unlit = true;
            mat.albedoTexture = dt;
            mat.albedoColor = BABYLON.Color3.White();
            mat.useAlphaFromAlbedoTexture = true;
            mat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            mat.disableDepthWrite = true;
            mat.backFaceCulling = false;
            return mat;
        }

        _setupTireSmokePool(scene) {
            try {
                this._puffRoot = new BABYLON.TransformNode("gtTirePuffRoot", scene);
                // Gris caucho realista y traslúcido (no nube blanca sólida) + polvo tierra/césped natural
                this._puffSmokeMat = this._createSoftPuffMaterial(scene, "gtTireSmokeMat", [208, 212, 218], 0.48);
                this._puffDustMat  = this._createSoftPuffMaterial(scene, "gtGrassDustMat", [150, 140, 106], 0.52);
                this._puffPool = [];
                this._puffCursor = 0;

                const count = 28;
                for (let i = 0; i < count; i++) {
                    const plane = BABYLON.MeshBuilder.CreatePlane("gtPuff_" + i, { size: 1.0 }, scene);
                    plane.parent = this._puffRoot;
                    plane.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
                    plane.material = this._puffSmokeMat;
                    plane.isPickable = false;
                    plane.isVisible = false;
                    plane.visibility = 0;
                    plane.alphaIndex = 95;
                    this._puffPool.push({
                        mesh: plane,
                        active: false,
                        age: 0,
                        life: 0.65,
                        vx: 0, vy: 0, vz: 0,
                        s0: 0.28, s1: 1.32,
                        baseVis: 0.36
                    });
                }
            } catch (e) {}
        }

        _spawnPuff(wx, wy, wz, vx, vy, vz, isDust, intensity) {
            if (!this._puffPool.length) return;
            const p = this._puffPool[this._puffCursor];
            this._puffCursor = (this._puffCursor + 1) % this._puffPool.length;

            p.active = true;
            p.age = 0;
            p.life = (isDust ? 0.48 : 0.68) + Math.random() * 0.20;
            p.vx = vx + (Math.random() - 0.5) * 0.65;
            p.vy = vy + (isDust ? 0.38 : 0.24) + Math.random() * 0.28;
            p.vz = vz + (Math.random() - 0.5) * 0.65;
            p.s0 = isDust ? 0.28 : 0.26;
            p.s1 = (isDust ? 1.24 : 1.36) * (0.76 + intensity * 0.38);
            p.baseVis = clamp((isDust ? 0.38 : 0.36) * intensity, 0.10, 0.42);

            p.mesh.material = isDust ? this._puffDustMat : this._puffSmokeMat;
            p.mesh.position.set(wx, wy, wz);
            p.mesh.scaling.set(p.s0, p.s0, p.s0);
            p.mesh.visibility = p.baseVis;
            p.mesh.isVisible = true;
        }

        _updateTirePuffs(safeDt, veh) {
            if (!this._puffPool.length) return;
            const hideInCockpit = this.ctx && this.ctx.state && this.ctx.state.get("cameraMode") === "cockpit";
            const inPitFreeze = !!(veh && (veh.pitStopState === "SERVICING" || veh.pitStopState === "READY"));

            this._puffEmitAccum += safeDt;
            if (!hideInCockpit && !inPitFreeze && this._puffEmitAccum >= 0.042 && veh && veh.wheelState) {
                const sinH = Math.sin(veh.heading || 0);
                const cosH = Math.cos(veh.heading || 0);
                const absSpd = Math.abs(veh.speedMs || 0);
                let emitted = false;

                for (let i = 0; i < 4; i++) {
                    const ws = veh.wheelState[i];
                    if (!ws || !ws.grounded) continue;

                    const offRoad = ws.surfaceId !== "asphalt_dry" && ws.surfaceId !== "kerb";
                    const slipDeg = Math.abs(ws.slipAngleDeg || 0);
                    const slipRat = Math.abs(ws.slipRatio || 0);
                    const slipFactor = clamp((slipDeg - 3.5) / 14.0 + (ws.tractionLoss || 0) * 0.85, 0, 1);

                    let smokeLvl = 0;
                    if (offRoad) {
                        smokeLvl = absSpd > 6.0 ? clamp((absSpd / 32.0) * (0.26 + 0.74 * slipFactor), 0, 0.82) : 0;
                    } else if (ws.locked) {
                        smokeLvl = 0.82;
                    } else if (ws.spinning || veh.isPowerBrake) {
                        smokeLvl = slipRat > 0.22 ? clamp((slipRat - 0.18) * 0.82, 0.18, 0.74) : 0;
                    } else if (ws.saturation > 0.985 && slipDeg > 7.5 && absSpd > 10.0) {
                        smokeLvl = clamp((slipDeg - 7.0) / 14.0, 0.20, 0.44);
                    }

                    if (smokeLvl > 0.20) {
                        const wp = ws.spec.pos;
                        // Emite pegado a la huella exterior trasera del neumático (no tapa difusor ni ópticas)
                        const lx = wp.x * 1.03;
                        const lz = wp.z - 0.18;
                        const wx = veh.x + lx * cosH + lz * sinH;
                        const wz = veh.z - lx * sinH + lz * cosH;
                        const wy = (ws.groundY !== undefined ? ws.groundY : (veh.y - 0.67)) + 0.11;
                        const backVx = -sinH * Math.min(3.5, absSpd * 0.16);
                        const backVz = -cosH * Math.min(3.5, absSpd * 0.16);
                        this._spawnPuff(wx, wy, wz, backVx, 0.12, backVz, offRoad, smokeLvl);
                        emitted = true;
                    }
                }
                if (emitted) this._puffEmitAccum = 0;
            }

            for (let i = 0; i < this._puffPool.length; i++) {
                const p = this._puffPool[i];
                if (!p.active) continue;
                p.age += safeDt;
                if (p.age >= p.life || hideInCockpit) {
                    p.active = false;
                    p.mesh.isVisible = false;
                    p.mesh.visibility = 0;
                    continue;
                }
                const t = p.age / p.life;
                const drag = Math.exp(-safeDt * 2.6);
                p.vx *= drag;
                p.vz *= drag;
                p.mesh.position.x += p.vx * safeDt;
                p.mesh.position.y += p.vy * safeDt;
                p.mesh.position.z += p.vz * safeDt;
                const sc = p.s0 + (p.s1 - p.s0) * Math.sqrt(t);
                p.mesh.scaling.set(sc, sc, sc);
                const fade = (t < 0.18) ? (t / 0.18) : (1.0 - (t - 0.18) / 0.82);
                p.mesh.visibility = p.baseVis * fade * fade;
            }
        }

        _createFlameGradientMaterial(scene, name, stops) {
            const dt = new BABYLON.DynamicTexture(name + "_tex", { width: 32, height: 128 }, scene, true);
            const c = dt.getContext();
            c.clearRect(0, 0, 32, 128);
            const gr = c.createLinearGradient(0, 0, 0, 128);
            for (let i = 0; i < stops.length; i++) {
                gr.addColorStop(stops[i][0], stops[i][1]);
            }
            c.fillStyle = gr;
            c.fillRect(0, 0, 32, 128);
            dt.hasAlpha = true;
            dt.update();

            const mat = new BABYLON.PBRMaterial(name, scene);
            mat.unlit = true;
            mat.albedoTexture = dt;
            mat.albedoColor = BABYLON.Color3.White();
            mat.useAlphaFromAlbedoTexture = true;
            mat.alphaMode = BABYLON.Engine.ALPHA_ADD;
            mat.disableDepthWrite = true;
            mat.backFaceCulling = false;
            return mat;
        }

        _setupExhaustFlamesAndLights(scene) {
            const parent = this.nodes.bodySusp || this.visualAnchor;

            this._flameOuterMat = this._createFlameGradientMaterial(scene, "gtFlameOuterMat", [
                [0.00, "rgba(255, 80, 12, 0.00)"],
                [0.32, "rgba(255, 118, 22, 0.58)"],
                [0.72, "rgba(255, 178, 52, 0.86)"],
                [1.00, "rgba(255, 226, 130, 0.96)"]
            ]);

            this._flameCoreMat = this._createFlameGradientMaterial(scene, "gtFlameCoreMat", [
                [0.00, "rgba(96, 185, 255, 0.00)"],
                [0.35, "rgba(130, 210, 255, 0.72)"],
                [0.75, "rgba(225, 244, 255, 0.94)"],
                [1.00, "rgba(255, 255, 255, 1.00)"]
            ]);

            const specs = [
                { sock: this.sockets.exhaustL, fb: [-0.11, -0.165, -2.02], rad: 0.062 },
                { sock: this.sockets.exhaustC, fb: [ 0.00, -0.150, -2.02], rad: 0.078 },
                { sock: this.sockets.exhaustR, fb: [ 0.11, -0.165, -2.02], rad: 0.062 }
            ];

            this.flameMeshes = specs.map((sp, idx) => {
                const outer = BABYLON.MeshBuilder.CreateCylinder("gtFlameOuter_" + idx, {
                    diameterTop: 0.006, diameterBottom: sp.rad, height: 0.30, tessellation: 10
                }, scene);
                outer.material = this._flameOuterMat;
                if (sp.sock) {
                    outer.parent = sp.sock;
                    outer.position.set(0, 0.044, -0.15);
                } else {
                    outer.parent = parent;
                    outer.position.set(sp.fb[0], sp.fb[1], sp.fb[2] - 0.15);
                }
                outer.rotation.x = -Math.PI * 0.5;
                outer.isVisible = false;
                outer.isPickable = false;
                outer.alphaIndex = 105;

                const core = BABYLON.MeshBuilder.CreateCylinder("gtFlameCore_" + idx, {
                    diameterTop: 0.004, diameterBottom: sp.rad * 0.54, height: 0.18, tessellation: 8
                }, scene);
                core.material = this._flameCoreMat;
                core.parent = outer;
                core.position.set(0, -0.055, 0);
                core.isVisible = false;
                core.isPickable = false;
                core.alphaIndex = 106;

                return { outer, core };
            });

            this.exhaustLight = new BABYLON.PointLight("gtExhaustLight", new BABYLON.Vector3(0, 0.05, -2.42), scene);
            this.exhaustLight.parent = parent;
            this.exhaustLight.diffuse = new BABYLON.Color3(1.0, 0.56, 0.16);
            this.exhaustLight.range = 2.2;
            this.exhaustLight.intensity = 0.0;
            // Limita la PointLight de llamarada solo a la carrocería trasera (evita encarecer shaders de toda la pista)
            if (Array.isArray(this._exhaustLitMeshes) && this._exhaustLitMeshes.length > 0) {
                this.exhaustLight.includedOnlyMeshes = this._exhaustLitMeshes.slice();
            }
            this._flamesVisible = false;
            this._lastRevInt = -1;
            this._lastHeadHighInt = -1;
        }

        applyPaint(paintId, saveState = true) {
            const cat = Array.isArray(GT.PAINT_CATALOG) ? GT.PAINT_CATALOG : [];
            const spec = cat.find((p) => p.id === paintId) || cat[0];
            if (!spec) return null;

            if (this.mats.paint) {
                const p = this.mats.paint;
                if (p.albedoTexture) p.albedoTexture = null;
                p.albedoColor.set(spec.albedo[0], spec.albedo[1], spec.albedo[2]);
                p.metallic = clamp(spec.metallic, 0.0, 0.88);
                p.roughness = clamp(Math.max(spec.roughness || 0.16, 0.16), 0.16, 0.72);
                p.environmentIntensity = clamp((spec.envIntensity || 1.2) * 0.66, 0.72, 1.02);

                if (p.clearCoat) {
                    const ccInt = clamp(spec.clearCoat || 0, 0.0, 0.76);
                    p.clearCoat.isEnabled = ccInt > 0.01;
                    p.clearCoat.intensity = ccInt;
                    p.clearCoat.roughness = clamp(Math.max(spec.clearCoatRoughness || 0.08, 0.08), 0.08, 0.35);
                    p.clearCoat.indexOfRefraction = spec.ior || 1.5;
                    p.clearCoat.isTintEnabled = spec.metallic > 0.4;
                    if (p.clearCoat.isTintEnabled) {
                        p.clearCoat.tintColor.set(
                            Math.min(1, spec.albedo[0] * 0.45 + 0.55),
                            Math.min(1, spec.albedo[1] * 0.45 + 0.55),
                            Math.min(1, spec.albedo[2] * 0.45 + 0.55)
                        );
                    }
                }
            }
            if (this.mats.caliper && spec.caliper) {
                this.mats.caliper.albedoColor.set(spec.caliper[0], spec.caliper[1], spec.caliper[2]);
            }
            if (saveState && this.ctx && this.ctx.state) this.ctx.state.set("selectedPaintId", spec.id, true);
            if (this.ctx && this.ctx.bus) this.ctx.bus.emit("vehicle:paintChanged", spec);
            return spec;
        }

        togglePart(partName) {
            if (partName === "doors")  this.rigControls.doorsOpen  = !this.rigControls.doorsOpen;
            if (partName === "engine") this.rigControls.engineOpen = !this.rigControls.engineOpen;
            if (partName === "hood")   this.rigControls.hoodOpen   = !this.rigControls.hoodOpen;
            if (partName === "lights") { this.rigControls.highBeams = !this.rigControls.highBeams; this.rigControls.lowBeams = true; }
            return this.rigControls;
        }

        update(dt) {
            if (!this.vehiclePhysics || !this.visualAnchor) return;
            const veh = this.vehiclePhysics;
            const safeDt = Math.min(0.05, Math.max(0.001, dt));
            const input = this.ctx.input || { throttle: 0, brake: 0 };

            if (veh.speedKmh > 12.0) {
                this.rigControls.doorsOpen = false; this.rigControls.engineOpen = false; this.rigControls.hoodOpen = false;
            }

            const wheelVisualRad = veh.steerInputSmooth * 1.047;
            this._wheelVisualDeg = wheelVisualRad * (180 / Math.PI);

            const hop = Math.max(0, veh._hopHeight || 0);
            const jack = Math.max(0, veh.pitJackHeight || 0);
            const totalLift = hop + jack;
            const heave = veh.bodyHeave || 0;
            const minDeltaY = jack > 0.005 ? -0.064 : -0.042;

            // 1. Suspensión visual 2-DOF + droop real en gato neumático + sacudida de pistola en boxes
            for (let i = 0; i < 4; i++) {
                const ws = veh.wheelState[i];
                const hub = this.nodes.hubs[i];
                const wheel = this.nodes.wheels[i];
                const rotor = this.nodes.rotors[i];

                let joltY = 0;
                if (this._wheelGunJolt[i] > 0.001) {
                    this._wheelGunJolt[i] = Math.max(0, this._wheelGunJolt[i] - safeDt * 1.65);
                    joltY = Math.sin(this._wheelGunJolt[i] * 74.0) * 0.007 * this._wheelGunJolt[i];
                }

                if (hub) {
                    if (this.isGT7Rig) {
                        const compDelta = (ws.compression - 0.048) * 0.62 + (ws.unsprungPosM || 0) * 0.45 - jack * 0.22;
                        const deltaY = clamp(compDelta, minDeltaY, 0.038) + joltY;
                        hub.position.y = this.baseHubY[i] + deltaY;
                        hub.rotation.y = -ws.steerRad;
                        hub.rotation.z = -ws.spec.side * clamp(deltaY * 1.35, -0.055, 0.045);
                    } else {
                        hub.position.y = ws.spec.pos.y - ws.springLength + joltY;
                        hub.rotation.y = ws.steerRad;
                    }
                }
                const spinTotal = ws.spinRad + this._wheelGunSpinOff[i];
                if (wheel) wheel.rotation.x = spinTotal;
                if (rotor) rotor.rotation.x = spinTotal;
            }

            // 2. Sombra de contacto AO pegada al suelo (anclada al hormigón también al elevar el gato neumático)
            if (this._contactShadowMesh && this._contactShadowMat) {
                this._contactShadowMesh.position.y = 0.024 - totalLift - heave;
                this._contactShadowMesh.rotation.z = -(veh.bodyRoll || 0) * 0.85;
                this._contactShadowMesh.rotation.x = -(veh.bodyPitch || 0) * 0.85;
                const spread = 1.0 + totalLift * 1.35;
                this._contactShadowMesh.scaling.set(spread, 1.0, spread);
                this._contactShadowMat.alpha = clamp(0.64 - totalLift * 2.4, 0.18, 0.66);
            }

            if (this.nodes.steeringWheel) {
                if (this._swBaseQuat) {
                    BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Z, wheelVisualRad, this._tmpQuat);
                    this._swBaseQuat.multiplyToRef(this._tmpQuat, this.nodes.steeringWheel.rotationQuaternion);
                } else {
                    this.nodes.steeringWheel.rotation.z = -wheelVisualRad;
                }
            }
            if (this.nodes.pedalGas)   this.nodes.pedalGas.rotation.x   = -(input.throttle || 0) * 0.30;
            if (this.nodes.pedalBrake) this.nodes.pedalBrake.rotation.x = -(input.brake || 0) * 0.24;

            if (this.isGT7Rig) {
                const D2R = Math.PI / 180;
                this._animPos.doors  += ((this.rigControls.doorsOpen  ? 1 : 0) - this._animPos.doors)  * Math.min(1, safeDt * 4.5);
                this._animPos.engine += ((this.rigControls.engineOpen ? 1 : 0) - this._animPos.engine) * Math.min(1, safeDt * 3.8);
                this._animPos.hood   += ((this.rigControls.hoodOpen   ? 1 : 0) - this._animPos.hood)   * Math.min(1, safeDt * 3.8);
                this._animPos.popUp  += ((this.rigControls.highBeams  ? 1 : 0) - this._animPos.popUp)  * Math.min(1, safeDt * 7.5);

                if (this.nodes.doorL)       this.nodes.doorL.rotation.y       = this._animPos.doors  * (this.hingeAngles.doorL * D2R);
                if (this.nodes.doorR)       this.nodes.doorR.rotation.y       = this._animPos.doors  * (this.hingeAngles.doorR * D2R);
                if (this.nodes.hood)        this.nodes.hood.rotation.x        = this._animPos.hood   * (this.hingeAngles.hood * D2R);
                if (this.nodes.engineCover) this.nodes.engineCover.rotation.x = this._animPos.engine * (this.hingeAngles.engineCover * D2R);
                if (this.nodes.popUpL)      this.nodes.popUpL.rotation.x      = this._animPos.popUp  * (this.hingeAngles.popUpL * D2R);
                if (this.nodes.popUpR)      this.nodes.popUpR.rotation.x      = this._animPos.popUp  * (this.hingeAngles.popUpR * D2R);
            }

            // 3. Incandescencia real de discos de freno (300°C -> 850°C)
            const applyRotorGlow = (mat, tempC) => {
                if (!mat) return;
                const g = clamp((tempC - 300) / 550, 0, 1);
                if (g <= 0.01) { mat.emissiveColor.set(0, 0, 0); mat.emissiveIntensity = 0; }
                else {
                    mat.emissiveColor.set(Math.min(1, g * 1.65), Math.max(0, (g - 0.30) * 0.85), Math.max(0, (g - 0.72) * 0.42));
                    mat.emissiveIntensity = 0.4 + g * 4.2;
                }
            };
            applyRotorGlow(this.mats.rotorFront, veh.brakeTempFrontC);
            applyRotorGlow(this.mats.rotorRear,  veh.brakeTempRearC);

            // 4. Luces de freno reales con respuesta suave de lámpara (rojo carmesí puro, también activas en boxes/piloto auto)
            const playerBrake = clamp(input.brake || 0, 0, 1);
            const pitBraking = !!(veh.isBraking && (veh.pitAutopilotActive || veh.pitStopState === "READY" || veh.pitStopState === "SERVICING"));
            const targetBrakeLvl = pitBraking
                ? 0.82
                : ((veh.isBraking || playerBrake > 0.04) ? Math.max(playerBrake, 0.45) : 0.0);

            this._brakeLightSmooth += (targetBrakeLvl - this._brakeLightSmooth) * Math.min(1, safeDt * 24.0);
            const bl = this._brakeLightSmooth;
            const brakeEmissiveInt = 0.14 + bl * 1.95;

            for (let i = 0; i < this._brakeMats.length; i++) {
                const bm = this._brakeMats[i];
                if (!bm) continue;
                bm.emissiveColor.set(0.82 + bl * 0.18, 0.0, 0.003 + bl * 0.002);
                bm.emissiveIntensity = brakeEmissiveInt;
            }
            if (this._brakeGroundGlowMesh && this._brakeGroundGlowMat) {
                const showGlow = bl > 0.06 && veh.onRoad !== false && hop < 0.03;
                this._brakeGroundGlowMesh.isVisible = showGlow;
                if (showGlow) {
                    this._brakeGroundGlowMesh.position.y = 0.032 - totalLift - heave;
                    this._brakeGroundGlowMesh.rotation.z = -(veh.bodyRoll || 0) * 0.85;
                    this._brakeGroundGlowMesh.rotation.x = -(veh.bodyPitch || 0) * 0.85;
                    this._brakeGroundGlowMat.alpha = clamp(bl * 0.16 * (1.0 - jack * 3.5), 0.0, 0.16);
                }
            }

            // 5. Luz de reversa blanca al activar botón R (dirty-checked)
            const revInt = veh.gear === -1 ? 3.2 : 0.0;
            if (revInt !== this._lastRevInt) {
                this._lastRevInt = revInt;
                for (let i = 0; i < this._reverseMats.length; i++) {
                    const rm = this._reverseMats[i];
                    if (!rm) continue;
                    rm.emissiveColor.set(1.0, 0.98, 0.92);
                    rm.emissiveIntensity = revInt;
                }
            }

            if (this.mats.headHigh) {
                const hhInt = this.rigControls.highBeams ? (0.4 + this._animPos.popUp * 4.0) : 0.0;
                if (Math.abs(hhInt - this._lastHeadHighInt) > 0.005) {
                    this._lastHeadHighInt = hhInt;
                    this.mats.headHigh.emissiveColor.set(1.0, 0.96, 0.84);
                    this.mats.headHigh.emissiveIntensity = hhInt;
                }
            }

            // 6. Llamaradas de escape de doble núcleo y humo/polvo calibrado
            if (this.popFlashTimer > 0) this.popFlashTimer = Math.max(0, this.popFlashTimer - safeDt);
            const showFlame = this.popFlashTimer > 0.01;
            if (showFlame || this._flamesVisible) {
                this._flamesVisible = showFlame;
                for (let i = 0; i < this.flameMeshes.length; i++) {
                    const pair = this.flameMeshes[i];
                    if (showFlame) {
                        const isC = (i === 1);
                        const vis = isC ? true : (Math.random() > 0.25);
                        pair.outer.isVisible = vis;
                        pair.core.isVisible = vis;
                        if (vis) {
                            const len = (isC ? 1.15 : 0.85) * (0.65 + Math.random() * 0.65);
                            const wSc = 0.85 + Math.random() * 0.30;
                            pair.outer.scaling.set(wSc, len, wSc);
                        }
                    } else {
                        pair.outer.isVisible = false;
                        pair.core.isVisible = false;
                    }
                }
                if (this.exhaustLight) this.exhaustLight.intensity = showFlame ? (0.85 + Math.random() * 0.45) : 0.0;
            }

            this._updateTirePuffs(safeDt, veh);
        }
    }

    GT.VehicleManager = VehicleManager;
})(window.GT = window.GT || {});
