// src/pitstop/PitPropsManager.js — Equipo de 6 Mecánicos GLB Instanciados, Cambio Real de Cubiertas (Vieja/Nueva) y Puente de Nafta Bajo Demanda (v2.2 — Zero-GC)
// - v2.2 (Auditoría de Video):
//   * Aleja `workX` a 1.68 m y reduce inclinación extra a 0.09 rad para evitar clipping de cascos/hombros con los guardabarros del F40
//   * Pistola neumática en T (cuerpo negro/rojo + boquilla metálica) calibrada a la mano derecha, bajada en reposo y horizontal al trabajar
//   * Coreografía de 0.88 s por rueda con arco exterior amplio y aros PIRTON gruesos: Cubierta VIEJA (color previo) SALE -> Cubierta NUEVA (color elegido) ENTRA
//   * Mecánico de combustible centrado en `z = +0.20` (1.22 m libres respecto a FR y RR); puente, manguera y boquilla dry-break visibles SOLO al repostar (`>= 0.1 L`)
//   * Semáforo LED reubicado sobre el Lollipop para quedar 100% visible aunque esté abierto el panel `FÍSICA 4 RUEDAS`
(function (GT) {
  "use strict";

  const MECHANIC_GLB = {
    enabled: true,
    folder: "./assets/props/",
    file: "pit_mechanic.glb",
    heightM: 1.76,
    facingOffsetY: 0
  };

  const HOSE_SEGMENTS = 10;

  const COMPOUND_COLORS = {
    soft:   [0.96, 0.20, 0.20], // Rojo PIRTON Blandas (S)
    medium: [0.99, 0.82, 0.08], // Amarillo PIRTON Medias (M)
    hard:   [0.95, 0.97, 1.00]  // Blanco PIRTON Duras (H)
  };

  // Posiciones locales respecto a `pitBoxAnchor` (coche centrado en x=0, z=0; eje delantero z=+1.42, trasero z=-1.03)
  const WHEEL_STATIONS = [
    { id: "FL", xSign: -1, z:  1.42 },
    { id: "FR", xSign:  1, z:  1.42 },
    { id: "RL", xSign: -1, z: -1.03 },
    { id: "RR", xSign:  1, z: -1.03 }
  ];

  function clamp(v, min, max) {
    return v < min ? min : (v > max ? max : v);
  }

  function smoothstep(u) {
    const t = clamp(u, 0, 1);
    return t * t * (3.0 - 2.0 * t);
  }

  function signedLoopDelta(fromDist, toDist, totalLen) {
    let d = toDist - fromDist;
    if (d > totalLen * 0.5) d -= totalLen;
    if (d < -totalLen * 0.5) d += totalLen;
    return d;
  }

  class PitPropsManager {
    constructor(trackMgr) {
      this.trackMgr = trackMgr;
      this._busBound = false;
      this._loadGen = 0;
      this._pitRoot = null;
      this._glbMasterRoot = null;
      this._shadowMeshes = [];
      this._materials = [];
      this._textures = [];
      this._allFigures = [];

      // Dos materiales independientes: compuesto NUEVO (elegido en modal) y compuesto VIEJO (el que traía el auto)
      this._newCompoundStripeMat = null;
      this._oldCompoundStripeMat = null;
      this._newCompoundId = "medium";
      this._oldCompoundId = "medium";

      // Semáforo aéreo LED (ÁMBAR / ROJO / VERDE)
      this._signalMats = { amber: null, red: null, green: null };
      this._signalState = "AMBER";
      this._signalPhase = 0;

      // Puente aéreo de combustible (solo sale del garaje durante repostaje real)
      this._gantryAnim = {
        pivot: null,
        side: 1,
        pivotX: 3.63,
        pivotY: 4.38,
        pivotZ: 0.25,
        dropDist: 1.85,
        angle: -1.32,
        vel: 0,
        targetAngle: -1.32,
        recoil: 0,
        recoilVel: 0,
        idlePhase: 0,
        active: false
      };

      // 4 mecánicos de ruedas con pistola neumática en T, ráfaga de aire, cubierta NUEVA y cubierta VIEJA
      this._wheelCrews = [];

      // Mecánico de combustible + manguera curva trenzada (centrado en z=+0.20, solo actúa al repostar)
      this._fuelCrew = {
        fig: null,
        nozzleRoot: null,
        side: 1,
        standbyX: 2.76,
        workX: 1.66,
        z: 0.20,
        step: 0,
        targetStep: 0,
        fueling: false,
        phase: 0
      };
      this._hoseMesh = null;
      this._hosePath = [];
      this._hoseDirtyTimer = 0;

      // Mecánico Lollipop (STOP / GO!)
      this._lollipopCrew = {
        fig: null,
        polePivot: null,
        side: 1,
        holdX: 0.78,
        clearX: 2.68,
        z: 3.30,
        stepOut: 1.0,
        targetStepOut: 1.0,
        poleLift: 1.0,
        targetPoleLift: 1.0
      };
    }

    bindEvents(bus) {
      if (this._busBound || !bus) return;
      this._busBound = true;
      bus.on("pit:autopilotEntered", () => this._onPitState("APPROACH"));
      bus.on("pit:boxEntered",       (ev) => this._onPitState("READY", ev));
      bus.on("pit:serviceStarted",   (ev) => this._onPitState("SERVICE_START", ev));
      bus.on("pit:wheelGun",         (ev) => this._onWheelGun(ev));
      bus.on("pit:fuelStart",        () => this._onPitState("FUEL_START"));
      bus.on("pit:fuelEnd",          () => this._onPitState("FUEL_END"));
      bus.on("pit:jackDown",         () => this._onPitState("RELEASE"));
      bus.on("pit:serviceComplete",  (ev) => this._onPitState("COMPLETE", ev));
      bus.on("pit:serviceCancelled", () => this._onPitState("RELEASE"));
      bus.on("pit:autopilotExited",  () => this._onPitState("IDLE"));
      bus.on("vehicle:reset",        () => this._onPitState("RESET"));
    }

    // Actualiza en vivo el aro lateral de los 4 neumáticos NUEVOS al tocar S / M / H en el modal
    setPreviewCompound(compoundId) {
      const id = COMPOUND_COLORS[compoundId] ? compoundId : "medium";
      this._newCompoundId = id;
      if (this._newCompoundStripeMat) {
        const rgb = COMPOUND_COLORS[id];
        this._newCompoundStripeMat.albedoColor.set(rgb[0], rgb[1], rgb[2]);
        this._newCompoundStripeMat.emissiveColor.set(rgb[0] * 0.38, rgb[1] * 0.38, rgb[2] * 0.38);
      }
    }

    // Fija el color de las 4 cubiertas VIEJAS que traía montadas el vehículo al entrar a boxes
    setCurrentCompound(compoundId) {
      const id = COMPOUND_COLORS[compoundId] ? compoundId : "medium";
      this._oldCompoundId = id;
      if (this._oldCompoundStripeMat) {
        const rgb = COMPOUND_COLORS[id];
        this._oldCompoundStripeMat.albedoColor.set(rgb[0], rgb[1], rgb[2]);
        this._oldCompoundStripeMat.emissiveColor.set(rgb[0] * 0.30, rgb[1] * 0.30, rgb[2] * 0.30);
      }
    }

    _setSignalLight(state) {
      this._signalState = state;
      const m = this._signalMats;
      if (!m.amber || !m.red || !m.green) return;

      m.amber.albedoColor.set(state === "AMBER" ? 1.0 : 0.16, state === "AMBER" ? 0.68 : 0.11, 0.04);
      m.red.albedoColor.set(state === "RED" ? 1.0 : 0.18, state === "RED" ? 0.12 : 0.03, state === "RED" ? 0.10 : 0.03);
      m.green.albedoColor.set(state === "GREEN" ? 0.16 : 0.03, state === "GREEN" ? 0.96 : 0.16, state === "GREEN" ? 0.42 : 0.06);
    }

    _setFuelGearVisible(visible) {
      const on = !!visible;
      if (this._hoseMesh && !this._hoseMesh.isDisposed()) {
        this._hoseMesh.isVisible = on;
      }
      if (this._fuelCrew.nozzleRoot && !this._fuelCrew.nozzleRoot.isDisposed()) {
        this._fuelCrew.nozzleRoot.setEnabled(on);
      }
    }

    _resetWheelTiresVisual(showNewReady) {
      for (let i = 0; i < this._wheelCrews.length; i++) {
        const wc = this._wheelCrews[i];
        wc.swapActive = false;
        wc.swapTime = 0;
        wc.puff2Fired = false;
        wc.tireSwapped = false;
        wc.gunTimer = 0;
        if (wc.oldTire) wc.oldTire.setEnabled(false);
        if (wc.newTire) {
          wc.newTire.setEnabled(!!showNewReady);
          wc.newTire.position.set(wc.standbyX + wc.xSign * 0.30, 0.34, wc.z + 0.52);
          wc.newTire.rotation.set(0, 0, 0);
        }
        if (wc.puffMesh) wc.puffMesh.isVisible = false;
      }
    }

    _onPitState(state, ev) {
      const g = this._gantryAnim;
      const fc = this._fuelCrew;
      const lp = this._lollipopCrew;
      const s = g.side || 1;

      if (state === "RESET") {
        this.setCurrentCompound("medium");
        this.setPreviewCompound("medium");
        this._onPitState("IDLE");
        return;
      }

      if (state === "IDLE") {
        this._setSignalLight("AMBER");
        g.active = false;
        g.targetAngle = -s * 1.32;

        for (let i = 0; i < this._wheelCrews.length; i++) {
          const wc = this._wheelCrews[i];
          wc.targetStep = 0.0;
          wc.targetKneel = 0.0;
          wc.working = false;
        }
        this._resetWheelTiresVisual(true);

        fc.targetStep = 0.0;
        fc.fueling = false;
        this._setFuelGearVisible(false);

        lp.targetStepOut = 1.0;
        lp.targetPoleLift = 1.0;
      } else if (state === "APPROACH") {
        this._setSignalLight("AMBER");
        g.active = false;
        g.targetAngle = -s * 1.32;

        for (let i = 0; i < this._wheelCrews.length; i++) {
          const wc = this._wheelCrews[i];
          wc.targetStep = 0.14;
          wc.targetKneel = 0.06;
          wc.working = false;
        }
        this._resetWheelTiresVisual(true);

        fc.targetStep = 0.0;
        fc.fueling = false;
        this._setFuelGearVisible(false);

        lp.targetStepOut = 0.0;
        lp.targetPoleLift = 0.0;
      } else if (state === "READY") {
        this._setSignalLight("RED");
        if (ev && ev.compoundId) {
          this.setCurrentCompound(ev.compoundId);
          this.setPreviewCompound(ev.compoundId);
        }
        g.active = false;
        g.targetAngle = -s * 1.32;

        for (let i = 0; i < this._wheelCrews.length; i++) {
          const wc = this._wheelCrews[i];
          wc.targetStep = 0.56;
          wc.targetKneel = 0.36;
          wc.working = false;
        }

        fc.targetStep = 0.0;
        fc.fueling = false;
        this._setFuelGearVisible(false);

        lp.targetStepOut = 0.0;
        lp.targetPoleLift = 0.0;
      } else if (state === "SERVICE_START") {
        this._setSignalLight("RED");
        if (ev && ev.prevCompoundId) this.setCurrentCompound(ev.prevCompoundId);
        if (ev && ev.compoundId)     this.setPreviewCompound(ev.compoundId);

        const doTires = !ev || ev.changeTires !== false;
        const doFuel = !!(ev && (ev.fuelAddL || 0) >= 0.1);

        // Si solo se reposta nafta (sin cambio de gomas), despliega ya el puente, boquilla y manguera
        const fuelNow = !doTires && doFuel;
        g.active = fuelNow;
        g.targetAngle = fuelNow ? (-s * 0.22) : (-s * 1.32);

        this._resetWheelTiresVisual(doTires);
        for (let i = 0; i < this._wheelCrews.length; i++) {
          const wc = this._wheelCrews[i];
          wc.targetStep = doTires ? 1.0 : 0.08;
          wc.targetKneel = doTires ? 1.0 : 0.0;
          wc.working = doTires;
          wc.tireSwapped = !doTires;
        }

        fc.targetStep = fuelNow ? 1.0 : 0.0;
        fc.fueling = fuelNow;
        this._setFuelGearVisible(fuelNow);

        lp.targetStepOut = 0.0;
        lp.targetPoleLift = 0.0;
      } else if (state === "FUEL_START") {
        this._setSignalLight("RED");
        // Despliegue exclusivo del puente aéreo + manguera + boquilla en mano del mecánico de nafta
        g.active = true;
        g.targetAngle = -s * 0.22;
        g.recoilVel += s * 0.24;

        // Mecánicos de ruedas se retiran un paso manteniendo a la vista las cubiertas viejas que sacaron
        for (let i = 0; i < this._wheelCrews.length; i++) {
          const wc = this._wheelCrews[i];
          wc.targetStep = 0.26;
          wc.targetKneel = 0.08;
          wc.working = false;
        }

        fc.targetStep = 1.0;
        fc.fueling = true;
        this._setFuelGearVisible(true);

        lp.targetStepOut = 0.0;
        lp.targetPoleLift = 0.0;
      } else if (state === "FUEL_END") {
        g.active = false;
        g.targetAngle = -s * 1.32;
        fc.fueling = false;
        fc.targetStep = 0.0;
      } else if (state === "RELEASE" || state === "COMPLETE") {
        if (state === "COMPLETE" && ev && ev.compoundId) {
          this.setCurrentCompound(ev.compoundId);
        }
        this._setSignalLight("GREEN");
        if (g.active || Math.abs(g.targetAngle - (-s * 1.32)) > 0.1) {
          g.vel -= s * 1.65;
        }
        g.active = false;
        g.targetAngle = -s * 1.32;

        for (let i = 0; i < this._wheelCrews.length; i++) {
          const wc = this._wheelCrews[i];
          wc.targetStep = 0.0;
          wc.targetKneel = 0.0;
          wc.working = false;
        }

        fc.fueling = false;
        fc.targetStep = 0.0;
        lp.targetPoleLift = 1.0;
        lp.targetStepOut = 1.0;
      }
    }

    _onWheelGun(ev) {
      const idx = (ev && Number.isFinite(ev.wheelIndex)) ? ev.wheelIndex : 0;
      const wc = this._wheelCrews[idx];
      if (!wc) return;

      wc.swapActive = true;
      wc.swapTime = 0;
      wc.puff2Fired = false;
      wc.tireSwapped = true;
      wc.gunTimer = 0.88;

      if (wc.puffMesh) {
        wc.puffMesh.isVisible = true;
        wc.puffMesh.scaling.set(0.24, 0.24, 0.24);
        wc.puffMesh.visibility = 0.88;
      }
    }

    _trackMat(mat) {
      if (mat) this._materials.push(mat);
      return mat;
    }

    _trackTex(tex) {
      if (tex) this._textures.push(tex);
      return tex;
    }

    _createBaseMaterials(scene) {
      const suitMat = this._trackMat(new BABYLON.PBRMaterial("gtCrewSuitMat", scene));
      suitMat.albedoColor = new BABYLON.Color3(0.74, 0.07, 0.09);
      suitMat.roughness = 0.72;
      suitMat.metallic = 0.05;

      const suitDarkMat = this._trackMat(new BABYLON.PBRMaterial("gtCrewDarkMat", scene));
      suitDarkMat.albedoColor = new BABYLON.Color3(0.11, 0.13, 0.17);
      suitDarkMat.roughness = 0.78;
      suitDarkMat.metallic = 0.08;

      const stripeWhiteMat = this._trackMat(new BABYLON.PBRMaterial("gtCrewWhiteMat", scene));
      stripeWhiteMat.albedoColor = new BABYLON.Color3(0.92, 0.94, 0.96);
      stripeWhiteMat.roughness = 0.45;
      stripeWhiteMat.metallic = 0.08;

      const helmetMat = this._trackMat(new BABYLON.PBRMaterial("gtCrewHelmetMat", scene));
      helmetMat.albedoColor = new BABYLON.Color3(0.94, 0.95, 0.98);
      helmetMat.roughness = 0.22;
      helmetMat.metallic = 0.14;

      const visorMat = this._trackMat(new BABYLON.PBRMaterial("gtCrewVisorMat", scene));
      visorMat.albedoColor = new BABYLON.Color3(0.05, 0.07, 0.11);
      visorMat.roughness = 0.08;
      visorMat.metallic = 0.88;

      const steelMat = this._trackMat(new BABYLON.PBRMaterial("gtPitSteelMat", scene));
      steelMat.albedoColor = new BABYLON.Color3(0.24, 0.27, 0.32);
      steelMat.roughness = 0.38;
      steelMat.metallic = 0.78;

      const gunMetalMat = this._trackMat(new BABYLON.PBRMaterial("gtPitGunMat", scene));
      gunMetalMat.albedoColor = new BABYLON.Color3(0.62, 0.66, 0.72);
      gunMetalMat.roughness = 0.28;
      gunMetalMat.metallic = 0.86;

      const rubberMat = this._trackMat(new BABYLON.PBRMaterial("gtPitTireRubberMat", scene));
      rubberMat.albedoColor = new BABYLON.Color3(0.07, 0.075, 0.085);
      rubberMat.roughness = 0.86;
      rubberMat.metallic = 0.02;

      const wornRubberMat = this._trackMat(new BABYLON.PBRMaterial("gtPitWornRubberMat", scene));
      wornRubberMat.albedoColor = new BABYLON.Color3(0.12, 0.125, 0.135);
      wornRubberMat.roughness = 0.94;
      wornRubberMat.metallic = 0.01;

      const rimMat = this._trackMat(new BABYLON.PBRMaterial("gtPitTireRimMat", scene));
      rimMat.albedoColor = new BABYLON.Color3(0.76, 0.79, 0.84);
      rimMat.roughness = 0.24;
      rimMat.metallic = 0.85;

      const hoseMat = this._trackMat(new BABYLON.PBRMaterial("gtPitBraidedHoseMat", scene));
      hoseMat.albedoColor = new BABYLON.Color3(0.10, 0.11, 0.14);
      hoseMat.roughness = 0.48;
      hoseMat.metallic = 0.28;

      const newCompMat = this._trackMat(new BABYLON.PBRMaterial("gtPitNewCompStripeMat", scene));
      const newRgb = COMPOUND_COLORS[this._newCompoundId] || COMPOUND_COLORS.medium;
      newCompMat.albedoColor = new BABYLON.Color3(newRgb[0], newRgb[1], newRgb[2]);
      newCompMat.emissiveColor = new BABYLON.Color3(newRgb[0] * 0.38, newRgb[1] * 0.38, newRgb[2] * 0.38);
      newCompMat.roughness = 0.38;
      newCompMat.metallic = 0.04;
      this._newCompoundStripeMat = newCompMat;

      const oldCompMat = this._trackMat(new BABYLON.PBRMaterial("gtPitOldCompStripeMat", scene));
      const oldRgb = COMPOUND_COLORS[this._oldCompoundId] || COMPOUND_COLORS.medium;
      oldCompMat.albedoColor = new BABYLON.Color3(oldRgb[0], oldRgb[1], oldRgb[2]);
      oldCompMat.emissiveColor = new BABYLON.Color3(oldRgb[0] * 0.30, oldRgb[1] * 0.30, oldRgb[2] * 0.30);
      oldCompMat.roughness = 0.50;
      oldCompMat.metallic = 0.03;
      this._oldCompoundStripeMat = oldCompMat;

      const airTex = this._trackTex(new BABYLON.DynamicTexture("gtPitAirPuffTex", { width: 64, height: 64 }, scene, true));
      const ac = airTex.getContext();
      ac.clearRect(0, 0, 64, 64);
      const gr = ac.createRadialGradient(32, 32, 4, 32, 32, 30);
      gr.addColorStop(0.0, "rgba(242, 248, 255, 0.90)");
      gr.addColorStop(0.5, "rgba(210, 228, 245, 0.44)");
      gr.addColorStop(1.0, "rgba(200, 220, 240, 0.00)");
      ac.fillStyle = gr;
      ac.beginPath();
      ac.arc(32, 32, 30, 0, Math.PI * 2);
      ac.fill();
      airTex.hasAlpha = true;
      airTex.update();

      const airPuffMat = this._trackMat(new BABYLON.PBRMaterial("gtPitAirPuffMat", scene));
      airPuffMat.unlit = true;
      airPuffMat.albedoTexture = airTex;
      airPuffMat.albedoColor = BABYLON.Color3.White();
      airPuffMat.useAlphaFromAlbedoTexture = true;
      airPuffMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      airPuffMat.disableDepthWrite = true;
      airPuffMat.backFaceCulling = false;

      return {
        suitMat, suitDarkMat, stripeWhiteMat, helmetMat, visorMat,
        steelMat, gunMetalMat, rubberMat, wornRubberMat, rimMat,
        hoseMat, newCompMat, oldCompMat, airPuffMat
      };
    }

    _createMechanicFigure(scene, parent, namePrefix, mats) {
      const root = new BABYLON.TransformNode(namePrefix + "_root", scene);
      root.parent = parent;

      const bodyPivot = new BABYLON.TransformNode(namePrefix + "_bodyPivot", scene);
      bodyPivot.parent = root;

      const glbMount = new BABYLON.TransformNode(namePrefix + "_glbMount", scene);
      glbMount.parent = bodyPivot;

      const handSocket = new BABYLON.TransformNode(namePrefix + "_handSocket", scene);
      handSocket.parent = bodyPivot;
      handSocket.position.set(0.18, 0.84, 0.24);

      // Respaldo procedural liviano (se apaga apenas termina de cargar `pit_mechanic.glb`)
      const procBody = new BABYLON.TransformNode(namePrefix + "_procBody", scene);
      procBody.parent = bodyPivot;

      for (const sx of [-0.11, 0.11]) {
        const leg = BABYLON.MeshBuilder.CreateCylinder(namePrefix + "_leg_" + (sx < 0 ? "L" : "R"), {
          diameterTop: 0.16, diameterBottom: 0.13, height: 0.74, tessellation: 8
        }, scene);
        leg.parent = procBody; leg.position.set(sx, 0.37, 0); leg.material = mats.suitMat; leg.isPickable = false;

        const boot = BABYLON.MeshBuilder.CreateBox(namePrefix + "_boot_" + (sx < 0 ? "L" : "R"), {
          width: 0.12, height: 0.10, depth: 0.24
        }, scene);
        boot.parent = procBody; boot.position.set(sx, 0.05, 0.04); boot.material = mats.suitDarkMat; boot.isPickable = false;
      }

      const chest = BABYLON.MeshBuilder.CreateCylinder(namePrefix + "_chest", {
        diameterTop: 0.44, diameterBottom: 0.33, height: 0.56, tessellation: 10
      }, scene);
      chest.parent = procBody; chest.position.set(0, 1.03, 0); chest.material = mats.suitMat; chest.isPickable = false;

      const stripe = BABYLON.MeshBuilder.CreateBox(namePrefix + "_stripe", {
        width: 0.46, height: 0.07, depth: 0.26
      }, scene);
      stripe.parent = procBody; stripe.position.set(0, 1.24, 0); stripe.material = mats.stripeWhiteMat; stripe.isPickable = false;

      const helmet = BABYLON.MeshBuilder.CreateSphere(namePrefix + "_helmet", { diameter: 0.30, segments: 10 }, scene);
      helmet.parent = procBody; helmet.position.set(0, 1.48, 0.02); helmet.material = mats.helmetMat; helmet.isPickable = false;

      const visor = BABYLON.MeshBuilder.CreateBox(namePrefix + "_visor", { width: 0.22, height: 0.09, depth: 0.12 }, scene);
      visor.parent = helmet; visor.position.set(0, 0.01, 0.12); visor.material = mats.visorMat; visor.isPickable = false;

      for (const sx of [-0.24, 0.24]) {
        const arm = BABYLON.MeshBuilder.CreateCylinder(namePrefix + "_arm_" + (sx < 0 ? "L" : "R"), {
          diameter: 0.105, height: 0.46, tessellation: 8
        }, scene);
        arm.parent = procBody;
        arm.position.set(sx, 1.08, 0.16);
        arm.rotation.x = 1.05;
        arm.material = mats.suitMat;
        arm.isPickable = false;
      }

      const fig = { root, bodyPivot, glbMount, procBody, handSocket, usingGLB: false };
      this._allFigures.push(fig);
      return fig;
    }

    // Pistola neumática compacta en T (empuñadura + carcasa oscura/roja + boca metálica)
    _createWheelGunProp(scene, parent, name, mats) {
      const gunRoot = new BABYLON.TransformNode(name + "_root", scene);
      gunRoot.parent = parent;

      const body = BABYLON.MeshBuilder.CreateCylinder(name + "_body", {
        diameter: 0.072, height: 0.16, tessellation: 10
      }, scene);
      body.parent = gunRoot;
      body.rotation.x = Math.PI * 0.5;
      body.position.set(0, 0.02, 0.05);
      body.material = mats.suitDarkMat;
      body.isPickable = false;

      const cap = BABYLON.MeshBuilder.CreateCylinder(name + "_cap", {
        diameter: 0.076, height: 0.04, tessellation: 10
      }, scene);
      cap.parent = gunRoot;
      cap.rotation.x = Math.PI * 0.5;
      cap.position.set(0, 0.02, -0.02);
      cap.material = mats.suitMat;
      cap.isPickable = false;

      const socket = BABYLON.MeshBuilder.CreateCylinder(name + "_socket", {
        diameterTop: 0.042, diameterBottom: 0.052, height: 0.095, tessellation: 10
      }, scene);
      socket.parent = gunRoot;
      socket.rotation.x = Math.PI * 0.5;
      socket.position.set(0, 0.02, 0.17);
      socket.material = mats.gunMetalMat;
      socket.isPickable = false;

      const grip = BABYLON.MeshBuilder.CreateBox(name + "_grip", {
        width: 0.036, height: 0.11, depth: 0.044
      }, scene);
      grip.parent = gunRoot;
      grip.position.set(0, -0.045, 0.02);
      grip.rotation.x = -0.18;
      grip.material = mats.suitDarkMat;
      grip.isPickable = false;

      return gunRoot;
    }

    // Cubierta PIRTON alineada en el espacio del cajón (`pitBoxAnchor`): eje X = eje de rueda, aros gruesos y legibles
    _createAlignedTireProp(scene, parent, name, rubberMat, rimMat, stripeMat) {
      const tRoot = new BABYLON.TransformNode(name + "_root", scene);
      tRoot.parent = parent;

      const tire = BABYLON.MeshBuilder.CreateCylinder(name + "_rubber", {
        diameter: 0.67, height: 0.30, tessellation: 16
      }, scene);
      tire.parent = tRoot;
      tire.rotation.z = Math.PI * 0.5;
      tire.material = rubberMat;
      tire.isPickable = false;

      const rim = BABYLON.MeshBuilder.CreateCylinder(name + "_rim", {
        diameter: 0.42, height: 0.312, tessellation: 12
      }, scene);
      rim.parent = tRoot;
      rim.rotation.z = Math.PI * 0.5;
      rim.material = rimMat;
      rim.isPickable = false;

      // Aro lateral grueso sobresaliendo ligeramente para lectura instantánea del color S / M / H
      for (const sx of [-0.158, 0.158]) {
        const ring = BABYLON.MeshBuilder.CreateTorus(name + "_ring_" + (sx < 0 ? "L" : "R"), {
          diameter: 0.54, thickness: 0.048, tessellation: 18
        }, scene);
        ring.parent = tRoot;
        ring.position.set(sx, 0, 0);
        ring.rotation.z = Math.PI * 0.5;
        ring.material = stripeMat;
        ring.isPickable = false;
      }

      return tRoot;
    }

    _buildOverheadGantryAndSignal(scene, root, pitSide, mats) {
      const cfg = this.trackMgr.pitConfig;
      const postLatM = (cfg.boxGarageOffsetM || 3.15) + 0.48;
      const pivotX = pitSide * postLatM;
      const pivotY = 4.38;
      const pivotZ = 0.25;

      const mast = BABYLON.MeshBuilder.CreateBox("pitGantryMast", { width: 0.22, height: 4.58, depth: 0.22 }, scene);
      mast.parent = root;
      mast.position.set(pivotX, 2.34, pivotZ);
      mast.material = mats.steelMat;
      mast.isPickable = false;

      const collar = BABYLON.MeshBuilder.CreateBox("pitGantryCollar", { width: 0.30, height: 0.36, depth: 0.30 }, scene);
      collar.parent = root;
      collar.position.set(pivotX, 4.35, pivotZ);
      collar.material = mats.suitMat;
      collar.isPickable = false;

      // Brazo aéreo de repostaje (a 4.38 m: plegado mientras no cargás nafta, se despliega al disparar `pit:fuelStart`)
      const boomPivot = new BABYLON.TransformNode("pitGantryBoomPivot", scene);
      boomPivot.parent = root;
      boomPivot.position.set(pivotX, pivotY, pivotZ);

      const boomLen = 2.25;
      const boom = BABYLON.MeshBuilder.CreateBox("pitGantryBoomBeam", {
        width: boomLen, height: 0.16, depth: 0.16
      }, scene);
      boom.parent = boomPivot;
      boom.position.set(-pitSide * (boomLen * 0.5), 0, 0);
      boom.material = mats.steelMat;
      boom.isPickable = false;

      const dropRoller = BABYLON.MeshBuilder.CreateCylinder("pitGantryHoseDrop", {
        diameter: 0.16, height: 0.26, tessellation: 10
      }, scene);
      dropRoller.parent = boomPivot;
      dropRoller.position.set(-pitSide * 1.85, -0.14, 0);
      dropRoller.material = mats.suitMat;
      dropRoller.isPickable = false;

      const ga = this._gantryAnim;
      ga.pivot = boomPivot;
      ga.side = pitSide;
      ga.pivotX = pivotX;
      ga.pivotY = pivotY;
      ga.pivotZ = pivotZ;
      ga.dropDist = 1.85;
      ga.angle = -pitSide * 1.32;
      ga.targetAngle = -pitSide * 1.32;
      ga.vel = 0;
      ga.recoil = 0;
      ga.recoilVel = 0;
      ga.active = false;
      boomPivot.rotation.y = ga.angle;

      // Semáforo aéreo LED centrado-adelante sobre el Lollipop (despejado de `FÍSICA 4 RUEDAS` y del banner superior)
      const sigPivot = new BABYLON.TransformNode("pitSignalBoxRoot", scene);
      sigPivot.parent = root;
      sigPivot.position.set(pitSide * 0.72, 2.95, 3.65);

      const sigArmLen = postLatM - 0.72 + 0.10;
      const sigArm = BABYLON.MeshBuilder.CreateBox("pitSignalArm", { width: sigArmLen, height: 0.08, depth: 0.08 }, scene);
      sigArm.parent = sigPivot;
      sigArm.position.set(pitSide * (sigArmLen * 0.5), 0.56, 0);
      sigArm.material = mats.steelMat;
      sigArm.isPickable = false;

      const sigPole = BABYLON.MeshBuilder.CreateBox("pitSignalPole", { width: 0.08, height: 0.56, depth: 0.08 }, scene);
      sigPole.parent = sigPivot;
      sigPole.position.set(0, 0.28, 0);
      sigPole.material = mats.steelMat;
      sigPole.isPickable = false;

      const sigHousing = BABYLON.MeshBuilder.CreateBox("pitSignalHousing", { width: 1.06, height: 0.38, depth: 0.18 }, scene);
      sigHousing.parent = sigPivot;
      sigHousing.material = mats.suitDarkMat;
      sigHousing.isPickable = false;

      const makeLedMat = (name) => {
        const lm = this._trackMat(new BABYLON.PBRMaterial(name, scene));
        lm.unlit = true;
        lm.albedoColor = new BABYLON.Color3(0.15, 0.15, 0.15);
        return lm;
      };
      this._signalMats.red   = makeLedMat("gtPitSigRedMat");
      this._signalMats.amber = makeLedMat("gtPitSigAmberMat");
      this._signalMats.green = makeLedMat("gtPitSigGreenMat");

      const lenses = [{ key: "red", x: -0.31 }, { key: "amber", x: 0.0 }, { key: "green", x: 0.31 }];
      for (let i = 0; i < lenses.length; i++) {
        const l = lenses[i];
        const disc = BABYLON.MeshBuilder.CreateCylinder("pitSigLed_" + l.key, {
          diameter: 0.24, height: 0.04, tessellation: 14
        }, scene);
        disc.parent = sigPivot;
        disc.position.set(l.x, 0, -0.09);
        disc.rotation.x = Math.PI * 0.5;
        disc.material = this._signalMats[l.key];
        disc.isPickable = false;
      }
      this._setSignalLight("AMBER");
    }

    _buildFuelRigAndCrew(scene, root, pitSide, mats) {
      const rigX = pitSide * 3.16;
      const rigZ = 0.20;

      // Torre de Combustible estacionaria centrada frente al flanco medio del cajón
      const rig = new BABYLON.TransformNode("pitFuelRigRoot", scene);
      rig.parent = root;
      rig.position.set(rigX, 0.058, rigZ);

      const base = BABYLON.MeshBuilder.CreateBox("fuelRigBase", { width: 0.84, height: 0.14, depth: 0.84 }, scene);
      base.parent = rig; base.position.set(0, 0.07, 0); base.material = mats.suitDarkMat; base.isPickable = false;

      const tank = BABYLON.MeshBuilder.CreateCylinder("fuelRigTank", { diameter: 0.56, height: 1.65, tessellation: 14 }, scene);
      tank.parent = rig; tank.position.set(0, 0.96, 0); tank.material = mats.steelMat; tank.isPickable = false;

      const band = BABYLON.MeshBuilder.CreateCylinder("fuelRigBand", { diameter: 0.58, height: 0.34, tessellation: 14 }, scene);
      band.parent = rig; band.position.set(0, 1.15, 0); band.material = mats.suitMat; band.isPickable = false;

      const gTex = this._trackTex(new BABYLON.DynamicTexture("gtFuelRigGaugeTex", { width: 64, height: 64 }, scene, true));
      const gc = gTex.getContext();
      gc.fillStyle = "#f8fafc"; gc.fillRect(0, 0, 64, 64);
      gc.strokeStyle = "#dc2626"; gc.lineWidth = 5; gc.beginPath(); gc.arc(32, 32, 24, 0, Math.PI * 2); gc.stroke();
      gc.strokeStyle = "#111827"; gc.lineWidth = 4; gc.beginPath(); gc.moveTo(32, 32); gc.lineTo(48, 18); gc.stroke();
      gTex.update();
      const gMat = this._trackMat(new BABYLON.PBRMaterial("gtFuelRigGaugeMat", scene));
      gMat.unlit = true; gMat.albedoTexture = gTex;
      const gauge = BABYLON.MeshBuilder.CreatePlane("fuelRigGauge", { size: 0.26 }, scene);
      gauge.parent = rig; gauge.position.set(-pitSide * 0.30, 1.48, 0);
      gauge.rotation.y = pitSide > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      gauge.material = gMat; gauge.isPickable = false;

      // Mecánico de combustible centrado en z=+0.20 (1.22 m libres de FR y RR)
      const fig = this._createMechanicFigure(scene, root, "pitFuelCrew", mats);
      const fc = this._fuelCrew;
      fc.fig = fig;
      fc.side = pitSide;
      fc.standbyX = pitSide * 2.76;
      fc.workX = pitSide * 1.66;
      fc.z = 0.20;
      fc.step = 0;
      fc.targetStep = 0;
      fc.fueling = false;
      fc.phase = 0;

      fig.root.position.set(fc.standbyX, 0.058, fc.z);
      fig.root.rotation.y = pitSide > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
      fig.handSocket.position.set(0.0, 0.94, 0.36);

      // Boquilla dry-break de aluminio + acople rojo (oculta cuando no se está repostando)
      const nozzleRoot = new BABYLON.TransformNode("fuelDryBreakRoot", scene);
      nozzleRoot.parent = fig.handSocket;

      const nozzle = BABYLON.MeshBuilder.CreateCylinder("fuelDryBreakNozzle", {
        diameterTop: 0.085, diameterBottom: 0.095, height: 0.42, tessellation: 10
      }, scene);
      nozzle.parent = nozzleRoot;
      nozzle.position.set(0, 0, 0.14);
      nozzle.rotation.x = Math.PI * 0.5;
      nozzle.material = mats.gunMetalMat;
      nozzle.isPickable = false;

      const nozzleCollar = BABYLON.MeshBuilder.CreateCylinder("fuelDryBreakCollar", {
        diameter: 0.118, height: 0.08, tessellation: 10
      }, scene);
      nozzleCollar.parent = nozzle;
      nozzleCollar.position.set(0, 0.12, 0);
      nozzleCollar.material = mats.suitMat;
      nozzleCollar.isPickable = false;

      nozzleRoot.setEnabled(false);
      fc.nozzleRoot = nozzleRoot;

      // Manguera curva trenzada negra conectada desde la polea del puente aéreo hasta la boquilla del mecánico
      this._hosePath = [];
      for (let i = 0; i <= HOSE_SEGMENTS; i++) {
        this._hosePath.push(new BABYLON.Vector3(fc.standbyX, 2.5, fc.z));
      }
      this._updateHosePoints(0);

      this._hoseMesh = BABYLON.MeshBuilder.CreateTube("pitFuelBraidedHose", {
        path: this._hosePath,
        radius: 0.038,
        tessellation: 8,
        cap: BABYLON.Mesh.CAP_ALL,
        updatable: true
      }, scene);
      this._hoseMesh.parent = root;
      this._hoseMesh.material = mats.hoseMat;
      this._hoseMesh.isPickable = false;
      this._hoseMesh.isVisible = false;
    }

    _updateHosePoints(vib) {
      const g = this._gantryAnim;
      const fc = this._fuelCrew;
      const s = fc.side || 1;

      const lx = -s * g.dropDist;
      const cosA = Math.cos(g.angle);
      const sinA = Math.sin(g.angle);
      const sx = g.pivotX + lx * cosA;
      const sy = g.pivotY - 0.24;
      const sz = g.pivotZ - lx * sinA;

      const curCrewX = fc.standbyX + (fc.workX - fc.standbyX) * fc.step;
      const ex = curCrewX - s * 0.36;
      const ey = 0.96 + vib;
      const ez = fc.z;

      const mx = (sx + ex) * 0.5 + s * 0.30;
      const my = Math.max(1.55, (sy + ey) * 0.50 - 0.32);
      const mz = (sz + ez) * 0.5 - 0.08;

      for (let i = 0; i <= HOSE_SEGMENTS; i++) {
        const t = i / HOSE_SEGMENTS;
        const inv = 1 - t;
        const p = this._hosePath[i];
        p.x = inv * inv * sx + 2 * inv * t * mx + t * t * ex;
        p.y = inv * inv * sy + 2 * inv * t * my + t * t * ey;
        p.z = inv * inv * sz + 2 * inv * t * mz + t * t * ez;
      }
    }

    _buildWheelCrews(scene, root, pitSide, mats) {
      this._wheelCrews = [];

      for (let i = 0; i < WHEEL_STATIONS.length; i++) {
        const st = WHEEL_STATIONS[i];
        const fig = this._createMechanicFigure(scene, root, "pitWheelCrew_" + st.id, mats);

        // Despeje limpio (workX=1.68 m evita todo clipping con guardabarros; standbyX=2.75 m despeja entrada/salida)
        const standbyX = st.xSign * 2.75;
        const workX    = st.xSign * 1.68;
        const baseRotY = st.xSign > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;

        fig.root.position.set(standbyX, 0.058, st.z);
        fig.root.rotation.y = baseRotY;
        fig.handSocket.position.set(0.18, 0.82, 0.22);

        const gunRoot = this._createWheelGunProp(scene, fig.handSocket, "pitWheelGun_" + st.id, mats);
        gunRoot.rotation.x = 0.78; // Inclinada hacia abajo en postura de reposo

        // Dos cubiertas alineadas 100% paralelas a las ruedas del F40, visibles por fuera del perfil del mecánico
        const newTire = this._createAlignedTireProp(scene, root, "pitNewTire_" + st.id, mats.rubberMat, mats.rimMat, mats.newCompMat);
        newTire.position.set(standbyX + st.xSign * 0.30, 0.34, st.z + 0.52);

        const oldTire = this._createAlignedTireProp(scene, root, "pitOldTire_" + st.id, mats.wornRubberMat, mats.rimMat, mats.oldCompMat);
        oldTire.position.set(st.xSign * 0.96, 0.34, st.z);
        oldTire.setEnabled(false);

        const puff = BABYLON.MeshBuilder.CreatePlane("pitAirPuff_" + st.id, { size: 0.74 }, scene);
        puff.parent = root;
        puff.position.set(st.xSign * 0.98, 0.36, st.z);
        puff.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
        puff.material = mats.airPuffMat;
        puff.isPickable = false;
        puff.isVisible = false;
        puff.visibility = 0;
        puff.alphaIndex = 104;

        this._wheelCrews.push({
          id: st.id,
          xSign: st.xSign,
          z: st.z,
          standbyX,
          workX,
          baseRotY,
          fig,
          gunRoot,
          newTire,
          oldTire,
          puffMesh: puff,
          step: 0,
          targetStep: 0,
          kneel: 0,
          targetKneel: 0,
          working: false,
          swapActive: false,
          swapTime: 0,
          puff2Fired: false,
          tireSwapped: false,
          gunTimer: 0,
          phase: i * 1.4
        });
      }
    }

    _buildLollipopCrew(scene, root, pitSide, mats) {
      const fig = this._createMechanicFigure(scene, root, "pitLollipopCrew", mats);
      const lp = this._lollipopCrew;
      lp.fig = fig;
      lp.side = pitSide;
      lp.holdX = pitSide * 0.78;
      lp.clearX = pitSide * 2.68;
      lp.z = 3.30;
      lp.stepOut = 1.0;
      lp.targetStepOut = 1.0;
      lp.poleLift = 1.0;
      lp.targetPoleLift = 1.0;

      fig.root.position.set(lp.clearX, 0.058, lp.z);
      fig.root.rotation.y = Math.PI;
      fig.handSocket.position.set(pitSide * 0.20, 1.06, 0.26);

      const polePivot = new BABYLON.TransformNode("pitLollipopPolePivot", scene);
      polePivot.parent = fig.handSocket;

      const pole = BABYLON.MeshBuilder.CreateCylinder("pitLollipopPole", {
        diameter: 0.036, height: 1.55, tessellation: 8
      }, scene);
      pole.parent = polePivot;
      pole.position.set(0, 0, 0.72);
      pole.rotation.x = Math.PI * 0.5;
      pole.material = mats.suitDarkMat;
      pole.isPickable = false;

      const makeSignMat = (name, bg, txt) => {
        const dt = this._trackTex(new BABYLON.DynamicTexture(name + "_tex", { width: 128, height: 128 }, scene, true));
        const c = dt.getContext();
        c.fillStyle = bg;
        c.beginPath(); c.arc(64, 64, 62, 0, Math.PI * 2); c.fill();
        c.strokeStyle = "#ffffff"; c.lineWidth = 8;
        c.beginPath(); c.arc(64, 64, 56, 0, Math.PI * 2); c.stroke();
        c.fillStyle = "#ffffff";
        c.font = "900 38px sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(txt, 64, 66);
        dt.update();
        const m = this._trackMat(new BABYLON.PBRMaterial(name + "_mat", scene));
        m.unlit = true;
        m.albedoTexture = dt;
        return m;
      };

      const stopMat = makeSignMat("gtLollipopStop", "#dc2626", "STOP");
      const goMat   = makeSignMat("gtLollipopGo",   "#16a34a", "GO!");

      const discStop = BABYLON.MeshBuilder.CreateDisc("pitLollipopStopDisc", { radius: 0.24, tessellation: 18 }, scene);
      discStop.parent = polePivot;
      discStop.position.set(0, 0, 1.48);
      discStop.rotation.y = Math.PI;
      discStop.material = stopMat;
      discStop.isPickable = false;

      const discGo = BABYLON.MeshBuilder.CreateDisc("pitLollipopGoDisc", { radius: 0.24, tessellation: 18 }, scene);
      discGo.parent = polePivot;
      discGo.position.set(0, 0, 1.46);
      discGo.material = goMat;
      discGo.isPickable = false;

      lp.polePivot = polePivot;
      polePivot.rotation.x = -1.18;
    }

    _buildBoxEquipmentAndNeighborRacks(scene, root, pitSide, mats) {
      const buildTireRack = (parent, name, posX, posY, posZ, rotY) => {
        const rack = new BABYLON.TransformNode(name + "_root", scene);
        rack.parent = parent;
        rack.position.set(posX, posY, posZ);
        rack.rotation.y = rotY;

        const frame = BABYLON.MeshBuilder.CreateBox(name + "_base", { width: 1.45, height: 0.10, depth: 0.68 }, scene);
        frame.parent = rack; frame.position.set(0, 0.14, 0); frame.material = mats.suitMat; frame.isPickable = false;

        for (const sx of [-0.68, 0.68]) {
          const post = BABYLON.MeshBuilder.CreateBox(name + "_post_" + (sx < 0 ? "L" : "R"), {
            width: 0.06, height: 1.05, depth: 0.06
          }, scene);
          post.parent = rack; post.position.set(sx, 0.62, 0); post.material = mats.suitMat; post.isPickable = false;
        }

        const stack = BABYLON.MeshBuilder.CreateCylinder(name + "_tires", {
          diameter: 0.64, height: 1.24, tessellation: 12
        }, scene);
        stack.parent = rack;
        stack.position.set(0, 0.50, 0);
        stack.rotation.z = Math.PI * 0.5;
        stack.material = mats.rubberMat;
        stack.isPickable = false;
        return rack;
      };

      const heroRack = buildTireRack(root, "pitHeroTireRack", pitSide * 3.12, 0.058, -3.10, Math.PI * 0.5);
      heroRack.getChildMeshes().forEach((m) => m.freezeWorldMatrix());

      const toolBox = BABYLON.MeshBuilder.CreateBox("pitHeroToolChest", { width: 0.62, height: 0.88, depth: 1.12 }, scene);
      toolBox.parent = root;
      toolBox.position.set(pitSide * 3.12, 0.50, 2.75);
      toolBox.material = mats.suitMat;
      toolBox.isPickable = false;
      toolBox.freezeWorldMatrix();

      const pIdx = this.trackMgr._pitIndices;
      const sm = this.trackMgr.samples;
      if (!pIdx || !pIdx.length || !sm) return;

      const tl = this.trackMgr.totalLength || 5793;
      const boxDist = this.trackMgr.pitConfig.boxDistM;
      let lastDist = -999;
      let spawned = 0;

      for (let k = 0; k < pIdx.length && spawned < 6; k++) {
        const idx = pIdx[k];
        const s = sm[idx];
        if (!s || !s.hasPitGarage) continue;

        const dFromBox = signedLoopDelta(boxDist, s.dist, tl);
        if (Math.abs(dFromBox) < 16.0) continue;
        if (lastDist > -900 && Math.abs(signedLoopDelta(lastDist, s.dist, tl)) < 26.0) continue;
        lastDist = s.dist;

        const bayLat = pitSide * (s.pitOuter - 0.45);
        const rx = s.pos.x + s.right.x * bayLat;
        const rz = s.pos.z + s.right.z * bayLat;
        const heading = Math.atan2(s.flatTan.x, s.flatTan.z);

        const nbRack = buildTireRack(
          this.trackMgr.trackRoot,
          "pitNeighborRack_" + spawned,
          rx,
          s.pos.y + 0.058,
          rz,
          heading + Math.PI * 0.5
        );
        const si = this.trackMgr._sectorIndexForSample(idx);
        nbRack.getChildMeshes().forEach((m) => {
          m.computeWorldMatrix(true);
          m.freezeWorldMatrix();
          this.trackMgr._registerSectorMesh(si, m);
        });
        spawned++;
      }
    }

    async _loadAndInstanceMechanicGLB(scene, gen) {
      if (!MECHANIC_GLB.enabled || !BABYLON.SceneLoader) return;
      try {
        const runGlb = GT.enqueueGlbLoad || ((fn) => fn());
        const res = await runGlb(() => BABYLON.SceneLoader.ImportMeshAsync("", MECHANIC_GLB.folder, MECHANIC_GLB.file, scene));
        if (gen !== this._loadGen || !this._pitRoot || this._pitRoot.isDisposed()) {
          if (res && res.meshes && res.meshes[0]) res.meshes[0].dispose(false, true);
          return;
        }

        const glbRoot = res.meshes[0];
        const geoMeshes = res.meshes.filter((m) => m.getTotalVertices && m.getTotalVertices() > 0);
        if (!geoMeshes.length) {
          glbRoot.dispose(false, true);
          return;
        }

        glbRoot.computeWorldMatrix(true);
        let minX = Infinity, maxX = -Infinity;
        let minY = Infinity, maxY = -Infinity;
        let minZ = Infinity, maxZ = -Infinity;
        for (let i = 0; i < geoMeshes.length; i++) {
          const m = geoMeshes[i];
          m.computeWorldMatrix(true);
          const bb = m.getBoundingInfo().boundingBox;
          const mn = bb.minimumWorld;
          const mx = bb.maximumWorld;
          if (mn.x < minX) minX = mn.x; if (mx.x > maxX) maxX = mx.x;
          if (mn.y < minY) minY = mn.y; if (mx.y > maxY) maxY = mx.y;
          if (mn.z < minZ) minZ = mn.z; if (mx.z > maxZ) maxZ = mx.z;
        }

        const height = Math.max(0.1, maxY - minY);
        const midX = 0.5 * (minX + maxX);
        const midZ = 0.5 * (minZ + maxZ);
        const uniScale = MECHANIC_GLB.heightM / height;

        const seenMats = new Set();
        for (let i = 0; i < geoMeshes.length; i++) {
          const m = geoMeshes[i];
          m.isPickable = false;
          m.isVisible = false;
          if (m.material && !seenMats.has(m.material)) {
            seenMats.add(m.material);
            if (m.material instanceof BABYLON.PBRMaterial) {
              m.material.backFaceCulling = true;
              m.material.environmentIntensity = 0.80;
              m.material.metadata = Object.assign(m.material.metadata || {}, { gtStaticFreezable: true });
              this.trackMgr._upgradeTexture(m.material.albedoTexture, 4);
              this.trackMgr._upgradeTexture(m.material.bumpTexture, 4);
              this.trackMgr._upgradeTexture(m.material.metallicTexture, 4);
            }
          }
        }

        glbRoot.parent = this._pitRoot;
        this._glbMasterRoot = glbRoot;

        const ctx = this.trackMgr && this.trackMgr.ctx;
        const canShadow = !!(ctx && ctx.graphics && typeof ctx.graphics.registerShadowCaster === "function");

        for (let f = 0; f < this._allFigures.length; f++) {
          const fig = this._allFigures[f];
          if (!fig || !fig.glbMount || fig.glbMount.isDisposed()) continue;

          const scaleNode = new BABYLON.TransformNode("pitMechScale_" + f, scene);
          scaleNode.parent = fig.glbMount;
          scaleNode.scaling.set(uniScale, uniScale, uniScale);
          scaleNode.rotation.y = MECHANIC_GLB.facingOffsetY;

          const offsetNode = new BABYLON.TransformNode("pitMechOff_" + f, scene);
          offsetNode.parent = scaleNode;
          offsetNode.position.set(-midX, -minY, -midZ);

          const copyRoot = new BABYLON.TransformNode("pitMechRoot_" + f, scene);
          copyRoot.parent = offsetNode;
          copyRoot.position.copyFrom(glbRoot.position);
          if (glbRoot.rotationQuaternion) copyRoot.rotationQuaternion = glbRoot.rotationQuaternion.clone();
          else copyRoot.rotation.copyFrom(glbRoot.rotation);
          copyRoot.scaling.copyFrom(glbRoot.scaling);

          for (let i = 0; i < geoMeshes.length; i++) {
            const gm = geoMeshes[i];
            const inst = gm.createInstance(`pitMechInst_${f}_${i}`);
            inst.parent = copyRoot;
            inst.position.copyFrom(gm.position);
            if (gm.rotationQuaternion) inst.rotationQuaternion = gm.rotationQuaternion.clone();
            else inst.rotation.copyFrom(gm.rotation);
            inst.scaling.copyFrom(gm.scaling);
            inst.isPickable = false;
            inst.receiveShadows = true;
            if (canShadow) {
              ctx.graphics.registerShadowCaster(inst);
              this._shadowMeshes.push(inst);
            }
          }

          if (fig.procBody) fig.procBody.setEnabled(false);
          fig.usingGLB = true;
        }
        if (ctx && ctx.graphics && typeof ctx.graphics.freezeStaticMaterialsAfterReady === "function") {
          ctx.graphics.freezeStaticMaterialsAfterReady(scene);
        }
      } catch (e) {
        console.info("[PitPropsManager] Usando mecánicos procedurales (no se encontró pit_mechanic.glb):", e && e.message ? e.message : "");
      }
    }

    // 100% Zero-GC
    update(dt) {
      const d = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);

      // 1. Semáforo aéreo LED
      if (this._signalState === "AMBER" && this._signalMats.amber) {
        this._signalPhase += d * 4.5;
        const p = 0.55 + 0.45 * Math.sin(this._signalPhase);
        this._signalMats.amber.albedoColor.set(p, p * 0.68, 0.04);
      }

      // 2. Puente aéreo de combustible (solo desplegado durante repostaje)
      const g = this._gantryAnim;
      let boomMoving = false;
      if (g.pivot && !g.pivot.isDisposed()) {
        const prevAngle = g.angle;
        g.idlePhase += d * 1.2;
        const sway = g.active ? Math.sin(g.idlePhase) * 0.005 : 0;

        g.vel += ((g.targetAngle - g.angle) * 28.0 - g.vel * 8.4) * d;
        g.angle += g.vel * d;

        g.recoilVel += (-g.recoil * 120.0 - g.recoilVel * 15.0) * d;
        g.recoil += g.recoilVel * d;

        g.pivot.rotation.y = g.angle + sway;
        g.pivot.rotation.z = clamp(g.recoil * 0.08, -0.028, 0.028);
        boomMoving = Math.abs(g.angle - prevAngle) > 0.0005;
      }

      // 3. Animación de los 4 mecánicos de ruedas + coreografía clara (0.88 s) de Extracción Vieja -> Colocación Nueva
      const kMove = Math.min(1, d * 6.8);
      for (let i = 0; i < this._wheelCrews.length; i++) {
        const wc = this._wheelCrews[i];
        const fig = wc.fig;
        if (!fig || !fig.root || fig.root.isDisposed()) continue;

        wc.step  += (wc.targetStep  - wc.step)  * kMove;
        wc.kneel += (wc.targetKneel - wc.kneel) * kMove;
        wc.phase += d * (wc.gunTimer > 0 ? 34.0 : (wc.working ? 7.5 : 1.5));

        const curX = wc.standbyX + (wc.workX - wc.standbyX) * wc.step;
        fig.root.position.x = curX;

        let swivelY = 0;
        let gunShake = 0;

        if (wc.swapActive) {
          wc.swapTime += d;
          const t = wc.swapTime;
          const hubX = wc.xSign * 0.96;

          if (t < 0.14) {
            // Fase 1: Afloje de tuerca con pistola neumática
            gunShake = Math.sin(wc.phase * 1.6) * 0.035;
          } else if (t < 0.44) {
            // Fase 2 (0.30 s): Cubierta VIEJA (color previo) sale en arco amplio bien visible por fuera del mecánico
            const u = (t - 0.14) / 0.30;
            const s = smoothstep(u);
            swivelY = -wc.xSign * 0.34 * s;
            if (wc.oldTire) {
              wc.oldTire.setEnabled(true);
              const outX = wc.xSign * 2.26;
              wc.oldTire.position.set(
                hubX + (outX - hubX) * s,
                0.34 + Math.sin(u * Math.PI) * 0.14,
                wc.z - 0.56 * s
              );
              wc.oldTire.rotation.y = wc.xSign * s * 0.26;
            }
          } else if (t < 0.74) {
            // Fase 3 (0.30 s): Cubierta NUEVA (color elegido) entra en arco limpio hasta encajar en el buje
            const u = (t - 0.44) / 0.30;
            const s = smoothstep(u);
            swivelY = wc.xSign * 0.28 * (1.0 - s);
            if (wc.newTire) {
              wc.newTire.setEnabled(true);
              const startX = curX + wc.xSign * 0.32;
              wc.newTire.position.set(
                startX + (hubX - startX) * s,
                0.34 + Math.sin(u * Math.PI) * 0.12,
                (wc.z + 0.52) + (-0.52) * s
              );
              wc.newTire.rotation.y = -wc.xSign * (1.0 - s) * 0.22;
            }
          } else {
            // Fase 4 (0.14 s): Cubierta nueva montada -> segundo golpe de pistola + aire comprimido
            if (wc.newTire) wc.newTire.setEnabled(false);
            gunShake = Math.sin(wc.phase * 1.8) * 0.032;
            if (!wc.puff2Fired) {
              wc.puff2Fired = true;
              if (wc.puffMesh) {
                wc.puffMesh.isVisible = true;
                wc.puffMesh.scaling.set(0.24, 0.24, 0.24);
                wc.puffMesh.visibility = 0.86;
              }
            }
            if (t >= 0.88) wc.swapActive = false;
          }
        } else if (!wc.tireSwapped && wc.newTire && wc.newTire.isEnabled()) {
          // Cubierta nueva bien visible al costado exterior del mecánico antes de la extracción
          wc.newTire.position.set(curX + wc.xSign * 0.32, 0.34, wc.z + 0.52);
          wc.newTire.rotation.y = 0;
        } else if (wc.tireSwapped && wc.oldTire && wc.oldTire.isEnabled()) {
          // Cubierta vieja (color anterior) se retira junto al costado exterior del mecánico
          wc.oldTire.position.x = curX + wc.xSign * 0.36;
          wc.oldTire.position.z = wc.z - 0.56;
        }

        fig.root.rotation.y = wc.baseRotY + swivelY;
        if (fig.bodyPivot) {
          fig.bodyPivot.scaling.y = 1.0 - wc.kneel * 0.12;
          fig.bodyPivot.rotation.x = wc.kneel * 0.09 + gunShake;
          fig.bodyPivot.rotation.z = wc.working ? Math.sin(wc.phase * 0.45) * 0.032 : 0;
        }
        if (wc.gunRoot) {
          // Horizontal hacia el buje cuando trabaja, inclinada hacia abajo en reposo
          wc.gunRoot.rotation.x = (1.0 - wc.kneel) * 0.78;
        }

        if (wc.gunTimer > 0) {
          wc.gunTimer = Math.max(0, wc.gunTimer - d);
        }
        if (wc.puffMesh && wc.puffMesh.isVisible) {
          const curSc = wc.puffMesh.scaling.x + d * 2.4;
          wc.puffMesh.scaling.set(curSc, curSc, curSc);
          wc.puffMesh.visibility = Math.max(0, wc.puffMesh.visibility - d * 3.2);
          if (wc.puffMesh.visibility <= 0.02) wc.puffMesh.isVisible = false;
        }
      }

      // 4. Mecánico de combustible + manguera curva desde el puente aéreo (SOLO visibles al repostar)
      const fc = this._fuelCrew;
      if (fc.fig && fc.fig.root && !fc.fig.root.isDisposed()) {
        const prevStep = fc.step;
        fc.step += (fc.targetStep - fc.step) * Math.min(1, d * 6.2);
        fc.fig.root.position.x = fc.standbyX + (fc.workX - fc.standbyX) * fc.step;

        fc.phase += d * (fc.fueling ? 22.0 : 2.0);
        if (fc.fig.bodyPivot) {
          fc.fig.bodyPivot.scaling.y = 1.0 - fc.step * 0.06;
          fc.fig.bodyPivot.rotation.x = fc.step * 0.10 + (fc.fueling ? Math.sin(fc.phase) * 0.018 : 0);
        }

        const wantFuelGear = fc.fueling || g.active || fc.step > 0.12;
        this._setFuelGearVisible(wantFuelGear);

        if (wantFuelGear && this._hoseMesh && !this._hoseMesh.isDisposed()) {
          this._hoseDirtyTimer += d;
          const moving = boomMoving || Math.abs(fc.step - prevStep) > 0.0008;
          if ((moving || fc.fueling) && this._hoseDirtyTimer >= 0.036) {
            this._hoseDirtyTimer = 0;
            const vib = fc.fueling ? Math.sin(fc.phase * 2.0) * 0.020 : 0;
            this._updateHosePoints(vib);
            BABYLON.MeshBuilder.CreateTube("pitFuelBraidedHose", {
              path: this._hosePath,
              radius: 0.038,
              instance: this._hoseMesh
            });
          }
        }
      }

      // 5. Mecánico Lollipop (STOP -> levanta paleta a GO! y despeja la salida)
      const lp = this._lollipopCrew;
      if (lp.fig && lp.fig.root && !lp.fig.root.isDisposed()) {
        lp.stepOut  += (lp.targetStepOut  - lp.stepOut)  * Math.min(1, d * 6.8);
        lp.poleLift += (lp.targetPoleLift - lp.poleLift) * Math.min(1, d * 10.5);

        lp.fig.root.position.x = lp.holdX + (lp.clearX - lp.holdX) * lp.stepOut;
        if (lp.polePivot) {
          lp.polePivot.rotation.x = -lp.poleLift * 1.18;
          lp.polePivot.rotation.z = lp.poleLift * Math.PI;
        }
      }
    }

    dispose() {
      this._loadGen++;
      const ctx = this.trackMgr && this.trackMgr.ctx;
      if (this._shadowMeshes.length && ctx && ctx.graphics && typeof ctx.graphics.unregisterShadowCaster === "function") {
        for (let i = 0; i < this._shadowMeshes.length; i++) {
          ctx.graphics.unregisterShadowCaster(this._shadowMeshes[i]);
        }
      }
      this._shadowMeshes = [];

      if (this._glbMasterRoot) {
        try { this._glbMasterRoot.dispose(false, true); } catch (e) {}
        this._glbMasterRoot = null;
      }
      if (this._pitRoot) {
        try { this._pitRoot.dispose(false, true); } catch (e) {}
        this._pitRoot = null;
      }
      for (let i = 0; i < this._materials.length; i++) {
        try { this._materials[i].dispose(true, false); } catch (e) {}
      }
      for (let i = 0; i < this._textures.length; i++) {
        try { this._textures[i].dispose(); } catch (e) {}
      }
      this._materials = [];
      this._textures = [];
      this._allFigures = [];
      this._newCompoundStripeMat = null;
      this._oldCompoundStripeMat = null;
      this._signalMats = { amber: null, red: null, green: null };

      this._wheelCrews = [];
      this._hoseMesh = null;
      this._hosePath = [];
      this._gantryAnim.pivot = null;
      this._fuelCrew.fig = null;
      this._fuelCrew.nozzleRoot = null;
      this._lollipopCrew.fig = null;
      this._lollipopCrew.polePivot = null;
    }

    async loadAll(scene) {
      const cfg = this.trackMgr && this.trackMgr.pitConfig;
      if (!cfg || !cfg.enabled || !cfg.pitBoxAnchor) return;

      const pitSide = cfg.side || 1;
      const root = new BABYLON.TransformNode("pitPropsCrewAndGearRoot", scene);
      root.parent = cfg.pitBoxAnchor;
      this._pitRoot = root;
      this._allFigures = [];

      const mats = this._createBaseMaterials(scene);
      this._buildOverheadGantryAndSignal(scene, root, pitSide, mats);
      this._buildFuelRigAndCrew(scene, root, pitSide, mats);
      this._buildWheelCrews(scene, root, pitSide, mats);
      this._buildLollipopCrew(scene, root, pitSide, mats);
      this._buildBoxEquipmentAndNeighborRacks(scene, root, pitSide, mats);

      const gen = ++this._loadGen;
      await this._loadAndInstanceMechanicGLB(scene, gen);
    }
  }

  GT.PitPropsManager = PitPropsManager;
})(window.GT = window.GT || {});
