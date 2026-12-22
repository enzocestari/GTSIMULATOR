// src/tracks/TrackManager.js — Sistema Independiente de Circuitos PRO (v4.3 — Trazada IA con Frenadas Visibles + Carteles Derribables)
// - v4.3:
//   * Umbral de frenado IA calibrado a 4.2 m/s² + detección de caída de curva cercana: flechas amarillas/rojas y cartel de frenado visibles al llegar a chicanas
//   * Carteles de distancia (200/150/100/50) derribables por impacto del vehículo (Zero-GC, sin costo de física Rapier)
//   * Conserva intactos: delegación a PitLaneBuilder y PitPropsManager, zona limitada ~255 m, pianos 1:1, streaming 24 sectores y consulta 120 Hz Zero-GC
(function (GT) {
  "use strict";

  function createRng(seed) {
    let s = seed;
    return () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
  }

  function clamp(v, min, max) {
    return v < min ? min : (v > max ? max : v);
  }

  function signedLoopDelta(fromDist, toDist, totalLen) {
    let d = toDist - fromDist;
    if (d > totalLen * 0.5) d -= totalLen;
    if (d < -totalLen * 0.5) d += totalLen;
    return d;
  }

  class TrackManager {
    constructor() {
      this.name = "TrackManager";
      this.ctx = null;
      this.currentSpec = null;
      this.activeVehicleSpec = null;

      this.trackRoot = null;
      this.treeSpriteMgr = null;
      this._oldTreeMeshes = [];
      this._grassDetailTex = null;
      this._pitMeshesFromGLB = [];
      this._pitIndices = [];
      this._breakBoards = [];
      this.usingGLB = false;

      this.samples = [];
      this.totalLength = 5793;
      this.roadWidth = 12.5;
      this.kerbWidth = 1.45;
      this.barrierMargin = 8.5;
      this.bounds = { minX: -200, maxX: 200, minZ: -200, maxZ: 200 };
      this.aiOptimalLapSec = 0;

      // Configuración activa de Calle de Boxes y Cajón de Parada
      this.pitConfig = {
        enabled: false,
        side: 1,
        speedLimitKmh: 80,
        entryDistM: 5460,
        speedLineInDistM: 5535,
        wallStartDistM: 5550,
        boxDistM: 5655,
        boxLatM: 12.2,
        boxGarageOffsetM: 3.15,
        speedLineOutDistM: 5790,
        exitDistM: 290,
        boxPos: { x: 0, y: 0, z: 0 },
        boxHeading: 0,
        pitBoxAnchor: null
      };

      // Gestor modular de props 3D de boxes (Meshy.ai + instanciado GPU + animación Zero-GC)
      this.pitProps = (typeof GT.PitPropsManager === "function")
        ? new GT.PitPropsManager(this)
        : null;

      this._dotCount = 34;
      this._dotMesh = null;
      this._dotPositions = null;
      this._dotColors = null;
      this._lastIdx = 0;

      // Streaming progresivo por sectores
      this._sectorCount = 24;
      this._sectors = [];
      this._glbStreamItems = [];
      this._lastStreamX = 1e9;
      this._lastStreamZ = 1e9;
      this._lastStreamDist = -1;

      this._closestOut = {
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
        inPitLane: false, inPitSpeedZone: false, inPitBox: false,
        distToPitBoxM: 999
      };

      this._surfaceOut = {
        index: 0, dist: 0,
        groundY: 0, baseRoadY: 0, kerbHeightM: 0,
        signedLateral: 0, halfW: 6.5,
        onRoad: true, onKerb: false, inPitLane: false,
        surfaceId: "asphalt_dry",
        secondarySurfaceId: "asphalt_dry",
        edgeBlend: 0,
        asphaltGripMult: 1.0,
        trackZone: "clean"
      };

      this._brakeAlert = {
        active: false, level: "none",
        overspeedKmh: 0, targetKmh: 0, cornerKmh: 0,
        distToBrakeM: 999, recGear: 1,
        apexDir: 0, apexDistM: 999
      };
    }

    init(ctx) {
      this.ctx = ctx;
      if (!this.pitProps && typeof GT.PitPropsManager === "function") {
        this.pitProps = new GT.PitPropsManager(this);
      }
      if (this.pitProps && ctx && ctx.bus) {
        this.pitProps.bindEvents(ctx.bus);
        ctx.bus.on("vehicle:reset", () => this.resetBreakBoards());
      }
    }

    resetBreakBoards() {
      for (let i = 0; i < this._breakBoards.length; i++) {
        const b = this._breakBoards[i];
        const m = b.mesh;
        if (!m || m.isDisposed()) continue;
        b.hit = false;
        b.vx = 0; b.vy = 0; b.vz = 0;
        b.vrx = 0; b.vry = 0; b.vrz = 0;
        m.position.set(b.baseX, b.baseY, b.baseZ);
        m.rotation.set(0, b.baseRotY, 0);
        m.computeWorldMatrix(true);
        m.freezeWorldMatrix();
      }
    }

    _updateBreakBoards(dt) {
      if (!this._breakBoards.length) return;
      const d = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);
      const veh = this.ctx && this.ctx.vehiclePhysics;
      const vx = veh ? veh.x : 0;
      const vz = veh ? veh.z : 0;
      const spd = veh ? Math.abs(veh.speedMs || 0) : 0;
      const h = veh ? veh.heading : 0;
      const fx = Math.sin(h);
      const fz = Math.cos(h);

      for (let i = 0; i < this._breakBoards.length; i++) {
        const b = this._breakBoards[i];
        const m = b.mesh;
        if (!m || m.isDisposed()) continue;

        if (!b.hit && veh && spd > 2.5) {
          const dx = b.baseX - vx;
          const dz = b.baseZ - vz;
          if (dx * dx + dz * dz < 4.2) {
            b.hit = true;
            m.unfreezeWorldMatrix();
            const kick = Math.max(8.5, spd * 0.72);
            b.vx = fx * kick + (b.side || 1) * 3.8;
            b.vy = 3.2 + Math.min(4.5, spd * 0.08);
            b.vz = fz * kick;
            b.vrx = 6.5;
            b.vry = (b.side || 1) * 5.0;
            b.vrz = -7.5;
            if (this.ctx && this.ctx.bus) {
              this.ctx.bus.emit("vehicle:wallImpact", { intensity: 0.16, isTecPro: true, side: b.side || 1 });
            }
          }
        }

        if (b.hit) {
          b.vy -= 9.81 * d;
          m.position.x += b.vx * d;
          m.position.y += b.vy * d;
          m.position.z += b.vz * d;
          m.rotation.x += b.vrx * d;
          m.rotation.y += b.vry * d;
          m.rotation.z += b.vrz * d;

          if (m.position.y < b.baseY - 0.55) {
            m.position.y = b.baseY - 0.55;
            b.vy = Math.abs(b.vy) * 0.25;
            b.vx *= 0.72;
            b.vz *= 0.72;
            b.vrx *= 0.65;
            b.vrz *= 0.65;
          }
        }
      }
    }

    update(dt) {
      if (this.pitProps) {
        this.pitProps.update(dt);
      }
      this._updateBreakBoards(dt);
    }

    async loadTrack(spec, onStatus = () => {}, vehicleSpec = null) {
      this.disposeTrack();
      this.currentSpec = spec;
      this.activeVehicleSpec = vehicleSpec || this.activeVehicleSpec;
      this.roadWidth = spec.defaultRoadWidthM || 12.5;
      this.kerbWidth = spec.kerbWidthM || 1.45;
      this.barrierMargin = spec.barrierMarginM || 8.5;
      this._lastIdx = 0;

      const scene = this.ctx.scene;
      this.trackRoot = new BABYLON.TransformNode("trackRoot_" + spec.id, scene);

      if (spec.environment) {
        if (spec.environment.fogColor) {
          const [r, g, b] = spec.environment.fogColor;
          scene.fogColor.set(r, g, b);
        }
        if (spec.environment.fogDensity !== undefined) {
          scene.fogDensity = spec.environment.fogDensity;
        }
      }

      let loaded = false;
      const asset = spec.modelAsset;
      if (asset && asset.file && BABYLON.SceneLoader) {
        onStatus(`Cargando circuito ${spec.shortName}...`);
        loaded = await this._tryLoadGLB(scene, asset.folder, asset.file, asset);
        if (!loaded && asset.fallbackFolder) {
          loaded = await this._tryLoadGLB(scene, asset.fallbackFolder, asset.file, asset);
        }
      }

      if (!loaded) {
        onStatus(`Generando circuito procedural ${spec.shortName}...`);
        this._buildFallbackTrack(scene, spec);
      }

      this._finalizePitLane();
      this._computeBarrierProfile();
      onStatus("IA optimizando trazada y boxes...");
      this.computeAdaptiveRacingLine(this.activeVehicleSpec);

      this._initSectors();

      if (GT.TrackSurfaceAI && typeof GT.TrackSurfaceAI.build === "function") {
        GT.TrackSurfaceAI.build(scene, this.trackRoot, this.samples, this.totalLength);
      }

      onStatus("Construyendo sectores y complejo de boxes...");
      if (!this.usingGLB) {
        this._buildProceduralVergeBySector(scene, spec);
      }
      this._buildTerrainEmbankmentBySector(scene, spec);
      this._buildGuardrailsAndTecProBySector(scene);

      if (GT.PitLaneBuilder && typeof GT.PitLaneBuilder.build === "function") {
        GT.PitLaneBuilder.build(this, scene);
      }

      this._buildRacingLineDots(scene);
      this._buildSurroundings(scene, spec);
      this._buildPropsBySector(scene, spec);
      this._buildMonzaParkTreesBySector(scene);

      // Carga serializada y segura de props 3D de boxes (evita carrera con el GLB del vehículo al 78%)
      if (this.pitProps && typeof this.pitProps.loadAll === "function") {
        try {
          await Promise.race([
            this.pitProps.loadAll(scene),
            new Promise((resolve) => setTimeout(resolve, 6000))
          ]);
        } catch (pitErr) {
          console.warn("[TrackManager] pitProps.loadAll omitido:", pitErr && pitErr.message ? pitErr.message : pitErr);
        }
      }

      const spw = this.getSpawnTransform();
      const spwInfo = this.getClosestInfo(spw.pos.x, spw.pos.z);
      const initDist = (this.ctx && this.ctx.graphics && typeof this.ctx.graphics.getViewDistanceM === "function")
        ? this.ctx.graphics.getViewDistanceM()
        : 360;
      this.updateSectorStreaming(spw.pos, initDist, true);

      const assists = (this.ctx && this.ctx.state && typeof this.ctx.state.get === "function")
        ? (this.ctx.state.get("assists") || {})
        : {};
      this.updateRacingLine(spwInfo ? spwInfo.dist : 0, 0, assists.racingLine !== false);

      this.ctx.bus.emit("track:loaded", {
        id: spec.id,
        name: spec.name,
        usingGLB: this.usingGLB,
        lengthM: this.totalLength,
        aiOptimalLapSec: this.aiOptimalLapSec,
        sectors: this._sectors.length,
        pitEnabled: this.pitConfig.enabled
      });
      return this.usingGLB;
    }

    disposeTrack() {
      if (this.pitProps && typeof this.pitProps.dispose === "function") {
        this.pitProps.dispose();
      }
      if (this.treeSpriteMgr) {
        try { this.treeSpriteMgr.dispose(); } catch (e) {}
        this.treeSpriteMgr = null;
      }
      if (this._grassDetailTex) {
        try { this._grassDetailTex.dispose(); } catch (e) {}
        this._grassDetailTex = null;
      }
      if (this.trackRoot) {
        try { this.trackRoot.dispose(false, true); } catch (e) {}
        this.trackRoot = null;
      }
      this._oldTreeMeshes = [];
      this._pitMeshesFromGLB = [];
      this._pitIndices = [];
      this._breakBoards = [];
      this._sectors = [];
      this._glbStreamItems = [];
      this._dotMesh = null;
      this._dotPositions = null;
      this._dotColors = null;
      this.samples = [];
      this.usingGLB = false;
      this.aiOptimalLapSec = 0;
      this.pitConfig.enabled = false;
      this.pitConfig.pitBoxAnchor = null;
      this._lastStreamX = 1e9;
      this._lastStreamZ = 1e9;
      this._lastStreamDist = -1;
    }

    // =========================================================================
    // EXTRACCIÓN 1:1 DE CALLE DE BOXES + ZONA LIMITADA REAL (~255 m)
    // =========================================================================
    _extractPitLaneFromGLB(pitMeshes) {
      const sm = this.samples;
      const n = sm.length;
      if (!n || !pitMeshes || !pitMeshes.length) return false;

      const found = new Uint8Array(n);
      const minLat = new Float32Array(n);
      const maxLat = new Float32Array(n);
      minLat.fill(999);

      const tmpV = new BABYLON.Vector3();
      const wV = new BABYLON.Vector3();
      let hintIdx = 0;
      let sideVotes = 0;
      let hits = 0;

      for (let mIdx = 0; mIdx < pitMeshes.length; mIdx++) {
        const mesh = pitMeshes[mIdx];
        if (!mesh || !mesh.getVerticesData) continue;
        const pos = mesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
        if (!pos || pos.length < 9) continue;

        mesh.computeWorldMatrix(true);
        const wm = mesh.getWorldMatrix();

        for (let p = 0; p < pos.length; p += 3) {
          tmpV.set(pos[p], pos[p + 1], pos[p + 2]);
          BABYLON.Vector3.TransformCoordinatesToRef(tmpV, wm, wV);

          const bi = this._findNearestIndex(wV.x, wV.z, hintIdx);
          hintIdx = bi;
          const s = sm[bi];
          const sL = (wV.x - s.pos.x) * s.right.x + (wV.z - s.pos.z) * s.right.z;
          const aL = Math.abs(sL);

          if (aL < s.halfW - 2.0 || aL > s.halfW + 36.0) continue;

          sideVotes += sL >= 0 ? 1 : -1;
          if (!found[bi]) hits++;
          found[bi] = 1;
          if (aL < minLat[bi]) minLat[bi] = aL;
          if (aL > maxLat[bi]) maxLat[bi] = aL;
        }
      }

      if (hits < 8) return false;

      const pitSide = sideVotes >= 0 ? 1 : -1;

      for (let i = 0; i < n; i++) {
        if (!found[i]) continue;
        for (let step = 1; step <= 14; step++) {
          const j = (i + step) % n;
          if (found[j]) {
            if (step > 1) {
              for (let k = 1; k < step; k++) {
                const idx = (i + k) % n;
                const fr = k / step;
                found[idx] = 1;
                minLat[idx] = minLat[i] + (minLat[j] - minLat[i]) * fr;
                maxLat[idx] = maxLat[i] + (maxLat[j] - maxLat[i]) * fr;
              }
            }
            break;
          }
        }
      }

      const sMin = new Float32Array(minLat);
      const sMax = new Float32Array(maxLat);
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < n; i++) {
          if (!found[i]) continue;
          const ip = (i - 1 + n) % n;
          const inx = (i + 1) % n;
          if (found[ip] && found[inx]) {
            sMin[i] = minLat[ip] * 0.25 + minLat[i] * 0.5 + minLat[inx] * 0.25;
            sMax[i] = maxLat[ip] * 0.25 + maxLat[i] * 0.5 + maxLat[inx] * 0.25;
          }
        }
        minLat.set(sMin);
        maxLat.set(sMax);
      }

      for (let i = 0; i < n; i++) {
        const s = sm[i];
        if (found[i]) {
          s.hasPit = true;
          s.pitSide = pitSide;
          s.pitInner = Math.max(s.halfW - 0.2, minLat[i]);
          s.pitOuter = Math.max(s.pitInner + 8.6, maxLat[i] + 0.5);
        } else {
          s.hasPit = false;
          s.pitSide = pitSide;
        }
      }
      this.pitConfig.side = pitSide;
      return true;
    }

    _applyFallbackPitLane() {
      const sm = this.samples;
      const n = sm.length;
      if (!n) return;
      const tl = this.totalLength || 5793;
      const pr = (this.currentSpec && this.currentSpec.pitLaneRange) || null;
      const pitSide = (pr && (pr.side === -1 || pr.side === 1)) ? pr.side : 1;
      this.pitConfig.side = pitSide;

      const entryBefore = (pr && Number.isFinite(pr.entryBeforeFinishM)) ? pr.entryBeforeFinishM : Math.min(360, tl * 0.068);
      const exitAfter   = (pr && Number.isFinite(pr.exitAfterFinishM))   ? pr.exitAfterFinishM   : Math.min(300, tl * 0.056);
      const entryD = Math.max(tl * 0.5, tl - entryBefore);
      const exitD  = Math.min(tl * 0.4, exitAfter);
      const totalPitLen = (tl - entryD) + exitD;
      const rampIn  = Math.min(88.0, totalPitLen * 0.22);
      const rampOut = Math.min(92.0, totalPitLen * 0.22);

      for (let i = 0; i < n; i++) {
        const s = sm[i];
        const d = s.dist;
        const inZone = (d >= entryD) || (d <= exitD);
        if (!inZone) {
          s.hasPit = false;
          s.pitSide = pitSide;
          continue;
        }
        const fromStart = d >= entryD ? (d - entryD) : ((tl - entryD) + d);
        const fromEnd = totalPitLen - fromStart;

        const entryRamp = clamp(fromStart / Math.max(25.0, rampIn), 0, 1);
        const exitRamp  = clamp(fromEnd / Math.max(25.0, rampOut), 0, 1);
        const sep = Math.min(entryRamp, exitRamp);

        s.hasPit = true;
        s.pitSide = pitSide;
        s.pitInner = s.halfW + 0.2 + sep * 1.9;
        s.pitOuter = s.pitInner + 8.8 + sep * 1.4;
      }
    }

    _finalizePitLane() {
      const sm = this.samples;
      const n = sm.length;
      if (n < 12) return;

      let extracted = false;
      if (this._pitMeshesFromGLB.length) {
        extracted = this._extractPitLaneFromGLB(this._pitMeshesFromGLB);
      }
      if (!extracted) {
        this._applyFallbackPitLane();
      }

      let startIdx = -1;
      for (let i = 0; i < n; i++) {
        if (sm[i].hasPit && !sm[(i - 1 + n) % n].hasPit) {
          startIdx = i;
          break;
        }
      }
      if (startIdx < 0) {
        this.pitConfig.enabled = false;
        this._pitIndices = [];
        return;
      }

      const pitIndices = [];
      for (let step = 0; step < n; step++) {
        const idx = (startIdx + step) % n;
        if (!sm[idx].hasPit) break;
        pitIndices.push(idx);
      }
      if (pitIndices.length < 10) {
        this.pitConfig.enabled = false;
        this._pitIndices = [];
        return;
      }
      this._pitIndices = pitIndices;

      const tl = this.totalLength || 5793;
      const firstS = sm[pitIndices[0]];
      const lastS  = sm[pitIndices[pitIndices.length - 1]];
      const entryD = firstS.dist;
      const exitD  = lastS.dist;
      const pitLen = ((exitD - entryD) + tl) % tl;
      const pitSide = firstS.pitSide || 1;

      const wallStartOff   = Math.min(92, pitLen * 0.18);
      const wallEndOff     = Math.max(wallStartOff + 80, pitLen - Math.min(92, pitLen * 0.18));
      const spdInOff       = Math.max(36, wallStartOff - 14);
      const maxSpdSpan     = Math.max(140, (wallEndOff - spdInOff) - 10);
      const spdSpan        = Math.min(255, maxSpdSpan);
      const spdOutOff      = spdInOff + spdSpan;
      const boxOff         = spdInOff + spdSpan * 0.47;
      const garageStartOff = wallStartOff + 6;
      const garageEndOff   = Math.max(garageStartOff + 70, spdOutOff - 6);

      let bestBoxIdx = pitIndices[Math.floor(pitIndices.length * 0.35)];
      let bestBoxErr = Infinity;

      for (let k = 0; k < pitIndices.length; k++) {
        const idx = pitIndices[k];
        const s = sm[idx];
        const off = ((s.dist - entryD) + tl) % tl;
        const fromEnd = pitLen - off;

        const hasWall = off >= wallStartOff && off <= wallEndOff;
        s.hasPitWall = hasWall;
        s.hasPitGarage = off >= garageStartOff && off <= garageEndOff;
        s.inPitSpeedZone = off >= spdInOff && off <= spdOutOff;
        s.isPitEntryFunnel = off < wallStartOff + 14;
        s.isPitExitFunnel  = off > wallEndOff - 14;

        const entryT = clamp(off / Math.max(20, wallStartOff), 0, 1);
        const exitT  = clamp(fromEnd / Math.max(20, pitLen - wallEndOff), 0, 1);
        const smoothE = entryT * entryT * (3.0 - 2.0 * entryT);
        const smoothX = exitT * exitT * (3.0 - 2.0 * exitT);
        const funnelFrac = Math.min(smoothE, smoothX);

        const targetInner = s.halfW + 0.15 + funnelFrac * 1.95;
        const targetWidth = 4.6 + funnelFrac * 5.2;

        s.pitInner = Math.max(s.halfW + 0.15, Math.min(s.pitInner, targetInner + 0.4));
        if (hasWall) {
          s.pitInner = Math.max(s.pitInner, s.halfW + 2.05);
          s.pitOuter = Math.max(s.pitOuter, s.pitInner + 9.4);
          s.pitWallLat = s.halfW + clamp((s.pitInner - s.halfW) * 0.48, 0.80, 1.32);
        } else {
          s.pitOuter = Math.max(s.pitOuter, s.pitInner + targetWidth);
          s.pitWallLat = s.halfW + 1.02;
        }

        const bErr = Math.abs(off - boxOff);
        if (bErr < bestBoxErr) {
          bestBoxErr = bErr;
          bestBoxIdx = idx;
        }
      }

      const bs = sm[bestBoxIdx];
      const boxLatAbs = bs.pitInner + (bs.pitOuter - bs.pitInner) * 0.62;
      const boxLatSigned = pitSide * boxLatAbs;
      const garageDistFromBox = Math.max(2.6, (bs.pitOuter + 0.55) - boxLatAbs);

      for (let k = 0; k < pitIndices.length; k++) {
        const s = sm[pitIndices[k]];
        s.isPitBox = Math.abs(signedLoopDelta(s.dist, bs.dist, tl)) <= 5.5;
      }

      this.pitConfig.enabled = true;
      this.pitConfig.side = pitSide;
      this.pitConfig.speedLimitKmh = 80;
      this.pitConfig.entryDistM = entryD;
      this.pitConfig.speedLineInDistM = (entryD + spdInOff) % tl;
      this.pitConfig.wallStartDistM = (entryD + wallStartOff) % tl;
      this.pitConfig.boxDistM = bs.dist;
      this.pitConfig.boxLatM = boxLatSigned;
      this.pitConfig.boxGarageOffsetM = clamp(garageDistFromBox - 0.65, 2.75, 3.65);
      this.pitConfig.speedLineOutDistM = (entryD + spdOutOff) % tl;
      this.pitConfig.exitDistM = exitD;
      this.pitConfig.boxPos = {
        x: bs.pos.x + bs.right.x * boxLatSigned,
        y: bs.pos.y,
        z: bs.pos.z + bs.right.z * boxLatSigned
      };
      this.pitConfig.boxHeading = Math.atan2(bs.flatTan.x, bs.flatTan.z);
    }

    getPitEntryTeleportTransform() {
      const sm = this.samples;
      const n = sm.length;
      if (!n || !this.pitConfig.enabled) return this.getSpawnTransform();
      const tl = this.totalLength || 5793;
      const targetD = ((this.pitConfig.entryDistM - 42) % tl + tl) % tl;
      const idx = Math.floor((targetD / tl) * n) % n;
      const s = sm[idx];
      const lat = this.pitConfig.side * Math.max(0, s.halfW - 2.2);
      return {
        pos: {
          x: s.pos.x + s.right.x * lat,
          y: s.pos.y + 0.67,
          z: s.pos.z + s.right.z * lat
        },
        heading: Math.atan2(s.flatTan.x, s.flatTan.z)
      };
    }

    // =========================================================================
    // EXTRACCIÓN 1:1 DE PIANOS DIRECTO DESDE LA MALLA 3D DEL GLB (`monza_kerbs`)
    // =========================================================================
    _extractKerbsFromGLB(kerbMeshes) {
      const sm = this.samples;
      const n = sm.length;
      if (!n || !kerbMeshes || !kerbMeshes.length) return;

      const foundL = new Uint8Array(n);
      const foundR = new Uint8Array(n);
      const minL = new Float32Array(n);
      const maxL = new Float32Array(n);
      const minR = new Float32Array(n);
      const maxR = new Float32Array(n);
      minL.fill(999);
      minR.fill(999);

      const tmpV = new BABYLON.Vector3();
      const wV = new BABYLON.Vector3();
      const tmpV2 = new BABYLON.Vector3();
      const wV2 = new BABYLON.Vector3();
      let totalHits = 0;
      let hintIdx = 0;

      const recordPt = (wx, wz) => {
        const bi = this._findNearestIndex(wx, wz, hintIdx);
        hintIdx = bi;
        const s = sm[bi];
        const sL = (wx - s.pos.x) * s.right.x + (wz - s.pos.z) * s.right.z;
        const aL = Math.abs(sL);
        if (aL < s.halfW - 1.5 || aL > s.halfW + 4.8) return;
        if (sL < 0) {
          if (!foundL[bi]) totalHits++;
          foundL[bi] = 1;
          if (aL < minL[bi]) minL[bi] = aL;
          if (aL > maxL[bi]) maxL[bi] = aL;
        } else {
          if (!foundR[bi]) totalHits++;
          foundR[bi] = 1;
          if (aL < minR[bi]) minR[bi] = aL;
          if (aL > maxR[bi]) maxR[bi] = aL;
        }
      };

      for (let mIdx = 0; mIdx < kerbMeshes.length; mIdx++) {
        const mesh = kerbMeshes[mIdx];
        if (!mesh || !mesh.getVerticesData) continue;
        const pos = mesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
        if (!pos || pos.length < 9) continue;

        mesh.computeWorldMatrix(true);
        const wm = mesh.getWorldMatrix();

        for (let p = 0; p < pos.length; p += 3) {
          tmpV.set(pos[p], pos[p + 1], pos[p + 2]);
          BABYLON.Vector3.TransformCoordinatesToRef(tmpV, wm, wV);
          recordPt(wV.x, wV.z);
        }

        // Subdivide aristas largas (> 3.0 m) para que los pianos largos del GLB nunca dejen huecos de pasto en física
        const idxs = mesh.getIndices ? mesh.getIndices() : null;
        if (idxs && idxs.length >= 3) {
          for (let t = 0; t < idxs.length; t += 3) {
            const tri0 = idxs[t] * 3, tri1 = idxs[t + 1] * 3, tri2 = idxs[t + 2] * 3;
            const pairs = [[tri0, tri1], [tri1, tri2], [tri2, tri0]];
            for (let e = 0; e < 3; e++) {
              const a = pairs[e][0], b = pairs[e][1];
              tmpV.set(pos[a], pos[a + 1], pos[a + 2]);
              tmpV2.set(pos[b], pos[b + 1], pos[b + 2]);
              BABYLON.Vector3.TransformCoordinatesToRef(tmpV, wm, wV);
              BABYLON.Vector3.TransformCoordinatesToRef(tmpV2, wm, wV2);
              const edgeLen = Math.hypot(wV2.x - wV.x, wV2.z - wV.z);
              if (edgeLen > 3.0 && edgeLen < 45.0) {
                const steps = Math.min(12, Math.ceil(edgeLen / 2.2));
                for (let st = 1; st < steps; st++) {
                  const u = st / steps;
                  recordPt(wV.x + (wV2.x - wV.x) * u, wV.z + (wV2.z - wV.z) * u);
                }
              }
            }
          }
        }
      }

      if (totalHits < 12) return;

      const bridgeGaps = (found, minArr, maxArr) => {
        for (let pass = 0; pass < 3; pass++) {
          for (let i = 0; i < n; i++) {
            if (found[i]) continue;
            const prev = (i - 1 + n) % n;
            const next = (i + 1) % n;
            const next2 = (i + 2) % n;
            if (found[prev] && found[next]) {
              found[i] = 1;
              minArr[i] = 0.5 * (minArr[prev] + minArr[next]);
              maxArr[i] = 0.5 * (maxArr[prev] + maxArr[next]);
            } else if (found[prev] && found[next2]) {
              found[i] = 1;
              minArr[i] = 0.5 * (minArr[prev] + minArr[next2]);
              maxArr[i] = 0.5 * (maxArr[prev] + maxArr[next2]);
            }
          }
        }
      };

      bridgeGaps(foundL, minL, maxL);
      bridgeGaps(foundR, minR, maxR);

      for (let i = 0; i < n; i++) {
        const s = sm[i];
        const specL = this._hasKerbAt(s.dist, -1);
        const specR = this._hasKerbAt(s.dist, 1);

        if (foundL[i]) {
          s.hasKerbL = true;
          const inL = clamp(minL[i] - 0.14, s.halfW - 0.90, s.halfW - 0.10);
          const outL = Math.max(s.halfW + 1.35, Math.max(inL + 1.10, maxL[i] + 0.16));
          s.kerbInnerL = inL;
          s.kerbOuterL = outL;
        } else if (specL) {
          s.hasKerbL = true;
          s.kerbInnerL = s.halfW - 0.35;
          s.kerbOuterL = s.halfW + this.kerbWidth;
        } else {
          s.hasKerbL = false;
          s.kerbInnerL = s.halfW - 0.35;
          s.kerbOuterL = s.halfW + this.kerbWidth;
        }

        if (foundR[i]) {
          s.hasKerbR = true;
          const inR = clamp(minR[i] - 0.14, s.halfW - 0.90, s.halfW - 0.10);
          const outR = Math.max(s.halfW + 1.35, Math.max(inR + 1.10, maxR[i] + 0.16));
          s.kerbInnerR = inR;
          s.kerbOuterR = outR;
        } else if (specR) {
          s.hasKerbR = true;
          s.kerbInnerR = s.halfW - 0.35;
          s.kerbOuterR = s.halfW + this.kerbWidth;
        } else {
          s.hasKerbR = false;
          s.kerbInnerR = s.halfW - 0.35;
          s.kerbOuterR = s.halfW + this.kerbWidth;
        }
      }
    }

    // =========================================================================
    // PERFIL GEOMÉTRICO REAL DE ELEVACIÓN DE PIANOS / DISUASORES POR CIRCUITO
    // =========================================================================
    _computeKerbHeightM(distM, absLat, kerbInner, kerbOuter) {
      const kerbSpan = Math.max(0.65, kerbOuter - kerbInner);
      const prog = clamp((absLat - kerbInner) / kerbSpan, 0.0, 1.0);
      if (prog <= 0.0 || prog >= 1.0) return 0.0;

      let ramp;
      if (prog < 0.24) {
        const u = prog / 0.24;
        ramp = u * u * (3.0 - 2.0 * u);
      } else if (prog <= 0.84) {
        ramp = 1.0;
      } else {
        const u = (prog - 0.84) / 0.16;
        ramp = 1.0 - u * u;
      }

      const tid = (this.currentSpec && this.currentSpec.id) || "monza_gp";
      const d = Number.isFinite(distM) ? distM : 0;
      const isFlat = (tid === "monza_gp" && ((d >= 4965 && d <= 5445) || d < 280 || d > 5560))
        || (tid === "spa_gp" && d >= 6050 && d <= 6320)
        || (tid === "interlagos_gp" && d >= 3420);
      if (isFlat) {
        return 0.022 * ramp;
      }

      let h = 0.056 * ramp;

      const inSausage = (tid === "monza_gp" && ((d >= 755 && d <= 925) || (d >= 1845 && d <= 2015) || (d >= 3925 && d <= 4080)))
        || (tid === "spa_gp" && d >= 6725 && d <= 6820)
        || (tid === "laguna_seca" && d >= 2425 && d <= 2525)
        || (tid === "interlagos_gp" && d >= 365 && d <= 485);

      const sausageStart = tid === "monza_gp" ? 0.28 : 0.48;
      if (inSausage && prog >= sausageStart && prog <= 0.92) {
        const su = (prog - sausageStart) / Math.max(0.1, 0.92 - sausageStart);
        const dome = Math.sin(su * Math.PI);
        h += (tid === "monza_gp" ? 0.055 : 0.040) * dome * dome;
      }

      return h;
    }

    // =========================================================================
    // STREAMING PROGRESIVO POR SECTORES
    // =========================================================================
    _initSectors() {
      this._sectors = [];
      const sm = this.samples;
      const n = sm.length;
      if (n < 8) return;

      const count = this._sectorCount;
      const step = n / count;
      for (let s = 0; s < count; s++) {
        const i0 = Math.floor(s * step);
        const i1 = Math.min(n - 1, Math.floor((s + 1) * step));
        let sx = 0, sz = 0, cnt = 0;
        for (let i = i0; i <= i1; i++) {
          sx += sm[i].pos.x;
          sz += sm[i].pos.z;
          cnt++;
        }
        const cx = sx / Math.max(1, cnt);
        const cz = sz / Math.max(1, cnt);
        let maxR2 = 0;
        for (let i = i0; i <= i1; i++) {
          const dx = sm[i].pos.x - cx;
          const dz = sm[i].pos.z - cz;
          const r2 = dx * dx + dz * dz;
          if (r2 > maxR2) maxR2 = r2;
        }
        this._sectors.push({
          id: s,
          i0,
          i1,
          cx,
          cz,
          radius: Math.sqrt(maxR2) + 65,
          meshes: [],
          sprites: [],
          visible: true
        });
      }
    }

    _sectorIndexForSample(sampleIdx) {
      const n = this.samples.length;
      if (!n || !this._sectors.length) return 0;
      return Math.min(this._sectors.length - 1, Math.floor((sampleIdx / n) * this._sectors.length));
    }

    _registerSectorMesh(sectorIdx, mesh) {
      if (!mesh || !this._sectors[sectorIdx]) return;
      mesh.isPickable = false;
      this._sectors[sectorIdx].meshes.push(mesh);
    }

    updateSectorStreaming(carPos, viewDistM = 360, force = false) {
      if (!carPos || !this._sectors.length) return;
      const cx = carPos.x;
      const cz = carPos.z;
      const vd = clamp(viewDistM || 360, 180, 620);

      if (!force) {
        const movedSq = (cx - this._lastStreamX) * (cx - this._lastStreamX) + (cz - this._lastStreamZ) * (cz - this._lastStreamZ);
        if (movedSq < 64 && Math.abs(vd - this._lastStreamDist) < 10) return;
      }
      this._lastStreamX = cx;
      this._lastStreamZ = cz;
      this._lastStreamDist = vd;

      const hyst = 55;
      for (let i = 0; i < this._sectors.length; i++) {
        const sec = this._sectors[i];
        const dx = sec.cx - cx;
        const dz = sec.cz - cz;
        const dist = Math.hypot(dx, dz);
        const showLim = vd + sec.radius;
        const hideLim = showLim + hyst;
        const wantVis = sec.visible ? (dist <= hideLim) : (dist <= showLim);

        if (wantVis !== sec.visible || force) {
          sec.visible = wantVis;
          for (let m = 0; m < sec.meshes.length; m++) {
            const mesh = sec.meshes[m];
            if (mesh && !mesh.isDisposed()) {
              mesh.isVisible = wantVis;
              mesh.setEnabled(wantVis);
            }
          }
          for (let k = 0; k < sec.sprites.length; k++) {
            const sp = sec.sprites[k];
            if (sp) sp.isVisible = wantVis;
          }
        }
      }

      for (let i = 0; i < this._glbStreamItems.length; i++) {
        const it = this._glbStreamItems[i];
        if (!it.mesh || it.mesh.isDisposed()) continue;
        const dist = Math.hypot(it.cx - cx, it.cz - cz);
        const wantVis = dist <= (vd + it.radius + 90);
        if (wantVis !== it.visible || force) {
          it.visible = wantVis;
          it.mesh.isVisible = wantVis;
          it.mesh.setEnabled(wantVis);
        }
      }
    }

    // =========================================================================
    // UTILIDADES DE TEXTURAS Y MALLAS
    // =========================================================================
    _upgradeTexture(tex, aniso = 8) {
      if (!tex) return;
      try {
        const maxAniso = (this.ctx && this.ctx.graphics && typeof this.ctx.graphics.getMaxAnisotropy === "function")
          ? this.ctx.graphics.getMaxAnisotropy()
          : 6;
        tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
        tex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
        tex.anisotropicFilteringLevel = Math.min(aniso, maxAniso);
        if (typeof tex.updateSamplingMode === "function") {
          tex.updateSamplingMode(BABYLON.Texture.TRILINEAR_SAMPLINGMODE);
        }
      } catch (e) {}
    }

    _loadExternalTexture(urlOrUrls, scene, uScale, vScale, onReady) {
      const urls = Array.isArray(urlOrUrls) ? urlOrUrls : [urlOrUrls];
      let idx = 0;
      const tryNext = () => {
        if (idx >= urls.length) return;
        const url = urls[idx++];
        const probe = new Image();
        probe.onload = () => {
          try {
            const maxAniso = (this.ctx && this.ctx.graphics && typeof this.ctx.graphics.getMaxAnisotropy === "function")
              ? this.ctx.graphics.getMaxAnisotropy()
              : 6;
            const tex = new BABYLON.Texture(url, scene, false, true, BABYLON.Texture.TRILINEAR_SAMPLINGMODE);
            tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
            tex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
            tex.uScale = uScale;
            tex.vScale = vScale;
            tex.anisotropicFilteringLevel = maxAniso;
            onReady(tex);
          } catch (e) {}
        };
        probe.onerror = () => tryNext();
        probe.src = url;
      };
      tryNext();
    }

    _buildStaticMesh(scene, name, positions, uvs, indices, material, receiveShadows = false) {
      const mesh = new BABYLON.Mesh(name, scene);
      const vd = new BABYLON.VertexData();
      const normals = [];
      vd.positions = positions;
      if (uvs) vd.uvs = uvs;
      vd.indices = indices;
      BABYLON.VertexData.ComputeNormals(positions, indices, normals);
      vd.normals = normals;
      vd.applyToMesh(mesh);

      mesh.material = material;
      if (material && !material.metadata?.gtDynamicMat) {
        material.metadata = Object.assign(material.metadata || {}, { gtStaticFreezable: true });
      }
      mesh.receiveShadows = !!receiveShadows;
      mesh.isPickable = false;
      mesh.parent = this.trackRoot;
      mesh.freezeWorldMatrix();
      mesh.doNotSyncBoundingInfo = true;
      return mesh;
    }

    // =========================================================================
    // MATERIALES PBR ECO CON MICRO-DETAILMAP (ASFALTO + CÉSPED/BANQUINAS 1:1)
    // =========================================================================
    _createAsphaltDetailMap(scene) {
      const size = 256;
      const dt = new BABYLON.DynamicTexture("gtAsphaltDetailTex", { width: size, height: size }, scene, true);
      const ctx = dt.getContext();
      const img = ctx.createImageData(size, size);
      const data = img.data;
      const height = new Float32Array(size * size);
      const rand = createRng(8821);

      for (let i = 0; i < height.length; i++) height[i] = rand();

      for (let k = 0; k < 2200; k++) {
        const cx = Math.floor(rand() * size);
        const cy = Math.floor(rand() * size);
        const val = rand() > 0.45 ? 0.92 : 0.12;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox * ox + oy * oy <= 1) {
              const idx = ((cy + oy + size) & 255) * size + ((cx + ox + size) & 255);
              height[idx] = height[idx] * 0.45 + val * 0.55;
            }
          }
        }
      }

      for (let y = 0; y < size; y++) {
        const ym = (y - 1 + size) & 255;
        const yp = (y + 1) & 255;
        for (let x = 0; x < size; x++) {
          const xm = (x - 1 + size) & 255;
          const xp = (x + 1) & 255;
          const c = height[y * size + x];
          const dx = (height[y * size + xp] - height[y * size + xm]) * 2.2;
          const dy = (height[yp * size + x] - height[ym * size + x]) * 2.2;
          const o = (y * size + x) * 4;
          data[o]     = clamp(Math.round(128 + (c - 0.5) * 92), 76, 182);
          data[o + 1] = clamp(Math.round((-dx * 0.5 + 0.5) * 255), 0, 255);
          data[o + 2] = clamp(Math.round(128 + (0.5 - c) * 70), 85, 175);
          data[o + 3] = clamp(Math.round((-dy * 0.5 + 0.5) * 255), 0, 255);
        }
      }

      ctx.putImageData(img, 0, 0);
      dt.update(true);
      dt.uScale = 10.0;
      dt.vScale = 10.0;
      this._upgradeTexture(dt, 8);
      return dt;
    }

    _getGrassDetailMap(scene) {
      if (this._grassDetailTex) return this._grassDetailTex;
      const size = 256;
      const dt = new BABYLON.DynamicTexture("gtGrassDetailTex", { width: size, height: size }, scene, true);
      const ctx = dt.getContext();
      const img = ctx.createImageData(size, size);
      const data = img.data;
      const h = new Float32Array(size * size);
      const rand = createRng(5527);

      for (let i = 0; i < h.length; i++) h[i] = 0.42 + rand() * 0.20;
      for (let k = 0; k < 3800; k++) {
        const cx = Math.floor(rand() * size);
        const cy = Math.floor(rand() * size);
        const blade = rand() > 0.42 ? 0.90 : 0.14;
        const len = 1 + Math.floor(rand() * 3);
        const dirX = rand() > 0.5 ? 1 : 0;
        const dirY = 1 - dirX;
        for (let t = 0; t < len; t++) {
          const idx = ((cy + t * dirY) & 255) * size + ((cx + t * dirX) & 255);
          h[idx] = h[idx] * 0.40 + blade * 0.60;
        }
      }

      for (let y = 0; y < size; y++) {
        const ym = (y - 1 + size) & 255;
        const yp = (y + 1) & 255;
        for (let x = 0; x < size; x++) {
          const xm = (x - 1 + size) & 255;
          const xp = (x + 1) & 255;
          const c = h[y * size + x];
          const dx = (h[y * size + xp] - h[y * size + xm]) * 2.0;
          const dy = (h[yp * size + x] - h[ym * size + x]) * 2.0;
          const o = (y * size + x) * 4;
          data[o]     = clamp(Math.round(128 + (c - 0.5) * 86), 78, 180);
          data[o + 1] = clamp(Math.round((-dx * 0.5 + 0.5) * 255), 0, 255);
          data[o + 2] = clamp(Math.round(128 + (0.5 - c) * 60), 90, 170);
          data[o + 3] = clamp(Math.round((-dy * 0.5 + 0.5) * 255), 0, 255);
        }
      }

      ctx.putImageData(img, 0, 0);
      dt.update(true);
      dt.uScale = 6.0;
      dt.vScale = 6.0;
      this._upgradeTexture(dt, 8);
      this._grassDetailTex = dt;
      return dt;
    }

    _createAsphaltMaterial(scene, uScale = 1, vScale = 1) {
      const diff  = new BABYLON.DynamicTexture("gtAsphaltDiff",  { width: 512, height: 512 }, scene, true);
      const norm  = new BABYLON.DynamicTexture("gtAsphaltNorm",  { width: 256, height: 256 }, scene, true);
      const rough = new BABYLON.DynamicTexture("gtAsphaltRough", { width: 256, height: 256 }, scene, true);
      const rand  = createRng(1337);

      const paintMacroAndLines = (ctx, strongAggregate) => {
        for (let i = 0; i < 48; i++) {
          const x = 30 + rand() * 452;
          const y = rand() * 512;
          const rad = 16 + rand() * 38;
          const grad = ctx.createRadialGradient(x, y, 2, x, y, rad);
          grad.addColorStop(0.0, rand() > 0.5 ? "rgba(74,78,86,0.065)" : "rgba(16,18,22,0.075)");
          grad.addColorStop(1.0, "rgba(0,0,0,0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, Math.PI * 2);
          ctx.fill();
        }

        const count = strongAggregate ? 16000 : 6500;
        for (let i = 0; i < count; i++) {
          const v = strongAggregate ? (36 + Math.floor(rand() * 44)) : (rand() > 0.5 ? 92 : 22);
          ctx.fillStyle = `rgba(${v},${v + 1},${v + 3},${strongAggregate ? 0.52 : 0.14})`;
          ctx.fillRect(rand() * 512, rand() * 512, 1.5, 1.5);
        }

        ctx.fillStyle = "rgba(235, 239, 244, 0.92)";
        ctx.fillRect(7, 0, 7, 512);
        ctx.fillRect(498, 0, 7, 512);
      };

      const buildRoughness = () => {
        const rg = rough.getContext();
        rg.fillStyle = "rgb(180, 200, 10)";
        rg.fillRect(0, 0, 256, 256);
        rg.fillStyle = "rgb(180, 136, 8)";
        rg.fillRect(3, 0, 4, 256);
        rg.fillRect(249, 0, 4, 256);
        for (let i = 0; i < 4500; i++) {
          rg.fillStyle = `rgba(180,${164 + Math.floor(rand() * 60)},10,0.34)`;
          rg.fillRect(rand() * 256, rand() * 256, 2, 2);
        }
        rough.update(true);
        rough.uScale = uScale;
        rough.vScale = vScale;
        this._upgradeTexture(rough, 6);
      };

      const buildSobelNormal = (srcCanvas) => {
        const sz = 256;
        const tmp = document.createElement("canvas");
        tmp.width = sz;
        tmp.height = sz;
        tmp.getContext("2d").drawImage(srcCanvas, 0, 0, sz, sz);

        const src = tmp.getContext("2d").getImageData(0, 0, sz, sz).data;
        const nctx = norm.getContext();
        const dstImg = nctx.createImageData(sz, sz);
        const dst = dstImg.data;
        const lum = new Float32Array(sz * sz);

        for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
          lum[i] = (src[p] * 0.299 + src[p + 1] * 0.587 + src[p + 2] * 0.114) / 255.0;
        }

        for (let y = 0; y < sz; y++) {
          const ym = ((y - 1 + sz) & 255) * sz;
          const y0 = y * sz;
          const yp = ((y + 1) & 255) * sz;
          for (let x = 0; x < sz; x++) {
            const xm = (x - 1 + sz) & 255;
            const xp = (x + 1) & 255;
            const dx = (lum[ym + xp] + 2 * lum[y0 + xp] + lum[yp + xp]) - (lum[ym + xm] + 2 * lum[y0 + xm] + lum[yp + xm]);
            const dy = (lum[yp + xm] + 2 * lum[yp + x] + lum[yp + xp]) - (lum[ym + xm] + 2 * lum[ym + x] + lum[ym + xp]);
            const nx = -dx * 2.0;
            const ny = -dy * 2.0;
            const inv = 1.0 / Math.hypot(nx, ny, 1.0);
            const o = (y0 + x) * 4;
            dst[o]     = clamp(Math.round((nx * inv * 0.5 + 0.5) * 255), 0, 255);
            dst[o + 1] = clamp(Math.round((ny * inv * 0.5 + 0.5) * 255), 0, 255);
            dst[o + 2] = clamp(Math.round((inv * 0.5 + 0.5) * 255), 0, 255);
            dst[o + 3] = 255;
          }
        }

        nctx.putImageData(dstImg, 0, 0);
        norm.update(true);
        norm.uScale = uScale;
        norm.vScale = vScale;
        this._upgradeTexture(norm, 6);
      };

      const baseCtx = diff.getContext();
      baseCtx.fillStyle = "#3c4149";
      baseCtx.fillRect(0, 0, 512, 512);
      paintMacroAndLines(baseCtx, true);
      diff.update(true);
      diff.uScale = uScale;
      diff.vScale = vScale;
      this._upgradeTexture(diff, 8);
      buildRoughness();
      buildSobelNormal(baseCtx.canvas);

      const probe = new Image();
      probe.onload = () => {
        try {
          const sq = Math.min(Math.floor(probe.naturalWidth * 0.55), probe.naturalHeight);
          const patch = document.createElement("canvas");
          patch.width = 256;
          patch.height = 256;
          const pctx = patch.getContext("2d");
          pctx.drawImage(probe, 0, 0, sq, sq, 0, 0, 256, 256);

          const imgData = pctx.getImageData(0, 0, 256, 256);
          const d = imgData.data;
          const colMean = new Float32Array(256);
          const rowMean = new Float32Array(256);
          let totalMean = 0;

          for (let y = 0; y < 256; y++) {
            let rSum = 0;
            for (let x = 0; x < 256; x++) {
              const o = (y * 256 + x) * 4;
              const l = (d[o] + d[o + 1] + d[o + 2]) / 3.0;
              rSum += l;
              colMean[x] += l;
            }
            rowMean[y] = rSum / 256;
            totalMean += rowMean[y];
          }
          totalMean /= 256;
          for (let x = 0; x < 256; x++) colMean[x] /= 256;

          for (let y = 0; y < 256; y++) {
            const rCorr = (totalMean - rowMean[y]) * 0.85;
            for (let x = 0; x < 256; x++) {
              const corr = rCorr + (totalMean - colMean[x]) * 0.95;
              const o = (y * 256 + x) * 4;
              d[o]     = clamp(d[o] + corr, 20, 220);
              d[o + 1] = clamp(d[o + 1] + corr, 20, 220);
              d[o + 2] = clamp(d[o + 2] + corr, 20, 220);
            }
          }
          pctx.putImageData(imgData, 0, 0);

          const ctx2 = diff.getContext();
          const tiles = [[0, 0, 1, 1], [512, 0, -1, 1], [0, 512, 1, -1], [512, 512, -1, -1]];
          for (const [tx, ty, sx, sy] of tiles) {
            ctx2.save();
            ctx2.translate(tx, ty);
            ctx2.scale(sx, sy);
            ctx2.drawImage(patch, 0, 0);
            ctx2.restore();
          }
          ctx2.fillStyle = "rgba(18, 21, 26, 0.12)";
          ctx2.fillRect(0, 0, 512, 512);
          paintMacroAndLines(ctx2, false);

          diff.update(true);
          this._upgradeTexture(diff, 8);
          buildSobelNormal(ctx2.canvas);
        } catch (e) {}
      };
      probe.onerror = () => {
        if (!probe.dataset.fbTried && probe.src.endsWith(".webp")) {
          probe.dataset.fbTried = "1";
          probe.src = "./assets/textures/asphalt_pbr.jpg";
        }
      };
      probe.src = "./assets/textures/asphalt_pbr.webp";

      const mat = new BABYLON.PBRMaterial("gtAsphaltProMat", scene);
      mat.albedoTexture = diff;
      mat.bumpTexture = norm;
      mat.bumpTexture.level = 0.34;
      mat.metallicTexture = rough;
      mat.useRoughnessFromMetallicTextureAlpha = false;
      mat.useRoughnessFromMetallicTextureGreen = true;
      mat.useMetallnessFromMetallicTextureBlue = true;
      mat.metallic = 1.0;
      mat.roughness = 1.0;
      mat.environmentIntensity = 0.62;

      if (mat.detailMap) {
        mat.detailMap.texture = this._createAsphaltDetailMap(scene);
        mat.detailMap.isEnabled = true;
        mat.detailMap.diffuseBlendLevel = 0.36;
        mat.detailMap.bumpLevel = 0.56;
        mat.detailMap.roughnessBlendLevel = 0.24;
      }
      return mat;
    }

    _createVergeMaterial(scene, uScale = 1.0, vScale = 1.5) {
      const mat = new BABYLON.PBRMaterial("gtVergeProMat", scene);
      mat.albedoColor = new BABYLON.Color3(0.46, 0.48, 0.39);
      mat.metallic = 0.0;
      mat.roughness = 0.94;
      mat.environmentIntensity = 0.42;

      const fb = new BABYLON.DynamicTexture("gtVergeFbTex", { width: 512, height: 512 }, scene, true);
      const g = fb.getContext();
      const rand = createRng(7717);
      const grad = g.createLinearGradient(0, 0, 512, 0);
      grad.addColorStop(0.00, "#5c5749");
      grad.addColorStop(0.32, "#4f593b");
      grad.addColorStop(1.00, "#315129");
      g.fillStyle = grad;
      g.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 140; i++) {
        g.fillStyle = rand() > 0.5 ? "rgba(74,100,46,0.12)" : "rgba(24,42,20,0.14)";
        g.beginPath();
        g.arc(rand() * 512, rand() * 512, 10 + rand() * 28, 0, Math.PI * 2);
        g.fill();
      }
      for (let i = 0; i < 12000; i++) {
        g.fillStyle = rand() > 0.5 ? "rgba(28,32,20,0.24)" : "rgba(156,162,124,0.20)";
        g.fillRect(rand() * 512, rand() * 512, 1.8, 1.8);
      }
      fb.update(true);
      fb.uScale = uScale;
      fb.vScale = vScale;
      this._upgradeTexture(fb, 6);
      mat.albedoTexture = fb;

      if (mat.detailMap) {
        mat.detailMap.texture = this._getGrassDetailMap(scene);
        mat.detailMap.isEnabled = true;
        mat.detailMap.diffuseBlendLevel = 0.36;
        mat.detailMap.bumpLevel = 0.44;
        mat.detailMap.roughnessBlendLevel = 0.14;
      }

      this._loadExternalTexture(["./assets/textures/verge_pbr.webp", "./assets/textures/verge_pbr.jpg"], scene, uScale, vScale, (realTex) => {
        const wasFrozen = !!mat.isFrozen;
        if (wasFrozen) mat.unfreeze();
        mat.albedoTexture = realTex;
        mat.albedoColor = BABYLON.Color3.White();
        try { fb.dispose(); } catch (e) {}
        if (wasFrozen) mat.freeze();
      });
      return mat;
    }

    _createOrganicGrassTexture(scene, name, baseHex) {
      const sz = 512;
      const tex = new BABYLON.DynamicTexture(name, { width: sz, height: sz }, scene, true);
      const g = tex.getContext();
      const rand = createRng(4049);
      g.fillStyle = baseHex || "#32522a";
      g.fillRect(0, 0, sz, sz);

      for (let i = 0; i < 180; i++) {
        const cx = rand() * sz;
        const cy = rand() * sz;
        const r = 16 + rand() * 44;
        const col = rand() > 0.48 ? "rgba(74,104,46,0.14)" : "rgba(22,44,18,0.15)";
        g.fillStyle = col;
        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            const x = cx + ox * sz;
            const y = cy + oy * sz;
            if (x + r < 0 || x - r > sz || y + r < 0 || y - r > sz) continue;
            g.beginPath();
            g.arc(x, y, r, 0, Math.PI * 2);
            g.fill();
          }
        }
      }

      for (let i = 0; i < 18000; i++) {
        const szB = 1.2 + rand() * 2.2;
        const pick = rand();
        if (pick > 0.62) g.fillStyle = "rgba(88,118,52,0.26)";
        else if (pick > 0.16) g.fillStyle = "rgba(24,46,20,0.28)";
        else g.fillStyle = "rgba(116,104,68,0.18)";
        g.fillRect(rand() * sz, rand() * sz, szB, szB);
      }

      tex.update(true);
      this._upgradeTexture(tex, 8);
      return tex;
    }

    // =========================================================================
    // CARGA DE GLB (CON EXTRACCIÓN 1:1 DE PIANOS Y CALLE DE BOXES)
    // =========================================================================
    async _tryLoadGLB(scene, folder, file, cfg) {
      try {
        const runGlb = GT.enqueueGlbLoad || ((fn) => fn());
        const res = await runGlb(() => BABYLON.SceneLoader.ImportMeshAsync("", folder, file, scene));
        if (!res || !Array.isArray(res.meshes) || !res.meshes.length) return false;

        const asphaltName = (cfg && cfg.asphaltMeshName) || "monza_asphalt";
        const rd = res.meshes.find((m) => m.name === asphaltName);
        if (!rd) {
          res.meshes[0].dispose(false, true);
          return false;
        }

        res.meshes[0].parent = this.trackRoot;
        res.meshes.forEach((m) => m.computeWorldMatrix(true));

        const rp = rd.getVerticesData(BABYLON.VertexBuffer.PositionKind);
        const wm = rd.getWorldMatrix();
        const pc = Math.floor(rp.length / 6) - 1;
        const ctr = [], lf = [], rt = [], wd = [], bk = [];
        const vL = new BABYLON.Vector3();
        const vR = new BABYLON.Vector3();
        let ws = 0;

        for (let i = 0; i < pc; i++) {
          const q = i * 6;
          vL.set(rp[q], rp[q + 1], rp[q + 2]);
          vR.set(rp[q + 3], rp[q + 4], rp[q + 5]);
          const wL = BABYLON.Vector3.TransformCoordinates(vL, wm);
          const wR = BABYLON.Vector3.TransformCoordinates(vR, wm);
          const sw = Math.hypot(wR.x - wL.x, wR.z - wL.z);
          ws += sw;
          wd.push(Math.max(8, sw));
          bk.push(Math.atan2(wR.y - wL.y, Math.max(1, sw)));
          lf.push(wL);
          rt.push(wR);
          ctr.push(new BABYLON.Vector3((wL.x + wR.x) * 0.5, (wL.y + wR.y) * 0.5, (wL.z + wR.z) * 0.5));
        }

        this.roadWidth = ws / Math.max(1, pc);
        this._buildSamples(ctr, wd, bk, lf, rt);

        if (rp.length / 3 === (pc + 1) * 2 && this.samples.length === pc) {
          const cu = new Float32Array((pc + 1) * 4);
          const tm = Math.max(9, this.roadWidth);
          for (let i = 0; i <= pc; i++) {
            const v = (i === pc ? this.totalLength : this.samples[i].dist) / tm;
            const b = i * 4;
            cu[b] = 0; cu[b + 1] = v; cu[b + 2] = 1; cu[b + 3] = v;
          }
          rd.setVerticesData(BABYLON.VertexBuffer.UVKind, cu, false);
        }

        rd.material = this._createAsphaltMaterial(scene, 1, 1);
        this._oldTreeMeshes = [];
        this._glbStreamItems = [];
        this._pitMeshesFromGLB = [];
        const kerbMeshes = [];

        res.meshes.forEach((m) => {
          if (!m.getTotalVertices || !m.getTotalVertices()) return;
          m.isPickable = false;
          const nm = (m.name || "").toLowerCase();

          if (/tree|foliage|trunk|canopy|bush/.test(nm)) {
            this._oldTreeMeshes.push(m);
            m.isVisible = false;
            m.setEnabled(false);
          } else if (/wall|barrier|armco/.test(nm)) {
            m.isVisible = false;
            m.setEnabled(false);
          } else if (/pitlane/.test(nm)) {
            this._pitMeshesFromGLB.push(m);
            m.isVisible = false;
            m.setEnabled(false);
          } else if (/runoff|verge|gravel/.test(nm)) {
            const t = m.material && m.material.albedoTexture;
            const uSc = (t && t.uScale && t.uScale > 0.1) ? t.uScale : 1.0;
            const vSc = (t && t.vScale && t.vScale > 0.1) ? (t.vScale * 1.65) : 1.65;
            m.material = this._createVergeMaterial(scene, uSc, vSc);
            m.receiveShadows = true;
          } else if (m === rd) {
            m.receiveShadows = true;
          } else if (/kerb/.test(nm)) {
            kerbMeshes.push(m);
            m.position.y += 0.036;
            m.receiveShadows = true;
            if (m.material) {
              m.material.zOffset = -1.8;
              if (m.material instanceof BABYLON.PBRMaterial) {
                m.material.environmentIntensity = 0.68;
                m.material.roughness = Math.max(0.72, m.material.roughness || 0.76);
                this._upgradeTexture(m.material.albedoTexture, 8);
                this._upgradeTexture(m.material.bumpTexture, 4);
              }
            }
            m.computeWorldMatrix(true);
          } else {
            m.receiveShadows = /marking|apron/.test(nm);
            if (m.material instanceof BABYLON.PBRMaterial) {
              m.material.environmentIntensity = 0.68;
              this._upgradeTexture(m.material.albedoTexture, 6);
              this._upgradeTexture(m.material.bumpTexture, 4);
              this._upgradeTexture(m.material.metallicTexture, 4);
            }
            if (/structure|oval|fence|gantry|banner/.test(nm)) {
              const bi = m.getBoundingInfo();
              if (bi) {
                const c = bi.boundingSphere.centerWorld;
                const r = bi.boundingSphere.radiusWorld || 80;
                this._glbStreamItems.push({ mesh: m, cx: c.x, cz: c.z, radius: r, visible: true });
              }
            }
          }
          if (m.material instanceof BABYLON.PBRMaterial && !m.material.metadata?.gtDynamicMat) {
            m.material.metadata = Object.assign(m.material.metadata || {}, { gtStaticFreezable: true });
          }
          m.freezeWorldMatrix();
          m.doNotSyncBoundingInfo = true;
        });

        if (kerbMeshes.length) {
          this._extractKerbsFromGLB(kerbMeshes);
        }

        this.usingGLB = true;
        return true;
      } catch (e) {
        console.warn("[TrackManager] Fallback procedural por error GLB:", e.message || e);
        return false;
      }
    }

    _buildFallbackTrack(scene, spec) {
      const wps = (spec.fallbackWaypoints || [[0, 0, 0], [0, 0, 500], [300, 0, 500], [300, 0, 0]])
        .map((p) => new BABYLON.Vector3(p[0], p[1], p[2]));
      const subs = spec.splineSubdivisions || 52;
      const pts = BABYLON.Curve3.CreateCatmullRomSpline(wps, subs, true).getPoints();
      pts.pop();

      // Peralte suave natural según curvatura para circuitos procedurales (ej. Eau Rouge, Rainey, Curva do Sol)
      let bk = null;
      const bankScale = Number.isFinite(spec.bankingScale) ? spec.bankingScale : 0;
      if (bankScale > 0 && pts.length >= 24) {
        const pn = pts.length;
        let lenEst = 0;
        const dsEst = new Float32Array(pn);
        for (let i = 1; i < pn; i++) {
          lenEst += BABYLON.Vector3.Distance(pts[i - 1], pts[i]);
          dsEst[i] = lenEst;
        }
        lenEst += BABYLON.Vector3.Distance(pts[pn - 1], pts[0]);
        const stepM = Math.max(1.5, lenEst / pn);
        const win = clamp(Math.round(16 / stepM), 2, 10);
        const rawBk = new Float32Array(pn);

        const pr = spec.pitLaneRange || null;
        const flatExit = pr && Number.isFinite(pr.exitAfterFinishM) ? (pr.exitAfterFinishM + 10) : 245;
        const flatEntry = pr && Number.isFinite(pr.entryBeforeFinishM) ? (pr.entryBeforeFinishM + 10) : 295;
        for (let i = 0; i < pn; i++) {
          const dM = dsEst[i];
          if (dM < flatExit || dM > lenEst - flatEntry) { rawBk[i] = 0; continue; }
          const p0 = pts[(i - win + pn) % pn];
          const p1 = pts[i];
          const p2 = pts[(i + win) % pn];
          const v1x = p1.x - p0.x, v1z = p1.z - p0.z;
          const v2x = p2.x - p1.x, v2z = p2.z - p1.z;
          const l1 = Math.hypot(v1x, v1z) || 1;
          const l2 = Math.hypot(v2x, v2z) || 1;
          const dot = clamp((v1x * v2x + v1z * v2z) / (l1 * l2), -1, 1);
          const ang = Math.acos(dot);
          const cross = v1x * v2z - v1z * v2x; // <0: curva derecha (+1), >0: curva izquierda (-1)
          const kappa = ang / Math.max(4, win * stepM);
          // Peralte interior más bajo, exterior más alto: curva derecha (+1) -> bankRad negativo (izq sube, der baja)
          const sign = cross < 0 ? -1 : 1;
          rawBk[i] = clamp(sign * kappa * 6.8 * bankScale, -0.075, 0.075);
        }
        const tmpBk = new Float32Array(pn);
        for (let pass = 0; pass < 5; pass++) {
          for (let i = 0; i < pn; i++) {
            tmpBk[i] = rawBk[(i - 1 + pn) % pn] * 0.25 + rawBk[i] * 0.50 + rawBk[(i + 1) % pn] * 0.25;
          }
          rawBk.set(tmpBk);
        }
        bk = rawBk;
      }

      this._buildSamples(pts, null, bk);

      const sm = this.samples;
      const n = sm.length;
      const pos = [], uvs = [], idx = [];
      const tm = Math.max(9, this.roadWidth);

      for (let i = 0; i <= n; i++) {
        const s = sm[i % n];
        const d = i === n ? this.totalLength : s.dist;
        const bankDy = Math.sin(s.bankRad || 0) * s.halfW;
        const lx = s.pos.x - s.right.x * s.halfW;
        const ly = s.pos.y - bankDy + 0.03;
        const lz = s.pos.z - s.right.z * s.halfW;
        const rx = s.pos.x + s.right.x * s.halfW;
        const ry = s.pos.y + bankDy + 0.03;
        const rz = s.pos.z + s.right.z * s.halfW;
        if (i < n) {
          s.posL = new BABYLON.Vector3(lx, ly, lz);
          s.posR = new BABYLON.Vector3(rx, ry, rz);
        }
        pos.push(lx, ly, lz, rx, ry, rz);
        uvs.push(0, d / tm, 1, d / tm);
        if (i < n) {
          const b = i * 2;
          idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
        }
      }

      const mat = this._createAsphaltMaterial(scene, 1, 1);
      mat.backFaceCulling = false;
      this._buildStaticMesh(scene, "fbRoadMesh", pos, uvs, idx, mat, true);

      // Pianos 3D FIA procedurales con paleta propia por circuito (Interlagos verde/amarillo, Spa rojo/amarillo, Laguna rojo/blanco)
      this._buildProceduralKerbs(scene, spec);
      this.usingGLB = false;
    }

    _buildProceduralKerbs(scene, spec) {
      const sm = this.samples;
      const n = sm.length;
      if (n < 10) return;
      const colors = (spec && Array.isArray(spec.kerbColors) && spec.kerbColors.length >= 2)
        ? spec.kerbColors
        : ["#dc2626", "#f8fafc"];

      const kTex = new BABYLON.DynamicTexture("gtProcKerbTex", { width: 128, height: 256 }, scene, true);
      const kc = kTex.getContext();
      kc.fillStyle = colors[0];
      kc.fillRect(0, 0, 128, 128);
      kc.fillStyle = colors[1];
      kc.fillRect(0, 128, 128, 128);
      // Desgaste sutil de goma en borde interior del piano
      kc.fillStyle = "rgba(18, 22, 28, 0.22)";
      kc.fillRect(0, 0, 18, 256);
      kc.fillStyle = "rgba(0, 0, 0, 0.16)";
      kc.fillRect(114, 0, 14, 256);
      kTex.update(true);
      this._upgradeTexture(kTex, 6);

      const kMat = new BABYLON.PBRMaterial("gtProcKerbMat", scene);
      kMat.albedoTexture = kTex;
      kMat.metallic = 0.03;
      kMat.roughness = 0.80;
      kMat.environmentIntensity = 0.45;
      kMat.backFaceCulling = false;
      kMat.zOffset = -1.6;

      const pos = [], uvs = [], idx = [];
      let vOff = 0;

      for (const sd of [-1, 1]) {
        let inStrip = false;
        let runStartIdx = -1;
        for (let i = 0; i <= n; i++) {
          const s = sm[i % n];
          const active = i < n && (sd < 0 ? s.hasKerbL : s.hasKerbR);
          if (active) {
            if (!inStrip) {
              inStrip = true;
              runStartIdx = vOff;
            }
            const innerAbs = sd < 0 ? s.kerbInnerL : s.kerbInnerR;
            const outerAbs = sd < 0 ? s.kerbOuterL : s.kerbOuterR;
            const bankEdgeY = s.pos.y + Math.sin(s.bankRad || 0) * (sd * s.halfW);

            const ix = s.pos.x + s.right.x * (sd * innerAbs);
            const iz = s.pos.z + s.right.z * (sd * innerAbs);
            const ox = s.pos.x + s.right.x * (sd * outerAbs);
            const oz = s.pos.z + s.right.z * (sd * outerAbs);
            const iy = bankEdgeY + 0.038;
            const oy = bankEdgeY + 0.072;
            const v = s.dist / 3.4;

            if (sd > 0) {
              pos.push(ix, iy, iz, ox, oy, oz);
              uvs.push(0, v, 1, v);
            } else {
              pos.push(ox, oy, oz, ix, iy, iz);
              uvs.push(1, v, 0, v);
            }

            if (vOff > runStartIdx) {
              const b = (vOff - 1) * 2;
              idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
            }
            vOff++;
          } else {
            inStrip = false;
          }
        }
      }

      if (idx.length) {
        this._buildStaticMesh(scene, "trkProcKerbs", pos, uvs, idx, kMat, true);
      }
    }

    _hasKerbAt(dist, side) {
      const zones = (this.currentSpec && this.currentSpec.kerbZones) || [];
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (z[2] === side && dist >= z[0] && dist <= z[1]) return true;
      }
      return false;
    }

    _buildSamples(ctr, wd, bk, lf, rt) {
      const n = ctr.length;
      let td = 0;
      const ds = [0];
      for (let i = 1; i < n; i++) {
        td += BABYLON.Vector3.Distance(ctr[i - 1], ctr[i]);
        ds.push(td);
      }
      td += BABYLON.Vector3.Distance(ctr[n - 1], ctr[0]);
      this.totalLength = td;

      let mX = Infinity, MX = -Infinity, mZ = Infinity, MZ = -Infinity;
      this.samples = [];
      for (let i = 0; i < n; i++) {
        const pv = ctr[(i - 1 + n) % n];
        const cu = ctr[i];
        const nx = ctr[(i + 1) % n];
        const tan = nx.subtract(pv).normalize();
        const fT = new BABYLON.Vector3(tan.x, 0, tan.z).normalize();
        const r = BABYLON.Vector3.Cross(BABYLON.Axis.Y, fT).normalize();
        const dM = ds[i];
        const wM = wd ? wd[i] : this.roadWidth;
        const hw = wM * 0.5;

        this.samples.push({
          t: i / n,
          dist: dM,
          halfW: hw,
          barrierL: hw + 8.5,
          barrierR: hw + 8.5,
          isTecProL: false,
          isTecProR: false,
          bankRad: bk ? clamp(bk[i], -0.18, 0.18) : 0,
          slopeRad: -Math.asin(clamp(tan.y, -0.35, 0.35)),
          hasKerbL: this._hasKerbAt(dM, -1),
          hasKerbR: this._hasKerbAt(dM, 1),
          kerbInnerL: hw - 0.35,
          kerbOuterL: hw + this.kerbWidth,
          kerbInnerR: hw - 0.35,
          kerbOuterR: hw + this.kerbWidth,
          hasGravelL: false,
          gravelInnerL: 99,
          gravelOuterL: 99,
          hasGravelR: false,
          gravelInnerR: 99,
          gravelOuterR: 99,
          hasPit: false,
          pitSide: 1,
          pitInner: 99,
          pitOuter: 99,
          hasPitWall: false,
          hasPitGarage: false,
          pitWallLat: 99,
          inPitSpeedZone: false,
          isPitEntryFunnel: false,
          isPitExitFunnel: false,
          isPitBox: false,
          racingLat: 0,
          grooveLat: 0,
          rubberLoad: 0.4,
          cornerDir: 0,
          isApex: false,
          targetKmh: 325,
          cornerKmh: 325,
          mustBrake: false,
          aiMaxArrivalKmh: 325,
          pos: cu,
          posL: lf ? lf[i] : null,
          posR: rt ? rt[i] : null,
          tangent: tan,
          flatTan: fT,
          right: r
        });

        if (cu.x < mX) mX = cu.x;
        if (cu.x > MX) MX = cu.x;
        if (cu.z < mZ) mZ = cu.z;
        if (cu.z > MZ) MZ = cu.z;
      }
      this.bounds = { minX: mX, maxX: MX, minZ: mZ, maxZ: MZ };
    }

    _computeBarrierProfile() {
      const sm = this.samples;
      const n = sm.length;
      if (!n) return;

      const tl = this.totalLength || 5793;
      const isMonza = !this.currentSpec || this.currentSpec.id === "monza_gp";
      const gZones = (!isMonza && this.currentSpec && Array.isArray(this.currentSpec.gravelZones))
        ? this.currentSpec.gravelZones
        : [];
      const rL = new Float32Array(n);
      const rR = new Float32Array(n);
      const tL = new Float32Array(n);
      const tR = new Float32Array(n);

      for (let i = 0; i < n; i++) {
        const s = sm[i];
        const d = s.dist;
        let oL = 6.6, oR = 6.6, tl_ = false, tr_ = false;
        if (isMonza) {
          if (d >= 750 && d <= 940)   { oL = 11.8; tl_ = true; }
          if (d >= 1840 && d <= 2030) { oR = 11.2; tr_ = true; }
          if (d >= 2165 && d <= 2365) { oL = 10.6; tl_ = true; }
          if (d >= 2475 && d <= 2670) { oL = 10.6; tl_ = true; }
          if (d >= 3900 && d <= 4150) { oR = 11.5; tr_ = true; }
          if (d >= 4965 && d <= 5435) { oL = 13.5; tl_ = true; }
        } else {
          for (let g = 0; g < gZones.length; g++) {
            const gz = gZones[g];
            if (d >= gz.distStart - 25 && d <= gz.distEnd + 25) {
              const wide = Math.max(10.5, (gz.widthM || 7.5) + 3.2);
              if (gz.side < 0) { oL = Math.max(oL, wide); tl_ = true; }
              else             { oR = Math.max(oR, wide); tr_ = true; }
            }
          }
        }
        if (!s.hasPit && (d < 250 || d > tl - 210)) oR = 3.4;

        let bL = s.halfW + oL;
        let bR = s.halfW + oR;

        if (s.hasPit) {
          const extra = (s.isPitEntryFunnel || s.isPitExitFunnel) ? 4.2 : 1.05;
          if (s.pitSide > 0) bR = Math.max(bR, s.pitOuter + extra);
          else bL = Math.max(bL, s.pitOuter + extra);
        }

        rL[i] = bL;
        rR[i] = bR;
        s.isTecProL = tl_;
        s.isTecProR = tr_;
      }

      for (let p = 0; p < 6; p++) {
        for (let i = 0; i < n; i++) {
          const ip = (i - 1 + n) % n;
          const nx = (i + 1) % n;
          tL[i] = rL[ip] * 0.25 + rL[i] * 0.5 + rL[nx] * 0.25;
          tR[i] = rR[ip] * 0.25 + rR[i] * 0.5 + rR[nx] * 0.25;
        }
        rL.set(tL);
        rR.set(tR);
      }

      for (let i = 0; i < n; i++) {
        const s = sm[i];
        if (s.hasPit) {
          const minClear = (s.isPitEntryFunnel || s.isPitExitFunnel) ? 3.6 : 0.85;
          if (s.pitSide > 0) rR[i] = Math.max(rR[i], s.pitOuter + minClear);
          else rL[i] = Math.max(rL[i], s.pitOuter + minClear);
        }
        s.barrierL = rL[i];
        s.barrierR = rR[i];
      }

      // Acoplamiento físico 1:1 con camas de grava/arena (mismas cotas exactas que TrackSceneryBuilder.js)
      const allGravel = (this.currentSpec && Array.isArray(this.currentSpec.gravelZones) && this.currentSpec.gravelZones.length)
        ? this.currentSpec.gravelZones
        : [];
      for (let i = 0; i < n; i++) {
        const s = sm[i];
        s.hasGravelL = false; s.gravelInnerL = 99; s.gravelOuterL = 99;
        s.hasGravelR = false; s.gravelInnerR = 99; s.gravelOuterR = 99;
        for (let g = 0; g < allGravel.length; g++) {
          const gz = allGravel[g];
          if (s.dist < gz.distStart || s.dist > gz.distEnd) continue;
          if (s.hasPit && s.pitSide === gz.side) continue;
          const hw = Number.isFinite(s.halfW) ? s.halfW : 6.5;
          const bLat = gz.side < 0 ? s.barrierL : s.barrierR;
          const innerAbs = hw + 1.95;
          const outerAbs = Math.max(innerAbs + 2.0, Math.min(bLat - 0.25, innerAbs + (gz.widthM || 7.5)));
          if (gz.side < 0) {
            s.hasGravelL = true;
            s.gravelInnerL = Math.min(s.gravelInnerL, innerAbs);
            s.gravelOuterL = s.gravelOuterL < 90 ? Math.max(s.gravelOuterL, outerAbs) : outerAbs;
          } else {
            s.hasGravelR = true;
            s.gravelInnerR = Math.min(s.gravelInnerR, innerAbs);
            s.gravelOuterR = s.gravelOuterR < 90 ? Math.max(s.gravelOuterR, outerAbs) : outerAbs;
          }
        }
      }
    }

    // =========================================================================
    // TRAZADA IA PREDICTIVA CON PERFIL FÍSICO REAL DE CURVATURA Y FRENADO
    // =========================================================================
    _validateRacingLineSpeeds() {
      const sm = this.samples;
      const n = sm.length;
      if (n < 16) return;

      const tl = this.totalLength || 5793;
      const avgStepM = Math.max(1.0, tl / n);
      const winSteps = clamp(Math.round(18.0 / avgStepM), 2, 12);

      const vs = this.activeVehicleSpec;
      const muFront = (vs && vs.tires && vs.tires.front && vs.tires.front.peakGripMu) || 1.09;
      const maxKmh = (vs && vs.aero && vs.aero.maxSpeedKmhTarget) || 326;
      const aLatMax = clamp(muFront * 9.81 * 0.90, 9.0, 14.0);
      const aBrake  = clamp(muFront * 9.81 * 0.88, 8.8, 13.5);

      const cornerV = new Float32Array(n);
      const targetV = new Float32Array(n);
      const maxV = maxKmh / 3.6;

      for (let i = 0; i < n; i++) {
        const sPrev = sm[(i - winSteps + n) % n];
        const sNext = sm[(i + winSteps) % n];
        const dot = clamp(sPrev.flatTan.x * sNext.flatTan.x + sPrev.flatTan.z * sNext.flatTan.z, -1, 1);
        const dAng = Math.acos(dot);
        const chordM = Math.max(4.0, 2 * winSteps * avgStepM);
        const kappa = dAng / chordM;

        const physV = kappa > 0.0012
          ? clamp(Math.sqrt(aLatMax / kappa), 14.5, maxV)
          : maxV;

        const optCornerV = Number.isFinite(sm[i].cornerKmh) ? (sm[i].cornerKmh / 3.6) : maxV;
        const optTargetV = Number.isFinite(sm[i].targetKmh) ? (sm[i].targetKmh / 3.6) : maxV;
        const cV = Math.min(physV, optCornerV);
        cornerV[i] = cV;
        targetV[i] = Math.min(cV, optTargetV);
      }

      const tmp = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        tmp[i] = cornerV[(i - 1 + n) % n] * 0.25 + cornerV[i] * 0.50 + cornerV[(i + 1) % n] * 0.25;
      }
      for (let i = 0; i < n; i++) {
        cornerV[i] = tmp[i];
        targetV[i] = Math.min(targetV[i], cornerV[i]);
      }

      for (let pass = 0; pass < 2; pass++) {
        for (let i = n - 1; i >= 0; i--) {
          const iNext = (i + 1) % n;
          const vNext = targetV[iNext];
          const vBrake = Math.sqrt(vNext * vNext + 2.0 * aBrake * avgStepM);
          if (vBrake < targetV[i]) targetV[i] = vBrake;
        }
      }

      for (let i = 0; i < n; i++) {
        const s = sm[i];
        s.cornerKmh = Math.round(cornerV[i] * 3.6);
        s.targetKmh = Math.round(targetV[i] * 3.6);
        const isLocalMin = cornerV[i] <= cornerV[(i - 1 + n) % n] && cornerV[i] <= cornerV[(i + 1) % n] && s.cornerKmh < 185;
        if (isLocalMin) s.isApex = true;
      }
    }

    computeAdaptiveRacingLine(vs) {
      this.activeVehicleSpec = vs || this.activeVehicleSpec;
      if (this.samples.length && GT.RacingLineOptimizer && typeof GT.RacingLineOptimizer.solve === "function") {
        const res = GT.RacingLineOptimizer.solve(this.samples, this.totalLength, this.activeVehicleSpec);
        this.aiOptimalLapSec = (res && res.optimalLapSec) || 0;
      }
      this._validateRacingLineSpeeds();
    }

    _recGear(kmh) {
      const dt = this.activeVehicleSpec && this.activeVehicleSpec.drivetrain;
      const eg = this.activeVehicleSpec && this.activeVehicleSpec.engine;
      if (!dt || !dt.gearRatios || !dt.gearRatios.length) {
        return clamp(Math.ceil(kmh / 55), 1, 5);
      }
      const rW = (this.activeVehicleSpec.wheels && this.activeVehicleSpec.wheels[2] && this.activeVehicleSpec.wheels[2].radiusM) || 0.335;
      const wr = (Math.max(7, kmh / 3.6) / (Math.PI * 2 * rW)) * 60;
      const redline = (eg && eg.redlineRpm) || 7600;
      const id = redline * 0.65;
      let bg = 1, bd = Infinity;
      for (let g = 0; g < dt.gearRatios.length; g++) {
        const rpm = wr * dt.gearRatios[g] * dt.finalDrive;
        if (rpm > redline * 0.90) continue;
        const df = Math.abs(rpm - id);
        if (df < bd) { bd = df; bg = g + 1; }
      }
      return bg;
    }

    _buildRacingLineDots(scene) {
      if (!this.samples.length) return;
      const cnt = this._dotCount;

      const dt = new BABYLON.DynamicTexture("gtRaceDotTex", { width: 128, height: 128 }, scene, true);
      const c = dt.getContext();
      c.clearRect(0, 0, 128, 128);
      c.save();
      c.shadowColor = "rgba(255, 255, 255, 0.90)";
      c.shadowBlur = 14;
      c.fillStyle = "rgba(255, 255, 255, 0.98)";
      c.beginPath();
      c.moveTo(64, 14);
      c.lineTo(116, 72);
      c.lineTo(94, 96);
      c.lineTo(64, 62);
      c.lineTo(34, 96);
      c.lineTo(12, 72);
      c.closePath();
      c.fill();
      c.restore();
      dt.hasAlpha = true;
      dt.update();
      this._upgradeTexture(dt, 4);

      const pos = new Float32Array(cnt * 12);
      const nrm = new Float32Array(cnt * 12);
      const uvs = new Float32Array(cnt * 8);
      const col = new Float32Array(cnt * 16);
      const idx = [];

      for (let i = 0; i < cnt; i++) {
        for (let k = 0; k < 4; k++) {
          const no = i * 12 + k * 3;
          nrm[no] = 0; nrm[no + 1] = 1; nrm[no + 2] = 0;
          const co = i * 16 + k * 4;
          col[co] = 1; col[co + 1] = 1; col[co + 2] = 1; col[co + 3] = 1;
        }
        uvs.set([0, 1, 1, 1, 1, 0, 0, 0], i * 8);
        const b = i * 4;
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }

      const mesh = new BABYLON.Mesh("trk_racing_dots", scene);
      mesh.setVerticesData(BABYLON.VertexBuffer.PositionKind, pos, true);
      mesh.setVerticesData(BABYLON.VertexBuffer.NormalKind, nrm, false);
      mesh.setVerticesData(BABYLON.VertexBuffer.UVKind, uvs, false);
      mesh.setVerticesData(BABYLON.VertexBuffer.ColorKind, col, true);
      mesh.setIndices(idx);

      const mat = new BABYLON.PBRMaterial("gtRaceDotMat", scene);
      mat.unlit = true;
      mat.albedoTexture = dt;
      mat.albedoColor = BABYLON.Color3.White();
      mat.useAlphaFromAlbedoTexture = true;
      mat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      mat.backFaceCulling = false;
      mat.disableDepthWrite = true;
      mat.zOffset = -5.0;

      mesh.material = mat;
      mesh.useVertexColors = true;
      mesh.hasVertexAlpha = true;
      mesh.alphaIndex = 120;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.isPickable = false;
      mesh.parent = this.trackRoot;

      this._dotMesh = mesh;
      this._dotPositions = pos;
      this._dotColors = col;
    }

    updateRacingLine(cd, ck, vis = true) {
      const al = this._brakeAlert;
      const sm = this.samples;
      al.active = false;
      al.level = "none";
      al.overspeedKmh = 0;
      al.apexDir = 0;
      al.apexDistM = 999;

      if (!this._dotMesh || !sm.length) return al;
      const show = !!vis;
      this._dotMesh.isVisible = show;
      this._dotMesh.setEnabled(show);
      if (!show) return al;

      const n = sm.length;
      const tl = this.totalLength || 5793;
      const vCar = Math.max(0, ck) / 3.6;

      let maxReqDecel = 0;
      let critAheadM = 999;
      let critTargetKmh = 320;
      let nearestBrakeDist = 999;
      let bestApexDist = 999;
      let bestApexSide = 0;
      let minCurveKmhAhead = 999;
      let minCurveDistAhead = 999;

      if (ck > 38) {
        const scanMaxM = clamp((vCar * vCar) / (2.0 * 4.8) + 65.0, 95.0, 290.0);
        for (let ah = 10.0; ah <= scanMaxM; ah += 6.0) {
          const wr = (((cd + ah) % tl) + tl) % tl;
          const idx = Math.floor((wr / tl) * n) % n;
          const s = sm[idx];
          if (!s) continue;

          if (s.isApex && ah > 8.0 && ah < bestApexDist) {
            bestApexDist = ah;
            bestApexSide = s.racingLat >= 0 ? 1 : -1;
          }

          const nodeKmh = Math.min(
            Number.isFinite(s.targetKmh) ? s.targetKmh : 320,
            Number.isFinite(s.cornerKmh) ? s.cornerKmh : 320
          );
          if (ah <= 115.0 && nodeKmh < minCurveKmhAhead) {
            minCurveKmhAhead = nodeKmh;
            minCurveDistAhead = ah;
          }

          const vNode = Math.max(6.0, nodeKmh / 3.6);
          if (vCar > vNode + 2.0) {
            const effDist = Math.max(6.0, ah - 6.0);
            const reqDecel = (vCar * vCar - vNode * vNode) / (2.0 * effDist);
            if (reqDecel > maxReqDecel) {
              maxReqDecel = reqDecel;
              critAheadM = ah;
              critTargetKmh = nodeKmh;
            }
            if (reqDecel >= 4.6 && ah < nearestBrakeDist) {
              nearestBrakeDist = ah;
            }
          }
        }
      }

      // Refuerzo de zona de frenado si hay una chicana/curva lenta a menos de 95 m con >= 18 km/h de exceso
      const nearCornerExcess = (minCurveDistAhead <= 95.0 && (ck - minCurveKmhAhead) >= 18.0)
        ? clamp(((ck - minCurveKmhAhead) - 14.0) / 28.0 * 7.5, 0.0, 7.5)
        : 0.0;
      const effDecel = Math.max(maxReqDecel, nearCornerExcess);
      if (nearCornerExcess > maxReqDecel) {
        critAheadM = minCurveDistAhead;
        critTargetKmh = minCurveKmhAhead;
      }

      let trueApexKmh = critTargetKmh;
      if (effDecel >= 4.2 && critAheadM < 900) {
        const apexStart = Math.max(6.0, critAheadM - 12.0);
        const apexEnd = critAheadM + 72.0;
        for (let ah = apexStart; ah <= apexEnd; ah += 6.0) {
          const wr = (((cd + ah) % tl) + tl) % tl;
          const idx = Math.floor((wr / tl) * n) % n;
          const s = sm[idx];
          if (!s) continue;
          const kMin = Math.min(
            Number.isFinite(s.targetKmh) ? s.targetKmh : 320,
            Number.isFinite(s.cornerKmh) ? s.cornerKmh : 320
          );
          if (kMin < trueApexKmh) trueApexKmh = kMin;
        }
      }

      const cnt = this._dotCount;
      const pos = this._dotPositions;
      const col = this._dotColors;
      const sp = 6.5;
      const bi = Math.floor(cd / sp) + 1;
      const pl = 0.5 + 0.5 * Math.sin(performance.now() * 0.015);
      const globalBrakeUrgency = clamp((effDecel - 4.0) / 6.2, 0.0, 1.0);

      for (let i = 0; i < cnt; i++) {
        const da = (bi + i) * sp;
        const ah = da - cd;
        const wr = ((da % tl) + tl) % tl;
        const fi = (wr / tl) * n;
        const i0 = Math.floor(fi) % n;
        const i1 = (i0 + 1) % n;
        const fr = fi - Math.floor(fi);
        const s0 = sm[i0];
        const s1 = sm[i1];
        const lat = s0.racingLat + (s1.racingLat - s0.racingLat) * fr;
        const rx = s0.right.x, rz = s0.right.z;
        const fx = s0.flatTan.x, fz = s0.flatTan.z;

        const cx = s0.pos.x + (s1.pos.x - s0.pos.x) * fr + rx * lat;
        const cz = s0.pos.z + (s1.pos.z - s0.pos.z) * fr + rz * lat;
        const cy = s0.pos.y + (s1.pos.y - s0.pos.y) * fr + Math.sin(s0.bankRad) * lat + 0.13;

        const tk = Math.min(
          s0.targetKmh + (s1.targetKmh - s0.targetKmh) * fr,
          (s0.cornerKmh || 320) + ((s1.cornerKmh || 320) - (s0.cornerKmh || 320)) * fr
        );
        const vTk = Math.max(6.0, tk / 3.6);
        const localReqDecel = (vCar > vTk + 2.0)
          ? ((vCar * vCar - vTk * vTk) / (2.0 * Math.max(6.0, ah)))
          : 0.0;
        const inUpcomingBrakeZone = (globalBrakeUrgency > 0.08) && (ah <= critAheadM + 16.0) && (ah >= nearestBrakeDist - 46.0);
        const brakeHeat = Math.max(
          clamp((ck - tk + 12) / 28, 0.0, 1.0),
          clamp((localReqDecel - 4.2) / 5.6, 0.0, 1.0),
          inUpcomingBrakeZone ? globalBrakeUrgency : 0.0
        );
        const nA = s0.isApex || s1.isApex || sm[(i0 + 1) % n].isApex;

        const fn = clamp((ah - 2.0) / 8.0, 0, 1);
        const ff = clamp((cnt * sp - ah) / 38, 0, 1);
        const bf = fn * ff;
        let r, g, b, a, rdW, rdL;

        if (brakeHeat > 0.52) {
          const sv = clamp((brakeHeat - 0.52) / 0.48, 0, 1);
          r = 1.0; g = 0.22 * (1 - sv) + 0.04 * sv; b = 0.05;
          a = Math.min(0.98, bf * (0.88 + 0.10 * pl));
          rdW = (0.90 + sv * 0.20 + pl * 0.06 * sv) * (0.65 + 0.35 * fn);
          rdL = rdW * 1.15;
        } else if (nA && brakeHeat < 0.38) {
          r = 0.12; g = 0.94; b = 1.0;
          a = Math.min(0.95, bf * (0.86 + 0.12 * pl));
          rdW = (0.88 + 0.08 * pl) * (0.62 + 0.38 * fn);
          rdL = rdW * 1.12;
        } else if (brakeHeat > 0.10) {
          const u = clamp((brakeHeat - 0.10) / 0.42, 0, 1);
          r = 0.16 + 0.84 * u; g = 0.92 - 0.18 * u; b = 0.42 * (1 - u) + 0.05 * u;
          a = bf * (0.76 + 0.20 * u);
          rdW = (0.76 + 0.14 * u) * (0.60 + 0.40 * fn);
          rdL = rdW * 1.10;
        } else {
          r = 0.16; g = 0.94; b = 0.48;
          a = bf * 0.78;
          rdW = 0.74 * (0.58 + 0.42 * fn);
          rdL = rdW * 1.08;
        }

        const p = i * 12;
        const cc = i * 16;
        pos[p]      = cx - rx * rdW - fx * rdL; pos[p + 1]  = cy; pos[p + 2]  = cz - rz * rdW - fz * rdL;
        pos[p + 3]  = cx + rx * rdW - fx * rdL; pos[p + 4]  = cy; pos[p + 5]  = cz + rz * rdW - fz * rdL;
        pos[p + 6]  = cx + rx * rdW + fx * rdL; pos[p + 7]  = cy; pos[p + 8]  = cz + rz * rdW + fz * rdL;
        pos[p + 9]  = cx - rx * rdW + fx * rdL; pos[p + 10] = cy; pos[p + 11] = cz - rz * rdW + fz * rdL;

        for (let k = 0; k < 4; k++) {
          col[cc + k * 4]     = r;
          col[cc + k * 4 + 1] = g;
          col[cc + k * 4 + 2] = b;
          col[cc + k * 4 + 3] = a;
        }
      }

      this._dotMesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, pos, false, false);
      this._dotMesh.updateVerticesData(BABYLON.VertexBuffer.ColorKind, col, false, false);

      if (ck > 38 && effDecel >= 4.2) {
        al.apexDir = bestApexSide;
        al.apexDistM = Math.round(bestApexDist);
        al.active = true;
        if (effDecel >= 10.5) al.level = "danger";
        else if (effDecel >= 7.0) al.level = "brake";
        else al.level = "prepare";

        al.overspeedKmh = Math.max(0, Math.round(ck - trueApexKmh));
        al.targetKmh = Math.round(critTargetKmh);
        al.cornerKmh = Math.max(45, Math.round(trueApexKmh / 5) * 5);
        al.distToBrakeM = Math.round(nearestBrakeDist < 900 ? nearestBrakeDist : critAheadM);
        al.recGear = this._recGear(al.cornerKmh);
      }
      return al;
    }

    // =========================================================================
    // BANQUINAS INTERIORES CONTINUAS PARA CIRCUITOS PROCEDURALES (CERO HUECOS EN DESNIVEL)
    // =========================================================================
    _buildProceduralVergeBySector(scene, spec) {
      const sm = this.samples;
      const n = sm.length;
      if (n < 10 || !this._sectors.length) return;

      const mat = new BABYLON.PBRMaterial("gtProcVergeMat", scene);
      mat.albedoTexture = this._createOrganicGrassTexture(scene, "gtProcVergeTex", spec.environment && spec.environment.groundColor);
      mat.metallic = 0.0;
      mat.roughness = 0.96;
      mat.environmentIntensity = 0.42;
      mat.backFaceCulling = false;

      if (mat.detailMap) {
        mat.detailMap.texture = this._getGrassDetailMap(scene);
        mat.detailMap.isEnabled = true;
        mat.detailMap.diffuseBlendLevel = 0.34;
        mat.detailMap.bumpLevel = 0.38;
        mat.detailMap.roughnessBlendLevel = 0.14;
      }

      const tileM = 10.0;
      const st = Math.max(1, Math.floor(n / 420));
      for (let si = 0; si < this._sectors.length; si++) {
        const sec = this._sectors[si];
        const kStart = sec.i0;
        const kEnd = (si === this._sectors.length - 1) ? n : Math.min(n, sec.i1 + st);

        for (const sd of [-1, 1]) {
          const pos = [], uvs = [], idx = [];
          let rw = 0;
          for (let k = kStart; k <= kEnd; k += st) {
            const kk = Math.min(k, kEnd);
            const s = sm[kk % n];
            const bankEdgeY = s.pos.y + Math.sin(s.bankRad || 0) * (sd * s.halfW);
            const bD = sd < 0 ? s.barrierL : s.barrierR;
            const inPitHere = s.hasPit && s.pitSide === sd;
            const dIn = inPitHere ? Math.max(s.halfW + 0.5, s.pitOuter - 0.3) : Math.max(2.0, s.halfW - 0.30);
            const dOut = Math.max(dIn + 1.5, bD + 1.2);
            const yIn = bankEdgeY - 0.025;
            const yOut = s.pos.y - 0.14;
            const v = (kk === n ? this.totalLength : s.dist) / tileM;

            pos.push(
              s.pos.x + s.right.x * sd * dIn,  yIn,  s.pos.z + s.right.z * sd * dIn,
              s.pos.x + s.right.x * sd * dOut, yOut, s.pos.z + s.right.z * sd * dOut
            );
            uvs.push(dIn / tileM, v, dOut / tileM, v);

            if (rw > 0) {
              const p0 = (rw - 1) * 2;
              const p1 = rw * 2;
              if (sd > 0) idx.push(p0, p0 + 1, p1, p1, p0 + 1, p1 + 1);
              else        idx.push(p0, p1, p0 + 1, p1, p1 + 1, p0 + 1);
            }
            rw++;
            if (kk === kEnd) break;
          }
          if (idx.length) {
            const m = this._buildStaticMesh(scene, `trkVerge_S${si}_${sd < 0 ? "L" : "R"}`, pos, uvs, idx, mat, true);
            this._registerSectorMesh(si, m);
          }
        }
      }
    }

    // =========================================================================
    // CONSTRUCCIÓN SEGMENTADA POR SECTORES (TALUDES 1:1, ARMCO, TECPRO, PROPS Y ÁRBOLES)
    // =========================================================================
    _buildTerrainEmbankmentBySector(scene, spec) {
      const sm = this.samples;
      const n = sm.length;
      if (n < 10 || !this._sectors.length) return;

      let minY = 0;
      for (let i = 0; i < n; i++) {
        if (sm[i].pos.y < minY) minY = sm[i].pos.y;
      }
      const floorY = Math.min(-0.50, minY - 0.60);

      const mat = new BABYLON.PBRMaterial("gtEmbMat", scene);
      mat.albedoTexture = this._createOrganicGrassTexture(scene, "gtEmbTex", spec.environment && spec.environment.groundColor);
      mat.metallic = 0.0;
      mat.roughness = 0.96;
      mat.environmentIntensity = 0.42;
      mat.backFaceCulling = false;

      if (mat.detailMap) {
        mat.detailMap.texture = this._getGrassDetailMap(scene);
        mat.detailMap.isEnabled = true;
        mat.detailMap.diffuseBlendLevel = 0.36;
        mat.detailMap.bumpLevel = 0.40;
        mat.detailMap.roughnessBlendLevel = 0.14;
      }

      const tileM = 10.0;
      const st = Math.max(1, Math.floor(n / 360));
      for (let si = 0; si < this._sectors.length; si++) {
        const sec = this._sectors[si];
        const kStart = sec.i0;
        const kEnd = (si === this._sectors.length - 1) ? n : Math.min(n, sec.i1 + st);

        for (const sd of [-1, 1]) {
          const pos = [], uvs = [], idx = [];
          let rw = 0;
          for (let k = kStart; k <= kEnd; k += st) {
            const kk = Math.min(k, kEnd);
            const s = sm[kk % n];
            const bD = sd < 0 ? s.barrierL : s.barrierR;
            const pitOuterEdge = (s.hasPit && s.pitSide === sd) ? (s.pitOuter + 1.2) : (s.halfW + 1.2);
            const d0 = Math.max(pitOuterEdge, bD - 1.0);
            const d1 = d0 + 24.0;
            const d2 = d0 + 78.0;
            const y0 = s.pos.y - 0.14;
            const y1 = Math.min(y0 - 0.45, Math.max(floorY + 0.10, y0 * 0.55));
            const v = (kk === n ? this.totalLength : s.dist) / tileM;
            const u0 = d0 / tileM;
            const u1 = d1 / tileM;
            const u2 = d2 / tileM;

            pos.push(
              s.pos.x + s.right.x * sd * d0, y0,     s.pos.z + s.right.z * sd * d0,
              s.pos.x + s.right.x * sd * d1, y1,     s.pos.z + s.right.z * sd * d1,
              s.pos.x + s.right.x * sd * d2, floorY, s.pos.z + s.right.z * sd * d2
            );
            uvs.push(u0, v, u1, v, u2, v);

            if (rw > 0) {
              const p0 = (rw - 1) * 3;
              const p1 = rw * 3;
              // Winding a mano izquierda Babylon para normales hacia arriba (+Y), elimina el terreno negro detrás de guardarraíls
              if (sd > 0) idx.push(p0, p0 + 1, p1, p1, p0 + 1, p1 + 1, p0 + 1, p0 + 2, p1 + 1, p1 + 1, p0 + 2, p1 + 2);
              else        idx.push(p0, p1, p0 + 1, p1, p1 + 1, p0 + 1, p0 + 1, p1 + 1, p0 + 2, p1 + 1, p1 + 2, p0 + 2);
            }
            rw++;
            if (kk === kEnd) break;
          }
          if (idx.length) {
            const m = this._buildStaticMesh(scene, `trkEmb_S${si}_${sd < 0 ? "L" : "R"}`, pos, uvs, idx, mat, true);
            this._registerSectorMesh(si, m);
          }
        }
      }
    }

    _buildGuardrailsAndTecProBySector(scene) {
      const sm = this.samples;
      const n = sm.length;
      if (n < 10 || !this._sectors.length) return;

      const aT = new BABYLON.DynamicTexture("gtArmcoTex", { width: 128, height: 64 }, scene, true);
      const ag = aT.getContext();
      const gg = ag.createLinearGradient(0, 0, 0, 64);
      for (const [p, c] of [[0, "#aeb5be"], [0.18, "#e2e7ed"], [0.36, "#6f7782"], [0.5, "#c8cfd8"], [0.64, "#67707b"], [0.84, "#dce2e8"], [1, "#7c848f"]]) {
        gg.addColorStop(p, c);
      }
      ag.fillStyle = gg;
      ag.fillRect(0, 0, 128, 64);
      ag.fillStyle = "rgba(35,40,48,0.45)";
      ag.fillRect(63, 0, 2, 64);
      aT.update(true);
      this._upgradeTexture(aT, 4);

      const aM = new BABYLON.PBRMaterial("gtArmco3DMat", scene);
      aM.albedoTexture = aT;
      aM.metallic = 0.72;
      aM.roughness = 0.42;
      aM.environmentIntensity = 0.82;
      aM.backFaceCulling = false;

      const pM = new BABYLON.PBRMaterial("gtArmcoPostMat", scene);
      pM.albedoColor = new BABYLON.Color3(0.32, 0.35, 0.39);
      pM.metallic = 0.76;
      pM.roughness = 0.48;
      pM.environmentIntensity = 0.72;
      pM.backFaceCulling = false;

      const tT = new BABYLON.DynamicTexture("gtTecProTex", { width: 128, height: 32 }, scene, true);
      const tg = tT.getContext();
      tg.fillStyle = "#d91e28";
      tg.fillRect(0, 0, 64, 32);
      tg.fillStyle = "#f2f4f7";
      tg.fillRect(64, 0, 64, 32);
      tg.fillStyle = "rgba(0,0,0,0.22)";
      tg.fillRect(0, 26, 128, 6);
      tT.update(true);
      this._upgradeTexture(tT, 4);

      const tM = new BABYLON.PBRMaterial("gtTecProMat", scene);
      tM.albedoTexture = tT;
      tM.metallic = 0.04;
      tM.roughness = 0.58;
      tM.environmentIntensity = 0.65;
      tM.backFaceCulling = false;

      const pushQuad = (pa, ua, ia, q0, q1, q2, q3, u0, u1, v0, v1) => {
        const b = pa.length / 3;
        pa.push(q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], q2[0], q2[1], q2[2], q3[0], q3[1], q3[2]);
        if (ua) ua.push(u0, v0, u1, v0, u1, v1, u0, v1);
        ia.push(b, b + 1, b + 2, b, b + 2, b + 3);
      };

      const addPost = (pP, pI, cx, yb, cz, tx, tz, rx, rz) => {
        const h = 0.08, ht = yb + 1.08, hb = yb - 0.30;
        const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ([
          [cx + rx * h * a + tx * h * b, hb, cz + rz * h * a + tz * h * b],
          [cx + rx * h * a + tx * h * b, ht, cz + rz * h * a + tz * h * b]
        ]));
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          pushQuad(pP, null, pI, cs[i][0], cs[j][0], cs[j][1], cs[i][1]);
        }
      };

      const st = Math.max(1, Math.floor(n / 640));
      for (let si = 0; si < this._sectors.length; si++) {
        const sec = this._sectors[si];
        const kStart = sec.i0;
        const kEnd = (si === this._sectors.length - 1) ? n : Math.min(n, sec.i1 + st);

        const aP = [], aU = [], aI = [];
        const pP = [], pI = [];
        const tP = [], tU = [], tI = [];

        for (const sd of [-1, 1]) {
          let pv = null;
          let pt = null;
          let lp = -999;

          for (let k = kStart; k <= kEnd; k += st) {
            const kk = Math.min(k, kEnd);
            const s = sm[kk % n];
            if (s.hasPit && s.hasPitGarage && s.pitSide === sd) {
              pv = null;
              pt = null;
              if (kk === kEnd) break;
              continue;
            }

            const d = kk === n ? this.totalLength : s.dist;
            const dI = sd < 0 ? s.barrierL : s.barrierR;
            const dO = dI + 0.22;
            const yG = s.pos.y - 0.05;
            const ix = s.pos.x + s.right.x * sd * dI;
            const iz = s.pos.z + s.right.z * sd * dI;
            const ox = s.pos.x + s.right.x * sd * dO;
            const oz = s.pos.z + s.right.z * sd * dO;

            const cu = {
              ib: [ix, yG + 0.22, iz], it: [ix, yG + 1.05, iz],
              ob: [ox, yG + 0.22, oz], ot: [ox, yG + 1.05, oz],
              u: d / 4.2
            };
            if (pv) {
              pushQuad(aP, aU, aI, pv.ib, cu.ib, cu.it, pv.it, pv.u, cu.u, 1, 0);
              if (sd > 0) pushQuad(aP, aU, aI, pv.it, pv.ot, cu.ot, cu.it, pv.u, cu.u, 0, 0.25);
              else        pushQuad(aP, aU, aI, pv.it, cu.it, cu.ot, pv.ot, pv.u, cu.u, 0, 0.25);
              pushQuad(aP, aU, aI, cu.ob, pv.ob, pv.ot, cu.ot, cu.u, pv.u, 1, 0);
            }
            pv = cu;

            if (d - lp >= 10 && kk < n) {
              addPost(pP, pI, s.pos.x + s.right.x * sd * (dO + 0.04), yG, s.pos.z + s.right.z * sd * (dO + 0.04), s.flatTan.x, s.flatTan.z, s.right.x, s.right.z);
              lp = d;
            }

            if (sd < 0 ? s.isTecProL : s.isTecProR) {
              const db = dI - 0.15;
              const df = db - 0.65;
              const fx = s.pos.x + s.right.x * sd * df;
              const fz = s.pos.z + s.right.z * sd * df;
              const bx = s.pos.x + s.right.x * sd * db;
              const bz = s.pos.z + s.right.z * sd * db;
              const tc = { fb: [fx, yG, fz], ft: [fx, yG + 1.02, fz], bt: [bx, yG + 1.02, bz], u: d / 3.2 };
              if (pt) {
                pushQuad(tP, tU, tI, pt.fb, tc.fb, tc.ft, pt.ft, pt.u, tc.u, 1, 0);
                pushQuad(tP, tU, tI, pt.ft, tc.ft, tc.bt, pt.bt, pt.u, tc.u, 0, 0.4);
              }
              pt = tc;
            } else {
              pt = null;
            }

            if (kk === kEnd) break;
          }
        }

        if (aI.length) {
          const mA = this._buildStaticMesh(scene, `trkArmco_S${si}`, aP, aU, aI, aM, false);
          this._registerSectorMesh(si, mA);
        }
        if (pI.length) {
          const mP = this._buildStaticMesh(scene, `trkPosts_S${si}`, pP, null, pI, pM, false);
          this._registerSectorMesh(si, mP);
        }
        if (tI.length) {
          const mT = this._buildStaticMesh(scene, `trkTecPro_S${si}`, tP, tU, tI, tM, false);
          this._registerSectorMesh(si, mT);
        }
      }
    }

    _buildSurroundings(scene, spec) {
      const b = this.bounds;
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) + 1400;
      let minY = 0;
      for (let i = 0; i < this.samples.length; i++) {
        if (this.samples[i].pos.y < minY) minY = this.samples[i].pos.y;
      }
      const baseY = Math.min(-0.52, minY - 0.62);

      const ground = BABYLON.MeshBuilder.CreateGround("trkBaseGround", { width: span, height: span, subdivisions: 2 }, scene);
      ground.position.set(cx, baseY, cz);
      const gMat = new BABYLON.PBRMaterial("gtBaseGroundMat", scene);
      const gTex = this._createOrganicGrassTexture(scene, "gtBaseGrassTex", spec.environment && spec.environment.groundColor);
      const tiles = Math.max(48, Math.round(span / 14));
      gTex.uScale = tiles;
      gTex.vScale = tiles;
      gMat.albedoTexture = gTex;
      gMat.metallic = 0.0;
      gMat.roughness = 0.98;
      gMat.environmentIntensity = 0.40;
      if (gMat.detailMap) {
        gMat.detailMap.texture = this._getGrassDetailMap(scene);
        gMat.detailMap.isEnabled = true;
        gMat.detailMap.diffuseBlendLevel = 0.30;
        gMat.detailMap.bumpLevel = 0.30;
      }
      ground.material = gMat;
      ground.receiveShadows = false;
      ground.isPickable = false;
      ground.parent = this.trackRoot;
      ground.freezeWorldMatrix();

      if (this.ctx && this.ctx.physics && typeof this.ctx.physics.createStaticBox === "function") {
        try {
          this.ctx.physics.createStaticBox("trkBaseFloor", { x: cx, y: -1, z: cz }, { x: 3100, y: 0.5, z: 3100 }, 1, 0.02);
        } catch (e) {}
      }
    }

    _buildPropsBySector(scene, spec) {
      const sm = this.samples;
      const n = sm.length;
      if (!n || !this._sectors.length) return;

      const tl = this.totalLength || 5793;
      const idxAtD = (d) => {
        const dn = ((d % tl) + tl) % tl;
        let lo = 0, hi = n - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (sm[mid].dist <= dn) lo = mid;
          else hi = mid - 1;
        }
        return lo;
      };

      const mkBoardMat = (lbl) => {
        const dt = new BABYLON.DynamicTexture("bm_" + lbl, { width: 256, height: 192 }, scene, true);
        const c = dt.getContext();
        c.fillStyle = "#f1f5f9";
        c.fillRect(0, 0, 256, 192);
        c.strokeStyle = "#0f172a";
        c.lineWidth = 14;
        c.strokeRect(7, 7, 242, 178);
        c.fillStyle = "#dc2626";
        c.fillRect(14, 14, 228, 22);
        c.fillStyle = "#0b1120";
        c.font = "900 104px sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(lbl, 128, 114);
        dt.update(true);
        this._upgradeTexture(dt, 4);
        const m = new BABYLON.PBRMaterial("bmm_" + lbl, scene);
        m.albedoTexture = dt;
        m.roughness = 0.56;
        m.metallic = 0.04;
        m.environmentIntensity = 0.54;
        m.metadata = { gtStaticFreezable: true };
        return m;
      };

      const mats = { "200": mkBoardMat("200"), "150": mkBoardMat("150"), "100": mkBoardMat("100"), "50": mkBoardMat("50") };
      const bPoints = (spec && spec.brakingPoints && spec.brakingPoints.length)
        ? spec.brakingPoints
        : [{ s: 820, side: -1 }, { s: 1896, side: 1 }, { s: 3943, side: 1 }, { s: 5023, side: -1 }];

      let bid = 0;
      for (const bp of bPoints) {
        const side = bp.side || -1;
        for (const o of [200, 150, 100, 50]) {
          const idx = idxAtD(bp.s - o);
          const s = sm[idx];
          if (!s) continue;
          if (s.hasPit && s.pitSide === side) continue;
          const si = this._sectorIndexForSample(idx);
          const bLat = side < 0 ? (s.barrierL || 13.0) : (s.barrierR || 13.0);
          const latDist = Math.min(bLat - 0.9, (s.halfW || 6.5) + 2.5);
          const bx = s.pos.x + s.right.x * side * latDist;
          const by = s.pos.y + 0.54;
          const bz = s.pos.z + s.right.z * side * latDist;
          const rotY = Math.atan2(s.flatTan.x, s.flatTan.z) + side * 0.16;

          const bd = BABYLON.MeshBuilder.CreateBox("trkBoard_" + (bid++), { width: 1.32, height: 0.98, depth: 0.12 }, scene);
          bd.position.set(bx, by, bz);
          bd.rotation.y = rotY;
          bd.material = mats[String(o)];
          bd.isPickable = false;
          bd.parent = this.trackRoot;
          bd.freezeWorldMatrix();
          this._registerSectorMesh(si, bd);

          this._breakBoards.push({
            mesh: bd,
            baseX: bx, baseY: by, baseZ: bz, baseRotY: rotY,
            side,
            hit: false,
            vx: 0, vy: 0, vz: 0,
            vrx: 0, vry: 0, vrz: 0
          });
        }
      }

      if (spec && Array.isArray(spec.apexCones) && spec.apexCones.length) {
        const cMat = new BABYLON.PBRMaterial("trkConeMat", scene);
        cMat.albedoColor = BABYLON.Color3.FromHexString("#ff5722");
        cMat.roughness = 0.50;
        cMat.environmentIntensity = 0.65;
        for (let i = 0; i < spec.apexCones.length; i++) {
          const ap = spec.apexCones[i];
          const idx = idxAtD(ap.s);
          const s = sm[idx];
          const si = this._sectorIndexForSample(idx);
          const cn = BABYLON.MeshBuilder.CreateCylinder("trkCone_" + i, {
            diameterTop: 0.12, diameterBottom: 0.48, height: 0.78, tessellation: 8
          }, scene);
          cn.position.set(
            s.pos.x + s.right.x * ap.side * (s.halfW + this.kerbWidth + 0.45),
            s.pos.y + 0.40,
            s.pos.z + s.right.z * ap.side * (s.halfW + this.kerbWidth + 0.45)
          );
          cn.material = cMat;
          cn.parent = this.trackRoot;
          cn.freezeWorldMatrix();
          this._registerSectorMesh(si, cn);
        }
      }
    }

    _buildMonzaParkTreesBySector(scene) {
      const sm = this.samples;
      if (!sm.length || !this._sectors.length) return;

      const pr = new Image();
      pr.onload = () => {
        if (!this.trackRoot) return;
        this._oldTreeMeshes.forEach((m) => {
          try { m.isVisible = false; m.setEnabled(false); } catch (e) {}
        });

        const n = sm.length;
        const cd = [];
        const R = createRng(9091);
        const st = Math.max(3, Math.floor(n / 115));

        for (let i = 0; i < n; i += st) {
          const s = sm[i];
          const si = this._sectorIndexForSample(i);
          for (const sd of [-1, 1]) {
            if (s.hasPit && s.pitSide === sd) continue;

            const bD = sd < 0 ? s.barrierL : s.barrierR;
            for (let rw = 0; rw < 2; rw++) {
              if (rw && R() > 0.44) continue;
              const ex = rw ? (20 + R() * 26) : (6.0 + R() * 15);
              const jitterAlong = (R() - 0.5) * 9.0;
              const tx = s.pos.x + s.right.x * sd * (bD + ex) + s.flatTan.x * jitterAlong;
              const tz = s.pos.z + s.right.z * sd * (bD + ex) + s.flatTan.z * jitterAlong;
              let tooClose = false;
              for (let j = 0; j < n; j += 10) {
                const p = sm[j].pos;
                if ((tx - p.x) * (tx - p.x) + (tz - p.z) * (tz - p.z) < 360) {
                  tooClose = true;
                  break;
                }
              }
              if (!tooClose) {
                const yT = s.pos.y - 0.12;
                const yM = Math.min(yT - 0.35, Math.max(-0.45, yT * 0.45));
                const gY = ex <= 24 ? (yT + (yM - yT) * (ex / 24)) : (yM + (-0.5 - yM) * Math.min(1, (ex - 24) / 46));
                const hSz = (rw ? 14.0 : 10.5) + R() * 7.5;
                const wSz = hSz * (0.86 + R() * 0.28);
                const shade = 0.80 + R() * 0.24;
                const warm = (R() - 0.5) * 0.08;
                cd.push({
                  x: tx, y: gY + hSz * 0.43, z: tz,
                  w: wSz, h: hSz,
                  tintR: clamp(shade + warm, 0.72, 1.05),
                  tintG: clamp(shade + 0.03, 0.76, 1.06),
                  tintB: clamp(shade - 0.05, 0.68, 1.0),
                  sectorIdx: si
                });
              }
            }
          }
        }

        if (!cd.length) return;
        const resolvedUrl = pr.dataset.resolvedUrl || "./assets/textures/tree_monza.webp";
        const mgr = new BABYLON.SpriteManager(
          "monzaTreeSprites",
          resolvedUrl,
          cd.length,
          { width: pr.naturalWidth || 1024, height: pr.naturalHeight || 1024 },
          scene
        );
        mgr.isPickable = false;
        if (mgr.texture) mgr.texture.anisotropicFilteringLevel = 2;

        for (let k = 0; k < cd.length; k++) {
          const c = cd[k];
          const sp = new BABYLON.Sprite("tree_" + k, mgr);
          sp.position.set(c.x, c.y, c.z);
          sp.width = c.w;
          sp.height = c.h;
          sp.color = new BABYLON.Color4(c.tintR, c.tintG, c.tintB, 1.0);
          sp.invertU = (k % 2 === 1);
          const sec = this._sectors[c.sectorIdx];
          if (sec) {
            sp.isVisible = sec.visible;
            sec.sprites.push(sp);
          }
        }
        this.treeSpriteMgr = mgr;
      };
      pr.onerror = () => {
        if (!pr.dataset.fbTried) {
          pr.dataset.fbTried = "1";
          pr.dataset.resolvedUrl = "./assets/textures/tree_monza.png";
          pr.src = "./assets/textures/tree_monza.png";
        }
      };
      pr.dataset.resolvedUrl = "./assets/textures/tree_monza.webp";
      pr.src = "./assets/textures/tree_monza.webp";
    }

    // =========================================================================
    // CONSULTAS FÍSICAS 120 HZ (PIANOS 1:1 + CALLE DE BOXES + MURO — ZERO-GC)
    // =========================================================================
    getSpawnTransform() {
      const sm = this.samples;
      const n = sm.length;
      if (n < 4) {
        return { pos: { x: 0, y: 0.67, z: 0 }, heading: 0 };
      }
      const off = (this.currentSpec && this.currentSpec.spawnOffsetStations !== undefined)
        ? this.currentSpec.spawnOffsetStations
        : -10;
      const idx = ((off % n) + n) % n;
      const s = sm[idx];
      return {
        pos: { x: s.pos.x, y: s.pos.y + 0.67, z: s.pos.z },
        heading: Math.atan2(s.flatTan.x, s.flatTan.z)
      };
    }

    _findNearestIndex(x, z, hintIdx) {
      const sm = this.samples;
      const n = sm.length;
      if (!n) return 0;

      let bestIdx = (hintIdx !== undefined && hintIdx >= 0) ? (hintIdx % n) : this._lastIdx;
      let bestD2 = Infinity;

      const startHint = bestIdx;
      for (let k = -50; k <= 50; k++) {
        const idx = (startHint + k + n) % n;
        const p = sm[idx].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) { bestD2 = d2; bestIdx = idx; }
      }

      if (bestD2 > 2500) {
        for (let i = 0; i < n; i++) {
          const p = sm[i].pos;
          const dx = x - p.x;
          const dz = z - p.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
        }
      }
      return bestIdx;
    }

    _queryTrackSurfaceAI(sample, sampleIdx, signedLat, halfW) {
      if (!GT.TrackSurfaceAI) return null;
      if (typeof GT.TrackSurfaceAI.evaluateGrip === "function") {
        return GT.TrackSurfaceAI.evaluateGrip(sample, signedLat);
      }
      if (typeof GT.TrackSurfaceAI.queryGrip === "function") {
        return GT.TrackSurfaceAI.queryGrip(sampleIdx, signedLat, halfW);
      }
      return null;
    }

    getClosestInfo(arg1, arg2, arg3) {
      let x, z, outObj;
      if (arg1 && typeof arg1 === "object" && typeof arg1.x === "number") {
        x = arg1.x;
        z = arg1.z;
        outObj = arg2;
      } else {
        x = arg1;
        z = arg2;
        outObj = arg3;
      }

      const sm = this.samples;
      const n = sm.length;
      const o = outObj || this._closestOut;
      if (n < 2) {
        o.groundY = o.baseRoadY = o.kerbHeightM = o.bankRad = o.slopeRad = o.distFromCenter = o.signedLateral = 0;
        o.barrierL = o.barrierR = 13;
        o.isTecProL = o.isTecProR = o.onKerb = false;
        o.onRoad = true;
        o.surface = "asphalt";
        o.surfaceGripMult = 1.0;
        o.trackZone = "clean";
        o.hasPit = o.hasPitWall = o.inPitLane = o.inPitSpeedZone = o.inPitBox = false;
        o.distToPitBoxM = 999;
        return o;
      }

      const bi = this._findNearestIndex(x, z, this._lastIdx);
      this._lastIdx = bi;

      let i0 = bi;
      let i1 = (bi + 1) % n;
      let s0 = sm[i0];
      let s1 = sm[i1];
      let sx = s1.pos.x - s0.pos.x;
      let sz = s1.pos.z - s0.pos.z;
      let proj = (x - s0.pos.x) * sx + (z - s0.pos.z) * sz;
      if (proj < 0) {
        i1 = bi;
        i0 = (bi - 1 + n) % n;
        s0 = sm[i0];
        s1 = sm[i1];
        sx = s1.pos.x - s0.pos.x;
        sz = s1.pos.z - s0.pos.z;
        proj = (x - s0.pos.x) * sx + (z - s0.pos.z) * sz;
      }
      const segLen2 = Math.max(1e-4, sx * sx + sz * sz);
      const fr = clamp(proj / segLen2, 0, 1);

      const cx = s0.pos.x + sx * fr;
      const cy = s0.pos.y + (s1.pos.y - s0.pos.y) * fr;
      const cz = s0.pos.z + sz * fr;
      const hw = s0.halfW + (s1.halfW - s0.halfW) * fr;
      const bk = s0.bankRad + (s1.bankRad - s0.bankRad) * fr;
      const sl = s0.slopeRad + (s1.slopeRad - s0.slopeRad) * fr;
      const d1Eff = i1 === 0 ? (this.totalLength || 5793) : s1.dist;
      const dist = s0.dist + (d1Eff - s0.dist) * fr;

      let rx = s0.right.x + (s1.right.x - s0.right.x) * fr;
      let rz = s0.right.z + (s1.right.z - s0.right.z) * fr;
      const rLen = Math.hypot(rx, rz) || 1;
      rx /= rLen; rz /= rLen;
      const sL = (x - cx) * rx + (z - cz) * rz;
      const aL = Math.abs(sL);

      const hasPit = !!(s0.hasPit || s1.hasPit);
      const pitSide = s0.pitSide || 1;
      const pitInner = s0.hasPit ? s0.pitInner : s1.pitInner;
      const pitOuter = s0.hasPit ? s0.pitOuter : s1.pitOuter;
      const hasPitWall = !!(s0.hasPitWall || s1.hasPitWall);
      const pitWallLat = s0.hasPitWall ? s0.pitWallLat : (s1.hasPitWall ? s1.pitWallLat : (hw + 1.02));

      const onPitSide = (sL * pitSide) > 0;
      const pitDetectInner = hasPitWall ? (pitWallLat + 0.10) : (hw + 0.15);
      const inPitLane = hasPit && onPitSide && aL >= pitDetectInner && aL <= (pitOuter + 0.65);
      const inPitSpeedZone = inPitLane && !!(s0.inPitSpeedZone || s1.inPitSpeedZone);

      const tl = this.totalLength || 5793;
      const dToBox = inPitLane ? signedLoopDelta(dist, this.pitConfig.boxDistM, tl) : 999;
      const inPitBox = inPitLane && this.pitConfig.enabled
        && Math.abs(dToBox) <= 4.8
        && Math.abs(sL - this.pitConfig.boxLatM) <= 2.5;

      const hK = sL < 0 ? (s0.hasKerbL || s1.hasKerbL) : (s0.hasKerbR || s1.hasKerbR);
      const kIn = sL < 0
        ? (s0.hasKerbL ? s0.kerbInnerL : s1.kerbInnerL)
        : (s0.hasKerbR ? s0.kerbInnerR : s1.kerbInnerR);
      const kOut = sL < 0
        ? (s0.hasKerbL ? s0.kerbOuterL : s1.kerbOuterL)
        : (s0.hasKerbR ? s0.kerbOuterR : s1.kerbOuterR);

      const inPitCorridorAsphalt = hasPit && onPitSide && aL <= (pitOuter + 0.65);
      const iK = !inPitCorridorAsphalt && hK && aL >= kIn && aL <= (kOut + 0.12);
      const onR = inPitCorridorAsphalt || aL <= (hK ? (kOut + 0.12) : (hw + 0.65));
      const hG = sL < 0 ? (s0.hasGravelL || s1.hasGravelL) : (s0.hasGravelR || s1.hasGravelR);
      const gIn = sL < 0
        ? (s0.hasGravelL ? s0.gravelInnerL : s1.gravelInnerL)
        : (s0.hasGravelR ? s0.gravelInnerR : s1.gravelInnerR);
      const onGravel = !onR && hG && aL >= (gIn - 0.25);

      let gm = 1.0;
      let tz = inPitLane ? "pitlane" : "clean";
      if (onR && !iK && !inPitLane) {
        const ev = this._queryTrackSurfaceAI(s0, i0, sL, hw);
        if (ev) {
          gm = ev.gripMult !== undefined ? ev.gripMult : 1.0;
          tz = ev.zone || "clean";
        }
      } else if (inPitLane) {
        gm = 0.96;
      }

      const baseRoadY = cy + Math.sin(bk) * clamp(sL, -hw, hw) + (inPitLane ? 0.04 : 0.0);
      const kerbH = iK ? this._computeKerbHeightM(dist, aL, kIn, kOut + 0.12) : 0.0;

      o.index = i0;
      o.t = (i0 + fr) / n;
      o.dist = dist;
      o.baseRoadY = baseRoadY;
      o.kerbHeightM = kerbH;
      o.groundY = baseRoadY + kerbH;
      o.bankRad = bk;
      o.slopeRad = sl;
      o.halfW = hw;
      o.barrierL = s0.barrierL + (s1.barrierL - s0.barrierL) * fr;
      o.barrierR = s0.barrierR + (s1.barrierR - s0.barrierR) * fr;
      o.isTecProL = s0.isTecProL;
      o.isTecProR = s0.isTecProR;
      o.distFromCenter = aL;
      o.signedLateral = sL;
      o.onRoad = onR;
      o.onKerb = iK;
      o.surface = onR ? (iK ? "kerb" : "asphalt") : (onGravel ? "gravel" : "offroad");
      o.surfaceGripMult = gm;
      o.trackZone = tz;
      o.posX = cx;
      o.posZ = cz;
      o.tanX = s0.flatTan.x;
      o.tanZ = s0.flatTan.z;
      o.rightX = rx;
      o.rightZ = rz;

      o.hasPit = hasPit;
      o.pitSide = pitSide;
      o.pitInner = pitInner;
      o.pitOuter = pitOuter;
      o.hasPitWall = hasPitWall;
      o.pitWallLat = pitWallLat;
      o.inPitLane = inPitLane;
      o.inPitSpeedZone = inPitSpeedZone;
      o.inPitBox = inPitBox;
      o.distToPitBoxM = dToBox;
      return o;
    }

    getClosestSample(x, z, outObj) {
      return this.getClosestInfo(x, z, outObj);
    }

    getClosestPoint(x, z, outObj) {
      return this.getClosestInfo(x, z, outObj);
    }

    getSurfaceAtPoint(x, z, hintIdx, outObj) {
      const sm = this.samples;
      const n = sm.length;
      const o = outObj || this._surfaceOut;
      if (!n) return o;

      const bi = this._findNearestIndex(x, z, hintIdx);
      let i0 = bi;
      let i1 = (bi + 1) % n;
      let s0 = sm[i0];
      let s1 = sm[i1];

      let segX = s1.pos.x - s0.pos.x;
      let segZ = s1.pos.z - s0.pos.z;
      let proj = (x - s0.pos.x) * segX + (z - s0.pos.z) * segZ;
      if (proj < 0) {
        i1 = bi;
        i0 = (bi - 1 + n) % n;
        s0 = sm[i0];
        s1 = sm[i1];
        segX = s1.pos.x - s0.pos.x;
        segZ = s1.pos.z - s0.pos.z;
        proj = (x - s0.pos.x) * segX + (z - s0.pos.z) * segZ;
      }
      const segLen2 = Math.max(1e-4, segX * segX + segZ * segZ);
      const fr = clamp(proj / segLen2, 0, 1);

      const cx = s0.pos.x + segX * fr;
      const cy = s0.pos.y + (s1.pos.y - s0.pos.y) * fr;
      const cz = s0.pos.z + segZ * fr;
      let rx = s0.right.x + (s1.right.x - s0.right.x) * fr;
      let rz = s0.right.z + (s1.right.z - s0.right.z) * fr;
      const rLen = Math.hypot(rx, rz) || 1;
      rx /= rLen; rz /= rLen;

      const sL = (x - cx) * rx + (z - cz) * rz;
      const aL = Math.abs(sL);
      const hw = s0.halfW + (s1.halfW - s0.halfW) * fr;
      const bk = s0.bankRad + (s1.bankRad - s0.bankRad) * fr;
      const d1Eff = i1 === 0 ? (this.totalLength || 5793) : s1.dist;
      const dist = s0.dist + (d1Eff - s0.dist) * fr;
      const trackId = (this.currentSpec && this.currentSpec.id) || "monza_gp";

      const hasPit = !!(s0.hasPit || s1.hasPit);
      const pitSide = s0.pitSide || 1;
      const pitOuter = s0.hasPit ? s0.pitOuter : s1.pitOuter;
      const onPitSide = (sL * pitSide) > 0;
      const inPitCorridor = hasPit && onPitSide && aL >= (hw - 0.35) && aL <= (pitOuter + 0.60);

      if (inPitCorridor) {
        const baseRoadY = cy + Math.sin(bk) * clamp(sL, -hw, hw) + 0.04;
        o.index = i0;
        o.trackId = trackId;
        o.dist = dist;
        o.baseRoadY = baseRoadY;
        o.kerbHeightM = 0.0;
        o.groundY = baseRoadY;
        o.signedLateral = sL;
        o.halfW = hw;
        o.kerbInner = hw - 0.35;
        o.kerbOuter = hw + this.kerbWidth;
        o.onRoad = true;
        o.onKerb = false;
        o.inPitLane = aL > (hw + 0.30);
        o.surfaceId = "asphalt_dry";
        o.secondarySurfaceId = "asphalt_dry";
        o.edgeBlend = 0;
        o.asphaltGripMult = 0.96;
        o.trackZone = o.inPitLane ? "pitlane" : "clean";
        return o;
      }

      const hasKerbSide = sL < 0 ? (s0.hasKerbL || s1.hasKerbL) : (s0.hasKerbR || s1.hasKerbR);
      const kerbInner = sL < 0
        ? (s0.hasKerbL ? s0.kerbInnerL : s1.kerbInnerL)
        : (s0.hasKerbR ? s0.kerbInnerR : s1.kerbInnerR);
      const kerbOuter = sL < 0
        ? (s0.hasKerbL ? s0.kerbOuterL : s1.kerbOuterL)
        : (s0.hasKerbR ? s0.kerbOuterR : s1.kerbOuterR);
      const kerbOuterEff = kerbOuter + 0.12; // Incluye el ancho de apoyo de la cubierta sobre el borde pintado del piano

      const hasGravelSide = sL < 0 ? (s0.hasGravelL || s1.hasGravelL) : (s0.hasGravelR || s1.hasGravelR);
      const gravelInner = sL < 0
        ? (s0.hasGravelL ? s0.gravelInnerL : s1.gravelInnerL)
        : (s0.hasGravelR ? s0.gravelInnerR : s1.gravelInnerR);
      const blendW = 0.28;

      const resolveOffroadAt = (latAbs) => {
        if (hasGravelSide && latAbs >= gravelInner - 0.22) {
          return "gravel";
        }
        return "grass";
      };

      let primary = "asphalt_dry";
      let secondary = "asphalt_dry";
      let edgeBlend = 0;
      let onKerb = false;
      let onRoad = true;

      if (hasKerbSide) {
        if (aL < kerbInner - blendW) {
          primary = "asphalt_dry";
          secondary = "asphalt_dry";
        } else if (aL < kerbInner) {
          primary = "asphalt_dry";
          secondary = "kerb";
          edgeBlend = clamp((aL - (kerbInner - blendW)) / blendW, 0, 1) * 0.45;
        } else if (aL <= kerbOuterEff) {
          // 100% piano sólido sobre toda la franja pintada (nunca se siente como pasto al pisar un piano!)
          primary = "kerb";
          secondary = "kerb";
          onKerb = true;
        } else {
          const offSurf = resolveOffroadAt(aL);
          primary = offSurf;
          onRoad = false;
          if (aL < kerbOuterEff + blendW) {
            secondary = "kerb";
            edgeBlend = clamp(1.0 - (aL - kerbOuterEff) / blendW, 0, 1) * 0.45;
          } else if (hasGravelSide && offSurf === "gravel" && aL < gravelInner + 0.28) {
            secondary = "grass";
            edgeBlend = clamp(1.0 - (aL - (gravelInner - 0.22)) / 0.50, 0, 1) * 0.45;
          } else if (hasGravelSide && offSurf === "grass" && aL > gravelInner - 0.55) {
            secondary = "gravel";
            edgeBlend = clamp((aL - (gravelInner - 0.55)) / 0.33, 0, 1) * 0.45;
          } else {
            secondary = offSurf;
          }
        }
      } else {
        if (aL < hw - blendW) {
          primary = "asphalt_dry";
          secondary = "asphalt_dry";
        } else if (aL <= hw + 0.08) {
          primary = "asphalt_dry";
          secondary = resolveOffroadAt(aL);
          edgeBlend = clamp((aL - (hw - blendW)) / (blendW + 0.08), 0, 1) * 0.40;
        } else {
          const offSurf = resolveOffroadAt(aL);
          primary = offSurf;
          onRoad = false;
          if (aL < hw + 0.08 + blendW) {
            secondary = "asphalt_dry";
            edgeBlend = clamp(1.0 - (aL - (hw + 0.08)) / blendW, 0, 1) * 0.45;
          } else if (hasGravelSide && offSurf === "gravel" && aL < gravelInner + 0.28) {
            secondary = "grass";
            edgeBlend = clamp(1.0 - (aL - (gravelInner - 0.22)) / 0.50, 0, 1) * 0.45;
          } else if (hasGravelSide && offSurf === "grass" && aL > gravelInner - 0.55) {
            secondary = "gravel";
            edgeBlend = clamp((aL - (gravelInner - 0.55)) / 0.33, 0, 1) * 0.45;
          } else {
            secondary = offSurf;
          }
        }
      }

      let gripMult = 1.0;
      let zone = "clean";
      if (primary === "asphalt_dry") {
        const ev = this._queryTrackSurfaceAI(s0, i0, sL, hw);
        if (ev) {
          gripMult = ev.gripMult !== undefined ? ev.gripMult : 1.0;
          zone = ev.zone || "clean";
        }
      }

      const baseRoadY = cy + Math.sin(bk) * clamp(sL, -hw, hw);
      const kerbH = (hasKerbSide && onKerb) ? this._computeKerbHeightM(dist, aL, kerbInner, kerbOuterEff) : 0.0;

      o.index = i0;
      o.trackId = trackId;
      o.dist = dist;
      o.baseRoadY = baseRoadY;
      o.kerbHeightM = kerbH;
      o.groundY = baseRoadY + kerbH;
      o.signedLateral = sL;
      o.halfW = hw;
      o.kerbInner = kerbInner;
      o.kerbOuter = kerbOuterEff;
      o.onRoad = onRoad;
      o.onKerb = onKerb;
      o.inPitLane = false;
      o.surfaceId = primary;
      o.secondarySurfaceId = secondary;
      o.edgeBlend = edgeBlend;
      o.asphaltGripMult = gripMult;
      o.trackZone = zone;
      return o;
    }
  }

  GT.TrackManager = TrackManager;
})(window.GT = window.GT || {});
