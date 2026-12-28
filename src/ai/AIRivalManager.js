// src/ai/AIRivalManager.js — Rival IA de 3 Niveles (NOVATO / EXPERTO / PRO) con Física Real de Ruedas, Motor, Caja y Suspensión (v2.0)
// - Instancia el mismo modelo GLB seleccionado por el jugador vía cola segura `GT.enqueueGlbLoad`
// - Modelo físico acoplado a `vehicleSpec` (curva real de par, lag/spool de turbo, caja automática con corte de par al pasar marcha,
//   tracción trasera limitada por agarre de cubierta + transferencia de peso + círculo de fricción combinado + pendiente real de pista)
// - Animación 1:1 del rig GT7: dirección delantera correcta (`-steerRad`), compresión independiente de 4 cubos + camber dinámico,
//   giro independiente delantero/trasero con patinamiento real al largar, cabeceo/rolido resorte-amortiguador, deslizamiento sutil en curva,
//   discos de freno incandescentes, luces de freno carmesí y humo sutil de goma al largar fuerte
// - 100% desactivable (`off`) desde Selector de Circuito o Menú Pausa (0 costo CPU/GPU cuando está OFF)
(function (GT) {
    "use strict";

    const LEVEL_PRESETS = {
        easy: {
            id: "easy",
            label: "NOVATO",
            shortTag: "IA · NOVATO",
            paceMult: 0.74,
            throttleCap: 0.84,
            gripSkill: 0.88,
            brakeSkill: 0.80,
            lineFactor: 0.74,
            maxCapRatio: 0.82,
            reactionSec: 0.30,
            launchRampSec: 0.72,
            shiftDelayMult: 1.45,
            f40Hex: "#eab308",    // Giallo Modena
            astonTint: [1.0, 0.96, 0.72],
            badgeBg: "#15803d",
            badgeBorder: "#4ade80"
        },
        medium: {
            id: "medium",
            label: "EXPERTO",
            shortTag: "IA · EXPERTO",
            paceMult: 0.88,
            throttleCap: 0.94,
            gripSkill: 0.96,
            brakeSkill: 0.92,
            lineFactor: 0.90,
            maxCapRatio: 0.93,
            reactionSec: 0.16,
            launchRampSec: 0.50,
            shiftDelayMult: 1.15,
            f40Hex: "#1d4ed8",    // Blu Corsa
            astonTint: [0.76, 0.92, 1.0],
            badgeBg: "#1d4ed8",
            badgeBorder: "#60a5fa"
        },
        pro: {
            id: "pro",
            label: "PRO",
            shortTag: "IA · PRO",
            paceMult: 0.97,
            throttleCap: 1.00,
            gripSkill: 1.02,
            brakeSkill: 1.00,
            lineFactor: 1.00,
            maxCapRatio: 0.99,
            reactionSec: 0.08,
            launchRampSec: 0.36,
            shiftDelayMult: 0.95,
            f40Hex: "#18181b",    // Nero Daytona
            astonTint: [1.0, 0.78, 0.78],
            badgeBg: "#b91c1c",
            badgeBorder: "#f87171"
        }
    };

    const SMOKE_POOL_SIZE = 10;

    function clamp(v, min, max) {
        return v < min ? min : (v > max ? max : v);
    }

    function lerpAngle(a, b, t) {
        let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (diff < -Math.PI) diff += Math.PI * 2;
        return a + diff * t;
    }

    function sampleTorqueCurve(curve, rpm) {
        if (!Array.isArray(curve) || !curve.length) return 380;
        if (rpm <= curve[0][0]) return curve[0][1];
        const last = curve.length - 1;
        if (rpm >= curve[last][0]) return curve[last][1];
        for (let i = 0; i < last; i++) {
            const r0 = curve[i][0];
            const r1 = curve[i + 1][0];
            if (rpm >= r0 && rpm <= r1) {
                const t = (rpm - r0) / Math.max(1, r1 - r0);
                return curve[i][1] + (curve[i + 1][1] - curve[i][1]) * t;
            }
        }
        return curve[last][1];
    }

    class AIRivalManager {
        constructor() {
            this.name = "AIRivalManager";
            this.ctx = null;
            this.trackManager = null;
            this.vehicleSpec = null;
            this.level = "off"; // off | easy | medium | pro

            this._root = null;
            this._visualAnchor = null;
            this._loadedRoot = null;
            this._loadedVehicleId = null;
            this._loadingPromise = null;
            this._loadSeq = 0;
            this._isGT7Rig = false;

            this._hubs = [null, null, null, null];
            this._baseHubY = [0, 0, 0, 0];
            this._wheels = [null, null, null, null];
            this._rotors = [null, null, null, null];
            this._paintMat = null;
            this._brakeMats = [];
            this._rotorFrontMat = null;
            this._rotorRearMat = null;
            this._shadowMesh = null;
            this._shadowMat = null;
            this._badgeMesh = null;
            this._badgeMat = null;
            this._badgeTex = null;
            this._smokePool = [];
            this._smokeTex = null;
            this._smokeMat = null;
            this._smokeCursor = 0;
            this._smokeCooldown = 0;
            this._isVisible = false;

            // Parámetros físicos extraídos del vehicleSpec activo
            this._phys = this._extractPhysicsParams(null);

            // Estado cinemático y dinámico real del rival
            this.dist = 0;
            this.lat = 2.25;
            this.speedMs = 0;
            this.speedKmh = 0;
            this.x = 0;
            this.y = 0;
            this.z = 0;
            this.heading = 0;
            this.pitch = 0;
            this.roll = 0;
            this.steerAngle = 0;
            this.frontSpinRad = 0;
            this.rearSpinRad = 0;
            this.isBraking = false;
            this.brakeIntensity = 0;
            this.lap = 1;
            this.totalProgressM = 0;
            this._playerStartDist = 0;
            this._started = false;
            this._avoidLat = 0;
            this._gridLat = 2.25;
            this._latVel = 0;

            // Tren motriz + cubiertas + suspensión 2-DOF
            this._gear = 1;
            this._rpm = 1200;
            this._boostBar = 0;
            this._shiftTimer = 0;
            this._shiftCooldown = 0;
            this._launchElapsed = 0;
            this._rearSlipRatio = 0;
            this._throttleCmd = 0;
            this._longAccelMs2 = 0;
            this._longG = 0;
            this._latG = 0;
            this._bodyPitch = 0;
            this._bodyPitchVel = 0;
            this._bodyRoll = 0;
            this._bodyRollVel = 0;
            this._bodyHeave = 0;
            this._bodyHeaveVel = 0;
            this._yawSlipRad = 0;
            this._roadPitch = 0;
            this._roadRoll = 0;
            this._rumblePhase = 0;
            this._brakeTempFrontC = 85;
            this._brakeTempRearC = 75;
            this._wheelComp = [0, 0, 0, 0];

            this._qYaw = new BABYLON.Quaternion();
            this._qPitch = new BABYLON.Quaternion();
            this._qRoll = new BABYLON.Quaternion();
            this._qTmp = new BABYLON.Quaternion();
            this._contactCooldown = 0;

            this._battleOut = {
                active: false,
                level: "off",
                levelLabel: "OFF",
                playerPos: 1,
                gapSec: 0,
                gapM: 0,
                aiSpeedKmh: 0
            };
        }

        _extractPhysicsParams(spec) {
            const ch = (spec && spec.chassis) || {};
            const eng = (spec && spec.engine) || {};
            const dt = (spec && spec.drivetrain) || {};
            const tires = (spec && spec.tires) || {};
            const brk = (spec && spec.brakes) || {};
            const aero = (spec && spec.aero) || {};
            const wh = (spec && Array.isArray(spec.wheels)) ? spec.wheels : [];
            const frontW = wh.find((w) => w.axle === "front") || {};
            const rearW = wh.find((w) => w.axle === "rear") || {};
            const wheelbase = Math.max(2.1, Math.abs((frontW.pos ? frontW.pos.z : 1.4) - (rearW.pos ? rearW.pos.z : -1.1)));

            return {
                massKg: ch.massKg || 1140,
                weightFront: ch.weightDistributionFront || 0.44,
                comHeightM: ch.comHeightM || 0.44,
                wheelbaseM: wheelbase,
                idleRpm: eng.idleRpm || 1150,
                redlineRpm: eng.redlineRpm || 7600,
                revLimiterRpm: eng.revLimiterRpm || 7800,
                engineBrakingNm: eng.engineBrakingNm || 115,
                torqueCurve: eng.torqueCurve || [[1000, 210], [3000, 340], [5000, 425], [7000, 370]],
                turbo: eng.turbo || { enabled: true, maxBoostBar: 1.1, spoolRpmStart: 2700, spoolUpRate: 2.9, spoolDownRate: 6.0, boostTorqueGain: 0.35 },
                gearRatios: (Array.isArray(dt.gearRatios) && dt.gearRatios.length) ? dt.gearRatios : [2.77, 1.72, 1.23, 0.96, 0.77],
                finalDrive: dt.finalDrive || 3.45,
                efficiency: dt.efficiency || 0.88,
                shiftTimeSec: Math.max(0.08, (dt.shiftTimeSec || 0.085) * 1.45),
                autoShiftUpRpm: dt.autoShiftUpRpm || 7300,
                autoShiftDownRpm: dt.autoShiftDownRpm || 3400,
                rFront: frontW.radiusM || 0.325,
                rRear: rearW.radiusM || 0.338,
                muFront: (tires.front && tires.front.peakGripMu) || 1.12,
                muRear: (tires.rear && tires.rear.peakGripMu) || 1.18,
                rollRes: (tires.rear && tires.rear.rollingResistance) || 0.016,
                maxBrakeForceN: brk.maxBrakeForceN || 16000,
                brakeCoolRate: brk.coolingRate || 0.24,
                dragCoeff: aero.dragCoeff || 0.35,
                frontalAreaM2: aero.frontalAreaM2 || 1.90,
                dfFrontCoeff: aero.downforceFrontCoeff || 0.18,
                dfRearCoeff: aero.downforceRearCoeff || 0.38,
                maxSpeedKmhTarget: aero.maxSpeedKmhTarget || 322
            };
        }

        init(ctx) {
            this.ctx = ctx;
            if (ctx) {
                ctx.aiRival = this;
            }
            if (ctx && ctx.state) {
                this.level = ctx.state.get("aiRivalLevel") || "off";
            }
            if (ctx && ctx.bus) {
                ctx.bus.on("state:aiRivalLevel", (ev) => {
                    const next = (ev && ev.value) || "off";
                    this.setLevel(next);
                });
                ctx.bus.on("vehicle:reset", () => {
                    this.resetToGrid();
                });
            }
        }

        isActive() {
            return this.level !== "off" && !!LEVEL_PRESETS[this.level];
        }

        getPreset() {
            return LEVEL_PRESETS[this.level] || null;
        }

        async setContext(trackManager, vehicleSpec, levelOverride) {
            this.trackManager = trackManager;
            this.vehicleSpec = vehicleSpec || this.vehicleSpec;
            this._phys = this._extractPhysicsParams(this.vehicleSpec);
            const curVid = this.vehicleSpec ? this.vehicleSpec.id : null;
            if (levelOverride !== undefined) {
                this.level = LEVEL_PRESETS[levelOverride] ? levelOverride : "off";
            } else if (this.ctx && this.ctx.state) {
                this.level = this.ctx.state.get("aiRivalLevel") || "off";
            }

            if (!this.isActive()) {
                if (this._loadedVehicleId && curVid && this._loadedVehicleId !== curVid) {
                    this._disposeVisuals();
                } else {
                    this._setVisible(false);
                }
                return;
            }

            const needReload = !this._root || this._root.isDisposed() || !this._loadedRoot || this._loadedVehicleId !== curVid;
            if (needReload) {
                await this._ensureVisualLoaded();
            } else {
                this._applyRivalLiveryAndBadge();
            }
            this.resetToGrid();
        }

        async setLevel(level) {
            const safe = LEVEL_PRESETS[level] ? level : "off";
            const wasActive = this.isActive();
            this.level = safe;
            if (!this.isActive()) {
                this._setVisible(false);
                return;
            }
            if (this.trackManager && this.vehicleSpec) {
                this._phys = this._extractPhysicsParams(this.vehicleSpec);
                const needLoad = !this._root || this._root.isDisposed() || !this._loadedRoot || this._loadedVehicleId !== this.vehicleSpec.id;
                if (needLoad) {
                    await this._ensureVisualLoaded();
                } else {
                    this._applyRivalLiveryAndBadge();
                }
                if (!wasActive) {
                    this.resetToGrid();
                } else {
                    this._setVisible(true);
                }
            }
        }

        _disposeSmokePool() {
            for (let i = 0; i < this._smokePool.length; i++) {
                const p = this._smokePool[i];
                if (p && p.mesh) {
                    try { p.mesh.dispose(); } catch (e) {}
                }
            }
            this._smokePool = [];
            if (this._smokeMat) { try { this._smokeMat.dispose(); } catch (e) {} this._smokeMat = null; }
            if (this._smokeTex) { try { this._smokeTex.dispose(); } catch (e) {} this._smokeTex = null; }
        }

        _disposeVisuals() {
            this._loadSeq++;
            this._disposeSmokePool();
            if (this._root) {
                try { this._root.dispose(false, true); } catch (e) {}
                this._root = null;
            }
            this._visualAnchor = null;
            this._loadedRoot = null;
            this._loadedVehicleId = null;
            this._isGT7Rig = false;
            this._hubs = [null, null, null, null];
            this._baseHubY = [0, 0, 0, 0];
            this._wheels = [null, null, null, null];
            this._rotors = [null, null, null, null];
            this._paintMat = null;
            this._brakeMats = [];
            if (this._rotorFrontMat) { try { this._rotorFrontMat.dispose(); } catch (e) {} this._rotorFrontMat = null; }
            if (this._rotorRearMat)  { try { this._rotorRearMat.dispose(); }  catch (e) {} this._rotorRearMat = null; }
            if (this._shadowMat) { try { this._shadowMat.dispose(); } catch (e) {} this._shadowMat = null; }
            this._shadowMesh = null;
            if (this._badgeMat) { try { this._badgeMat.dispose(); } catch (e) {} this._badgeMat = null; }
            if (this._badgeTex) { try { this._badgeTex.dispose(); } catch (e) {} this._badgeTex = null; }
            this._badgeMesh = null;
            this._isVisible = false;
        }

        async _ensureVisualLoaded() {
            const scene = this.ctx && this.ctx.scene;
            const spec = this.vehicleSpec;
            if (!scene || !spec) return false;

            if (this._loadingPromise) {
                try { await this._loadingPromise; } catch (e) {}
                if (this._loadedRoot && !this._loadedRoot.isDisposed() && this._loadedVehicleId === spec.id) {
                    this._applyRivalLiveryAndBadge();
                    return true;
                }
            }

            this._disposeVisuals();
            const mySeq = ++this._loadSeq;

            const doLoad = async () => {
                const root = new BABYLON.TransformNode("gtAIRivalRoot", scene);
                root.rotationQuaternion = BABYLON.Quaternion.Identity();
                const anchor = new BABYLON.TransformNode("gtAIRivalAnchor", scene);
                anchor.parent = root;
                anchor.position.set(0, 0, 0);

                this._root = root;
                this._visualAnchor = anchor;

                let loaded = false;
                const asset = spec.modelAsset;
                const runGlb = GT.enqueueGlbLoad || ((fn) => fn());
                const tryFolders = [];
                if (asset && asset.file && BABYLON.SceneLoader) {
                    if (asset.folder) tryFolders.push(asset.folder);
                    tryFolders.push("./assets/vehicles/", "./assets/models/");
                }
                const tried = new Set();
                for (let f = 0; f < tryFolders.length && !loaded; f++) {
                    const folder = tryFolders[f];
                    if (tried.has(folder)) continue;
                    tried.add(folder);
                    try {
                        const res = await runGlb(() => BABYLON.SceneLoader.ImportMeshAsync("", folder, asset.file, scene));
                        if (mySeq !== this._loadSeq) {
                            if (res && res.meshes && res.meshes[0]) {
                                try { res.meshes[0].dispose(false, true); } catch (e) {}
                            }
                            return false;
                        }
                        if (res && Array.isArray(res.meshes) && res.meshes.length > 0) {
                            if (res.animationGroups) res.animationGroups.forEach((ag) => ag.stop());
                            const gltfRoot = res.meshes[0];
                            gltfRoot.parent = anchor;
                            this._loadedRoot = gltfRoot;
                            this._loadedVehicleId = spec.id;
                            this._bindRivalRig(res);
                            loaded = true;
                        }
                    } catch (e) {}
                }

                if (mySeq !== this._loadSeq) return false;
                if (!loaded) {
                    this._buildFallbackRivalMesh(scene, spec);
                    this._loadedVehicleId = spec.id;
                }

                this._buildShadowAndBadge(scene);
                this._buildSmokePool(scene);
                this._applyRivalLiveryAndBadge();
                this._setVisible(this.isActive());
                return true;
            };

            this._loadingPromise = doLoad().finally(() => { this._loadingPromise = null; });
            return this._loadingPromise;
        }

        _bindRivalRig(res) {
            const STD = GT.GLB_STANDARD;
            const allNodes = [];
            if (res.transformNodes) allNodes.push(...res.transformNodes);
            if (res.meshes) allNodes.push(...res.meshes);
            const find = (name) => allNodes.find((n) => n.name === name) || null;
            const toEuler = (node) => {
                if (!node) return null;
                if (node.rotationQuaternion) {
                    node.rotation = node.rotationQuaternion.toEulerAngles();
                    node.rotationQuaternion = null;
                }
                return node;
            };

            res.meshes.forEach((m) => {
                if (!m.getTotalVertices || m.getTotalVertices() === 0) return;
                m.isPickable = false;
                m.receiveShadows = false;
            });

            let foundGT7Hubs = 0;
            const isF1Rig = !!(this.vehicleSpec && this.vehicleSpec.id === "gt_f1_apex");
            if (STD && STD.nodes) {
                const bodySusp = toEuler(find(STD.nodes.bodySuspension));
                if (bodySusp && !isF1Rig) bodySusp.position.y += 0.042;
                for (let i = 0; i < 4; i++) {
                    const hub = toEuler(find(STD.nodes.wheelHubs[i]));
                    const wheel = toEuler(find(STD.nodes.wheels[i]));
                    const rotor = toEuler(find(STD.nodes.rotors[i]));
                    this._hubs[i] = hub;
                    this._wheels[i] = wheel;
                    this._rotors[i] = rotor;
                    if (hub) {
                        foundGT7Hubs++;
                        if (!isF1Rig) {
                            if (i < 2) { hub.position.x *= 0.972; hub.position.y -= 0.018; }
                            else       { hub.position.y -= 0.015; }
                        }
                        this._baseHubY[i] = hub.position.y;
                    }
                    if (!isF1Rig) {
                        if (wheel) wheel.scaling.set(0.91, 0.91, 0.91);
                        if (rotor) rotor.scaling.set(0.91, 0.91, 0.91);
                    }
                }
            }
            this._isGT7Rig = foundGT7Hubs >= 2;

            // Clonar materiales clave (pintura, luces de freno y discos de freno) para mantener independencia 100% respecto al jugador
            const seen = new Set();
            const matchMat = (nm, list) => Array.isArray(list) && list.indexOf(nm) >= 0;
            res.meshes.forEach((m) => {
                if (!m.material || !(m.material instanceof BABYLON.PBRMaterial)) return;
                const origMat = m.material;
                const nm = origMat.name || "";
                const isPaint = (STD && STD.materials && matchMat(nm, STD.materials.paint)) || nm === "Mat_CarPaint" || nm === "Mat_F1_Livery" || nm === "Mat_ONOKI_Livery";
                const isBrake = STD && STD.materials && matchMat(nm, STD.materials.brakeLight);
                const isRotF  = STD && STD.materials && matchMat(nm, STD.materials.rotorFront);
                const isRotR  = STD && STD.materials && matchMat(nm, STD.materials.rotorRear);

                if (isPaint) {
                    if (!this._paintMat) {
                        this._paintMat = origMat.clone("aiRivalPaintMat_" + this._loadSeq);
                        this._paintMat.metadata = { gtDynamicMat: true };
                    }
                    m.material = this._paintMat;
                } else if (isBrake) {
                    let bMat = seen.has(origMat) ? origMat._aiClone : null;
                    if (!bMat) {
                        bMat = origMat.clone("aiRivalBrakeMat_" + this._brakeMats.length + "_" + this._loadSeq);
                        bMat.metadata = { gtDynamicMat: true };
                        if (bMat.albedoColor) bMat.albedoColor.set(0.42, 0.006, 0.006);
                        if (bMat.emissiveColor) bMat.emissiveColor.set(0.85, 0.0, 0.004);
                        bMat.emissiveIntensity = 0.14;
                        origMat._aiClone = bMat;
                        seen.add(origMat);
                        this._brakeMats.push(bMat);
                    }
                    m.material = bMat;
                } else if (isRotF) {
                    if (!this._rotorFrontMat) {
                        this._rotorFrontMat = origMat.clone("aiRivalRotorF_" + this._loadSeq);
                        this._rotorFrontMat.metadata = { gtDynamicMat: true };
                        this._rotorFrontMat.emissiveColor = new BABYLON.Color3(0, 0, 0);
                        this._rotorFrontMat.emissiveIntensity = 0;
                    }
                    m.material = this._rotorFrontMat;
                } else if (isRotR) {
                    if (!this._rotorRearMat) {
                        this._rotorRearMat = origMat.clone("aiRivalRotorR_" + this._loadSeq);
                        this._rotorRearMat.metadata = { gtDynamicMat: true };
                        this._rotorRearMat.emissiveColor = new BABYLON.Color3(0, 0, 0);
                        this._rotorRearMat.emissiveIntensity = 0;
                    }
                    m.material = this._rotorRearMat;
                } else {
                    if (!seen.has(origMat)) {
                        seen.add(origMat);
                        origMat.environmentIntensity = Math.max(origMat.environmentIntensity || 0.85, 0.88);
                    }
                }
            });
        }

        _buildFallbackRivalMesh(scene, spec) {
            const ch = (spec && spec.chassis) || {};
            const L = ch.lengthM || 4.46;
            const W = ch.widthM || 1.97;
            const H = ch.heightM || 1.16;

            const pMat = new BABYLON.PBRMaterial("aiRivalFallbackPaint", scene);
            pMat.metallic = 0.18;
            pMat.roughness = 0.20;
            pMat.clearCoat.isEnabled = true;
            pMat.clearCoat.intensity = 0.72;
            pMat.metadata = { gtDynamicMat: true };
            this._paintMat = pMat;

            const body = BABYLON.MeshBuilder.CreateBox("aiRivalBody", { width: W * 0.94, height: H * 0.44, depth: L * 0.96 }, scene);
            body.parent = this._visualAnchor;
            body.position.set(0, H * 0.34, 0);
            body.material = pMat;
            body.isPickable = false;

            const cab = BABYLON.MeshBuilder.CreateBox("aiRivalCabin", { width: W * 0.66, height: H * 0.34, depth: L * 0.42 }, scene);
            cab.parent = this._visualAnchor;
            cab.position.set(0, H * 0.68, -L * 0.04);
            cab.material = pMat;
            cab.isPickable = false;
            this._loadedRoot = body;
        }

        _buildShadowAndBadge(scene) {
            if (!this._root) return;
            // Sombra de contacto AO pegada al asfalto bajo el auto rival
            const sTex = new BABYLON.DynamicTexture("aiShadowTex_" + this._loadSeq, { width: 128, height: 256 }, scene, true);
            const sc = sTex.getContext();
            sc.clearRect(0, 0, 128, 256);
            const sg = sc.createRadialGradient(64, 128, 12, 64, 128, 112);
            sg.addColorStop(0.0, "rgba(0,0,0,0.72)");
            sg.addColorStop(0.55, "rgba(0,0,0,0.40)");
            sg.addColorStop(1.0, "rgba(0,0,0,0.0)");
            sc.save();
            sc.scale(1.0, 2.0);
            sc.fillStyle = sg;
            sc.fillRect(0, 0, 128, 128);
            sc.restore();
            sTex.hasAlpha = true;
            sTex.update(true);

            const sMat = new BABYLON.PBRMaterial("aiShadowMat_" + this._loadSeq, scene);
            sMat.unlit = true;
            sMat.albedoTexture = sTex;
            sMat.albedoColor = BABYLON.Color3.White();
            sMat.useAlphaFromAlbedoTexture = true;
            sMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            sMat.disableDepthWrite = true;
            sMat.zOffset = -2.2;
            sMat.metadata = { gtDynamicMat: true };

            const sh = BABYLON.MeshBuilder.CreateGround("aiRivalShadow", { width: 2.55, height: 5.05, subdivisions: 1 }, scene);
            sh.parent = this._root;
            sh.position.set(0, 0.036, 0);
            sh.material = sMat;
            sh.isPickable = false;
            sh.receiveShadows = false;
            sh.alphaIndex = 62;
            this._shadowMesh = sh;
            this._shadowMat = sMat;

            // Etiqueta flotante limpia tipo Gran Turismo sobre el auto rival
            const bTex = new BABYLON.DynamicTexture("aiBadgeTex_" + this._loadSeq, { width: 256, height: 64 }, scene, true);
            const bMat = new BABYLON.PBRMaterial("aiBadgeMat_" + this._loadSeq, scene);
            bMat.unlit = true;
            bMat.albedoTexture = bTex;
            bMat.albedoColor = BABYLON.Color3.White();
            bMat.useAlphaFromAlbedoTexture = true;
            bMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            bMat.disableDepthWrite = true;
            bMat.backFaceCulling = false;
            bMat.metadata = { gtDynamicMat: true };

            const badge = BABYLON.MeshBuilder.CreatePlane("aiRivalBadge", { width: 1.75, height: 0.44 }, scene);
            badge.parent = this._root;
            badge.position.set(0, 1.98, 0);
            badge.billboardMode = BABYLON.Mesh.BILLBOARDMODE_Y;
            badge.material = bMat;
            badge.isPickable = false;
            badge.receiveShadows = false;
            badge.alphaIndex = 145;
            this._badgeMesh = badge;
            this._badgeMat = bMat;
            this._badgeTex = bTex;
        }

        _buildSmokePool(scene) {
            this._disposeSmokePool();
            const tex = new BABYLON.DynamicTexture("aiSmokeTex_" + this._loadSeq, { width: 64, height: 64 }, scene, true);
            const ctx = tex.getContext();
            ctx.clearRect(0, 0, 64, 64);
            const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
            g.addColorStop(0.0, "rgba(226, 232, 240, 0.48)");
            g.addColorStop(0.45, "rgba(203, 213, 225, 0.24)");
            g.addColorStop(1.0, "rgba(148, 163, 184, 0.0)");
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 64, 64);
            tex.hasAlpha = true;
            tex.update(true);

            const mat = new BABYLON.PBRMaterial("aiSmokeMat_" + this._loadSeq, scene);
            mat.unlit = true;
            mat.albedoTexture = tex;
            mat.albedoColor = BABYLON.Color3.White();
            mat.useAlphaFromAlbedoTexture = true;
            mat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
            mat.disableDepthWrite = true;
            mat.backFaceCulling = false;
            mat.alpha = 0.65;
            mat.metadata = { gtDynamicMat: true };

            this._smokeTex = tex;
            this._smokeMat = mat;
            this._smokePool = [];
            for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
                const p = BABYLON.MeshBuilder.CreatePlane("aiSmokePuff_" + i + "_" + this._loadSeq, { size: 0.72 }, scene);
                p.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
                p.material = mat;
                p.isPickable = false;
                p.receiveShadows = false;
                p.isVisible = false;
                p.alphaIndex = 120;
                this._smokePool.push({
                    mesh: p,
                    life: 0,
                    maxLife: 0.55,
                    vx: 0, vy: 0, vz: 0
                });
            }
        }

        _spawnSmokePuff(side, intensity) {
            if (!this._smokePool.length) return;
            const slot = this._smokePool[this._smokeCursor];
            this._smokeCursor = (this._smokeCursor + 1) % this._smokePool.length;
            const sinH = Math.sin(this.heading);
            const cosH = Math.cos(this.heading);
            const lx = side * 0.78;
            const lz = -1.32;
            const wx = this.x + lx * cosH + lz * sinH;
            const wz = this.z - lx * sinH + lz * cosH;
            slot.mesh.position.set(wx, this.y + 0.12, wz);
            const s0 = 0.34 + intensity * 0.24;
            slot.mesh.scaling.set(s0, s0, s0);
            slot.baseAlpha = clamp(intensity * 0.38, 0.12, 0.38);
            slot.mesh.visibility = slot.baseAlpha;
            slot.mesh.isVisible = this._isVisible;
            slot.vx = sinH * (this.speedMs * 0.12) + (Math.random() - 0.5) * 0.45;
            slot.vy = 0.55 + Math.random() * 0.35;
            slot.vz = cosH * (this.speedMs * 0.12) + (Math.random() - 0.5) * 0.45;
            slot.maxLife = 0.38 + intensity * 0.22;
            slot.life = slot.maxLife;
        }

        _updateSmokePool(dt) {
            for (let i = 0; i < this._smokePool.length; i++) {
                const s = this._smokePool[i];
                if (s.life <= 0) continue;
                s.life -= dt;
                if (s.life <= 0 || !this._isVisible) {
                    s.life = 0;
                    s.mesh.isVisible = false;
                    continue;
                }
                const prog = 1.0 - (s.life / s.maxLife);
                s.mesh.position.x += s.vx * dt;
                s.mesh.position.y += s.vy * dt;
                s.mesh.position.z += s.vz * dt;
                const sc = 0.38 + prog * 1.05;
                s.mesh.scaling.set(sc, sc, sc);
                s.mesh.visibility = clamp((1.0 - prog) * (s.baseAlpha || 0.32), 0, 0.40);
            }
        }

        _applyRivalLiveryAndBadge() {
            const preset = this.getPreset();
            if (!preset) return;

            if (this._paintMat) {
                const isTexturedLivery = !!(this.vehicleSpec && (this.vehicleSpec.id === "aston_vantage_gte" || this.vehicleSpec.id === "gt_f1_apex" || this.vehicleSpec.id === "onoki_gt_v12_r01"));
                if (isTexturedLivery && this._paintMat.albedoTexture) {
                    const [r, g, b] = preset.astonTint;
                    this._paintMat.albedoColor = new BABYLON.Color3(r, g, b);
                } else {
                    this._paintMat.albedoColor = BABYLON.Color3.FromHexString(preset.f40Hex);
                    this._paintMat.metallic = preset.id === "pro" ? 0.34 : 0.16;
                    this._paintMat.roughness = 0.18;
                    if (this._paintMat.clearCoat) {
                        this._paintMat.clearCoat.isEnabled = true;
                        this._paintMat.clearCoat.intensity = 0.78;
                    }
                }
            }

            if (this._badgeTex) {
                const c = this._badgeTex.getContext();
                c.clearRect(0, 0, 256, 64);
                c.fillStyle = "rgba(8, 12, 22, 0.84)";
                c.beginPath();
                c.roundRect(10, 6, 236, 52, 14);
                c.fill();
                c.strokeStyle = preset.badgeBorder;
                c.lineWidth = 4;
                c.stroke();

                c.fillStyle = preset.badgeBg;
                c.beginPath();
                c.roundRect(16, 12, 48, 40, 9);
                c.fill();
                c.fillStyle = "#ffffff";
                c.font = "900 24px sans-serif";
                c.textAlign = "center";
                c.textBaseline = "middle";
                c.fillText("IA", 40, 33);

                c.fillStyle = "#f8fafc";
                c.font = "900 25px sans-serif";
                c.textAlign = "left";
                c.fillText(preset.label, 78, 34);
                this._badgeTex.hasAlpha = true;
                this._badgeTex.update(true);
            }
        }

        _setVisible(vis) {
            this._isVisible = !!vis;
            if (!this._root || this._root.isDisposed()) return;
            this._root.setEnabled(this._isVisible);
            const meshes = this._root.getChildMeshes(false);
            for (let i = 0; i < meshes.length; i++) {
                meshes[i].isVisible = this._isVisible;
            }
            if (!this._isVisible) {
                for (let i = 0; i < this._smokePool.length; i++) {
                    this._smokePool[i].life = 0;
                    this._smokePool[i].mesh.isVisible = false;
                }
            }
        }

        resetToGrid() {
            const tm = this.trackManager;
            if (!tm || !tm.samples || tm.samples.length < 10) return;

            const tl = tm.totalLength || 5793;
            const spw = tm.getSpawnTransform();
            const info = tm.getClosestInfo(spw.pos.x, spw.pos.z);
            const baseDist = info ? info.dist : 0;

            this._playerStartDist = baseDist;
            // Posiciona al rival 11.0 m por delante en el cajón derecho de la grilla (visible al instante frente a tu auto)
            this.dist = ((baseDist + 11.0) % tl + tl) % tl;
            this.lat = 2.25;
            this._gridLat = 2.25;
            this._latVel = 0;
            this._avoidLat = 0;
            this.speedMs = 0;
            this.speedKmh = 0;
            this.steerAngle = 0;
            this.frontSpinRad = 0;
            this.rearSpinRad = 0;
            this.isBraking = false;
            this.brakeIntensity = 0;
            this.lap = 1;
            this.totalProgressM = 11.0;
            this._started = false;
            this._contactCooldown = 0;

            // Reinicio limpio de tren motriz, cubiertas y suspensión
            this._gear = 1;
            this._rpm = this._phys.idleRpm;
            this._boostBar = 0;
            this._shiftTimer = 0;
            this._shiftCooldown = 0;
            this._launchElapsed = 0;
            this._rearSlipRatio = 0;
            this._throttleCmd = 0;
            this._longAccelMs2 = 0;
            this._longG = 0;
            this._latG = 0;
            this._bodyPitch = 0;
            this._bodyPitchVel = 0;
            this._bodyRoll = 0;
            this._bodyRollVel = 0;
            this._bodyHeave = 0;
            this._bodyHeaveVel = 0;
            this._yawSlipRad = 0;
            this._rumblePhase = 0;
            this._brakeTempFrontC = 85;
            this._brakeTempRearC = 75;
            this._wheelComp = [0, 0, 0, 0];
            this._smokeCooldown = 0;

            for (let i = 0; i < this._smokePool.length; i++) {
                this._smokePool[i].life = 0;
                this._smokePool[i].mesh.isVisible = false;
            }

            this._syncPoseFromTrack(0.016, true);
            this._setVisible(this.isActive());
        }

        _sampleTrackAt(distM) {
            const tm = this.trackManager;
            const sm = tm.samples;
            const n = sm.length;
            const tl = tm.totalLength || 5793;
            const dNorm = ((distM % tl) + tl) % tl;

            // Búsqueda binaria exacta sobre sm[i].dist (O(log n), soporta cualquier espaciado de spline)
            let lo = 0, hi = n - 1;
            while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (sm[mid].dist <= dNorm) lo = mid;
                else hi = mid - 1;
            }
            const i0 = lo;
            const i1 = (i0 + 1) % n;
            const d0 = sm[i0].dist;
            const d1 = i1 === 0 ? tl : sm[i1].dist;
            const seg = Math.max(1e-4, d1 - d0);
            const fr = clamp((dNorm - d0) / seg, 0, 1);
            return { s0: sm[i0], s1: sm[i1], fr, dNorm };
        }

        _estimateSignedCurvature(distM) {
            const ahead = this._sampleTrackAt(distM + 14.0);
            const behind = this._sampleTrackAt(distM - 14.0);
            const t1x = behind.s0.flatTan.x + (behind.s1.flatTan.x - behind.s0.flatTan.x) * behind.fr;
            const t1z = behind.s0.flatTan.z + (behind.s1.flatTan.z - behind.s0.flatTan.z) * behind.fr;
            const t2x = ahead.s0.flatTan.x + (ahead.s1.flatTan.x - ahead.s0.flatTan.x) * ahead.fr;
            const t2z = ahead.s0.flatTan.z + (ahead.s1.flatTan.z - ahead.s0.flatTan.z) * ahead.fr;
            const l1 = Math.hypot(t1x, t1z) || 1;
            const l2 = Math.hypot(t2x, t2z) || 1;
            const u1x = t1x / l1, u1z = t1z / l1;
            const u2x = t2x / l2, u2z = t2z / l2;
            const dot = clamp(u1x * u2x + u1z * u2z, -1, 1);
            const ang = Math.acos(dot);
            const cross = u1x * u2z - u1z * u2x; // <0: giro a derecha (+1), >0: giro a izquierda (-1)
            const sign = cross < 0 ? 1 : -1;
            return sign * (ang / 28.0);
        }

        _syncPoseFromTrack(dt, snapHeading = false) {
            const tm = this.trackManager;
            if (!tm || !tm.samples || !tm.samples.length) return;
            const p = this._phys;

            const { s0, s1, fr } = this._sampleTrackAt(this.dist);
            const cx = s0.pos.x + (s1.pos.x - s0.pos.x) * fr;
            const cy = s0.pos.y + (s1.pos.y - s0.pos.y) * fr;
            const cz = s0.pos.z + (s1.pos.z - s0.pos.z) * fr;
            const hw = s0.halfW + (s1.halfW - s0.halfW) * fr;
            const bk = s0.bankRad + (s1.bankRad - s0.bankRad) * fr;
            const sl = s0.slopeRad + (s1.slopeRad - s0.slopeRad) * fr;
            let rx = s0.right.x + (s1.right.x - s0.right.x) * fr;
            let rz = s0.right.z + (s1.right.z - s0.right.z) * fr;
            const rLen = Math.hypot(rx, rz) || 1;
            rx /= rLen; rz /= rLen;

            let tx = s0.flatTan.x + (s1.flatTan.x - s0.flatTan.x) * fr;
            let tz = s0.flatTan.z + (s1.flatTan.z - s0.flatTan.z) * fr;
            const tLen = Math.hypot(tx, tz) || 1;
            tx /= tLen; tz /= tLen;

            this.x = cx + rx * this.lat;
            this.z = cz + rz * this.lat;
            const baseRoadY = cy + Math.sin(bk) * clamp(this.lat, -hw, hw);

            // Heading 100% continuo: tangente interpolada de pista + ángulo suave por velocidad lateral real (sin saltos discretos!)
            const trackHeading = Math.atan2(tx, tz);
            const laneHeadingOff = (this.speedMs > 1.2)
                ? clamp(Math.atan2(this._latVel, Math.max(6.5, this.speedMs)), -0.26, 0.26)
                : 0;
            const targetH = trackHeading + laneHeadingOff;
            this.heading = snapHeading ? trackHeading : lerpAngle(this.heading, targetH, clamp(dt * 12.0, 0, 1));

            // Curvatura y aceleración lateral real (G laterales para rolido, ángulo de deriva y dirección real)
            const kappa = this._estimateSignedCurvature(this.dist);
            const rawLatG = clamp((this.speedMs * this.speedMs * kappa) / 9.81, -2.1, 2.1);
            this._latG += (rawLatG - this._latG) * clamp(dt * 9.5, 0, 1);

            // Dirección delantera limpia Ackermann + ángulo real de cambio de carril (en 0 km/h las ruedas quedan rectas!)
            const rollMask = clamp((this.speedMs - 0.5) / 2.5, 0, 1);
            const ackermannSteer = Math.atan(p.wheelbaseM * kappa);
            const targetSteer = clamp((ackermannSteer * 1.15 + laneHeadingOff * 0.90) * rollMask, -0.44, 0.44);
            this.steerAngle = snapHeading ? 0 : (this.steerAngle + (targetSteer - this.steerAngle) * clamp(dt * 10.0, 0, 1));

            // Sutil ángulo de deriva (slip angle) al doblar fuerte — evita el efecto "auto sobre rieles"
            const gripSoft = clamp(1.35 / Math.max(0.9, p.muRear), 0.72, 1.25);
            const targetSlip = clamp(this._latG * 0.042 * gripSoft * clamp((this.speedMs - 8) / 25, 0, 1), -0.068, 0.068);
            this._yawSlipRad = snapHeading ? 0 : (this._yawSlipRad + (targetSlip - this._yawSlipRad) * clamp(dt * 7.5, 0, 1));

            // Vibración real sobre pianos cuando el rival pisa el borde interior/exterior
            const onKerbL = s0.hasKerbL && this.lat < -(hw - 1.15);
            const onKerbR = s0.hasKerbR && this.lat > (hw - 1.15);
            this._rumblePhase += this.speedMs * dt * 4.8;
            const kerbAmp = (onKerbL || onKerbR) ? clamp(this.speedMs / 35, 0.15, 1.0) : 0;
            const kerbRollVib = kerbAmp * Math.sin(this._rumblePhase * 3.1) * 0.011;
            const kerbHeaveVib = kerbAmp * Math.sin(this._rumblePhase * 3.7) * 0.012;

            // Dinámica de carrocería 2-DOF (resorte-amortiguador idéntico al auto del jugador en VehiclePhysics.js!)
            // longG > 0 (acelerando) -> targetPitch < 0 (trompa sube / cola se agacha)
            // longG < 0 (frenando)   -> targetPitch > 0 (trompa se hunde!)
            const downforceN = 0.5 * 1.225 * (p.dfFrontCoeff + p.dfRearCoeff) * p.frontalAreaM2 * this.speedMs * this.speedMs;
            const targetPitch = clamp(-this._longG * 0.029, -0.075, 0.082);
            const targetRoll  = clamp(this._latG * 0.032 + kerbRollVib, -0.098, 0.098);
            const targetHeave = clamp(-downforceN / 220000 + kerbHeaveVib, -0.042, 0.035);

            if (snapHeading) {
                this._roadPitch = sl;
                this._roadRoll = -bk;
                this._bodyPitch = 0;
                this._bodyPitchVel = 0;
                this._bodyRoll = 0;
                this._bodyRollVel = 0;
                this._bodyHeave = 0;
                this._bodyHeaveVel = 0;
            } else {
                this._roadPitch += (sl - this._roadPitch) * clamp(dt * 16.0, 0, 1);
                this._roadRoll  += (-bk - this._roadRoll) * clamp(dt * 16.0, 0, 1);
                this._bodyPitchVel += ((targetPitch - this._bodyPitch) * 138.0 - this._bodyPitchVel * 16.5) * dt;
                this._bodyPitch    += this._bodyPitchVel * dt;
                this._bodyRollVel  += ((targetRoll - this._bodyRoll) * 132.0 - this._bodyRollVel * 15.8) * dt;
                this._bodyRoll     += this._bodyRollVel * dt;
                this._bodyHeaveVel += ((targetHeave - this._bodyHeave) * 160.0 - this._bodyHeaveVel * 18.0) * dt;
                this._bodyHeave    += this._bodyHeaveVel * dt;
            }

            this.pitch = this._roadPitch + this._bodyPitch;
            this.roll  = this._roadRoll  + this._bodyRoll;
            this.y = baseRoadY + this._bodyHeave;

            if (this._root && !this._root.isDisposed()) {
                this._root.position.set(this.x, this.y, this.z);
                BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Y, this.heading + this._yawSlipRad, this._qYaw);
                BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.X, this.pitch, this._qPitch);
                BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Z, this.roll, this._qRoll);
                this._qYaw.multiplyToRef(this._qPitch, this._qTmp);
                this._qTmp.multiplyToRef(this._qRoll, this._root.rotationQuaternion);
            }

            // Mantener sombra de contacto AO pegada plana al asfalto aunque la carrocería cabecee o incline
            if (this._shadowMesh) {
                this._shadowMesh.position.y = 0.036 - this._bodyHeave;
                this._shadowMesh.rotation.z = -this._bodyRoll * 0.85;
                this._shadowMesh.rotation.x = -this._bodyPitch * 0.85;
            }

            // Giro independiente delantero/trasero continuo (sin saltos bruscos de velocidad angular!)
            const fOmega = this.speedMs / p.rFront;
            const slipSpinBoost = this._rearSlipRatio * 1.40 * clamp(this.speedMs / 3.5, 0, 1);
            const rOmega = (this.speedMs / p.rRear) * (1.0 + slipSpinBoost);
            this.frontSpinRad = (this.frontSpinRad + fOmega * dt) % (Math.PI * 200);
            this.rearSpinRad  = (this.rearSpinRad  + rOmega * dt) % (Math.PI * 200);

            // Animación real de 4 cubos de suspensión (compresión por transferencia de peso + camber dinámico + dirección corregida!)
            const sides = [-1, 1, -1, 1];
            for (let i = 0; i < 4; i++) {
                const isFront = i < 2;
                const side = sides[i];
                const pitchLoad = isFront ? (-this._longG * 0.014) : (this._longG * 0.015);
                const rollLoad  = -side * this._latG * 0.016;
                const kerbBump  = ((side < 0 && onKerbL) || (side > 0 && onKerbR))
                    ? Math.sin(this._rumblePhase * 3.5 + i * 1.1) * 0.014 * kerbAmp
                    : 0;
                const targetDeltaY = clamp(pitchLoad + rollLoad + kerbBump - this._bodyHeave * 0.65, -0.028, 0.032);
                this._wheelComp[i] += (targetDeltaY - this._wheelComp[i]) * clamp(dt * 18.0, 0, 1);

                const hub = this._hubs[i];
                if (hub) {
                    if (this._isGT7Rig) {
                        hub.position.y = this._baseHubY[i] + this._wheelComp[i];
                        if (isFront) {
                            // Eje Y invertido en rig GT7 (igual que VehicleManager.js:1110!)
                            const ack = (this.steerAngle * side > 0) ? 1.12 : 0.92;
                            hub.rotation.y = -this.steerAngle * ack;
                        }
                        hub.rotation.z = -side * clamp(this._wheelComp[i] * 1.35, -0.055, 0.045);
                    } else if (isFront) {
                        hub.rotation.y = this.steerAngle;
                    }
                }
                const spin = isFront ? this.frontSpinRad : this.rearSpinRad;
                if (this._wheels[i]) this._wheels[i].rotation.x = spin;
                if (this._rotors[i]) this._rotors[i].rotation.x = spin;
            }

            // Temperatura e incandescencia real de discos de freno (300°C -> 850°C)
            const heatF = this.brakeIntensity * this.speedMs * 5.8 * dt;
            const heatR = this.brakeIntensity * this.speedMs * 3.4 * dt;
            const coolF = (this._brakeTempFrontC - 75) * (0.14 + this.speedMs * 0.008) * p.brakeCoolRate * dt;
            const coolR = (this._brakeTempRearC  - 70) * (0.14 + this.speedMs * 0.008) * p.brakeCoolRate * dt;
            this._brakeTempFrontC = clamp(this._brakeTempFrontC + heatF - coolF, 75, 860);
            this._brakeTempRearC  = clamp(this._brakeTempRearC  + heatR - coolR, 70, 760);

            const applyRotorGlow = (mat, tempC) => {
                if (!mat) return;
                const g = clamp((tempC - 300) / 520, 0, 1);
                if (g <= 0.01) {
                    mat.emissiveColor.set(0, 0, 0);
                    mat.emissiveIntensity = 0;
                } else {
                    mat.emissiveColor.set(Math.min(1, g * 1.65), Math.max(0, (g - 0.30) * 0.85), Math.max(0, (g - 0.72) * 0.42));
                    mat.emissiveIntensity = 0.4 + g * 3.8;
                }
            };
            applyRotorGlow(this._rotorFrontMat, this._brakeTempFrontC);
            applyRotorGlow(this._rotorRearMat,  this._brakeTempRearC);

            // Luces de freno reales bajo frenada
            const brkGlow = 0.14 + this.brakeIntensity * 2.6;
            for (let i = 0; i < this._brakeMats.length; i++) {
                this._brakeMats[i].emissiveIntensity = brkGlow;
            }

            // Humo sutil de cubiertas solo cuando patina de verdad en aceleración o bloqueo fuerte
            this._smokeCooldown = Math.max(0, this._smokeCooldown - dt);
            const wantLaunchSmoke = this._rearSlipRatio > 0.19 && this.speedMs > 3.5 && this.speedMs < 34.0;
            const wantBrakeSmoke  = this.brakeIntensity > 0.84 && this.speedMs > 28.0;
            if ((wantLaunchSmoke || wantBrakeSmoke) && this._smokeCooldown <= 0) {
                const intensity = wantLaunchSmoke ? clamp(this._rearSlipRatio * 2.0, 0.25, 0.90) : clamp(this.brakeIntensity, 0.3, 0.85);
                this._spawnSmokePuff(-1, intensity);
                this._spawnSmokePuff(1, intensity);
                this._smokeCooldown = 0.11;
            }
            this._updateSmokePool(dt);
        }

        update(dt) {
            const ctx = this.ctx;
            if (!this.isActive() || !ctx || !ctx.state || ctx.state.get("mode") !== "RACE") {
                return;
            }
            const tm = this.trackManager;
            const veh = ctx.vehiclePhysics;
            if (!tm || !tm.samples || tm.samples.length < 10 || !veh) return;
            if (!this._isVisible && this._root && !this._root.isDisposed()) {
                this._setVisible(true);
            }

            const preset = this.getPreset();
            if (!preset) return;
            const d = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);
            const tl = tm.totalLength || 5793;
            const p = this._phys;
            if (this._contactCooldown > 0) this._contactCooldown = Math.max(0, this._contactCooldown - d);

            // Largada sincronizada con tiempo de reacción humano y acople progresivo de embrague
            if (!this._started) {
                if (veh._lapStarted || Math.abs(veh.speedMs || 0) > 0.6 || (veh.lapTime || 0) > 0.05) {
                    this._started = true;
                    this._launchElapsed = 0;
                } else {
                    this._syncPoseFromTrack(d, false);
                    return;
                }
            }
            this._launchElapsed += d;

            // 1. Evaluar velocidad objetivo mirando adelante en el perfil de RacingLineOptimizer
            const capMs = (p.maxSpeedKmhTarget * preset.maxCapRatio) / 3.6;
            const baseBrakeDecel = clamp((p.maxBrakeForceN / p.massKg) * 0.86 * preset.brakeSkill, 8.8, 15.2);

            let desiredMs = capMs;
            const scanDist = clamp(24 + (this.speedMs * this.speedMs) / (2 * baseBrakeDecel) + 20, 36, 260);
            for (let ah = 6; ah <= scanDist; ah += 10) {
                const { s0 } = this._sampleTrackAt(this.dist + ah);
                const rawKmh = Math.min(
                    Number.isFinite(s0.targetKmh) ? s0.targetKmh : p.maxSpeedKmhTarget,
                    Number.isFinite(s0.cornerKmh) ? s0.cornerKmh : p.maxSpeedKmhTarget
                );
                const cornerMs = clamp((rawKmh * preset.paceMult) / 3.6, 12.0, capMs);
                const allowHere = Math.sqrt(cornerMs * cornerMs + 2 * baseBrakeDecel * Math.max(0, ah - 6));
                if (allowHere < desiredMs) desiredMs = allowHere;
            }

            // 2. Modelo físico real de motor + turbo + caja de marchas + agarre de cubiertas + pendiente
            const curSample = this._sampleTrackAt(this.dist);
            const slopeRad = curSample.s0.slopeRad + (curSample.s1.slopeRad - curSample.s0.slopeRad) * curSample.fr;

            // Tiempo de reacción en largada y dosificación progresiva de embrague/acelerador
            let launchFactor = 1.0;
            if (this._launchElapsed < preset.reactionSec) {
                launchFactor = 0.0;
            } else {
                const sinceGo = this._launchElapsed - preset.reactionSec;
                launchFactor = clamp(sinceGo / preset.launchRampSec, 0, 1);
                // Curva S suave de embrague (evita tirón artificial instantáneo en t=0)
                launchFactor = launchFactor * launchFactor * (3.0 - 2.0 * launchFactor);
            }

            const speedErr = desiredMs - this.speedMs;
            let throttleTarget = 0;
            let brakeTarget = 0;
            if (speedErr > 0.35) {
                throttleTarget = clamp(speedErr / 3.2, 0.25, 1.0) * preset.throttleCap * launchFactor;
            } else if (speedErr < -0.45) {
                brakeTarget = clamp((-speedErr) / 5.5, 0.18, 1.0);
            }
            this._throttleCmd += (throttleTarget - this._throttleCmd) * clamp(d * 9.5, 0, 1);

            // Caja automática real con corte breve de par al pasar cambio (produce cabeceo auténtico entre marchas!)
            if (this._shiftCooldown > 0) this._shiftCooldown = Math.max(0, this._shiftCooldown - d);
            if (this._shiftTimer > 0) this._shiftTimer = Math.max(0, this._shiftTimer - d);

            const gearCount = p.gearRatios.length;
            const gIdx = clamp(this._gear - 1, 0, gearCount - 1);
            const gearRatio = p.gearRatios[gIdx];
            const wheelRpm = (this.speedMs / (2 * Math.PI * p.rRear)) * 60.0;
            const coupledRpm = wheelRpm * gearRatio * p.finalDrive;
            // En 1ª a baja velocidad el embrague mantiene el motor en la zona de salida (2.800–4.200 RPM)
            const launchSlipRpm = (this._gear === 1 && this.speedMs < 14.0 && this._throttleCmd > 0.1)
                ? (p.idleRpm + 2100 + this._throttleCmd * 1500)
                : p.idleRpm;
            const targetRpm = clamp(Math.max(coupledRpm, launchSlipRpm), p.idleRpm, p.revLimiterRpm);
            this._rpm += (targetRpm - this._rpm) * clamp(d * 14.0, 0, 1);

            if (this._shiftTimer <= 0 && this._shiftCooldown <= 0) {
                if (this._gear < gearCount && coupledRpm >= p.autoShiftUpRpm && this._throttleCmd > 0.25) {
                    this._gear++;
                    this._shiftTimer = p.shiftTimeSec * preset.shiftDelayMult;
                    this._shiftCooldown = 0.24;
                    // Sutil patada de cabeceo al soltar par en el cambio ascendente
                    this._bodyPitchVel += 0.18;
                } else if (this._gear > 1) {
                    const lowerRatio = p.gearRatios[this._gear - 2];
                    const lowerRpm = wheelRpm * lowerRatio * p.finalDrive;
                    const downThresh = brakeTarget > 0.25 ? (p.autoShiftDownRpm + 1350) : p.autoShiftDownRpm;
                    if (coupledRpm < downThresh && lowerRpm < p.redlineRpm * 0.90) {
                        this._gear--;
                        this._shiftTimer = p.shiftTimeSec * 0.8;
                        this._shiftCooldown = 0.16;
                    }
                }
            }

            // Spool real de turbo (lag auténtico en F40 por debajo de 2.800 RPM)
            const tb = p.turbo;
            if (tb && tb.enabled) {
                const spoolTgt = (this._throttleCmd > 0.18 && this._rpm > tb.spoolRpmStart && this._shiftTimer <= 0)
                    ? this._throttleCmd * tb.maxBoostBar * clamp((this._rpm - tb.spoolRpmStart) / 2200, 0, 1)
                    : 0;
                const rate = spoolTgt > this._boostBar ? (tb.spoolUpRate || 2.85) : (this._shiftTimer > 0 ? 2.6 : (tb.spoolDownRate || 6.0));
                this._boostBar += (spoolTgt - this._boostBar) * clamp(d * rate, 0, 1);
            }

            // Fuerza de motor a las ruedas traseras (0 durante el corte de cambio)
            let driveForceN = 0;
            if (this._shiftTimer <= 0 && this._rpm < p.revLimiterRpm - 35 && this._throttleCmd > 0.02) {
                const baseTorque = sampleTorqueCurve(p.torqueCurve, this._rpm);
                const boostMult = (tb && tb.enabled)
                    ? (1.0 + (this._boostBar / Math.max(0.1, tb.maxBoostBar)) * (tb.boostTorqueGain || 0))
                    : 1.0;
                const engTorqueNm = this._throttleCmd * baseTorque * boostMult;
                driveForceN = (engTorqueNm * p.gearRatios[this._gear - 1] * p.finalDrive * p.efficiency) / p.rRear;
            } else if (this._throttleCmd < 0.04 && this.speedMs > 2.0) {
                // Freno motor suave
                driveForceN = -(p.engineBrakingNm * 0.65 * p.gearRatios[this._gear - 1] * p.finalDrive) / p.rRear * 0.35;
            }

            // Tracción máxima real de cubiertas traseras (carga vertical + carga aero + transferencia de peso + círculo de fricción lateral!)
            const g = 9.81;
            const dfFront = 0.5 * 1.225 * p.dfFrontCoeff * p.frontalAreaM2 * this.speedMs * this.speedMs;
            const dfRear  = 0.5 * 1.225 * p.dfRearCoeff  * p.frontalAreaM2 * this.speedMs * this.speedMs;
            const weightTransfer = clamp((p.massKg * this._longAccelMs2 * p.comHeightM) / p.wheelbaseM, -2200, 2600);
            const fzRear = Math.max(1200, p.massKg * g * (1.0 - p.weightFront) + dfRear + weightTransfer);

            const latMuAvail = p.muRear * preset.gripSkill;
            const latFrac = clamp(Math.abs(this._latG) / Math.max(0.5, latMuAvail * 0.98), 0, 0.92);
            const longAvail = Math.sqrt(Math.max(0.12, 1.0 - latFrac * latFrac));
            const maxTireDriveN = fzRear * p.muRear * preset.gripSkill * longAvail;

            // Patinamiento real si el motor supera el agarre de goma (ej. 1ª marcha de F40 a fondo!)
            let slipTarget = 0;
            if (driveForceN > maxTireDriveN) {
                const excessRatio = (driveForceN - maxTireDriveN) / Math.max(1000, maxTireDriveN);
                slipTarget = clamp(0.08 + excessRatio * 0.45, 0.08, 0.34);
                // Curva Pacejka: al patinar un poco más allá del pico se pierde ~5-8% de tracción
                driveForceN = maxTireDriveN * (1.0 - clamp(excessRatio * 0.09, 0, 0.08));
            }
            this._rearSlipRatio += (slipTarget - this._rearSlipRatio) * clamp(d * 10.0, 0, 1);

            // Fuerza de frenado real limitada por agarre total de 4 cubiertas + downforce
            let brakeForceN = 0;
            if (brakeTarget > 0.02 && this.speedMs > 0.2) {
                const fzTotal = p.massKg * g + dfFront + dfRear;
                const avgMu = (p.muFront + p.muRear) * 0.5 * preset.brakeSkill;
                const maxTireBrakeN = fzTotal * avgMu * Math.sqrt(Math.max(0.25, 1.0 - latFrac * latFrac * 0.65));
                const rawBrakeN = brakeTarget * p.maxBrakeForceN * preset.brakeSkill;
                brakeForceN = Math.min(rawBrakeN, maxTireBrakeN);
            }

            // Resistencia aerodinámica + rodadura + componente real de gravedad por pendiente (`slopeRad < 0` = subida -> frena!)
            const aeroDragN = 0.5 * 1.225 * p.dragCoeff * p.frontalAreaM2 * this.speedMs * this.speedMs;
            const rollResN = this.speedMs > 0.1 ? (p.massKg * g * p.rollRes) : 0;
            const slopeForceN = (this.speedMs > 0.1 || driveForceN > 50) ? (p.massKg * g * Math.sin(slopeRad)) : 0;

            const netForceN = driveForceN - brakeForceN - aeroDragN - rollResN + slopeForceN;
            const accelMs2 = clamp(netForceN / p.massKg, -18.0, 12.5);
            const prevSpeed = this.speedMs;
            this.speedMs = clamp(this.speedMs + accelMs2 * d, 0, capMs);
            this.speedKmh = this.speedMs * 3.6;

            // Aceleración longitudinal filtrada (para transferencia de peso y cabeceo real)
            const actualAccel = (this.speedMs - prevSpeed) / d;
            this._longAccelMs2 += (actualAccel - this._longAccelMs2) * clamp(d * 11.0, 0, 1);
            this._longG = clamp(this._longAccelMs2 / g, -2.1, 1.6);

            this.isBraking = brakeTarget > 0.12 && brakeForceN > 1800;
            const tgtBrkVis = this.isBraking ? clamp(brakeTarget * 1.15, 0.2, 1.0) : 0;
            this.brakeIntensity += (tgtBrkVis - this.brakeIntensity) * clamp(d * 12.0, 0, 1);

            // 3. Avance longitudinal y conteo de vueltas
            const stepM = this.speedMs * d;
            const prevDist = this.dist;
            this.dist = (this.dist + stepM) % tl;
            this.totalProgressM += stepM;
            if (prevDist > tl * 0.75 && this.dist < tl * 0.25) {
                this.lap++;
            }

            // 4. Trazada lateral cinemática real (nunca se desliza de costado estando parado en la grilla!)
            const latSample = this._sampleTrackAt(this.dist + Math.max(10, this.speedMs * 0.45));
            const sLat0 = latSample.s0, sLat1 = latSample.s1, sLatFr = latSample.fr;
            const hw = (sLat0.halfW || 6.2) + ((sLat1.halfW || 6.2) - (sLat0.halfW || 6.2)) * sLatFr;
            const maxLat = Math.max(2.0, hw - 1.55);
            const raceLineLat = ((sLat0.racingLat || 0) + ((sLat1.racingLat || 0) - (sLat0.racingLat || 0)) * sLatFr) * preset.lineFactor;

            // Durante la largada mantiene su carril recto de grilla y se incorpora progresivamente a la trazada al ganar velocidad
            const lineBlend = clamp((this._launchElapsed - 0.55) / 2.2, 0, 1) * clamp((this.speedMs - 6.0) / 22.0, 0, 1);
            let targetLat = clamp(this._gridLat + (raceLineLat - this._gridLat) * lineBlend, -maxLat, maxLat);

            const pInfo = tm.getClosestInfo(veh.x, veh.z);
            if (pInfo && this.speedMs > 8.5) {
                let dAlong = this.dist - pInfo.dist;
                if (dAlong > tl * 0.5) dAlong -= tl;
                if (dAlong < -tl * 0.5) dAlong += tl;

                if (Math.abs(dAlong) < 13.5) {
                    const pLat = pInfo.signedLateral || 0;
                    const latDiff = this.lat - pLat;
                    if (Math.abs(latDiff) < 3.2) {
                        const pushDir = latDiff >= 0 ? 1 : -1;
                        let sideTarget = pLat + pushDir * 3.2;
                        if (Math.abs(sideTarget) > maxLat) {
                            sideTarget = pLat - pushDir * 3.2;
                        }
                        this._avoidLat += (clamp(sideTarget - targetLat, -4.0, 4.0) - this._avoidLat) * clamp(d * 4.5, 0, 1);
                    }
                } else {
                    this._avoidLat += (0 - this._avoidLat) * clamp(d * 2.5, 0, 1);
                }
            } else {
                this._avoidLat += (0 - this._avoidLat) * clamp(d * 4.0, 0, 1);
            }
            targetLat = clamp(targetLat + this._avoidLat, -maxLat, maxLat);

            // Restricción cinemática real: la velocidad lateral nunca puede superar el giro físico posible a la velocidad actual
            const maxLatVel = clamp(this.speedMs * 0.22, 0.0, 3.8);
            const desiredLatVel = clamp((targetLat - this.lat) * 2.4, -maxLatVel, maxLatVel);
            this._latVel += (desiredLatVel - this._latVel) * clamp(d * 7.5, 0, 1);
            if (this.speedMs < 0.4) this._latVel = 0;
            this.lat = clamp(this.lat + this._latVel * d, -maxLat, maxLat);

            // 5. Sincronizar malla 3D (suspensión, cubos, ruedas, discos, humo) y física real de contacto coche-a-coche
            this._syncPoseFromTrack(d, false);
            this._resolveCarToCarCollision(veh, d);
        }

        // Colisión rígida 2D coche-a-coche (OBB exacto según chasis real: chapa-con-chapa y paragolpes con intercambio de impulso!)
        _resolveCarToCarCollision(veh, dt) {
            if (!veh || !this.trackManager) return;
            const ch = (this.vehicleSpec && this.vehicleSpec.chassis) || {};
            const halfW = (ch.widthM || 1.98) * 0.5;
            const halfL = (ch.lengthM || 4.44) * 0.5;

            const dx = veh.x - this.x;
            const dz = veh.z - this.z;
            // Descarte rápido por radio máximo (~5.2 m)
            if (dx * dx + dz * dz > 27.5) return;

            const aiSin = Math.sin(this.heading);
            const aiCos = Math.cos(this.heading);
            // Coordenadas del jugador en el marco local del Rival IA (localR = derecha +X, localF = frente +Z)
            const localR = dx * aiCos - dz * aiSin;
            const localF = dx * aiSin + dz * aiCos;

            const minSepX = halfW * 2.02; // ~2.00 m ancho combinado
            const minSepZ = halfL * 1.96; // ~4.35 m largo combinado
            const penX = minSepX - Math.abs(localR);
            const penZ = minSepZ - Math.abs(localF);
            if (penX <= 0 || penZ <= 0) return;

            const isSideHit = penX < penZ;
            let nx, nz, pen;
            const signR = localR >= 0 ? 1 : -1;
            const signF = localF >= 0 ? 1 : -1;

            if (isSideHit) {
                // Normal apunta del Rival IA -> Jugador en eje lateral del Rival
                nx = aiCos * signR;
                nz = -aiSin * signR;
                pen = penX;
            } else {
                // Normal apunta del Rival IA -> Jugador en eje longitudinal (paragolpes delantero/trasero)
                nx = aiSin * signF;
                nz = aiCos * signF;
                pen = penZ;
            }

            // 1. Separación posicional sólida (ningún auto atraviesa al otro!)
            const playerSep = pen * 0.56 + 0.015;
            const aiSep = pen * 0.44;
            veh.x += nx * playerSep;
            veh.z += nz * playerSep;

            const tl = this.trackManager.totalLength || 5793;
            const curS = this._sampleTrackAt(this.dist);
            const maxLatSafe = Math.max(2.0, ((curS.s0.halfW || 6.2) + 2.2));
            if (isSideHit) {
                this.lat = clamp(this.lat - signR * aiSep, -maxLatSafe, maxLatSafe);
            } else {
                this.dist = ((this.dist - signF * aiSep) % tl + tl) % tl;
            }

            // 2. Intercambio físico real de cantidad de movimiento (masas iguales, restitución e = 0.28)
            const pSin = Math.sin(veh.heading || 0);
            const pCos = Math.cos(veh.heading || 0);
            const pvx = (veh.vLong || 0) * pSin + (veh.vLat || 0) * pCos;
            const pvz = (veh.vLong || 0) * pCos - (veh.vLat || 0) * pSin;

            const avx = this.speedMs * aiSin + this._latVel * aiCos;
            const avz = this.speedMs * aiCos - this._latVel * aiSin;

            const rvx = pvx - avx;
            const rvz = pvz - avz;
            const vRelN = rvx * nx + rvz * nz;

            // Velocidad tangencial para roce de carrocería (chapa con chapa)
            const tx = -nz, tz = nx;
            const vRelT = Math.abs(rvx * tx + rvz * tz);

            if (vRelN < 0) {
                const closing = -vRelN;
                const restitution = 0.28;
                // Impulso por unidad de masa (topado para estabilidad física)
                const j = clamp((1.0 + restitution) * closing * 0.52, 0.35, 16.5);

                // Reacción en el auto del JUGADOR (velocidad lineal + patada de guiñada + sacudida de suspensión!)
                const pdvx = nx * j;
                const pdvz = nz * j;
                const pDvLong = pdvx * pSin + pdvz * pCos;
                const pDvLat  = pdvx * pCos - pdvz * pSin;
                veh.vLong = clamp((veh.vLong || 0) + pDvLong, -22, 105);
                veh.vLat  = clamp((veh.vLat  || 0) + pDvLat,  -22, 22);

                // Torque de guiñada realista cuando el toque es descentrado en esquina delantera/trasera
                const leverF = clamp(localF / halfL, -1, 1);
                const leverR = clamp(localR / halfW, -1, 1);
                const yawKick = isSideHit
                    ? (-signR * leverF * j * 0.11)
                    : (signF * leverR * j * 0.14);
                veh.yawRate = clamp((veh.yawRate || 0) + yawKick, -3.6, 3.6);

                // Sacudida 2-DOF en la carrocería del jugador
                if (isSideHit) {
                    veh.bodyRollVel = clamp((veh.bodyRollVel || 0) + signR * clamp(j * 0.26, 0.18, 1.35), -2.4, 2.4);
                } else {
                    veh.bodyPitchVel = clamp((veh.bodyPitchVel || 0) - signF * clamp(j * 0.18, 0.14, 1.10), -1.8, 1.8);
                }

                // Reacción opuesta real en el auto RIVAL IA (sale empujado, inclina suspensión y se desacomoda!)
                if (isSideHit) {
                    this._latVel = clamp(this._latVel - signR * clamp(j * 0.62, 0.4, 4.2), -5.0, 5.0);
                    this._bodyRollVel = clamp(this._bodyRollVel - signR * clamp(j * 0.30, 0.20, 1.45), -2.4, 2.4);
                    this._yawSlipRad = clamp(this._yawSlipRad + signR * leverF * clamp(j * 0.014, 0.01, 0.09), -0.14, 0.14);
                } else {
                    const aiSpeedDelta = -signF * clamp(j * 0.72, 0.4, 11.0);
                    this.speedMs = clamp(this.speedMs + aiSpeedDelta, 0, (this._phys.maxSpeedKmhTarget + 8) / 3.6);
                    this.speedKmh = this.speedMs * 3.6;
                    this._bodyPitchVel = clamp(this._bodyPitchVel + signF * clamp(j * 0.22, 0.15, 1.25), -1.8, 1.8);
                    this._latVel = clamp(this._latVel - leverR * clamp(j * 0.35, 0.2, 2.6), -4.2, 4.2);
                }

                // Sonido metálico de golpe de carrocería + vibración táctil en celular
                if (this._contactCooldown <= 0 && closing > 0.75) {
                    const intensity = clamp(closing / 13.5, 0.16, 0.96);
                    this._contactCooldown = 0.26;
                    if (this.ctx && this.ctx.bus) {
                        this.ctx.bus.emit("vehicle:wallImpact", { intensity, isTecPro: false, side: isSideHit ? -signR : 0 });
                    }
                    if (navigator && typeof navigator.vibrate === "function") {
                        try {
                            const st = this.ctx && this.ctx.state && this.ctx.state.get("settings");
                            if (!st || st.vibration !== false) {
                                navigator.vibrate(Math.round(clamp(16 + intensity * 38, 16, 55)));
                            }
                        } catch (e) {}
                    }
                }
            }

            // Roce continuo chapa con chapa mientras van pegados
            if (isSideHit && vRelT > 1.8) {
                veh.wallScrapeIntensity = Math.max(veh.wallScrapeIntensity || 0, clamp(vRelT / 16.0, 0.18, 0.65));
            }
            // Sincroniza visual del rival inmediatamente tras separación
            this._syncPoseFromTrack(dt, false);
        }

        getBattleStatus(playerVehicle) {
            const out = this._battleOut;
            const preset = this.getPreset();
            if (!this.isActive() || !preset || !playerVehicle || !this.trackManager) {
                out.active = false;
                out.level = "off";
                out.levelLabel = "OFF";
                return out;
            }
            const tl = this.trackManager.totalLength || 5793;
            const pInfo = this.trackManager.getClosestInfo(playerVehicle.x, playerVehicle.z);
            const pDist = pInfo ? pInfo.dist : 0;
            let pLapProg = ((pDist - this._playerStartDist) % tl + tl) % tl;
            if (playerVehicle.lap === 1 && pLapProg > tl * 0.85) pLapProg -= tl;
            const pTotal = Math.max(0, (playerVehicle.lap - 1) * tl + pLapProg);

            const gapM = pTotal - this.totalProgressM; // >0: jugador delante (P1), <0: IA delante (P2)
            const refSpeed = Math.max(18.0, Math.max(playerVehicle.speedMs || 0, this.speedMs || 0));

            out.active = true;
            out.level = this.level;
            out.levelLabel = preset.label;
            out.playerPos = gapM >= 0 ? 1 : 2;
            out.gapM = Math.round(gapM);
            out.gapSec = Number((gapM / refSpeed).toFixed(2));
            out.aiSpeedKmh = Math.round(this.speedKmh);
            return out;
        }

        dispose() {
            this._disposeVisuals();
        }
    }

    GT.AIRivalManager = AIRivalManager;
})(window.GT = window.GT || {});
