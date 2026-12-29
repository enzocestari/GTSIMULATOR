// src/physics/VehiclePhysics.js — Arquitectura Híbrida Simulador Pro v5.5 (Sincronía Pit Crew v2.2 + Umbral Repostaje 0.1 L + Zero-GC)
// - Conserva intactos: descarga real en gato neumático (Fz->0, S:0%, G:0, droop 4.5 cm), entrada a boxes en 2ª sin rebaje >38 km/h,
//   crucero suave 79 km/h, salida ágil AUTO_OUT, colisión 4 esquinas, Pacejka 4 ruedas, ABS, TCS, ESC beta, EBC, Reversa R, Suspensión 2-DOF, Saltito Balístico y Brake Fade
// - v5.5 (Auditoría de Video):
//   * Baja el umbral de repostaje a `>= 0.1 L` para activar puente aéreo, manguera y mecánico de nafta en cualquier recarga real (ej. 119.5 -> 120 L)
//   * Ajusta `tiresDur` a 3.30 s (`gunTimes`: 0.28 / 0.96 / 1.64 / 2.32 s) para completar íntegra la coreografía de 0.88 s por rueda en `PitPropsManager.js` v2.2
//   * Fija duración mínima de acople/repostaje en `1.35 s` + `0.45 s` de despeje antes de `AUTO_OUT` y garantiza `fuelLapsEst >= 0` siempre finito
(function (GT) {
    "use strict";

    const WHEEL_IDS = ["FL", "FR", "RL", "RR"];

    function clamp(v, min, max) {
        return v < min ? min : (v > max ? max : v);
    }

    function wrapAngleRad(a) {
        const tau = Math.PI * 2;
        return (((a + Math.PI) % tau) + tau) % tau - Math.PI;
    }

    function fallbackSurfaceState() {
        return {
            surfaceId: "asphalt_dry",
            shortLabel: "ASF",
            label: "Asfalto Seco",
            color: "#94a3b8",
            trackZone: "clean",
            muLong: 1.0,
            muLat: 1.0,
            crr: 0.015,
            viscDrag: 0.0,
            corneringStiffScale: 1.0,
            slipDrop: 0.12,
            latSpinCollapse: 0.56,
            bumpM: 0,
            unsprungBumpM: 0,
            suspFzDelta: 0,
            chassisImpulse: 0,
            kerbBevelLatN: 0,
            impactDragN: 0,
            kerbIntensity: 0,
            kerbProfile: "none",
            kerbProgress: 0,
            kerbSideSign: 0,
            kerbPhase: 0,
            kerbFreqHz: 0,
            toothHit: 0,
            prevToothIdx: -1,
            prevKerbContact: false,
            kerbEntryShock: 0,
            offroadBumpPhase: 0
        };
    }

    class VehiclePhysics {
        constructor(spec, spawnPos = { x: 0, y: 0.67, z: 0 }) {
            this.name = "VehiclePhysics";
            this.spec = spec;
            this.spawnPos = { ...spawnPos };
            this.spawnHeading = 0;

            this.ctx = null;
            this.trackManager = null;
            this.chassisNode = null;
            this.chassisEntry = null;
            this.wheelState = [];
            this._visualSockets = {};

            this.x = spawnPos.x;
            this.y = spawnPos.y;
            this.z = spawnPos.z;
            this.heading = 0;
            this.vLong = 0;
            this.vLat = 0;
            this.yawRate = 0;

            this.bodyPitch = 0; this.bodyPitchVel = 0;
            this.bodyRoll = 0;  this.bodyRollVel = 0;
            this.bodyHeave = 0; this.bodyHeaveVel = 0;
            this.roadPitch = 0; this.roadRoll = 0;
            this._axFilt = 0;   this._ayFilt = 0;
            this._rumblePhase = 0;
            this._absPhase = 0;

            // Dinámica vertical de saltito sobre pianos / disuasores
            this._hopHeight = 0;
            this._hopVel = 0;
            this._supportY = spawnPos.y - 0.67;
            this.airborne = false;

            // Combustible real, masa dinámica, acumulador estable por distancia y compuestos
            this.fuelCapacityL = (spec.fuel && spec.fuel.capacityL) ? spec.fuel.capacityL : (spec.chassis.massKg >= 1200 ? 110 : 96);
            this.fuelL = this.fuelCapacityL;
            this.fuelDensityKgPerL = 0.745;
            this.currentMassKg = spec.chassis.massKg;
            this.fuelEmpty = false;
            this._fuelBasePerKm = 0.56;
            this._fuelBurnedTripL = 0;
            this._fuelDistTripKm = 0;
            this._fuelPerKmSmooth = this._fuelBasePerKm;
            this._lastWearMult = 1;
            this._fuelEmptyEmitted = false;
            this._sputterPhase = 0;
            this.tireCompoundId = "medium";

            // Estado de Calle de Boxes, Limitador 80 km/h y Piloto Automático
            this.inPitLane = false;
            this.inPitSpeedZone = false;
            this.inPitBox = false;
            this.distToPitBoxM = 999;
            this.pitLimiterActive = false;
            this.pitLimiterCutting = false;
            this.pitAutopilotActive = false;
            this._pitLimitPhase = 0;

            // NONE | AUTO_IN | READY | SERVICING | AUTO_OUT | DONE
            this.pitStopState = "NONE";
            this.pitJackHeight = 0;
            this._pitTargetJack = 0;
            this.pitServicePhase = "";
            this.pitServiceElapsed = 0;
            this.pitServiceTotal = 0;
            this._pitPlan = null;

            // Motor y transmisión
            this.gear = 1;
            this.rpm = spec.engine.idleRpm;
            this.rpmNorm = 0.12;
            this.boostBar = 0;
            this.shiftTimer = 0;
            this.shiftDuration = 0.085;
            this.shiftDir = 0;
            this.shiftTargetRpm = spec.engine.idleRpm;
            this.shiftTorqueBlend = 1.0;
            this._autoShiftCooldown = 0;
            this._upshiftInhibitTimer = 0;
            this._limiterHoldTimer = 0;
            this._backfireCooldown = 0;
            this._prevThrottle = 0;

            this.steerAngleRad = 0;
            this.steerInputSmooth = 0;
            this._steerKickRad = 0;
            this._steerKickVel = 0;
            this.kerbSteerKick = 0;

            this.speedMs = 0;
            this.speedKmh = 0;
            this.latSpeedMs = 0;
            this.longG = 0;
            this.latG = 0;
            this.brakeTempFrontC = 85;
            this.brakeTempRearC = 75;
            this.brakeFadePct = 0;
            this.absActive = false;
            this.tcsActive = false;
            this.asmActive = false;
            this.aiGuideActive = false;
            this.isBraking = false;
            this.isPowerBrake = false;
            this.understeerRatio = 0;
            this.oversteerRatio = 0;

            this.onRoad = true;
            this.onKerb = false;
            this.surface = "asphalt";
            this.trackZone = "clean";
            this.offroadWheelCount = 0;
            this.kerbIntensity = 0;
            this.kerbLeft = 0;
            this.kerbRight = 0;
            this.kerbPan = 0;
            this.kerbFreqHz = 0;
            this.kerbSausage = false;
            this._prevFrontKerb = false;
            this._kerbEntryCooldown = 0;

            this.wallScrapeIntensity = 0;
            this._wallHitCooldown = 0;
            this.trackDistM = 0;
            this.lap = 1;
            this.lapTime = 0;
            this.bestLap = null;
            this._lapStarted = false;
            this._passedHalfway = false;

            // Buffers pre-alocados 100% Zero-GC
            this._escBrakes = [0, 0, 0, 0];
            this._wheelLatFilt = [0, 0, 0, 0];
            this._fzBaseArr = [0, 0, 0, 0];
            this._qYaw   = new BABYLON.Quaternion();
            this._qPitch = new BABYLON.Quaternion();
            this._qRoll  = new BABYLON.Quaternion();
            this._qTmp   = new BABYLON.Quaternion();
            this._kPos   = { x: 0, y: 0, z: 0 };
            this._kRot   = { x: 0, y: 0, z: 0, w: 1 };

            this._centerColInfo = {
                index: 0, t: 0, dist: 0,
                groundY: 0, baseRoadY: 0, kerbHeightM: 0,
                bankRad: 0, slopeRad: 0, halfW: 6.5,
                barrierL: 13.0, barrierR: 13.0,
                isTecProL: false, isTecProR: false,
                distFromCenter: 0, signedLateral: 0,
                onRoad: true, onKerb: false, surface: "asphalt",
                surfaceGripMult: 1.0, trackZone: "clean",
                posX: 0, posZ: 0, tanX: 0, tanZ: 1, rightX: 1, rightZ: 0,
                hasPit: false, pitSide: 1, pitInner: 99, pitOuter: 99,
                hasPitWall: false, pitWallLat: 99,
                inPitLane: false, inPitSpeedZone: false, inPitBox: false, distToPitBoxM: 999
            };

            this._cornerInfo = {
                index: 0, t: 0, dist: 0,
                groundY: 0, baseRoadY: 0, kerbHeightM: 0,
                bankRad: 0, slopeRad: 0, halfW: 6.5,
                barrierL: 13.0, barrierR: 13.0,
                isTecProL: false, isTecProR: false,
                distFromCenter: 0, signedLateral: 0,
                onRoad: true, onKerb: false, surface: "asphalt",
                surfaceGripMult: 1.0, trackZone: "clean",
                posX: 0, posZ: 0, tanX: 0, tanZ: 1, rightX: 1, rightZ: 0,
                hasPit: false, pitSide: 1, pitInner: 99, pitOuter: 99,
                hasPitWall: false, pitWallLat: 99,
                inPitLane: false, inPitSpeedZone: false, inPitBox: false, distToPitBoxM: 999
            };

            this._wheelSurfQuery = {
                index: 0, dist: 0,
                groundY: 0, baseRoadY: 0, kerbHeightM: 0,
                halfW: 6.5, signedLateral: 0,
                onRoad: true, onKerb: false, inPitLane: false,
                surfaceId: "asphalt_dry", secondarySurfaceId: "asphalt_dry",
                edgeBlend: 0, asphaltGripMult: 1.0, trackZone: "clean"
            };

            this._tireParams = {
                fz: 0, vLong: 0, vLat: 0, driveForce: 0, brakeMag: 0,
                absEnabled: true, handbrakeActive: false, tireSpec: null,
                compoundId: "medium", wear: 0,
                surfaceGrip: 1.0, surfaceGripLong: 1.0, surfaceGripLat: 1.0,
                corneringStiffScale: 1.0, rollingResistanceCoeff: 0.015,
                wheelSlipRatio: 0, slipDropFactor: 0.12, latSpinCollapse: 0.56,
                tempC: 60, optimalTempC: 85
            };

            this._telemetryOut = {
                speedKmh: 0, speedMs: 0, gear: 1, reverseEnabled: false,
                rpm: 1200, rpmNorm: 0.12, boostBar: 0,
                longG: 0, latG: 0, steerAngleDeg: 0,
                brakeTempFrontC: 85, brakeTempRearC: 75, brakeFadePct: 0,
                absActive: false, tcsActive: false, asmActive: false,
                aiGuideActive: false, isPowerBrake: false,
                airborne: false, hopHeightCm: 0,
                understeer: 0, oversteer: 0,
                onRoad: true, onKerb: false, surface: "asphalt", trackZone: "clean",
                offroadWheelCount: 0, kerbIntensity: 0,
                kerbLeft: 0, kerbRight: 0, kerbPan: 0,
                kerbFreqHz: 0, kerbSausage: false, kerbSteerKick: 0,
                wallScrape: 0, trackDistM: 0,
                lap: 1, lapTime: 0, bestLap: null,
                x: 0, z: 0, wheels: this.wheelState,
                totalMassKg: spec.chassis.massKg,
                fuelL: this.fuelL, fuelCapacityL: this.fuelCapacityL,
                fuelPct: 100, fuelLapsEst: 18, fuelLPerLap: 3.2, fuelEmpty: false,
                tireCompoundId: "medium", tireCompoundCode: "M",
                tireCompoundLabel: "Medias", tireCompoundColor: "#facc15",
                inPitLane: false, inPitSpeedZone: false, inPitBox: false, distToPitBoxM: 999,
                pitLimiterActive: false, pitLimiterCutting: false, pitAutopilotActive: false,
                pitStopState: "NONE", pitServicePhase: "",
                pitServiceProgress: 0, pitServiceRemainSec: 0
            };
        }

        init(ctx) {
            this.ctx = ctx;
            this.chassisNode = new BABYLON.TransformNode("vehicleRoot_" + this.spec.id, ctx.scene);
            this.chassisNode.rotationQuaternion = BABYLON.Quaternion.Identity();

            this.wheelState = this.spec.wheels.map((wSpec) => ({
                spec: wSpec,
                grounded: true,
                compression: 0.05,
                springLength: this._getSuspSpec(wSpec).restLengthM - 0.05,
                unsprungPosM: 0,
                unsprungVelM: 0,
                groundY: this.y - 0.67,
                kerbH: 0,
                prevKerbH: 0,
                kerbClimbVel: 0,
                suspPct: 31,
                fz: 2600,
                steerRad: 0,
                omega: 0,
                spinRad: 0,
                wheelSpeedKmh: 0,
                slipRatio: 0,
                absValve: 1.0,
                tcsCut: 0.0,
                wear: 0.0,
                lifePct: 100,
                tempC: this.spec.tires.ambientTempC + 26,
                slipAngleDeg: 0,
                saturation: 0,
                locked: false,
                spinning: false,
                fLongN: 0,
                fLatN: 0,
                fRollN: 0,
                gripPct: 100,
                tractionLoss: 0,
                surfaceId: "asphalt_dry",
                surfaceShort: "ASF",
                surfaceLabel: "Asfalto Seco",
                surfaceColor: "#94a3b8",
                trackZone: "clean",
                kerbIntensity: 0,
                surfaceState: (GT.SurfacePhysics && typeof GT.SurfacePhysics.createWheelSurfaceState === "function")
                    ? GT.SurfacePhysics.createWheelSurfaceState()
                    : fallbackSurfaceState()
            }));
            this._telemetryOut.wheels = this.wheelState;

            this.chassisEntry = ctx.physics.createKinematicBox("playerVehicle", {
                pos: { x: this.x, y: this.y, z: this.z },
                halfExtents: this.spec.chassis.halfExtents
            });

            this._syncTransform();
            ctx.bus.on("input:shiftUp", () => this.shiftUp());
            ctx.bus.on("input:shiftDown", () => this.shiftDown());
            ctx.bus.on("input:toggleReverse", () => this.toggleReverse());
            ctx.bus.on("vehicle:reset", () => this.reset());
        }

        setTrackManager(trackManager) {
            this.trackManager = trackManager;
            if (trackManager) {
                const sp = trackManager.getSpawnTransform();
                this.spawnPos = { ...sp.pos };
                this.spawnHeading = sp.heading;
                this.reset(sp.pos, sp.heading);
            }
        }

        setVisualSockets(socketsObj) {
            this._visualSockets = socketsObj || {};
        }

        getCameraSocketPosition(modeId) {
            const s = this._visualSockets[modeId];
            if (!s || typeof s.getAbsolutePosition !== "function") return null;
            const chain = [];
            let cur = s;
            while (cur) {
                chain.push(cur);
                if (cur === this.chassisNode) break;
                cur = cur.parent;
            }
            for (let i = chain.length - 1; i >= 0; i--) {
                if (typeof chain[i].computeWorldMatrix === "function") {
                    chain[i].computeWorldMatrix(true);
                }
            }
            return s.getAbsolutePosition();
        }

        _getWearMultiplier() {
            if (!this.ctx || !this.ctx.state) return 1;
            const st = this.ctx.state.get("settings") || {};
            const m = Number(st.wearMult);
            return (Number.isFinite(m) && m >= 0) ? m : 1;
        }

        // =========================================================================
        // CONTROL INTERACTIVO DE PARADA EN BOXES + SALIDA AUTOMÁTICA
        // =========================================================================
        startPitService(opts = {}) {
            if (this.pitStopState === "SERVICING") return false;

            const changeTires = opts.changeTires !== false;
            const prevCompoundId = this.tireCompoundId || "medium";
            const nextCompound = (opts.compoundId && GT.TIRE_COMPOUNDS && GT.TIRE_COMPOUNDS[opts.compoundId])
                ? opts.compoundId
                : prevCompoundId;
            const maxAdd = Math.max(0, this.fuelCapacityL - this.fuelL);
            const fuelAddL = clamp(Number(opts.fuelAddL) || 0, 0, maxAdd);
            const doFuel = fuelAddL >= 0.1;

            if (!changeTires && !doFuel) {
                this.cancelPitService();
                return false;
            }

            const jackUpDur   = changeTires ? 0.38 : 0.0;
            const tiresDur    = changeTires ? 3.30 : 0.0;
            const fuelDur     = doFuel ? Math.max(1.35, 0.65 + fuelAddL / 12.0) : 0.0;
            const jackDownDur = (changeTires || doFuel) ? 0.45 : 0.25;

            const tTiresStart = jackUpDur;
            const tTiresEnd   = tTiresStart + tiresDur;
            const tFuelStart  = tTiresEnd;
            const tFuelEnd    = tFuelStart + fuelDur;
            const totalSec    = Math.max(1.4, tFuelEnd + jackDownDur);

            this._pitPlan = {
                changeTires,
                doFuel,
                prevCompoundId,
                compoundId: nextCompound,
                fuelAddL,
                fuelStartL: this.fuelL,
                fuelTargetL: Math.min(this.fuelCapacityL, this.fuelL + fuelAddL),
                tTiresStart,
                tTiresEnd,
                tFuelStart,
                tFuelEnd,
                totalSec,
                jackUpDone: false,
                jackDownDone: false,
                tiresApplied: false,
                fuelStarted: false,
                fuelFinished: false,
                gunsFired: [false, false, false, false],
                gunTimes: [
                    tTiresStart + 0.28,
                    tTiresStart + 0.96,
                    tTiresStart + 1.64,
                    tTiresStart + 2.32
                ]
            };

            this.pitStopState = "SERVICING";
            this.pitAutopilotActive = false;
            this.pitServiceElapsed = 0;
            this.pitServiceTotal = totalSec;
            this.pitServicePhase = changeTires ? "ELEVANDO GATO..." : "ACOPLANDO MANGUERA...";
            this.vLong = 0;
            this.vLat = 0;
            this.yawRate = 0;
            this.gear = 1;
            this.isBraking = true;

            if (this.ctx && this.ctx.bus) {
                this.ctx.bus.emit("pit:serviceStarted", {
                    changeTires,
                    doFuel,
                    prevCompoundId,
                    compoundId: nextCompound,
                    fuelAddL,
                    totalSec
                });
            }
            return true;
        }

        cancelPitService() {
            this._pitPlan = null;
            this._pitTargetJack = 0;
            this.pitServiceElapsed = 0;
            this.pitServiceTotal = 0;
            this.pitServicePhase = "";
            this.gear = Math.max(1, this.gear);
            this.pitStopState = this.inPitSpeedZone ? "AUTO_OUT" : "DONE";
            this.pitAutopilotActive = (this.pitStopState === "AUTO_OUT");
            if (this.ctx && this.ctx.bus) {
                this.ctx.bus.emit("pit:serviceCancelled", { autoOut: this.pitAutopilotActive });
            }
        }

        teleportToPitEntry() {
            if (!this.trackManager || typeof this.trackManager.getPitEntryTeleportTransform !== "function") return false;
            const tr = this.trackManager.getPitEntryTeleportTransform();
            const wasReverse = this.gear === -1;

            this.x = tr.pos.x;
            this.y = tr.pos.y;
            this.z = tr.pos.z;
            this.heading = tr.heading;
            this.vLong = 24.0;
            this.vLat = 0;
            this.yawRate = 0;
            this.gear = 2;
            this.steerAngleRad = 0;
            this.steerInputSmooth = 0;
            this._axFilt = 0;
            this._ayFilt = 0;
            this.bodyPitch = this.bodyPitchVel = this.bodyRoll = this.bodyRollVel = this.bodyHeave = this.bodyHeaveVel = 0;

            this.pitStopState = "NONE";
            this.pitAutopilotActive = false;
            this._pitPlan = null;
            this._pitTargetJack = 0;
            this.pitJackHeight = 0;
            this._hopHeight = 0;
            this._hopVel = 0;
            this.airborne = false;

            for (let i = 0; i < this.wheelState.length; i++) {
                this.wheelState[i].omega = this.vLong / this.wheelState[i].spec.radiusM;
                this.wheelState[i].slipRatio = 0;
                this.wheelState[i].locked = false;
                this.wheelState[i].spinning = false;
                this.wheelState[i].grounded = true;
            }
            if (wasReverse && this.ctx && this.ctx.bus) {
                this.ctx.bus.emit("vehicle:reverseChanged", { active: false, gear: 2 });
            }
            this._syncTransform();
            return true;
        }

        _stepPitService(fixedDt) {
            const p = this._pitPlan;
            if (!p) {
                this.pitStopState = "AUTO_OUT";
                this.pitAutopilotActive = true;
                return;
            }

            this.pitServiceElapsed += fixedDt;
            const t = this.pitServiceElapsed;

            // El reloj de vuelta sigue corriendo durante la parada en boxes (reglamento real)
            if (this._lapStarted) {
                this.lapTime += fixedDt;
            }

            // Enfriamiento real de discos y decaimiento suave de fuerzas G mientras está detenido
            const brkSpec = this.spec.brakes;
            const coolRate = (brkSpec.coolingRate || 0.08) * 0.35;
            this.brakeTempFrontC = clamp(this.brakeTempFrontC - (this.brakeTempFrontC - 70) * coolRate * fixedDt, 70, brkSpec.maxTempC);
            this.brakeTempRearC  = clamp(this.brakeTempRearC  - (this.brakeTempRearC  - 65) * coolRate * fixedDt, 65, brkSpec.maxTempC * 0.85);
            const kZero = Math.exp(-fixedDt * 10.0);
            this._axFilt *= kZero;
            this._ayFilt *= kZero;
            this.longG = 0;
            this.latG = 0;
            this.steerAngleRad *= kZero;
            this.steerInputSmooth *= kZero;

            if (this.trackManager && this.trackManager.pitConfig && this.trackManager.pitConfig.enabled) {
                const bp = this.trackManager.pitConfig.boxPos;
                const bh = this.trackManager.pitConfig.boxHeading;
                const kAlign = Math.min(1, fixedDt * 6.0);
                this.x += (bp.x - this.x) * kAlign;
                this.z += (bp.z - this.z) * kAlign;
                this.heading += wrapAngleRad(bh - this.heading) * kAlign;
            }

            this.vLong = 0;
            this.vLat = 0;
            this.yawRate = 0;
            this.speedMs = 0;
            this.speedKmh = 0;
            this.isBraking = true;
            this.absActive = false;
            this.tcsActive = false;
            this.asmActive = false;
            this.pitLimiterCutting = false;

            const idle = this.spec.engine.idleRpm;
            this.rpm += (idle - this.rpm) * Math.min(1, fixedDt * 12.0);
            this.rpmNorm = clamp((this.rpm - idle) / Math.max(1000, this.spec.engine.redlineRpm - idle), 0, 1);

            if (p.changeTires && !p.jackUpDone) {
                p.jackUpDone = true;
                this._pitTargetJack = 0.11;
                this.pitServicePhase = "CAMBIANDO GOMAS...";
                if (this.ctx && this.ctx.bus) this.ctx.bus.emit("pit:jackUp", {});
            }

            if (p.changeTires) {
                for (let i = 0; i < 4; i++) {
                    if (!p.gunsFired[i] && t >= p.gunTimes[i]) {
                        p.gunsFired[i] = true;
                        const side = (i === 0 || i === 2) ? -1 : 1;
                        this.bodyRollVel += side * 0.24;
                        this.wheelState[i].wear = 0.0;
                        this.wheelState[i].lifePct = 100;
                        this.wheelState[i].tempC = 68;
                        if (this.ctx && this.ctx.bus) {
                            this.ctx.bus.emit("pit:wheelGun", { wheelIndex: i, wheelId: WHEEL_IDS[i] });
                        }
                    }
                }
                if (!p.tiresApplied && t >= p.tTiresEnd) {
                    p.tiresApplied = true;
                    this.tireCompoundId = p.compoundId;
                    for (let i = 0; i < 4; i++) {
                        this.wheelState[i].wear = 0.0;
                        this.wheelState[i].lifePct = 100;
                        this.wheelState[i].tempC = 68;
                    }
                }
            }

            if (p.doFuel && t >= p.tFuelStart) {
                if (!p.fuelStarted) {
                    p.fuelStarted = true;
                    this.pitServicePhase = "CARGANDO NAFTA...";
                    if (this.ctx && this.ctx.bus) this.ctx.bus.emit("pit:fuelStart", { fuelAddL: p.fuelAddL });
                }
                const fSpan = Math.max(0.2, p.tFuelEnd - p.tFuelStart);
                const frac = clamp((t - p.tFuelStart) / fSpan, 0, 1);
                this.fuelL = clamp(p.fuelStartL + p.fuelAddL * frac, 0, this.fuelCapacityL);
                this.fuelEmpty = this.fuelL <= 0.05;
                if (!this.fuelEmpty) this._fuelEmptyEmitted = false;

                if (!p.fuelFinished && t >= p.tFuelEnd) {
                    p.fuelFinished = true;
                    this.fuelL = p.fuelTargetL;
                    if (this.ctx && this.ctx.bus) this.ctx.bus.emit("pit:fuelEnd", { fuelL: this.fuelL });
                }
            }

            if (t >= p.tFuelEnd && !p.jackDownDone) {
                p.jackDownDone = true;
                this._pitTargetJack = 0.0;
                this.pitServicePhase = p.changeTires ? "BAJANDO AUTO..." : "DESACOPLANDO...";
                if (p.changeTires) {
                    this.bodyHeaveVel -= 0.58;
                    if (this.ctx && this.ctx.bus) this.ctx.bus.emit("pit:jackDown", {});
                    if (navigator && typeof navigator.vibrate === "function") {
                        try { navigator.vibrate(24); } catch (e) {}
                    }
                } else if (this.ctx && this.ctx.bus) {
                    this.ctx.bus.emit("pit:jackDown", {});
                }
            }

            const baseDryMass = Math.max(700, this.spec.chassis.massKg - this.fuelCapacityL * 0.35);
            this.currentMassKg = baseDryMass + this.fuelL * this.fuelDensityKgPerL;

            this.pitJackHeight += (this._pitTargetJack - this.pitJackHeight) * Math.min(1, fixedDt * 14.0);

            // Descarga física y droop real de las 4 ruedas mientras el gato levanta el chasis (Zero-GC)
            const weight = this.currentMassKg * 9.81;
            const wFrontFrac = this.spec.chassis.weightDistributionFront || 0.42;
            const jackUnload = clamp(this.pitJackHeight / 0.085, 0.0, 1.0);
            const loadScale = 1.0 - jackUnload;
            const kSuspFollow = Math.min(1, fixedDt * 22.0);
            this.airborne = jackUnload > 0.35;

            for (let i = 0; i < 4; i++) {
                const ws = this.wheelState[i];
                const sSpec = this._getSuspSpec(ws.spec);
                const kSusp = Math.max(12000, sSpec.stiffnessNPerM || 48000);
                const maxTravel = Math.max(0.03, sSpec.maxTravelM || 0.14);
                const staticFz = weight * (ws.spec.axle === "front" ? wFrontFrac : (1.0 - wFrontFrac)) * 0.5;
                const curFz = staticFz * loadScale;
                const targetComp = clamp(curFz / kSusp, 0.0, maxTravel);
                const targetDroop = -jackUnload * 0.045;

                ws.omega = 0;
                ws.wheelSpeedKmh = 0;
                ws.slipRatio = 0;
                ws.fLongN = 0;
                ws.fLatN = 0;
                ws.fRollN = 0;
                ws.steerRad = 0;
                ws.tractionLoss = 0;
                ws.locked = false;
                ws.spinning = false;
                ws.grounded = jackUnload < 0.35;
                ws.fz = curFz;
                ws.compression += (targetComp - ws.compression) * kSuspFollow;
                ws.unsprungPosM += (targetDroop - ws.unsprungPosM) * kSuspFollow;
                ws.unsprungVelM = 0;
                ws.springLength = Math.max(0.04, (sSpec.restLengthM || 0.30) - ws.compression + jackUnload * 0.045);
                ws.suspPct = Math.round(clamp((ws.compression / maxTravel) * 100, 0, 100));
                ws.gripPct = Math.round(loadScale * 96);
            }

            this.bodyPitchVel += (-this.bodyPitch * 120.0 - this.bodyPitchVel * 16.0) * fixedDt;
            this.bodyPitch    += this.bodyPitchVel * fixedDt;
            this.bodyRollVel  += (-this.bodyRoll * 120.0 - this.bodyRollVel * 15.0) * fixedDt;
            this.bodyRoll     += this.bodyRollVel * fixedDt;
            this.bodyHeaveVel += (-this.bodyHeave * 150.0 - this.bodyHeaveVel * 16.0) * fixedDt;
            this.bodyHeave    += this.bodyHeaveVel * fixedDt;

            if (this.trackManager) {
                const ci = this.trackManager.getClosestInfo(this.x, this.z);
                this._supportY = ci.baseRoadY !== undefined ? ci.baseRoadY : (ci.groundY || 0);
            }
            this.y = this._supportY + 0.67 + this.bodyHeave + this.pitJackHeight;
            this._syncTransform();

            if (t >= p.totalSec) {
                this.pitJackHeight = 0.0;
                this._pitTargetJack = 0.0;
                this.airborne = false;
                this.pitServicePhase = "SALIENDO EN AUTOMÁTICO...";
                this.gear = 1;
                this.pitStopState = "AUTO_OUT";
                this.pitAutopilotActive = true;
                for (let i = 0; i < 4; i++) {
                    this.wheelState[i].grounded = true;
                    this.wheelState[i].unsprungPosM = 0;
                }
                const doneInfo = {
                    prevCompoundId: p.prevCompoundId,
                    compoundId: this.tireCompoundId,
                    fuelL: this.fuelL,
                    totalSec: p.totalSec
                };
                this._pitPlan = null;
                if (this.ctx && this.ctx.bus) {
                    this.ctx.bus.emit("pit:serviceComplete", doneInfo);
                }
            }
        }

        _getSuspSpec(wSpec) {
            return wSpec.axle === "front" ? this.spec.suspension.front : this.spec.suspension.rear;
        }

        _getTireSpec(wSpec) {
            return wSpec.axle === "front" ? this.spec.tires.front : this.spec.tires.rear;
        }

        _sampleEngineTorque(rpm) {
            const curve = this.spec.engine.torqueCurve;
            if (rpm <= curve[0][0]) return curve[0][1];
            const last = curve[curve.length - 1];
            if (rpm >= last[0]) return last[1];
            for (let i = 0; i < curve.length - 1; i++) {
                const [r0, t0] = curve[i];
                const [r1, t1] = curve[i + 1];
                if (rpm >= r0 && rpm <= r1) {
                    return t0 + (t1 - t0) * ((rpm - r0) / (r1 - r0));
                }
            }
            return last[1];
        }

        _calcRpmForSpeedAndGear(absSpeedMs, gearIndex) {
            const dtSpec = this.spec.drivetrain;
            const drivenRadius = this.spec.wheels[2].radiusM;
            const ratio = gearIndex === -1
                ? Math.abs(dtSpec.reverseRatio || 3.2)
                : Math.abs(dtSpec.gearRatios[clamp(gearIndex - 1, 0, dtSpec.gearRatios.length - 1)] || 1.0);
            return (absSpeedMs / (2 * Math.PI * drivenRadius)) * 60.0 * ratio * dtSpec.finalDrive;
        }

        _engageShift(newGear, dir, isBrakingHard = false) {
            const dtSpec = this.spec.drivetrain;
            const engSpec = this.spec.engine;
            const wasReverse = this.gear === -1;
            this.gear = newGear;
            this.shiftDir = dir;
            this._limiterHoldTimer = 0;

            const syncRpm = this._calcRpmForSpeedAndGear(Math.abs(this.vLong), newGear);
            if (dir < 0 && newGear >= 1) {
                const blip = dtSpec.revMatchBlipRpm !== undefined ? dtSpec.revMatchBlipRpm : 220;
                this.shiftDuration = dtSpec.downshiftTimeSec || 0.092;
                this.shiftTargetRpm = clamp(syncRpm + blip, engSpec.idleRpm, engSpec.redlineRpm - 100);
                this._autoShiftCooldown = isBrakingHard
                    ? (dtSpec.brakeDownshiftCooldownSec || 0.095)
                    : (dtSpec.shiftCooldownSec || 0.14);
            } else {
                this.shiftDuration = dtSpec.shiftTimeSec || 0.082;
                this.shiftTargetRpm = Math.max(engSpec.idleRpm, syncRpm);
                this._autoShiftCooldown = dtSpec.shiftCooldownSec || 0.14;
            }

            this.shiftTimer = this.shiftDuration;
            this.shiftTorqueBlend = 0.0;
            this.ctx.bus.emit("vehicle:shift", { gear: this.gear, dir, revMatch: dir < 0 && newGear >= 1 });
            if (wasReverse !== (this.gear === -1)) {
                this.ctx.bus.emit("vehicle:reverseChanged", { active: this.gear === -1, gear: this.gear });
            }
        }

        toggleReverse() {
            if (!this.ctx || this.pitStopState === "SERVICING" || this.pitAutopilotActive || this.pitStopState === "READY") return false;
            if (this.gear === -1) {
                this.gear = 1;
                this.shiftTimer = 0.06;
                this.shiftDir = 1;
                this.shiftTargetRpm = Math.max(this.spec.engine.idleRpm, this._calcRpmForSpeedAndGear(Math.abs(this.vLong), 1));
                this.shiftTorqueBlend = 0.25;
                this.ctx.bus.emit("vehicle:shift", { gear: 1, dir: 1, revMatch: false });
                this.ctx.bus.emit("vehicle:reverseChanged", { active: false, gear: 1 });
                return false;
            }

            if (this.vLong <= 5.0) {
                this.gear = -1;
                this.shiftTimer = 0.06;
                this.shiftDir = -1;
                this.shiftTargetRpm = this.spec.engine.idleRpm;
                this.shiftTorqueBlend = 0.25;
                if (this.vLong > 0.25) this.vLong *= 0.30;
                this.ctx.bus.emit("vehicle:shift", { gear: -1, dir: -1, revMatch: false });
                this.ctx.bus.emit("vehicle:reverseChanged", { active: true, gear: -1 });
                return true;
            }
            return false;
        }

        _computePredictiveAiBrake(guidePct) {
            if (!this.trackManager || !this.trackManager.samples || this.trackManager.samples.length < 12) return 0;
            if (this.vLong < 8.0 || this.inPitLane) return 0;

            const samples = this.trackManager.samples;
            const n = samples.length;
            const totalLen = this.trackManager.totalLength || 5793;
            const curDist = this.trackDistM || 0;
            const aBrakeEff = this.offroadWheelCount > 0 ? 5.2 : 9.4;
            const strength = clamp(guidePct / 100, 0, 1);

            let reqBrake = 0;
            for (let aheadM = 8; aheadM <= 320; aheadM += 8) {
                const d = ((curDist + aheadM) % totalLen + totalLen) % totalLen;
                const idx = Math.floor((d / totalLen) * n) % n;
                const s = samples[idx];
                if (!s) continue;

                const targetKmh = Math.min(
                    Number.isFinite(s.targetKmh) ? s.targetKmh : 320,
                    Number.isFinite(s.cornerKmh) ? s.cornerKmh + 8 : 320
                );
                const vTarget = Math.max(8.0, targetKmh / 3.6);
                const safeDist = Math.max(0.0, aheadM - 16.0);
                const vSafe = Math.sqrt(vTarget * vTarget + 2.0 * aBrakeEff * safeDist);

                if (this.vLong > vSafe) {
                    const b = clamp((this.vLong - vSafe) / 2.8, 0.0, 1.0);
                    if (b > reqBrake) reqBrake = b;
                }
            }

            return clamp(reqBrake * Math.min(1.0, strength * 1.18), 0.0, 1.0);
        }

        // Colisión real 4 esquinas contra barreras exteriores y muro bilateral de boxes
        _resolveFourCornerBarrierCollision(fixedDt, vxW, vzW) {
            if (!this.trackManager) return;

            const ch = this.spec.chassis;
            const halfW = (ch.widthM ? ch.widthM * 0.50 : (ch.halfExtents ? ch.halfExtents.x : 0.99)) + 0.04;
            const halfL = ch.lengthM ? ch.lengthM * 0.50 : (ch.halfExtents ? ch.halfExtents.z : 2.20);
            const frontAxleZ = Math.abs(this.spec.wheels[0].pos.z || 1.40);
            const rearAxleZ  = Math.abs(this.spec.wheels[2].pos.z || 1.05);
            const frontLen = Math.max(halfL + 0.14, frontAxleZ + 1.04);
            const rearLen  = Math.max(halfL - 0.02, rearAxleZ + 1.08);

            let curVx = vxW;
            let curVz = vzW;
            let anyContact = false;
            let maxImpactN = 0;
            let maxHitSide = 0;
            let maxIsTecPro = false;
            let maxVAlong = 0;

            const cInfo = this.trackManager.getClosestInfo(this.x, this.z, this._centerColInfo);

            for (let pass = 0; pass < 2; pass++) {
                const sinH = Math.sin(this.heading);
                const cosH = Math.cos(this.heading);

                let deepestPen = 0;
                let hitSide = 0;
                let isTecPro = false;
                let hitNormX = 0;
                let hitNormZ = 0;
                let hitTanX = 0;
                let hitTanZ = 1;
                let hitCornerZ = 0;

                for (let c = 0; c < 4; c++) {
                    const lx = (c === 0 || c === 2) ? -halfW : halfW;
                    const lz = (c < 2) ? frontLen : -rearLen;

                    const wx = this.x + lx * cosH + lz * sinH;
                    const wz = this.z - lx * sinH + lz * cosH;

                    const ci = this.trackManager.getClosestInfo(wx, wz, this._cornerInfo);
                    const sLat = ci.signedLateral;
                    const aLat = Math.abs(sLat);
                    const side = sLat >= 0 ? 1 : -1;
                    const tec = side < 0 ? ci.isTecProL : ci.isTecProR;

                    const wallMargin = tec ? 1.12 : 0.22;
                    const wallLimit = Math.max(ci.halfW + 0.75, (side < 0 ? ci.barrierL : ci.barrierR) - wallMargin);
                    const penOuter = aLat - wallLimit;

                    if (penOuter > deepestPen) {
                        deepestPen = penOuter;
                        hitSide = side;
                        isTecPro = tec;
                        hitNormX = -side * ci.rightX;
                        hitNormZ = -side * ci.rightZ;
                        hitTanX = ci.tanX;
                        hitTanZ = ci.tanZ;
                        hitCornerZ = lz;
                    }

                    // Muro bilateral de boxes: evalúa lado usando coordenada lateral real del centro
                    if (ci.hasPitWall) {
                        const pitS = ci.pitSide || 1;
                        const cornerPitCoord = sLat * pitS;
                        const centerPitCoord = cInfo.signedLateral * pitS;
                        const wLat = ci.pitWallLat;
                        const wHalfThick = 0.28;
                        const centerOnPitSide = (centerPitCoord >= wLat) || this.pitAutopilotActive;

                        if (!centerOnPitSide) {
                            const penTrackWall = cornerPitCoord - (wLat - wHalfThick);
                            if (penTrackWall > deepestPen && penTrackWall < 3.2) {
                                deepestPen = penTrackWall;
                                hitSide = pitS;
                                isTecPro = false;
                                hitNormX = -pitS * ci.rightX;
                                hitNormZ = -pitS * ci.rightZ;
                                hitTanX = ci.tanX;
                                hitTanZ = ci.tanZ;
                                hitCornerZ = lz;
                            }
                        } else {
                            const penPitWall = (wLat + wHalfThick) - cornerPitCoord;
                            if (penPitWall > deepestPen && penPitWall < 3.2) {
                                deepestPen = penPitWall;
                                hitSide = -pitS;
                                isTecPro = false;
                                hitNormX = pitS * ci.rightX;
                                hitNormZ = pitS * ci.rightZ;
                                hitTanX = ci.tanX;
                                hitTanZ = ci.tanZ;
                                hitCornerZ = lz;
                            }
                        }
                    }
                }

                if (deepestPen <= 0) break;

                anyContact = true;
                const push = deepestPen + (pass === 0 ? 0.035 : 0.02);
                this.x += hitNormX * push;
                this.z += hitNormZ * push;

                if (pass === 0) {
                    const vInto  = -(curVx * hitNormX + curVz * hitNormZ);
                    const vAlong =   curVx * hitTanX  + curVz * hitTanZ;
                    maxHitSide = hitSide;
                    maxIsTecPro = isTecPro;
                    maxVAlong = vAlong;

                    if (vInto > 0.04) {
                        maxImpactN = vInto;
                        const restitution  = isTecPro ? 0.22 : 0.20;
                        const wallFriction = isTecPro ? 0.44 : 0.28;
                        const vOutN = Math.min(7.0, Math.max(0.55, vInto * restitution));
                        const vOutT = vAlong - Math.sign(vAlong) * Math.min(Math.abs(vAlong), wallFriction * vInto);
                        curVx = vOutT * hitTanX + vOutN * hitNormX;
                        curVz = vOutT * hitTanZ + vOutN * hitNormZ;

                        const tangentDir = (Math.abs(vAlong) > 0.75)
                            ? Math.sign(vAlong)
                            : ((sinH * hitTanX + cosH * hitTanZ) >= 0 ? 1 : -1);
                        const wallHeading = Math.atan2(tangentDir * hitTanX, tangentDir * hitTanZ);
                        const dh = wrapAngleRad(wallHeading - this.heading);
                        const cornerLeverage = hitCornerZ > 0 ? 1.0 : 0.65;
                        this.heading += dh * Math.min(0.42, (0.10 + vInto * 0.018) * cornerLeverage);
                        this.yawRate *= 0.28;

                        const hs = Math.sin(this.heading);
                        const hc = Math.cos(this.heading);
                        this.vLong = curVx * hs + curVz * hc;
                        this.vLat  = curVx * hc - curVz * hs;
                    } else if (Math.abs(vAlong) > 1.2) {
                        this.vLong *= (1.0 - fixedDt * 0.65);
                        this.vLat  *= 0.85;
                    } else {
                        const hs = Math.sin(this.heading);
                        const hc = Math.cos(this.heading);
                        const intoProj = -(curVx * hitNormX + curVz * hitNormZ);
                        if (intoProj > 0) {
                            curVx += hitNormX * intoProj;
                            curVz += hitNormZ * intoProj;
                            this.vLong = curVx * hs + curVz * hc;
                            this.vLat  = curVx * hc - curVz * hs;
                        }
                    }
                }
            }

            if (anyContact) {
                if (maxImpactN > 0.04) {
                    const impactNorm = clamp(maxImpactN / 22.0, 0, 1.0);
                    this.bodyRollVel  += -maxHitSide * (0.45 + impactNorm * 1.45);
                    this.bodyPitchVel += (0.32 + impactNorm * 1.15);
                    this.wallScrapeIntensity = Math.min(1.0, Math.abs(maxVAlong) / 26.0);

                    if (maxImpactN > 1.4 && this._wallHitCooldown <= 0) {
                        this._wallHitCooldown = 0.22;
                        this.ctx.bus.emit("vehicle:wallImpact", {
                            intensity: Math.max(0.24, impactNorm),
                            isTecPro: maxIsTecPro,
                            side: maxHitSide
                        });
                        if (navigator.vibrate) {
                            try { navigator.vibrate(Math.round(28 + impactNorm * 72)); } catch (e) {}
                        }
                    }
                } else if (Math.abs(maxVAlong) > 1.5) {
                    this.wallScrapeIntensity = Math.min(0.85, Math.abs(maxVAlong) / 32.0);
                }
            }
        }

        shiftUp() {
            if (this.pitStopState === "SERVICING" || this.pitAutopilotActive || this.pitStopState === "READY") return;
            if (this.ctx.state.get("transmission") !== "MT") return;
            const maxGear = this.spec.drivetrain.gearRatios.length;
            if (this.gear === -1) {
                this._engageShift(1, 1, false);
            } else if (this.gear < maxGear) {
                this._engageShift(this.gear + 1, 1, false);
            }
        }

        shiftDown() {
            if (this.pitStopState === "SERVICING" || this.pitAutopilotActive || this.pitStopState === "READY") return;
            if (this.ctx.state.get("transmission") !== "MT") return;
            if (this.gear > 1) {
                const landRpm = this._calcRpmForSpeedAndGear(Math.abs(this.vLong), this.gear - 1);
                if (landRpm <= this.spec.engine.revLimiterRpm + 250) {
                    this._engageShift(this.gear - 1, -1, this.isBraking);
                }
            }
        }

        reset(newPos = null, newHeading = null) {
            const p = newPos || this.spawnPos;
            const h = (newHeading !== null && newHeading !== undefined) ? newHeading : this.spawnHeading;
            this.x = p.x; this.y = p.y; this.z = p.z; this.heading = h;
            this.vLong = 0; this.vLat = 0; this.yawRate = 0;
            this.bodyPitch = this.bodyPitchVel = this.bodyRoll = this.bodyRollVel = this.bodyHeave = this.bodyHeaveVel = 0;
            this.roadPitch = this.roadRoll = this._axFilt = this._ayFilt = 0;
            this._absPhase = 0;
            this._hopHeight = 0;
            this._hopVel = 0;
            this._supportY = p.y - 0.67;
            this.airborne = false;

            const wm = this._getWearMultiplier();
            const hpScale = clamp(((this.spec.engine && this.spec.engine.powerHp) || 500) / 500.0, 0.75, 1.45);
            this.fuelCapacityL = (this.spec.fuel && this.spec.fuel.capacityL)
                ? this.spec.fuel.capacityL
                : (this.spec.chassis.massKg >= 1200 ? 110 : 96);
            this.fuelL = this.fuelCapacityL;
            this.currentMassKg = this.spec.chassis.massKg;
            this.fuelEmpty = false;
            this._fuelBasePerKm = 0.56;
            this._fuelBurnedTripL = 0;
            this._fuelDistTripKm = 0;
            this._lastWearMult = wm;
            this._fuelPerKmSmooth = this._fuelBasePerKm * hpScale * Math.max(1, wm);
            this._fuelEmptyEmitted = false;
            this._sputterPhase = 0;
            this.tireCompoundId = "medium";

            this.inPitLane = false;
            this.inPitSpeedZone = false;
            this.inPitBox = false;
            this.distToPitBoxM = 999;
            this.pitLimiterActive = false;
            this.pitLimiterCutting = false;
            this.pitAutopilotActive = false;
            this._pitLimitPhase = 0;
            this.pitStopState = "NONE";
            this.pitJackHeight = 0;
            this._pitTargetJack = 0;
            this.pitServicePhase = "";
            this.pitServiceElapsed = 0;
            this.pitServiceTotal = 0;
            this._pitPlan = null;

            this.wallScrapeIntensity = 0; this._wallHitCooldown = 0; this.aiGuideActive = false;
            this.onRoad = true; this.onKerb = false; this.surface = "asphalt"; this.trackZone = "clean";
            this.offroadWheelCount = 0;
            this.kerbIntensity = 0;
            this.kerbLeft = 0;
            this.kerbRight = 0;
            this.kerbPan = 0;
            this.kerbFreqHz = 0;
            this.kerbSausage = false;
            this._prevFrontKerb = false;
            this._kerbEntryCooldown = 0;

            this.gear = 1;
            this.rpm = this.spec.engine.idleRpm;
            this.rpmNorm = 0.12;
            this.boostBar = 0;
            this.shiftTimer = 0;
            this.shiftDir = 0;
            this.shiftTorqueBlend = 1.0;
            this._autoShiftCooldown = 0;
            this._upshiftInhibitTimer = 0;
            this._limiterHoldTimer = 0;
            this._backfireCooldown = 0;
            this.steerAngleRad = 0;
            this.steerInputSmooth = 0;
            this._steerKickRad = 0;
            this._steerKickVel = 0;
            this.kerbSteerKick = 0;
            this.longG = 0;
            this.latG = 0;
            this.brakeTempFrontC = 85;
            this.brakeTempRearC = 75;
            this.brakeFadePct = 0;
            this.absActive = false;
            this.tcsActive = false;
            this.asmActive = false;
            this.isPowerBrake = false;
            this.lapTime = 0;
            this._lapStarted = false;
            this._passedHalfway = false;
            this._wheelLatFilt[0] = this._wheelLatFilt[1] = this._wheelLatFilt[2] = this._wheelLatFilt[3] = 0;

            if (this.trackManager) {
                const ci = this.trackManager.getClosestInfo(this.x, this.z);
                this.trackDistM = ci.dist || 0;
                this._supportY = ci.baseRoadY !== undefined ? ci.baseRoadY : (ci.groundY || 0);
            }
            for (const ws of this.wheelState) {
                ws.grounded = true;
                ws.compression = 0.05;
                ws.unsprungPosM = 0;
                ws.unsprungVelM = 0;
                ws.groundY = this._supportY;
                ws.kerbH = 0;
                ws.prevKerbH = 0;
                ws.kerbClimbVel = 0;
                ws.suspPct = 31;
                ws.omega = 0;
                ws.wheelSpeedKmh = 0;
                ws.slipRatio = 0;
                ws.absValve = 1.0;
                ws.tcsCut = 0.0;
                ws.wear = 0.0;
                ws.lifePct = 100;
                ws.spinning = false;
                ws.locked = false;
                ws.fLongN = 0;
                ws.fLatN = 0;
                ws.fRollN = 0;
                ws.gripPct = 100;
                ws.tractionLoss = 0;
                ws.kerbIntensity = 0;
                ws.tempC = this.spec.tires.ambientTempC + 26;
                ws.surfaceState = (GT.SurfacePhysics && typeof GT.SurfacePhysics.createWheelSurfaceState === "function")
                    ? GT.SurfacePhysics.createWheelSurfaceState()
                    : fallbackSurfaceState();
                ws.surfaceId = ws.surfaceState.surfaceId;
                ws.surfaceShort = ws.surfaceState.shortLabel;
                ws.surfaceLabel = ws.surfaceState.label;
                ws.surfaceColor = ws.surfaceState.color;
                ws.trackZone = "clean";
            }
            if (this.ctx && this.ctx.bus) {
                this.ctx.bus.emit("vehicle:reverseChanged", { active: false, gear: 1 });
            }
            this._syncTransform();
        }

        fixedUpdate(fixedDt) {
            if (!this.ctx) return;

            if (this.pitStopState === "SERVICING") {
                this._stepPitService(fixedDt);
                return;
            }

            // Guarda anti-NaN para estabilidad numérica absoluta
            if (!Number.isFinite(this.x) || !Number.isFinite(this.z) || !Number.isFinite(this.vLong) || !Number.isFinite(this.vLat)) {
                this.reset();
                return;
            }

            const baseDryMass = Math.max(700, this.spec.chassis.massKg - this.fuelCapacityL * 0.35);
            const mass = baseDryMass + this.fuelL * this.fuelDensityKgPerL;
            this.currentMassKg = mass;
            const g = 9.81;
            const weight = mass * g;
            const wheelbase = Math.abs(this.spec.wheels[0].pos.z) + Math.abs(this.spec.wheels[2].pos.z);
            const trackW = Math.abs(this.spec.wheels[0].pos.x - this.spec.wheels[1].pos.x);
            const hCg = this.spec.chassis.comHeightM || 0.44;
            const yawInertia = mass * (0.24 * wheelbase * wheelbase + 0.13 * trackW * trackW);

            const input = this.ctx.input || { steer: 0, throttle: 0, brake: 0, handbrake: false };
            const assists = this.ctx.state.get("assists") || { abs: true, tcs: 20, asm: 20, aiGuide: 0 };
            const wearMult = this._getWearMultiplier();
            const compSpec = (GT.TireModel && typeof GT.TireModel.getCompound === "function")
                ? GT.TireModel.getCompound(this.tireCompoundId)
                : { id: "medium", wearRate: 1.0, warmUpRate: 1.0, optimalTempC: 85 };

            const playerThrottle = clamp(input.throttle || 0, 0, 1);
            const playerBrake = clamp(input.brake || 0, 0, 1);
            let throttle = playerThrottle;
            let brake = playerBrake;
            let rawSteer = clamp(input.steer || 0, -1, 1);

            const absSpeed = Math.abs(this.vLong);
            this.speedMs = this.vLong;
            this.speedKmh = absSpeed * 3.6;
            this.latSpeedMs = this.vLat;

            // 1. Consulta central del circuito
            let baseRoadY = 0;
            let trackInfo = null;
            if (this.trackManager) {
                trackInfo = this.trackManager.getClosestInfo(this.x, this.z);
                baseRoadY = trackInfo.baseRoadY !== undefined ? trackInfo.baseRoadY : trackInfo.groundY;
                this.trackDistM = trackInfo.dist || 0;
                this.trackZone = trackInfo.trackZone || "clean";

                const kRoad = 1.0 - Math.exp(-fixedDt * 14.0);
                this.roadPitch += (trackInfo.slopeRad - this.roadPitch) * kRoad;
                this.roadRoll  += (trackInfo.bankRad  - this.roadRoll)  * kRoad;

                this.inPitLane = !!trackInfo.inPitLane;
                this.inPitSpeedZone = !!trackInfo.inPitSpeedZone;
                this.inPitBox = !!trackInfo.inPitBox;
                this.distToPitBoxM = Number.isFinite(trackInfo.distToPitBoxM) ? trackInfo.distToPitBoxM : 999;
            }

            // =========================================================================
            // PILOTO AUTOMÁTICO DE BOXES (CRUCERO SUAVE 79 KM/H SIN ZUMBIDO + SALIDA ÁGIL)
            // =========================================================================
            const pitCfg = (this.trackManager && this.trackManager.pitConfig) ? this.trackManager.pitConfig : null;
            const pitSpeedLimitKmh = (pitCfg && pitCfg.speedLimitKmh) || 80;
            const pitLimitMs  = pitSpeedLimitKmh / 3.6;
            const pitCruiseMs = Math.max(8.0, (pitSpeedLimitKmh - 1.2) / 3.6);

            if (pitCfg && pitCfg.enabled && this.inPitSpeedZone && this.pitStopState === "NONE" && this.distToPitBoxM > -4.0 && this.vLong >= -0.5) {
                this.pitStopState = "AUTO_IN";
                this.pitAutopilotActive = true;
                if (this.gear < 1) this.gear = 1;
                if (this.ctx && this.ctx.bus) {
                    this.ctx.bus.emit("pit:autopilotEntered", { distToBoxM: this.distToPitBoxM });
                }
            }

            if (!this.inPitLane && this.pitStopState === "DONE") {
                this.pitStopState = "NONE";
            }

            const st = this.spec.steering;
            const minDeg = st.minAngleDeg !== undefined ? st.minAngleDeg : (st.highSpeedAngleDeg || 5.2);
            const baseDeg = st.baseAngleDeg !== undefined ? st.baseAngleDeg : Math.max(14, (st.maxAngleDeg || 30) - minDeg);
            const lowSpeedLockBoost = clamp(1.0 - this.speedKmh / 55.0, 0.0, 1.0) * 4.5;
            const scaleKmh = st.speedScaleKmh || 58.0;
            const expK = st.speedExponent || 1.40;
            const maxDeg = minDeg + lowSpeedLockBoost + baseDeg / (1.0 + Math.pow(this.speedKmh / scaleKmh, expK));
            const maxSteerRad = Math.max(0.08, maxDeg * Math.PI / 180);

            this.pitAutopilotActive = (this.pitStopState === "AUTO_IN" || this.pitStopState === "AUTO_OUT");

            if (this.pitStopState === "READY") {
                throttle = 0;
                brake = 1.0;
                rawSteer = 0;
                if (pitCfg && pitCfg.enabled) {
                    const bp = pitCfg.boxPos;
                    const kPark = Math.min(1, fixedDt * 4.0);
                    if (Math.hypot(bp.x - this.x, bp.z - this.z) < 3.5) {
                        this.x += (bp.x - this.x) * kPark;
                        this.z += (bp.z - this.z) * kPark;
                        this.heading += wrapAngleRad(pitCfg.boxHeading - this.heading) * kPark;
                    }
                }
            } else if (this.pitAutopilotActive && trackInfo && pitCfg && pitCfg.enabled) {
                const pitSide = trackInfo.pitSide || pitCfg.side || 1;
                const safeWallClear = (trackInfo.pitWallLat < 50 ? trackInfo.pitWallLat : (trackInfo.halfW + 1.02)) + 2.35;
                const fastLatAbs = clamp(
                    Math.max(safeWallClear, trackInfo.pitInner + (trackInfo.pitOuter - trackInfo.pitInner) * 0.28),
                    safeWallClear,
                    Math.max(safeWallClear, trackInfo.pitOuter - 1.8)
                );
                const fastLat = pitSide * fastLatAbs;
                const boxLat  = pitCfg.boxLatM;
                const trackHeading = Math.atan2(trackInfo.tanX, trackInfo.tanZ);

                if (this.pitStopState === "AUTO_IN") {
                    if (this.gear < 1) this.gear = 1;
                    const dRem = this.distToPitBoxM;

                    let targetLat = fastLat;
                    if (dRem <= 26.0) {
                        const u = clamp((26.0 - dRem) / 20.0, 0.0, 1.0);
                        const sm = u * u * (3.0 - 2.0 * u);
                        targetLat = fastLat + (boxLat - fastLat) * sm;
                    }

                    const headingErr = wrapAngleRad(trackHeading - this.heading);
                    const latErr = targetLat - trackInfo.signedLateral;
                    const steerCmdRad = headingErr + Math.atan2(1.90 * latErr, Math.max(3.8, absSpeed));
                    rawSteer = clamp(steerCmdRad / maxSteerRad, -1.0, 1.0);

                    if (dRem <= 0.15) {
                        throttle = 0.0;
                        brake = 1.0;
                    } else {
                        const stopDist = Math.max(0.0, dRem - 0.25);
                        const vTarget = dRem <= 0.9 ? 0.0 : Math.min(pitCruiseMs, Math.sqrt(2.0 * 5.6 * stopDist));
                        const vErr = vTarget - this.vLong;

                        if (vErr > 0.18) {
                            throttle = clamp(0.08 + vErr * 0.12, 0.0, 0.50);
                            brake = 0.0;
                        } else if (vErr < -0.35) {
                            throttle = 0.0;
                            brake = clamp((-vErr) * 0.26, 0.10, 1.0);
                        } else {
                            throttle = dRem > 1.8 ? clamp(0.055 + vErr * 0.11, 0.0, 0.16) : 0.0;
                            brake = dRem <= 1.8 ? 0.55 : 0.0;
                        }
                    }

                    const arrived = (dRem <= 1.6 && absSpeed < 0.75)
                        || (dRem <= 0.35 && absSpeed < 1.8)
                        || (dRem < -1.2 && absSpeed < 2.4);
                    if (arrived) {
                        this.vLong = 0;
                        this.vLat = 0;
                        this.yawRate = 0;
                        throttle = 0;
                        brake = 1.0;
                        rawSteer = 0;
                        this.pitStopState = "READY";
                        this.pitAutopilotActive = false;
                        if (this.ctx && this.ctx.bus) {
                            this.ctx.bus.emit("pit:boxEntered", {
                                fuelL: this.fuelL,
                                fuelCapacityL: this.fuelCapacityL,
                                compoundId: this.tireCompoundId,
                                wheels: this.wheelState
                            });
                        }
                    }
                } else if (this.pitStopState === "AUTO_OUT") {
                    if (this.gear < 1) this.gear = 1;
                    const distPastBox = -this.distToPitBoxM;

                    const u = clamp(distPastBox / 15.0, 0.0, 1.0);
                    const sm = u * u * (3.0 - 2.0 * u);
                    const targetLat = boxLat + (fastLat - boxLat) * sm;

                    const headingErr = wrapAngleRad(trackHeading - this.heading);
                    const latErr = targetLat - trackInfo.signedLateral;
                    const steerCmdRad = headingErr + Math.atan2(1.85 * latErr, Math.max(3.6, absSpeed));
                    rawSteer = clamp(steerCmdRad / maxSteerRad, -1.0, 1.0);

                    const vErr = pitCruiseMs - this.vLong;
                    if (vErr > 2.0) {
                        throttle = clamp(0.32 + vErr * 0.08, 0.34, 0.78);
                        brake = 0.0;
                    } else if (vErr > 0.12) {
                        throttle = clamp(0.065 + vErr * 0.12, 0.05, 0.36);
                        brake = 0.0;
                    } else if (vErr < -0.55) {
                        throttle = 0.0;
                        brake = clamp((-vErr) * 0.16, 0.0, 0.45);
                    } else {
                        throttle = clamp(0.055 + vErr * 0.10, 0.0, 0.14);
                        brake = 0.0;
                    }

                    if (!this.inPitSpeedZone && (distPastBox > 10.0 || !this.inPitLane)) {
                        this.pitStopState = "DONE";
                        this.pitAutopilotActive = false;
                        if (this.ctx && this.ctx.bus) {
                            this.ctx.bus.emit("pit:autopilotExited", { speedKmh: this.speedKmh });
                        }
                    }
                }
            }

            // Limitador automático de calle de boxes (80 km/h): en piloto automático solo corta si entra pasado (>82 km/h)
            this.pitLimiterActive = this.inPitSpeedZone;
            this.pitLimiterCutting = false;
            this._pitLimitPhase += fixedDt * 44.0;

            if (this.pitLimiterActive && this.gear >= 1) {
                if (this.vLong > pitLimitMs + 0.55) {
                    const over = clamp((this.vLong - pitLimitMs) / 3.8, 0.22, 1.0);
                    brake = Math.max(brake, over);
                    throttle = 0;
                    this.pitLimiterCutting = true;
                } else if (!this.pitAutopilotActive && this.vLong > pitLimitMs - 0.30 && throttle > 0.05) {
                    const pulseCut = Math.sin(this._pitLimitPhase) > 0.25 ? 0.0 : 0.24;
                    throttle *= pulseCut;
                    this.pitLimiterCutting = true;
                }
            }

            this.aiGuideActive = false;
            if ((assists.aiGuide || 0) > 0 && this.gear >= 1 && this.trackManager && !this.inPitLane && !this.pitAutopilotActive && this.pitStopState !== "READY") {
                if (GT.RacingLineOptimizer && typeof GT.RacingLineOptimizer.computeBeginnerAssist === "function") {
                    const guided = GT.RacingLineOptimizer.computeBeginnerAssist(this, this.trackManager, assists.aiGuide, rawSteer, throttle, brake);
                    rawSteer = guided.steer;
                    throttle = guided.throttle;
                    brake = guided.brake;
                    this.aiGuideActive = guided.active;
                }
                const predBrake = this._computePredictiveAiBrake(assists.aiGuide);
                if (predBrake > 0.04) {
                    brake = Math.max(brake, predBrake);
                    throttle *= clamp(1.0 - predBrake * 1.45, 0.0, 1.0);
                    this.aiGuideActive = true;
                }
            }

            if (this._backfireCooldown > 0) this._backfireCooldown = Math.max(0, this._backfireCooldown - fixedDt);
            if (this._upshiftInhibitTimer > 0) this._upshiftInhibitTimer = Math.max(0, this._upshiftInhibitTimer - fixedDt);
            if (this._kerbEntryCooldown > 0) this._kerbEntryCooldown = Math.max(0, this._kerbEntryCooldown - fixedDt);
            this._absPhase += fixedDt * 88.0;

            if (throttle < this._prevThrottle - 0.04 || brake > 0.04) {
                this._upshiftInhibitTimer = 0.35;
            }
            const engSpecEarly = this.spec.engine;
            const rpmSpanEarly = Math.max(2000, (engSpecEarly.redlineRpm || 7600) - (engSpecEarly.idleRpm || 1150));
            const backfireMinRpm = (engSpecEarly.idleRpm || 1150) + rpmSpanEarly * 0.55;
            if (this._prevThrottle > 0.55 && throttle < 0.08 && this.rpm > backfireMinRpm && this._backfireCooldown <= 0 && !this.pitLimiterActive) {
                this._backfireCooldown = 0.32;
                this.ctx.bus.emit("vehicle:backfire", { intensity: 0.72 });
            }
            this._prevThrottle = throttle;

            const highSpdFactor = clamp((this.speedKmh - 90.0) / 180.0, 0.0, 1.0);
            const dynSteerRate = Math.max(st.steerRateRadPerSec || 5.2, 5.6) * (1.0 - highSpdFactor * 0.34);
            const maxDelta = dynSteerRate * fixedDt;
            this.steerAngleRad += clamp(rawSteer * maxSteerRad - this.steerAngleRad, -maxDelta, maxDelta);
            this.steerInputSmooth += (rawSteer - this.steerInputSmooth) * Math.min(1, fixedDt * 22);

            if (this.shiftTimer > 0) this.shiftTimer = Math.max(0, this.shiftTimer - fixedDt);
            if (this._autoShiftCooldown > 0) this._autoShiftCooldown = Math.max(0, this._autoShiftCooldown - fixedDt);
            if (this._wallHitCooldown > 0) this._wallHitCooldown = Math.max(0, this._wallHitCooldown - fixedDt);
            this.wallScrapeIntensity *= Math.exp(-fixedDt * 10.0);

            const effectiveThrottle = throttle;
            const effectiveBrake = brake;

            const dtSpec = this.spec.drivetrain;
            const engSpec = this.spec.engine;
            const isRwd = dtSpec.type === "RWD";
            const powerBrakeActive = !this.pitLimiterActive && !this.pitAutopilotActive && !this.fuelEmpty && (this.gear >= 1) && isRwd && (effectiveThrottle > 0.25) && (effectiveBrake > 0.08) && (absSpeed < 34.0);
            this.isPowerBrake = powerBrakeActive;

            // 2. Caja de cambios inteligente (2ª marcha firme en boxes sin rebaje innecesario a 1ª > 38 km/h)
            const isAuto = (this.ctx.state.get("transmission") !== "MT") || this.pitAutopilotActive;

            let drivenSlipSum = 0;
            let drivenOmegaSum = 0;
            let drivenCount = 0;
            for (let i = 0; i < 4; i++) {
                const ws = this.wheelState[i];
                const isDriven = (dtSpec.type === "AWD") || (isRwd && ws.spec.axle === "rear") || (dtSpec.type === "FWD" && ws.spec.axle === "front");
                if (isDriven) {
                    drivenSlipSum += Math.abs(ws.slipRatio);
                    drivenOmegaSum += Math.abs(ws.omega);
                    drivenCount++;
                }
            }
            const avgDrivenSlip = drivenCount > 0 ? (drivenSlipSum / drivenCount) : 0;
            const avgDrivenOmega = drivenCount > 0 ? (drivenOmegaSum / drivenCount) : 0;

            if (this.rpm >= engSpec.redlineRpm - 400 && effectiveThrottle > 0.45) {
                this._limiterHoldTimer += fixedDt;
            } else {
                this._limiterHoldTimer = Math.max(0, this._limiterHoldTimer - fixedDt * 3.0);
            }

            if (isAuto && this.gear >= 1 && this.shiftTimer <= 0 && this._autoShiftCooldown <= 0) {
                const maxGear = this.pitLimiterActive ? Math.min(2, dtSpec.gearRatios.length) : dtSpec.gearRatios.length;
                const groundRpm = this._calcRpmForSpeedAndGear(absSpeed, this.gear);

                const maxUpRpm = (dtSpec.autoShiftUpRpm || 7420) + (this.gear >= 3 ? 100 : -40);
                const minUpRpm = dtSpec.autoShiftUpMinRpm || 4350;
                const loadUpRpm = this.pitAutopilotActive
                    ? Math.min(4600, minUpRpm + 250)
                    : (minUpRpm + (maxUpRpm - minUpRpm) * Math.pow(effectiveThrottle, 0.72));

                const allowSpinUpshift = !powerBrakeActive && (this.gear === 1 && this._limiterHoldTimer >= 0.45 && absSpeed > 4.5 && groundRpm >= loadUpRpm * 0.64);
                const excessiveWheelspin = (avgDrivenSlip > 0.18 && groundRpm < loadUpRpm - 450) && !allowSpinUpshift;

                const canUpshift = !powerBrakeActive
                    && effectiveThrottle >= (this.pitAutopilotActive ? 0.05 : 0.25)
                    && effectiveBrake <= 0.02
                    && (this.pitAutopilotActive || this._upshiftInhibitTimer <= 0);

                if (this.gear < maxGear && canUpshift && this.rpm >= loadUpRpm && !excessiveWheelspin) {
                    this._engageShift(this.gear + 1, 1, false);
                } else if (this.gear > 1) {
                    const lowerGearRpm = this._calcRpmForSpeedAndGear(absSpeed, this.gear - 1);
                    const safeOverrevCeiling = engSpec.redlineRpm - 320;
                    const maxBrakeLandRpm = dtSpec.brakeDownshiftMaxLandRpm || 6650;

                    const baseDownRpm = this.pitAutopilotActive ? 2250 : (dtSpec.autoShiftDownRpm || 3350);
                    const maxBrakeDownRpm = dtSpec.autoShiftDownBrakeRpm || 5850;
                    const brakeIntensity = clamp(effectiveBrake / 0.72, 0.0, 1.0);
                    const dynamicDownRpm = baseDownRpm + (maxBrakeDownRpm - baseDownRpm) * brakeIntensity;

                    // En calle de boxes / piloto automático, mantiene 2ª estable arriba de 38 km/h incluso frenando en PIT 80
                    const blockPitFirstGear = (this.pitAutopilotActive || this.pitLimiterActive) && this.gear === 2 && this.speedKmh > 38.0;
                    const blockFirstGearCoast = blockPitFirstGear
                        || (this.gear === 2 && this.speedKmh > 68 && effectiveBrake < 0.35 && effectiveThrottle < 0.50);

                    const kickLowerMax = Math.round((engSpec.redlineRpm || 7750) * 0.80);
                    const kickCurMax   = Math.round((engSpec.redlineRpm || 7750) * 0.62);
                    const wantNormalDown = !blockFirstGearCoast && (groundRpm <= dynamicDownRpm);
                    const wantBrakeDown  = !blockFirstGearCoast && (effectiveBrake > 0.22 && lowerGearRpm <= maxBrakeLandRpm);
                    const wantKickdown   = !this.pitAutopilotActive && !this.pitLimiterActive
                        && effectiveThrottle > 0.78 && effectiveBrake < 0.05 && lowerGearRpm < kickLowerMax && groundRpm < kickCurMax && avgDrivenSlip < 0.15;

                    if (lowerGearRpm < safeOverrevCeiling && (wantNormalDown || wantBrakeDown || wantKickdown)) {
                        this._engageShift(this.gear - 1, -1, effectiveBrake > 0.22);
                    }
                }
            }

            // 3. Motor, RPM, Consumo Real de Combustible Estable por Distancia, Rateo Reserva y Turbo
            const gearRatio = this.gear === -1
                ? -Math.abs(dtSpec.reverseRatio || 3.2)
                : (dtSpec.gearRatios[Math.max(0, this.gear - 1)] || 1.0);
            const drivenRadius = this.spec.wheels[2].radiusM;

            const wheelRpmFromOmega = (avgDrivenOmega / (2 * Math.PI)) * 60.0;
            const wheelRpmFromChassis = (absSpeed / (2 * Math.PI * drivenRadius)) * 60.0;
            const effectiveWheelRpm = Math.max(wheelRpmFromOmega, wheelRpmFromChassis * 0.96);
            const drivetrainRpm = effectiveWheelRpm * Math.abs(gearRatio) * dtSpec.finalDrive;

            const clutchSlip = powerBrakeActive
                ? clamp(0.85 - absSpeed / 22.0, 0.35, 0.95)
                : clamp(1.0 - absSpeed / 7.5, 0.0, 1.0);
            const rpmSpan = Math.max(3000, engSpec.redlineRpm - engSpec.idleRpm);
            const launchSlipGain = powerBrakeActive ? (rpmSpan * 0.72) : (rpmSpan * 0.44);
            const launchRpm = engSpec.idleRpm + (this.fuelEmpty ? 0 : effectiveThrottle * launchSlipGain * clutchSlip);

            if (this.shiftTimer > 0) {
                const syncRate = this.shiftDir < 0 ? 30.0 : 20.0;
                this.rpm += (this.shiftTargetRpm - this.rpm) * Math.min(1, fixedDt * syncRate);
                this.shiftTorqueBlend = 0.0;
            } else {
                const targetRpm = Math.max(engSpec.idleRpm, Math.max(drivetrainRpm, launchRpm));
                const rpmFollowRate = (targetRpm > this.rpm) ? 24.0 : 16.0;
                this.rpm += (targetRpm - this.rpm) * Math.min(1, fixedDt * rpmFollowRate);
                this.shiftTorqueBlend = Math.min(1.0, this.shiftTorqueBlend + fixedDt * 28.0);
            }

            this.rpm = clamp(this.rpm, engSpec.idleRpm * 0.9, engSpec.revLimiterRpm);
            this.rpmNorm = clamp((this.rpm - engSpec.idleRpm) / (engSpec.redlineRpm - engSpec.idleRpm), 0, 1);

            const hpScale = clamp((engSpec.powerHp || 500) / 500.0, 0.75, 1.45);
            if (wearMult !== this._lastWearMult) {
                this._lastWearMult = wearMult;
                this._fuelBurnedTripL = 0;
                this._fuelDistTripKm = 0;
                this._fuelPerKmSmooth = this._fuelBasePerKm * hpScale * Math.max(1, wearMult);
            }

            if (wearMult > 0 && this.fuelL > 0) {
                const fuelRateLps = (0.0012 + (0.0075 + effectiveThrottle * 0.047) * (0.35 + this.rpmNorm * 0.85)) * hpScale * wearMult;
                const burned = fuelRateLps * fixedDt;
                this.fuelL = Math.max(0, this.fuelL - burned);

                if (!this.inPitLane && absSpeed > 3.5) {
                    this._fuelBurnedTripL += burned;
                    this._fuelDistTripKm += (absSpeed * fixedDt) / 1000.0;
                    if (this._fuelDistTripKm > 6.5) {
                        this._fuelDistTripKm *= 0.85;
                        this._fuelBurnedTripL *= 0.85;
                    }
                    const priorKm = 1.8;
                    const priorBurnL = (this._fuelBasePerKm * hpScale * wearMult) * priorKm;
                    const avgLPerKm = clamp((this._fuelBurnedTripL + priorBurnL) / (this._fuelDistTripKm + priorKm), 0.18, 12.0);
                    this._fuelPerKmSmooth += (avgLPerKm - this._fuelPerKmSmooth) * Math.min(1, fixedDt * 0.20);
                }
            }
            this.fuelEmpty = this.fuelL <= 0.01;
            if (this.fuelEmpty && !this._fuelEmptyEmitted) {
                this._fuelEmptyEmitted = true;
                if (this.ctx && this.ctx.bus) this.ctx.bus.emit("vehicle:fuelEmpty", {});
            }

            let fuelDeliveryMult = 1.0;
            if (!this.fuelEmpty && this.fuelL < 0.8 && !this.inPitLane) {
                this._sputterPhase += fixedDt * 24.0;
                const starv = clamp(1.0 - this.fuelL / 0.8, 0.0, 1.0);
                fuelDeliveryMult = (Math.sin(this._sputterPhase) + Math.sin(this._sputterPhase * 1.73)) > (0.5 - starv * 0.9)
                    ? 1.0
                    : (0.28 * (1.0 - starv * 0.7));
            }

            const turbo = engSpec.turbo;
            if (turbo && turbo.enabled) {
                const spoolTarget = (!this.fuelEmpty && effectiveThrottle > 0.16 && this.rpm > turbo.spoolRpmStart && this.shiftTimer <= 0)
                    ? effectiveThrottle * fuelDeliveryMult * turbo.maxBoostBar * Math.min(1, (this.rpm - turbo.spoolRpmStart) / 2200)
                    : 0;
                const boostRate = spoolTarget > this.boostBar
                    ? ((turbo.spoolUpRate || 3.2) * (powerBrakeActive ? 1.55 : 1.0))
                    : (this.shiftTimer > 0 ? 2.4 : (turbo.spoolDownRate || 6.2));
                this.boostBar += (spoolTarget - this.boostBar) * Math.min(1, fixedDt * boostRate);
            }

            let engineTorqueNm = 0;
            if (this.shiftTimer <= 0) {
                if (this.fuelEmpty) {
                    if ((this.inPitLane || this.pitAutopilotActive) && effectiveThrottle > 0.08 && absSpeed < 10.0) {
                        engineTorqueNm = effectiveThrottle * 140.0;
                    } else {
                        engineTorqueNm = 0;
                    }
                } else if (this.rpm < engSpec.revLimiterRpm - 35) {
                    const baseT = this._sampleEngineTorque(this.rpm);
                    const boostMult = 1.0 + (this.boostBar / Math.max(0.1, turbo.maxBoostBar)) * (turbo.boostTorqueGain || 0);
                    const f1LaunchMult = (engSpec.f1LaunchMap && this.gear === 1 && !powerBrakeActive)
                        ? clamp(0.62 + (absSpeed / 24.0) * 0.38, 0.62, 1.0)
                        : 1.0;
                    engineTorqueNm = effectiveThrottle * fuelDeliveryMult * baseT * boostMult * f1LaunchMult * this.shiftTorqueBlend;
                }
                if ((effectiveThrottle < 0.04 || this.fuelEmpty) && absSpeed > 1.2) {
                    const dirSign = Math.sign(this.vLong || gearRatio) * Math.sign(gearRatio);
                    const ebcSurfScale = (this.offroadWheelCount > 0 || this.airborne) ? 0.35 : 0.78;
                    engineTorqueNm -= engSpec.engineBrakingNm * ebcSurfScale * (0.35 + this.rpmNorm * 0.65) * dirSign * this.shiftTorqueBlend;
                }
            } else if (this.shiftDir < 0) {
                engineTorqueNm = 0;
            }

            const totalDriveWheelForce = (engineTorqueNm * gearRatio * dtSpec.finalDrive * dtSpec.efficiency) / drivenRadius;

            // 4. Detección física de superficie y altura real de piano por rueda
            const sinH0 = Math.sin(this.heading);
            const cosH0 = Math.cos(this.heading);
            const hasPerWheelSurface = !!(this.trackManager && typeof this.trackManager.getSurfaceAtPoint === "function" && GT.SurfacePhysics);

            let offroadWheels = 0;
            let anyKerb = false;
            let anySausage = false;
            let maxKerbInt = 0;
            let kerbLeftMax = 0;
            let kerbRightMax = 0;
            let kerbFreqMax = 0;
            let frontKerbNow = false;
            let frontKerbSide = 0;
            let frontKerbInt = 0;
            let sumMuLat = 0;
            let kerbRollImp = 0;
            let kerbPitchImp = 0;
            let kerbHeaveImp = 0;
            let launchImpulseSum = 0;
            let launchRollVel = 0;
            let launchPitchVel = 0;

            for (let i = 0; i < 4; i++) {
                const ws = this.wheelState[i];
                const wSpec = ws.spec;
                const tireSpec = this._getTireSpec(wSpec);

                const baseSteerW = wSpec.steerable
                    ? this.steerAngleRad * ((this.steerAngleRad * wSpec.side > 0) ? (1.0 + st.ackermannFactor) : (1.0 - st.ackermannFactor * 0.5))
                    : 0;
                ws.steerRad = wSpec.steerable ? (baseSteerW + this._steerKickRad) : 0;

                const vLongPt = this.vLong - this.yawRate * wSpec.pos.x;
                const vLatPt  = this.vLat  + this.yawRate * wSpec.pos.z;
                const cosS = Math.cos(ws.steerRad);
                const sinS = Math.sin(ws.steerRad);
                const vLongW = vLongPt * cosS + vLatPt * sinS;
                const vLatW  = vLatPt  * cosS - vLongPt * sinS;

                ws.prevKerbH = ws.kerbH || 0;
                if (hasPerWheelSurface) {
                    const wx = this.x + wSpec.pos.x * cosH0 + wSpec.pos.z * sinH0;
                    const wz = this.z - wSpec.pos.x * sinH0 + wSpec.pos.z * cosH0;
                    const hintIdx = trackInfo ? trackInfo.index : 0;
                    const sq = this.trackManager.getSurfaceAtPoint(wx, wz, hintIdx, this._wheelSurfQuery);

                    GT.SurfacePhysics.updateWheelSurface(
                        ws.surfaceState, sq, vLongW, vLatW, fixedDt, tireSpec.rollingResistance || 0.015
                    );

                    ws.groundY = sq.groundY;
                    ws.kerbH = Number.isFinite(sq.kerbHeightM) ? sq.kerbHeightM : 0;
                    if (!sq.onRoad) offroadWheels++;
                    if (sq.onKerb) anyKerb = true;
                } else {
                    ws.groundY = baseRoadY;
                    ws.kerbH = 0;
                }

                const climbVel = clamp((ws.kerbH - ws.prevKerbH) / Math.max(0.002, fixedDt), -2.5, 3.2);
                ws.kerbClimbVel = climbVel;

                const sSt = ws.surfaceState;
                ws.surfaceId = sSt.surfaceId;
                ws.surfaceShort = sSt.shortLabel;
                ws.surfaceLabel = sSt.label;
                ws.surfaceColor = sSt.color;
                ws.trackZone = sSt.trackZone;
                ws.kerbIntensity = sSt.kerbIntensity;
                sumMuLat += sSt.muLat;

                const kInt = sSt.kerbIntensity || 0;
                const isWheelSausage = sSt.kerbProfile === "sausage";
                if (kInt > maxKerbInt) maxKerbInt = kInt;
                if (wSpec.side < 0 && kInt > kerbLeftMax) kerbLeftMax = kInt;
                if (wSpec.side > 0 && kInt > kerbRightMax) kerbRightMax = kInt;
                if ((sSt.kerbFreqHz || 0) > kerbFreqMax) kerbFreqMax = sSt.kerbFreqHz || 0;
                if (isWheelSausage) anySausage = true;
                if (wSpec.axle === "front" && kInt > 0.14) {
                    frontKerbNow = true;
                    if (kInt > frontKerbInt) {
                        frontKerbInt = kInt;
                        frontKerbSide = wSpec.side;
                    }
                }

                if (climbVel > 0.22 && absSpeed > 11.5) {
                    const spdGain = clamp((absSpeed - 10.0) / 28.0, 0.15, 1.0);
                    const sausageMult = isWheelSausage ? 1.50 : 1.0;
                    const wheelLaunch = (climbVel - 0.18) * 0.44 * spdGain * sausageMult;
                    launchImpulseSum += wheelLaunch;
                    launchRollVel  += wSpec.side * wheelLaunch * 1.12;
                    launchPitchVel += -(wSpec.pos.z >= 0 ? 1 : -1) * wheelLaunch * 0.62;
                }

                const imp = sSt.chassisImpulse;
                if (Math.abs(imp) > 0.001) {
                    kerbRollImp  += wSpec.side * imp;
                    kerbPitchImp += -(wSpec.pos.z >= 0 ? 1 : -1) * imp;
                    kerbHeaveImp += imp;
                }
            }

            if (launchImpulseSum > 0.16) {
                const targetHopV = clamp(launchImpulseSum, 0.0, anySausage ? 1.44 : 0.90);
                if (targetHopV > this._hopVel) {
                    this._hopVel = this._hopVel * 0.35 + targetHopV * 0.85;
                }
                this.bodyRollVel  = clamp(this.bodyRollVel  + launchRollVel  * 0.55, -2.5, 2.5);
                this.bodyPitchVel = clamp(this.bodyPitchVel + launchPitchVel * 0.45, -1.8, 1.8);
            }

            if (this._hopHeight > 0 || this._hopVel > 0) {
                this._hopVel -= g * fixedDt;
                this._hopHeight += this._hopVel * fixedDt;
                if (this._hopHeight <= 0) {
                    const landingSpeed = Math.max(0, -this._hopVel);
                    if (landingSpeed > 0.25) {
                        this.bodyHeaveVel -= clamp(landingSpeed * 0.54, 0.0, 1.15);
                        if (landingSpeed > 0.65 && navigator && typeof navigator.vibrate === "function") {
                            try { navigator.vibrate(Math.round(clamp(landingSpeed * 18, 12, 28))); } catch (e) {}
                        }
                    }
                    this._hopHeight = 0;
                    this._hopVel = 0;
                }
            }
            this._hopHeight = clamp(this._hopHeight, 0.0, 0.14);
            this.airborne = this._hopHeight > 0.018;

            const hFL = this.wheelState[0].kerbH || 0;
            const hFR = this.wheelState[1].kerbH || 0;
            const hRL = this.wheelState[2].kerbH || 0;
            const hRR = this.wheelState[3].kerbH || 0;
            const kerbAvgH = (hFL + hFR + hRL + hRR) * 0.25;
            const kerbPlaneRoll  = clamp((((hFR + hRR) - (hFL + hRL)) * 0.5) / Math.max(1.2, trackW), -0.075, 0.075);
            const kerbPlanePitch = clamp(-(((hFL + hFR) - (hRL + hRR)) * 0.5) / Math.max(1.8, wheelbase), -0.055, 0.055);

            if (frontKerbNow && !this._prevFrontKerb && absSpeed > 2.2 && this._kerbEntryCooldown <= 0) {
                this._kerbEntryCooldown = 0.18;
                this.ctx.bus.emit("vehicle:kerbEntry", {
                    side: frontKerbSide || 1,
                    intensity: clamp(frontKerbInt, 0.30, 1.25),
                    isSausage: anySausage,
                    speedMs: absSpeed,
                    wheelbase
                });
            }
            this._prevFrontKerb = frontKerbNow;

            const flSt = this.wheelState[0].surfaceState;
            const frSt = this.wheelState[1].surfaceState;
            const flKick = (flSt.kerbEntryShock || 0) * 1.15
                + (flSt.toothHit || 0) * (flSt.kerbIntensity || 0) * 0.78
                + Math.abs(this.wheelState[0].unsprungVelM || 0) * 0.14
                + (flSt.gravelTug || 0) * 0.55;
            const frKick = (frSt.kerbEntryShock || 0) * 1.15
                + (frSt.toothHit || 0) * (frSt.kerbIntensity || 0) * 0.78
                + Math.abs(this.wheelState[1].unsprungVelM || 0) * 0.14
                + (frSt.gravelTug || 0) * 0.55;
            const kickDiff = clamp(frKick - flKick, -1.6, 1.6);
            const kickTargetRad = kickDiff * 0.020 * clamp(absSpeed / 18.0, 0.0, 1.0);
            this._steerKickVel += ((kickTargetRad - this._steerKickRad) * 320.0 - this._steerKickVel * 24.0) * fixedDt;
            this._steerKickRad = clamp(this._steerKickRad + this._steerKickVel * fixedDt, -0.032, 0.032);

            const frontKerbMax = Math.max(flSt.kerbIntensity || 0, frSt.kerbIntensity || 0);
            this.kerbSteerKick = clamp(
                kickDiff * 0.55 + Math.sin(this._rumblePhase * 3.8) * frontKerbMax * 0.45,
                -1.0,
                1.0
            );

            const avgSurfLat = sumMuLat * 0.25;
            this.offroadWheelCount = offroadWheels;
            this.onRoad = offroadWheels < 3;
            this.onKerb = anyKerb || maxKerbInt > 0.12;
            this.kerbIntensity = maxKerbInt;
            this.kerbLeft = kerbLeftMax;
            this.kerbRight = kerbRightMax;
            this.kerbPan = (kerbLeftMax + kerbRightMax) > 0.05
                ? clamp((kerbRightMax - kerbLeftMax) / (kerbLeftMax + kerbRightMax), -1.0, 1.0)
                : 0.0;
            this.kerbFreqHz = kerbFreqMax;
            this.kerbSausage = anySausage;
            this.surface = offroadWheels >= 3 ? "offroad" : (this.onKerb ? "kerb" : "asphalt");

            // 5. Aerodinámica, Efecto Suelo Venturi (F1) y transferencia de pesos (Zero-GC con `_fzBaseArr`)
            const aero = this.spec.aero;
            const qDyn = 0.5 * 1.225 * this.vLong * absSpeed;
            const floorSeal = aero.groundEffectFloor
                ? clamp(1.0 - offroadWheels * 0.14 - Math.min(0.42, this._hopHeight * 4.2), 0.42, 1.0)
                : 1.0;
            const dfFront = Math.abs(qDyn) * aero.downforceFrontCoeff * aero.frontalAreaM2 * floorSeal;
            const dfRear  = Math.abs(qDyn) * aero.downforceRearCoeff  * aero.frontalAreaM2 * floorSeal;
            const dragForce = -qDyn * aero.dragCoeff * aero.frontalAreaM2;

            const wFrontFrac = this.spec.chassis.weightDistributionFront || 0.42;
            const powerBrakeNoseLoad = powerBrakeActive ? (-effectiveBrake * weight * 0.11) : 0;
            const dFzLong = (mass * this._axFilt * hCg) / wheelbase + powerBrakeNoseLoad;
            const dFzLatF = (mass * this._ayFilt * hCg * 0.46) / trackW;
            const dFzLatR = (mass * this._ayFilt * hCg * 0.54) / trackW;
            const fzFrontAxle = Math.max(weight * 0.16, weight * wFrontFrac + dfFront - dFzLong);
            const fzRearAxle  = Math.max(weight * 0.16, weight * (1 - wFrontFrac) + dfRear + dFzLong);
            const fzBaseArr = this._fzBaseArr;
            fzBaseArr[0] = Math.max(weight * 0.06, fzFrontAxle * 0.5 + dFzLatF);
            fzBaseArr[1] = Math.max(weight * 0.06, fzFrontAxle * 0.5 - dFzLatF);
            fzBaseArr[2] = Math.max(weight * 0.06, fzRearAxle  * 0.5 + dFzLatR);
            fzBaseArr[3] = Math.max(weight * 0.06, fzRearAxle  * 0.5 - dFzLatR);

            // 6. ESC selectivo con ángulo de deriva real (beta)
            this._escBrakes[0] = this._escBrakes[1] = this._escBrakes[2] = this._escBrakes[3] = 0;
            const wasEscActive = this.asmActive;
            this.asmActive = false;
            const chAssist = this.spec.chassis || {};
            const effAsm = Math.max(assists.asm || 0, Number.isFinite(chAssist.minAsmAssist) ? chAssist.minAsmAssist : 0);
            const intentionalDrift = powerBrakeActive || (isRwd && effectiveThrottle > 0.72 && Math.abs(rawSteer) > 0.65 && absSpeed < 24.0 && effAsm <= 40);
            const betaDeg = Math.abs(Math.atan2(this.vLat, Math.max(3.0, absSpeed))) * (180 / Math.PI);
            const betaThreshold = wasEscActive ? 3.2 : 4.5;
            const yawThreshold  = wasEscActive ? 0.18 : 0.28;

            if (effAsm > 0 && absSpeed > 8.0 && !intentionalDrift && !this.pitAutopilotActive && betaDeg > betaThreshold && Math.abs(this.vLat) > 0.85) {
                const escSurfEffectiveness = clamp((avgSurfLat - 0.30) / 0.55, 0.18, 1.0);
                const maxPhysYaw = (1.18 * Math.max(0.65, avgSurfLat) * g) / Math.max(absSpeed, 3.0);
                const idealYaw = clamp((this.vLong / wheelbase) * Math.tan(this.steerAngleRad), -maxPhysYaw, maxPhysYaw);
                const excessOversteer = Math.abs(this.yawRate) - Math.abs(idealYaw);
                if (excessOversteer > yawThreshold && Math.sign(this.yawRate) === Math.sign(this.yawRate - idealYaw)) {
                    const escF = (effAsm / 100) * escSurfEffectiveness * Math.min(1.0, (excessOversteer - yawThreshold) * 1.7 + (betaDeg - betaThreshold) * 0.06) * 4200;
                    if (this.yawRate > 0) this._escBrakes[0] = escF;
                    else this._escBrakes[1] = escF;
                    this.asmActive = true;
                }
            }

            // 7. Diferencial autoblocante LSD + inercia efectiva + fatiga térmica de frenos
            const lsdShift = clamp(-(this.wheelState[2].omega - this.wheelState[3].omega) * 0.08 * (dtSpec.lsdLockFactor || 0.45), -0.35, 0.35);
            const rearSplitL = 0.5 + lsdShift;
            const rearSplitR = 0.5 - lsdShift;

            const absOn = !!assists.abs || this.pitAutopilotActive;
            const straightBraking = Math.abs(this.steerInputSmooth) < 0.22;
            const totalDriveRatio = Math.abs(gearRatio) * dtSpec.finalDrive;
            const reflectedFlywheelI = clamp(0.036 * totalDriveRatio * totalDriveRatio, 0.35, 3.60);
            const angleSpdMask = clamp((this.speedKmh - 28.0) / 22.0, 0.0, 1.0);

            const brkSpec = this.spec.brakes;
            const frontFade = clamp((this.brakeTempFrontC - 780) / 220, 0.0, 1.0) * 0.18;
            const rearFade  = clamp((this.brakeTempRearC  - 740) / 220, 0.0, 1.0) * 0.16;
            this.brakeFadePct = Math.round(frontFade * 100);

            // 8. Solver Pacejka + Compuestos/Desgaste + ABS + TCS Suavizado + Suspensión 2-DOF
            this.isBraking = effectiveBrake > 0.04 && (absSpeed > 0.30 || powerBrakeActive || this.pitStopState === "READY");
            this.absActive = false;
            this.tcsActive = false;

            let sumFx = dragForce;
            let sumFy = 0;
            let sumMz = 0;
            let frontSlipSum = 0;
            let rearSlipSum = 0;

            const maxWheelOmegaForGear = (engSpec.revLimiterRpm / (60.0 * Math.abs(gearRatio) * dtSpec.finalDrive)) * (2 * Math.PI);
            const subDt = fixedDt * 0.5;

            for (let i = 0; i < 4; i++) {
                const ws = this.wheelState[i];
                const wSpec = ws.spec;
                const sSpec = this._getSuspSpec(wSpec);
                const tireSpec = this._getTireSpec(wSpec);
                const sSt = ws.surfaceState;
                const isFront = wSpec.axle === "front";
                const isHandbrakeWheel = !isFront && !!input.handbrake && !this.pitAutopilotActive;
                const isDrivenWheel = (isRwd && !isFront) || (dtSpec.type === "FWD" && isFront) || (dtSpec.type === "AWD");

                const kerbRelH = (ws.kerbH || 0) - kerbAvgH;
                const roadZ = (sSt.unsprungBumpM !== undefined ? sSt.unsprungBumpM : (sSt.bumpM || 0)) + kerbRelH * 0.72 - this._hopHeight * 0.65;
                const kSusp = Math.max(12000, sSpec.stiffnessNPerM || 48000);
                const kTire = 185000;
                const invMWheel = 1.0 / 22.0;

                for (let sb = 0; sb < 2; sb++) {
                    const tireDefl = roadZ - ws.unsprungPosM;
                    const cDamp = ws.unsprungVelM >= 0 ? 2350 : 2950;
                    const fWheel = tireDefl * kTire - ws.unsprungPosM * kSusp - ws.unsprungVelM * cDamp;
                    ws.unsprungVelM += fWheel * invMWheel * subDt;
                    ws.unsprungPosM += ws.unsprungVelM * subDt;
                }
                ws.unsprungPosM = clamp(ws.unsprungPosM, -0.055, 0.085);
                ws.unsprungVelM = clamp(ws.unsprungVelM, -3.5, 3.5);

                const airUnload = clamp(1.0 - Math.max(0, this._hopHeight - 0.012) / 0.115, 0.24, 1.0);
                const dynTireFz = clamp((roadZ - ws.unsprungPosM) * 38000, -1350, 1650);
                const rawFz = (fzBaseArr[i] + sSt.suspFzDelta + dynTireFz) * airUnload;
                const fz = Math.max(weight * 0.032, rawFz);
                ws.fz = fz;
                ws.grounded = (this._hopHeight < 0.042) && (fz > weight * 0.038);

                const maxTravel = Math.max(0.03, sSpec.maxTravelM || 0.14);
                const baseComp = clamp((fzBaseArr[i] * airUnload) / kSusp, 0.012, maxTravel);
                const targetComp = clamp(baseComp + ws.unsprungPosM * 0.90, 0.008, maxTravel);
                ws.compression += (targetComp - ws.compression) * Math.min(1, fixedDt * 52);
                ws.springLength = Math.max(0.04, (sSpec.restLengthM || 0.30) - ws.compression);
                ws.suspPct = Math.round(clamp((ws.compression / maxTravel) * 100, 0, 100));

                const vLongPt = this.vLong - this.yawRate * wSpec.pos.x;
                const vLatPt  = this.vLat  + this.yawRate * wSpec.pos.z;
                const cosS = Math.cos(ws.steerRad);
                const sinS = Math.sin(ws.steerRad);
                const vLongWheel = vLongPt * cosS + vLatPt * sinS;
                const vLatWheel  = vLatPt  * cosS - vLongPt * sinS;

                let wheelDriveF = 0;
                if (isRwd && !isFront) wheelDriveF = totalDriveWheelForce * (i === 2 ? rearSplitL : rearSplitR);
                else if (dtSpec.type === "FWD" && isFront) wheelDriveF = totalDriveWheelForce * 0.5;
                else if (dtSpec.type === "AWD") {
                    const axSplit = isFront ? dtSpec.frontTorqueSplit : (1.0 - dtSpec.frontTorqueSplit);
                    wheelDriveF = totalDriveWheelForce * axSplit * (isFront ? 0.5 : (i === 2 ? rearSplitL : rearSplitR));
                }

                if (effectiveThrottle < 0.05 && absSpeed > 1.2 && wheelDriveF * Math.sign(vLongWheel || 1) < 0) {
                    const estWheelGrip = fz * tireSpec.peakGripMu * sSt.muLong;
                    const ebcLimit = estWheelGrip * (sSt.surfaceId === "asphalt_dry" ? 0.42 : 0.24);
                    if (Math.abs(wheelDriveF) > ebcLimit) {
                        wheelDriveF = Math.sign(wheelDriveF) * ebcLimit;
                    }
                }

                const baseTcs = Math.max(assists.tcs || 0, Number.isFinite(chAssist.minTcsAssist) ? chAssist.minTcsAssist : 0);
                const tcsYield = powerBrakeActive
                    ? (baseTcs <= 60 ? 0.0 : 0.35)
                    : (intentionalDrift ? 0.25 : 1.0);
                const tcsLevel = this.pitAutopilotActive ? Math.max(baseTcs, 55) : baseTcs;
                let targetTcsCut = 0.0;
                if (tcsLevel > 0 && tcsYield > 0 && effectiveThrottle > 0.05 && Math.abs(wheelDriveF) > 120) {
                    const tcsK = (tcsLevel / 100) * tcsYield;
                    const estTractionLim = fz * tireSpec.peakGripMu * sSt.muLong * 0.96;
                    const absDrive = Math.abs(wheelDriveF);

                    const overLimCut = absDrive > estTractionLim
                        ? clamp((absDrive - estTractionLim) / absDrive, 0.0, 0.72) * tcsK
                        : 0.0;

                    const spinCut = clamp((Math.abs(ws.slipRatio) - 0.14) / 0.52, 0.0, 0.42) * tcsK;
                    const angleCut = clamp((Math.abs(ws.slipAngleDeg) - 4.0) / 11.0, 0.0, 0.38) * angleSpdMask * tcsK;

                    targetTcsCut = clamp(Math.max(overLimCut, spinCut, angleCut), 0.0, 0.76);
                }

                const tcsFilterRate = targetTcsCut > ws.tcsCut ? 18.0 : 7.5;
                ws.tcsCut += (targetTcsCut - ws.tcsCut) * (1.0 - Math.exp(-fixedDt * tcsFilterRate));
                if (ws.tcsCut > 0.03 && effectiveThrottle > 0.05) {
                    const minAllowedDrive = fz * tireSpec.peakGripMu * sSt.muLong * 0.86;
                    const cutDrive = wheelDriveF * (1.0 - ws.tcsCut);
                    if (Math.abs(wheelDriveF) > minAllowedDrive) {
                        wheelDriveF = Math.sign(wheelDriveF) * Math.max(minAllowedDrive, Math.abs(cutDrive));
                    } else {
                        wheelDriveF = cutDrive;
                    }
                    if (ws.tcsCut > 0.06 && !this.pitAutopilotActive) this.tcsActive = true;
                }

                const bias = isFront ? brkSpec.frontBias : (1.0 - brkSpec.frontBias);
                const fadeMult = 1.0 - (isFront ? frontFade : rearFade);
                const lowRamp = powerBrakeActive && isFront
                    ? Math.min(1.0, Math.max(0.28, absSpeed / 0.65))
                    : Math.min(1.0, absSpeed / 1.45);
                let pedalBrakeMag = effectiveBrake * brkSpec.maxBrakeForceN * fadeMult * bias * 0.5 * lowRamp;
                const bypassAbsOnWheel = (!isFront && powerBrakeActive) || isHandbrakeWheel;

                if (powerBrakeActive) {
                    if (isFront) {
                        const steerEase = 1.0 - Math.min(0.36, Math.abs(rawSteer) * 0.36);
                        pedalBrakeMag *= steerEase;
                    } else {
                        const rearDragResist = pedalBrakeMag * 0.24;
                        if (Math.abs(wheelDriveF) > rearDragResist) {
                            wheelDriveF -= Math.sign(wheelDriveF) * rearDragResist;
                            pedalBrakeMag = 0;
                        } else {
                            pedalBrakeMag = rearDragResist;
                        }
                    }
                }

                let wheelBrakeMag = pedalBrakeMag + this._escBrakes[i];
                if (isHandbrakeWheel) wheelBrakeMag += brkSpec.handbrakeForceN * 0.5 * Math.min(1.0, absSpeed / 1.4);

                const donutLatScale = (!isFront && powerBrakeActive)
                    ? clamp(1.0 - effectiveThrottle * 0.52 - clamp(Math.abs(ws.slipRatio) * 0.32, 0, 0.30), 0.26, 0.85)
                    : 1.0;

                const isFreeRollingWheel = !isDrivenWheel && wheelBrakeMag < 20.0;

                const tp = this._tireParams;
                tp.fz = fz;
                tp.vLong = vLongWheel;
                tp.vLat = vLatWheel;
                tp.driveForce = wheelDriveF;
                tp.brakeMag = wheelBrakeMag;
                tp.absEnabled = absOn && !bypassAbsOnWheel;
                tp.handbrakeActive = isHandbrakeWheel;
                tp.tireSpec = tireSpec;
                tp.compoundId = this.tireCompoundId;
                tp.wear = ws.wear;
                tp.surfaceGrip = sSt.muLong;
                tp.surfaceGripLong = sSt.muLong;
                tp.surfaceGripLat = sSt.muLat * donutLatScale;
                tp.corneringStiffScale = sSt.corneringStiffScale;
                tp.rollingResistanceCoeff = sSt.crr;
                tp.wheelSlipRatio = isFreeRollingWheel
                    ? 0.0
                    : ((absOn && !bypassAbsOnWheel && effectiveBrake > 0.05)
                        ? clamp(ws.slipRatio, -0.11, 0.11)
                        : ws.slipRatio);
                tp.slipDropFactor = sSt.slipDrop;
                tp.latSpinCollapse = powerBrakeActive && !isFront ? Math.max(sSt.latSpinCollapse, 0.78) : sSt.latSpinCollapse;
                tp.tempC = ws.tempC;
                tp.optimalTempC = compSpec.optimalTempC || this.spec.tires.optimalTempC;

                const res = GT.TireModel.computeForces(tp);
                const absModulating = absOn && !bypassAbsOnWheel && effectiveBrake > 0.05 && absSpeed > 1.8 && res.absActive;
                if (absModulating) this.absActive = true;
                ws.absValve = absModulating
                    ? clamp(Math.abs(res.fLongContact) / Math.max(100, wheelBrakeMag), 0.55, 1.0)
                    : 1.0;
                ws.locked = (!absOn || isHandbrakeWheel) ? res.locked : false;
                ws.spinning = res.spinning || (!isFront && powerBrakeActive && effectiveThrottle > 0.40);

                const relaxLen = isFront ? 0.32 : 0.40;
                const invTau = clamp(Math.max(absSpeed, 4.5) / relaxLen, 11.0, 68.0);
                const kRelax = 1.0 - Math.exp(-fixedDt * invTau);
                this._wheelLatFilt[i] += (res.fLat - this._wheelLatFilt[i]) * kRelax;
                const fLatEff = this._wheelLatFilt[i];

                const wheelViscF    = -vLongWheel * (mass * 0.25) * sSt.viscDrag * airUnload;
                const wheelViscLatF = -vLatWheel  * (mass * 0.25) * (sSt.viscLat || 0) * airUnload;
                const kerbImpactDrag = (sSt.impactDragN || 0) * airUnload;
                const totalWheelLongF = res.fLong + wheelViscF + kerbImpactDrag;
                const totalWheelLatF  = fLatEff + wheelViscLatF;

                const freeOmega = vLongWheel / wSpec.radiusM;
                const isCoasting = effectiveThrottle < 0.05 && effectiveBrake < 0.04 && !isHandbrakeWheel;
                const wheelInertiaEff = isDrivenWheel ? (1.45 + reflectedFlywheelI) : 1.25;

                if (ws.locked) {
                    ws.omega *= Math.exp(-fixedDt * 18.0);
                } else if (isFreeRollingWheel) {
                    ws.omega += (freeOmega - ws.omega) * Math.min(1, fixedDt * 45.0);
                } else if (absOn && !bypassAbsOnWheel && effectiveBrake > 0.05 && absSpeed > 1.8) {
                    const brakeLoadRatio = clamp(Math.abs(res.fLongContact) / Math.max(120, res.maxLongForce || 1200), 0.0, 1.0);
                    const absPulse = 0.5 + 0.5 * Math.sin(this._absPhase + i * 1.45);
                    const targetBrakeSlip = res.absActive
                        ? (0.085 + 0.028 * absPulse)
                        : (brakeLoadRatio * 0.075);
                    const targetOmega = freeOmega * (1.0 - targetBrakeSlip);
                    ws.omega += (targetOmega - ws.omega) * Math.min(1, fixedDt * 28.0);
                } else if (isCoasting) {
                    const coastSlip = clamp((Math.abs(wheelDriveF) / Math.max(300, res.maxLongForce || 1200)) * 0.05, 0.0, 0.055);
                    const targetOmega = freeOmega * (1.0 - coastSlip);
                    ws.omega += (targetOmega - ws.omega) * Math.min(1, fixedDt * 24.0);
                } else {
                    const brakeSigned = (Math.abs(vLongWheel) > 0.05) ? (-Math.sign(vLongWheel) * wheelBrakeMag) : 0;
                    const excessWheelForce = (wheelDriveF + brakeSigned) - res.fLongContact;
                    if (isDrivenWheel && (Math.abs(excessWheelForce) > 35.0 || powerBrakeActive)) {
                        ws.omega += ((excessWheelForce * wSpec.radiusM) / wheelInertiaEff) * fixedDt;
                        const relaxRate = powerBrakeActive ? 1.15 : (effectiveThrottle < 0.12 ? 9.0 : (5.2 - effectiveThrottle * 2.2));
                        ws.omega += (freeOmega - ws.omega) * Math.min(1, fixedDt * relaxRate);
                    } else {
                        ws.omega += (freeOmega - ws.omega) * Math.min(1, fixedDt * 32.0);
                    }
                }

                if (isDrivenWheel) {
                    ws.omega = clamp(ws.omega, -maxWheelOmegaForGear, maxWheelOmegaForGear);
                }

                ws.spinRad += ws.omega * fixedDt;
                ws.wheelSpeedKmh = Math.abs(ws.omega * wSpec.radiusM) * 3.6;

                const vWheelTotal = Math.max(2.6, Math.hypot(vLongWheel, vLatWheel));
                ws.slipRatio = isFreeRollingWheel
                    ? 0.0
                    : clamp((ws.omega * wSpec.radiusM - vLongWheel) / vWheelTotal, -1.5, 2.0);
                ws.slipAngleDeg = res.slipAngleRad * (180 / Math.PI);
                ws.saturation = res.saturation;
                ws.fLongN = res.fLongContact;
                ws.fLatN = fLatEff;
                ws.fRollN = res.fRoll;
                ws.gripPct = Math.round(clamp(res.gripPct * (0.35 + 0.65 * airUnload), 0, 110));
                ws.tractionLoss = absModulating
                    ? clamp(Math.abs(ws.slipRatio) * 1.25, 0.09, 0.16)
                    : (isFreeRollingWheel
                        ? clamp((res.saturation - 0.85) * 1.4, 0.0, 0.45)
                        : res.tractionLoss);

                if (isFront) frontSlipSum += Math.abs(ws.slipAngleDeg);
                else rearSlipSum += Math.abs(ws.slipAngleDeg);

                const warmRate = compSpec.warmUpRate || 1.0;
                const spinHeat = ws.spinning ? (Math.min(2.0, Math.abs(ws.slipRatio)) * 4.2) : 0;
                const heatGen = (res.totalSlip * absSpeed * 0.065 + spinHeat + (ws.locked ? 4.5 : 0)) * warmRate;
                const heatCool = (ws.tempC - this.spec.tires.ambientTempC) * (0.032 + absSpeed * 0.0022);
                ws.tempC = clamp(ws.tempC + (heatGen - heatCool) * fixedDt, 32, 128);

                if (wearMult > 0 && absSpeed > 1.5 && ws.grounded && !this.pitAutopilotActive) {
                    const slipEnergy = Math.abs(ws.slipAngleDeg) * 0.015 + Math.abs(ws.slipRatio) * 0.34 + (ws.locked ? 0.55 : 0.0);
                    const loadN = clamp(fz / 3200.0, 0.25, 2.2);
                    const speedN = clamp(absSpeed / 55.0, 0.05, 1.5);
                    const optT = compSpec.optimalTempC || 85;
                    const overHeatMult = ws.tempC > (optT + 12) ? (1.0 + (ws.tempC - (optT + 12)) * 0.025) : 1.0;
                    const surfWearMult = sSt.surfaceId === "kerb" ? 1.32 : (sSt.surfaceId === "asphalt_dry" ? 1.0 : 0.72);
                    const dWear = 0.0085 * (0.014 + slipEnergy) * loadN * speedN * (compSpec.wearRate || 1.0) * overHeatMult * surfWearMult * wearMult * fixedDt;
                    ws.wear = clamp(ws.wear + dWear, 0.0, 1.0);
                }
                ws.lifePct = Math.round(clamp((1.0 - ws.wear) * 100, 0, 100));

                const bevelWorldN = (sSt.kerbBevelLatN || 0) * airUnload;
                let bevelLongC = 0;
                let bevelLatC = 0;
                if (trackInfo && Math.abs(bevelWorldN) > 1.0) {
                    bevelLongC = bevelWorldN * (trackInfo.rightX * sinH0 + trackInfo.rightZ * cosH0);
                    bevelLatC  = bevelWorldN * (trackInfo.rightX * cosH0 - trackInfo.rightZ * sinH0);
                }

                const fLongC = totalWheelLongF * cosS - totalWheelLatF * sinS + bevelLongC;
                const fLatC  = totalWheelLongF * sinS + totalWheelLatF * cosS + bevelLatC;
                sumFx += fLongC;
                sumFy += fLatC;
                sumMz += wSpec.pos.z * fLatC - wSpec.pos.x * fLongC;
            }

            if (absOn && straightBraking && !powerBrakeActive && effectiveBrake > 0.05 && absSpeed > 1.8 && !input.handbrake) {
                const avgRearOmega = 0.5 * (this.wheelState[2].omega + this.wheelState[3].omega);
                this.wheelState[2].omega = this.wheelState[2].omega * 0.35 + avgRearOmega * 0.65;
                this.wheelState[3].omega = this.wheelState[3].omega * 0.35 + avgRearOmega * 0.65;
                this.wheelState[2].wheelSpeedKmh = Math.abs(this.wheelState[2].omega * this.wheelState[2].spec.radiusM) * 3.6;
                this.wheelState[3].wheelSpeedKmh = Math.abs(this.wheelState[3].omega * this.wheelState[3].spec.radiusM) * 3.6;
            }

            const rearSpinAvg = 0.5 * (Math.abs(this.wheelState[2].slipRatio) + Math.abs(this.wheelState[3].slipRatio));
            if (powerBrakeActive && Math.abs(this.steerAngleRad) > 0.08 && (rearSpinAvg > 0.14 || effectiveThrottle > 0.45)) {
                const steerNormS = clamp(this.steerAngleRad / 0.42, -1.0, 1.0);
                const spinAuthority = clamp(effectiveThrottle * 0.72 + Math.min(1.0, rearSpinAvg * 0.55) * 0.48, 0.0, 1.15);
                const holdStrength = clamp(effectiveBrake * 1.45, 0.25, 1.0);
                const speedEnvelope = clamp(1.0 - absSpeed / 30.0, 0.20, 1.0);
                const targetDonutYaw = steerNormS * spinAuthority * holdStrength * 2.85;
                const yawErr = targetDonutYaw - this.yawRate;
                sumMz += clamp(yawErr * yawInertia * 3.4, -8200, 8200) * speedEnvelope;
                sumFy += -steerNormS * spinAuthority * holdStrength * mass * 2.4 * speedEnvelope;
            }

            this.understeerRatio = Math.max(0, (frontSlipSum - rearSlipSum) * 0.5);
            this.oversteerRatio  = Math.max(0, (rearSlipSum - frontSlipSum) * 0.5);

            this.vLong += (sumFx / mass + this.yawRate * this.vLat) * fixedDt;
            this.vLat  += (sumFy / mass - this.yawRate * this.vLong) * fixedDt;
            this.yawRate += (sumMz / yawInertia) * fixedDt;

            const extraYawDamp = Number.isFinite(chAssist.extraYawDamp) ? chAssist.extraYawDamp : 0;
            const yawDamp = powerBrakeActive
                ? 0.22
                : ((this.offroadWheelCount >= 2
                    ? 0.58
                    : ((this.yawRate * this.steerAngleRad < -0.002) ? 0.92 : 0.34)) + extraYawDamp);
            this.yawRate *= Math.exp(-yawDamp * fixedDt);

            if (!powerBrakeActive && effectiveBrake > 0.08 && Math.abs(this.vLong) < 0.25 && effectiveThrottle < 0.02) {
                this.vLong = 0; this.vLat *= 0.65; this.yawRate *= 0.65;
            } else if (effectiveThrottle < 0.02 && effectiveBrake < 0.02 && Math.abs(this.vLong) < 0.35 && Math.abs(this.vLat) < 0.20) {
                this.vLong = 0; this.vLat = 0; this.yawRate *= 0.70;
            }

            const maxV = ((this.spec.aero.maxSpeedKmhTarget || 326) + 8) / 3.6;
            const maxRevV = -22.0;
            this.vLong = clamp(this.vLong, maxRevV, maxV);
            this.yawRate = clamp(this.yawRate, -4.6, 4.6);

            this.heading += this.yawRate * fixedDt;
            const nSin = Math.sin(this.heading);
            const nCos = Math.cos(this.heading);
            const vxW = this.vLong * nSin + this.vLat * nCos;
            const vzW = this.vLong * nCos - this.vLat * nSin;
            this.x += vxW * fixedDt;
            this.z += vzW * fixedDt;

            // 9. Colisión sólida exacta de 4 esquinas contra barreras exteriores y muro bilateral de boxes
            this._resolveFourCornerBarrierCollision(fixedDt, vxW, vzW);

            // 10. Fuerzas G filtradas, dinámica de carrocería, vueltas y frenos
            const kAcc = 1.0 - Math.exp(-fixedDt / 0.045);
            this._axFilt += ((sumFx / mass) - this._axFilt) * kAcc;
            this._ayFilt += ((sumFy / mass) - this._ayFilt) * kAcc;
            this.longG = clamp(this._axFilt / g, -2.2, 2.2);
            this.latG  = clamp(this._ayFilt / g, -2.2, 2.2);

            this._rumblePhase += absSpeed * fixedDt * 5.2;

            const surfPitchOffset = clamp(kerbPitchImp * 0.0085 + kerbPlanePitch, -0.058, 0.058);
            const surfRollOffset  = clamp(kerbRollImp  * 0.0120 + kerbPlaneRoll,  -0.088, 0.088);
            const surfHeaveOffset = clamp(kerbHeaveImp * 0.0105, -0.032, 0.038);

            const chPitch = this.spec.chassis || {};
            const accelPitchGain = Number.isFinite(chPitch.accelPitchGain) ? chPitch.accelPitchGain : 0.024;
            const brakePitchGain = Number.isFinite(chPitch.brakePitchGain) ? chPitch.brakePitchGain : 0.024;
            const longPitchGain = this.longG > 0 ? accelPitchGain : brakePitchGain;
            const targetPitch = clamp(-this.longG * longPitchGain + surfPitchOffset, -0.085, 0.090);
            const targetRoll  = clamp(this.latG  * 0.028 + surfRollOffset,  -0.115, 0.115);
            const targetHeave = clamp(-(dfFront + dfRear) / 220000 + surfHeaveOffset, -0.055, 0.065);

            this.bodyPitchVel += ((targetPitch - this.bodyPitch) * 140.0 - this.bodyPitchVel * 17.5) * fixedDt;
            this.bodyPitch    += this.bodyPitchVel * fixedDt;
            this.bodyRollVel  += ((targetRoll - this.bodyRoll) * 136.0 - this.bodyRollVel * 16.5) * fixedDt;
            this.bodyRoll     += this.bodyRollVel * fixedDt;
            this.bodyHeaveVel += ((targetHeave - this.bodyHeave) * 165.0 - this.bodyHeaveVel * 18.8) * fixedDt;
            this.bodyHeave    += this.bodyHeaveVel * fixedDt;

            this.pitJackHeight += (0.0 - this.pitJackHeight) * Math.min(1, fixedDt * 14.0);
            const targetSupportY = baseRoadY + kerbAvgH;
            this._supportY += (targetSupportY - this._supportY) * Math.min(1, fixedDt * 34.0);
            this.y = this._supportY + 0.67 + this.bodyHeave + this._hopHeight + this.pitJackHeight;

            if (!this._lapStarted && (absSpeed > 1.0 || playerThrottle > 0.10)) {
                this._lapStarted = true;
            }
            if (this._lapStarted) {
                this.lapTime += fixedDt;
            }
            if (trackInfo) {
                if (trackInfo.t > 0.45 && trackInfo.t < 0.60) this._passedHalfway = true;
                if (this._passedHalfway && trackInfo.t < 0.05) {
                    const completedLapTime = this.lapTime;
                    if (this.bestLap === null || completedLapTime < this.bestLap) this.bestLap = completedLapTime;
                    this.lap++;
                    this.lapTime = 0;
                    this._passedHalfway = false;
                    this.ctx.bus.emit("race:lapCompleted", { lap: this.lap, lapTime: completedLapTime, bestLap: this.bestLap });
                }
            }

            const heatSpd = Math.max(this.speedKmh, powerBrakeActive ? 65 : 0);
            const heatF = (this.isBraking ? effectiveBrake * (heatSpd / 180) * (heatSpd / 180) * 240 : 0);
            const coolRate = brkSpec.coolingRate * (0.35 + this.speedKmh / 240);
            this.brakeTempFrontC = clamp(this.brakeTempFrontC + (heatF - (this.brakeTempFrontC - 70) * coolRate) * fixedDt, 70, brkSpec.maxTempC);
            this.brakeTempRearC  = clamp(this.brakeTempRearC + (heatF * 0.60 - (this.brakeTempRearC - 65) * coolRate) * fixedDt, 65, brkSpec.maxTempC * 0.85);

            this._syncTransform();
        }

        _syncTransform() {
            BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Y, this.heading, this._qYaw);
            BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.X, this.roadPitch + this.bodyPitch, this._qPitch);
            BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Z, this.roadRoll  + this.bodyRoll,  this._qRoll);
            this._qYaw.multiplyToRef(this._qPitch, this._qTmp);

            if (this.chassisNode) {
                this.chassisNode.position.set(this.x, this.y, this.z);
                if (!this.chassisNode.rotationQuaternion) {
                    this.chassisNode.rotationQuaternion = BABYLON.Quaternion.Identity();
                }
                this._qTmp.multiplyToRef(this._qRoll, this.chassisNode.rotationQuaternion);
            }
            if (this.chassisEntry && this.chassisEntry.body && this.chassisNode && this.chassisNode.rotationQuaternion) {
                const q = this.chassisNode.rotationQuaternion;
                this._kPos.x = this.x; this._kPos.y = this.y; this._kPos.z = this.z;
                this._kRot.x = q.x;    this._kRot.y = q.y;    this._kRot.z = q.z; this._kRot.w = q.w;
                this.chassisEntry.body.setNextKinematicTranslation(this._kPos);
                this.chassisEntry.body.setNextKinematicRotation(this._kRot);
            }
        }

        update() {
            if (this.ctx && this.ctx.graphics && this.chassisNode) {
                this.ctx.graphics.updateSunFocus(this.chassisNode.position);
            }
        }

        getTelemetry() {
            const comp = (GT.TireModel && typeof GT.TireModel.getCompound === "function")
                ? GT.TireModel.getCompound(this.tireCompoundId)
                : { id: "medium", code: "M", label: "Medias", color: "#facc15" };
            const lapKm = ((this.trackManager && this.trackManager.totalLength) || 5793) / 1000.0;
            const wm = this._getWearMultiplier();
            const lPerLap = Math.max(0.35, (Number.isFinite(this._fuelPerKmSmooth) && this._fuelPerKmSmooth > 0 ? this._fuelPerKmSmooth : 0.56) * lapKm);
            const rawLapsEst = (wm <= 0) ? 99 : (this.fuelL > 0.05 ? (this.fuelL / lPerLap) : 0.0);
            const lapsEst = Number.isFinite(rawLapsEst) ? Math.max(0, rawLapsEst) : 0.0;
            const pitProg = this.pitServiceTotal > 0.05 ? clamp(this.pitServiceElapsed / this.pitServiceTotal, 0, 1) : 0;

            const o = this._telemetryOut;
            o.speedKmh = this.speedKmh;
            o.speedMs = this.speedMs;
            o.gear = this.gear;
            o.reverseEnabled = this.gear === -1;
            o.rpm = this.rpm;
            o.rpmNorm = this.rpmNorm;
            o.boostBar = this.boostBar;
            o.longG = this.longG;
            o.latG = this.latG;
            o.steerAngleDeg = this.steerAngleRad * (180 / Math.PI);
            o.brakeTempFrontC = this.brakeTempFrontC;
            o.brakeTempRearC = this.brakeTempRearC;
            o.brakeFadePct = this.brakeFadePct;
            o.absActive = this.absActive;
            o.tcsActive = this.tcsActive;
            o.asmActive = this.asmActive;
            o.aiGuideActive = this.aiGuideActive;
            o.isPowerBrake = this.isPowerBrake;
            o.airborne = this.airborne;
            o.hopHeightCm = Math.round(this._hopHeight * 100);
            o.understeer = this.understeerRatio;
            o.oversteer = this.oversteerRatio;
            o.onRoad = this.onRoad;
            o.onKerb = this.onKerb;
            o.surface = this.surface;
            o.trackZone = this.trackZone;
            o.offroadWheelCount = this.offroadWheelCount;
            o.kerbIntensity = this.kerbIntensity;
            o.kerbLeft = this.kerbLeft;
            o.kerbRight = this.kerbRight;
            o.kerbPan = this.kerbPan;
            o.kerbFreqHz = this.kerbFreqHz;
            o.kerbSausage = this.kerbSausage;
            o.kerbSteerKick = this.kerbSteerKick;
            o.wallScrape = this.wallScrapeIntensity;
            o.trackDistM = this.trackDistM;
            o.lap = this.lap;
            o.lapTime = this.lapTime;
            o.bestLap = this.bestLap;
            o.x = this.x;
            o.z = this.z;
            o.wheels = this.wheelState;

            o.totalMassKg = Math.round(this.currentMassKg);
            o.fuelL = this.fuelL;
            o.fuelCapacityL = this.fuelCapacityL;
            o.fuelPct = Math.round(clamp((this.fuelL / Math.max(1, this.fuelCapacityL)) * 100, 0, 100));
            o.fuelLapsEst = lapsEst;
            o.fuelLPerLap = lPerLap;
            o.fuelEmpty = this.fuelEmpty;
            o.tireCompoundId = comp.id;
            o.tireCompoundCode = comp.code;
            o.tireCompoundLabel = comp.label;
            o.tireCompoundColor = comp.color;
            o.inPitLane = this.inPitLane;
            o.inPitSpeedZone = this.inPitSpeedZone;
            o.inPitBox = this.inPitBox;
            o.distToPitBoxM = this.distToPitBoxM;
            o.pitLimiterActive = this.pitLimiterActive;
            o.pitLimiterCutting = this.pitLimiterCutting;
            o.pitAutopilotActive = this.pitAutopilotActive;
            o.pitStopState = this.pitStopState;
            o.pitServicePhase = this.pitServicePhase;
            o.pitServiceProgress = pitProg;
            o.pitServiceRemainSec = Math.max(0, this.pitServiceTotal - this.pitServiceElapsed);
            return o;
        }
    }

    GT.VehiclePhysics = VehiclePhysics;
})(window.GT = window.GT || {});
