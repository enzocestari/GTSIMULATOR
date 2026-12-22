// src/tracks/TrackSceneryBuilder.js — Constructor Modular AAA de Circuito GP (v1.1 — Fix Horizonte 360°, Cero Duplicados y Acabado PBR)
// - 100% Marcas Propias ONOKI Games / ONK (cero marcas reales) + streaming automático en los 24 sectores de TrackManager
// - v1.1 (Auditoría AAA de Video):
//   * FIX CRÍTICO: calcula el anillo de horizonte 360° desde `trackMgr.samples` con margen >= 1.350 m fuera del circuito (radius >= 2.650 m, fogEnabled=false), eliminando al 100% la "nube blanca" que cruzaba Curva Grande
//   * Deduplicación automática espacial y por nombre: apaga carteles `200/150/100/50` y pórticos viejos duplicados sin tocar pista, pianos, barreras ni boxes
//   * Calibración anti-reflejo lechoso del asfalto al encarar el sol (`roughness >= 0.90`, `environmentIntensity <= 0.44`)
//   * Línea de meta PBR envejecida (recibe sombras, sin blanco fluorescente), puestos de comisarios con ventanas, barandas en tribunas, carteles asentados sobre el Armco y grava con borde difuminado
(function (GT) {
  "use strict";

  const BRAND_SPONSORS = [
    { title: "ONOKI GAMES",    sub: "GT SIMULATOR",    bg: "#0b1324", accent: "#dc2626", txt: "#ffffff" },
    { title: "PIRTON TIRES",   sub: "PRO COMPOUND",    bg: "#111827", accent: "#facc15", txt: "#ffffff" },
    { title: "VELOX OIL",      sub: "RACING SYNTH",    bg: "#082f49", accent: "#38bdf8", txt: "#ffffff" },
    { title: "KRONOS TIMING",  sub: "OFFICIAL CLOCK",  bg: "#14532d", accent: "#4ade80", txt: "#ffffff" },
    { title: "APEX FUEL",      sub: "102 OCTANE",      bg: "#450a0a", accent: "#f97316", txt: "#ffffff" },
    { title: "NITROX BRAKES",  sub: "CARBON CERAMIC",  bg: "#1e1b4b", accent: "#e11d48", txt: "#ffffff" }
  ];

  const DEFAULT_BRIDGES = [
    { distM: 455,  title: "PIRTON TIRES", sub: "PRO GRIP COMPOUND", bg: "#111827", accent: "#facc15" },
    { distM: 1475, title: "ONOKI GAMES",  sub: "VELOZ GP • ONK",    bg: "#0b1324", accent: "#dc2626" },
    { distM: 3255, title: "VELOX OIL",    sub: "SYNTHETIC RACING",  bg: "#082f49", accent: "#38bdf8" }
  ];

  const DEFAULT_GRANDSTANDS = [
    { distM: -72,  side: -1, widthM: 46, depthM: 12, label: "TRIBUNA PRINCIPAL • ONOKI" },
    { distM: 22,   side: -1, widthM: 52, depthM: 12, label: "VELOZ GP • RECTA META" },
    { distM: 112,  side: -1, widthM: 44, depthM: 12, label: "PIRTON TIRES • SECTOR 1" },
    { distM: 845,  side: -1, widthM: 40, depthM: 10, label: "CURVA 1 • VELOX OIL" },
    { distM: 1915, side:  1, widthM: 38, depthM: 10, label: "CHICANA NORTE • KRONOS" },
    { distM: 3985, side:  1, widthM: 42, depthM: 10, label: "CURVA RAPIDA • APEX FUEL" },
    { distM: 5220, side: -1, widthM: 46, depthM: 11, label: "CURVON FINAL • ONK" }
  ];

  const DEFAULT_CHEVRON_ZONES = [
    { distStart: 810,  distEnd: 865,  side: -1, dir:  1 },
    { distStart: 1885, distEnd: 1940, side:  1, dir: -1 },
    { distStart: 2210, distEnd: 2295, side: -1, dir:  1 },
    { distStart: 2520, distEnd: 2605, side: -1, dir:  1 },
    { distStart: 3935, distEnd: 3995, side:  1, dir: -1 },
    { distStart: 5030, distEnd: 5260, side: -1, dir:  1 }
  ];

  const DEFAULT_GRAVEL_ZONES = [
    { distStart: 790,  distEnd: 880,  side: -1, widthM: 7.5 },
    { distStart: 1870, distEnd: 1965, side:  1, widthM: 7.2 },
    { distStart: 2195, distEnd: 2320, side: -1, widthM: 7.2 },
    { distStart: 2505, distEnd: 2630, side: -1, widthM: 7.5 },
    { distStart: 3925, distEnd: 4050, side:  1, widthM: 7.5 },
    { distStart: 5015, distEnd: 5340, side: -1, widthM: 8.5 }
  ];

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

  function sampleAtDist(trackMgr, distM) {
    const sm = trackMgr && trackMgr.samples;
    if (!sm || !sm.length) return null;
    const tl = trackMgr.totalLength || 5793;
    const dNorm = ((distM % tl) + tl) % tl;
    const n = sm.length;
    const estIdx = Math.floor((dNorm / tl) * n) % n;

    let bestIdx = estIdx;
    let bestErr = Math.abs(sm[estIdx].dist - dNorm);
    if (bestErr > tl * 0.5) bestErr = tl - bestErr;

    for (let off = -14; off <= 14; off++) {
      const k = (estIdx + off + n) % n;
      let err = Math.abs(sm[k].dist - dNorm);
      if (err > tl * 0.5) err = tl - err;
      if (err < bestErr) {
        bestErr = err;
        bestIdx = k;
      }
    }
    return { s: sm[bestIdx], idx: bestIdx };
  }

  function getBarrierLat(s, side) {
    const raw = side < 0 ? s.barrierL : s.barrierR;
    const hw = Number.isFinite(s.halfW) ? s.halfW : 6.5;
    if (Number.isFinite(raw) && raw > hw + 0.5 && raw < 45) return raw;
    return hw + 8.5;
  }

  function getGroundYAtLat(s, signedLat) {
    const hw = Number.isFinite(s.halfW) ? s.halfW : 6.5;
    const bank = Number.isFinite(s.bankRad) ? s.bankRad : 0;
    const cLat = clamp(signedLat, -hw, hw);
    return (s.pos ? s.pos.y : 0) + Math.sin(bank) * cLat;
  }

  function isBlockedByPit(trackMgr, s, side) {
    if (!s) return true;
    const pitSide = (trackMgr.pitConfig && trackMgr.pitConfig.side) || 1;
    if (side !== pitSide) return false;
    return !!(s.hasPit || s.hasPitGarage || s.hasPitWall || s.isPitEntryFunnel || s.isPitExitFunnel || (Number.isFinite(s.pitOuter) && s.pitOuter < 50));
  }

  function registerInSector(trackMgr, sampleIdx, mesh) {
    if (!mesh || !trackMgr) return;
    if (typeof trackMgr._sectorIndexForSample === "function" && typeof trackMgr._registerSectorMesh === "function") {
      const si = trackMgr._sectorIndexForSample(sampleIdx);
      trackMgr._registerSectorMesh(si, mesh);
    }
  }

  function upgradeTex(trackMgr, tex, aniso = 4) {
    if (!tex) return;
    if (trackMgr && typeof trackMgr._upgradeTexture === "function") {
      trackMgr._upgradeTexture(tex, aniso);
    } else {
      try {
        tex.anisotropicFilteringLevel = aniso;
        tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
        tex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
      } catch (e) {}
    }
  }

  function pushQuad(pa, ua, ia, q0, q1, q2, q3, u0, u1, v0, v1) {
    const b = pa.length / 3;
    pa.push(
      q0[0], q0[1], q0[2],
      q1[0], q1[1], q1[2],
      q2[0], q2[1], q2[2],
      q3[0], q3[1], q3[2]
    );
    if (ua) ua.push(u0, v0, u1, v0, u1, v1, u0, v1);
    ia.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }

  class TrackSceneryBuilder {
    constructor() {
      this._root = null;
      this._materials = [];
      this._textures = [];
      this._spriteMgrs = [];
    }

    _trackMat(m) {
      if (m) {
        m.metadata = Object.assign(m.metadata || {}, { gtStaticFreezable: true });
        this._materials.push(m);
      }
      return m;
    }
    _trackTex(t) { if (t) this._textures.push(t); return t; }

    dispose() {
      for (let i = 0; i < this._spriteMgrs.length; i++) {
        try { this._spriteMgrs[i].dispose(); } catch (e) {}
      }
      this._spriteMgrs = [];

      if (this._root) {
        try { this._root.dispose(false, true); } catch (e) {}
        this._root = null;
      }
      for (let i = 0; i < this._materials.length; i++) {
        try { this._materials[i].dispose(true, false); } catch (e) {}
      }
      for (let i = 0; i < this._textures.length; i++) {
        try { this._textures[i].dispose(); } catch (e) {}
      }
      this._materials = [];
      this._textures = [];
    }

    build(trackMgr, scene) {
      this.dispose();
      if (!trackMgr || !scene || !trackMgr.trackRoot || !trackMgr.samples || trackMgr.samples.length < 20) return;

      const root = new BABYLON.TransformNode("trkSceneryProRoot", scene);
      root.parent = trackMgr.trackRoot;
      this._root = root;

      const spec = trackMgr.currentSpec || {};
      const mats = this._createSharedMaterials(trackMgr, scene);

      this._polishAsphaltAndDedupeLegacy(trackMgr, spec);
      this._buildHorizonRing(trackMgr, scene, root);
      this._buildStartFinishComplex(trackMgr, scene, root, mats);
      this._buildGrandstands(trackMgr, scene, root, spec, mats);
      this._buildOverheadBridges(trackMgr, scene, root, spec, mats);
      this._buildBrakingBoardsAndChevrons(trackMgr, scene, root, spec, mats);
      this._buildSponsorBoardsAndCatchFence(trackMgr, scene, root, mats);
      this._buildMarshalPostsAndGravel(trackMgr, scene, root, spec, mats);
      this._buildBrakingRubberMarks(trackMgr, scene, root, spec);
      this._buildSecondaryForestLayer(trackMgr, scene);
    }

    // Calibra el asfalto para eliminar el brillo blanco rasante al mirar al sol y limpia carteles/pórticos duplicados
    _polishAsphaltAndDedupeLegacy(trackMgr, spec) {
      if (!trackMgr.trackRoot || typeof trackMgr.trackRoot.getChildMeshes !== "function") return;

      const startHit = sampleAtDist(trackMgr, 0);
      const startPos = startHit && startHit.s ? startHit.s.pos : null;

      const brakingPts = (Array.isArray(spec.brakingPoints) && spec.brakingPoints.length)
        ? spec.brakingPoints
        : [{ s: 820, side: -1 }, { s: 1896, side: 1 }, { s: 3943, side: 1 }, { s: 5023, side: -1 }];

      const brkTargets = [];
      const dists = [200, 150, 100, 50];
      for (let b = 0; b < brakingPts.length; b++) {
        const bp = brakingPts[b];
        const side = bp.side || -1;
        for (let d = 0; d < dists.length; d++) {
          const hit = sampleAtDist(trackMgr, bp.s - dists[d]);
          if (!hit || !hit.s) continue;
          const bLat = getBarrierLat(hit.s, side);
          const latM = side * Math.max((hit.s.halfW || 6.5) + 2.0, bLat - 0.85);
          brkTargets.push({
            x: hit.s.pos.x + hit.s.right.x * latM,
            z: hit.s.pos.z + hit.s.right.z * latM
          });
        }
      }

      const protectedRe = /^(scn|pit|trkPit|gt|veh|mule|monza_asphalt|monza_kerbs|monza_runoff|monza_walls|monza_pitlane|monza_green|trkAsph|trkEmb|trkGround|trkTerrain|trkArmco|trkGuard|trkWall|trkTecPro|trkSurf|trkDot|trkLine|trkKerb)/i;
      const legacyNameRe = /(gantry_banner|monza_banner|fia_|pirelli|brk.?board|brake.?board|dist.?board|trkBrk|trkBoard|start.?gantry|start.?arch|start.?light|trkStart|sign_200|sign_150|sign_100|sign_50)/i;

      const meshes = trackMgr.trackRoot.getChildMeshes(false);
      const seenAsphMats = new Set();

      for (let i = 0; i < meshes.length; i++) {
        const m = meshes[i];
        if (!m || m.isDisposed()) continue;
        const nm = m.name || "";

        // 1. Reduce reflejo lechoso del asfalto al encarar el sol (conserva grano detailMap y sombras)
        if (/asphalt/i.test(nm) && !/pit/i.test(nm) && m.material instanceof BABYLON.PBRMaterial && !seenAsphMats.has(m.material)) {
          seenAsphMats.add(m.material);
          m.material.roughness = Math.max(m.material.roughness || 0.84, 0.91);
          m.material.metallic = Math.min(m.material.metallic || 0.04, 0.02);
          m.material.environmentIntensity = Math.min(m.material.environmentIntensity || 0.62, 0.42);
        }

        if (protectedRe.test(nm)) continue;

        // 2. Desactiva por nombre carteles/pórticos heredados
        if (legacyNameRe.test(nm)) {
          try { m.isVisible = false; m.setEnabled(false); } catch (e) {}
          continue;
        }

        // 3. Deduplicación espacial segura para carteles `200/150/100/50` y arco de meta duplicado
        if (!m.getTotalVertices || m.getTotalVertices() <= 0) continue;
        try {
          m.computeWorldMatrix(true);
          const bb = m.getBoundingInfo().boundingBox;
          const mn = bb.minimumWorld;
          const mx = bb.maximumWorld;
          const sx = mx.x - mn.x;
          const sy = mx.y - mn.y;
          const sz = mx.z - mn.z;
          const cx = 0.5 * (mn.x + mx.x);
          const cz = 0.5 * (mn.z + mx.z);

          // Arco viejo superpuesto en recta de meta
          if (startPos && mx.y > 4.2 && Math.max(sx, sz) < 28 && Math.min(sx, sz) < 6.5) {
            if (Math.hypot(cx - startPos.x, cz - startPos.z) < 20.0) {
              m.isVisible = false;
              m.setEnabled(false);
              continue;
            }
          }

          // Cartelito de frenada viejo duplicado junto a nuestros 200/150/100/50
          if (Math.max(sx, sz) < 3.4 && sy < 3.4) {
            for (let k = 0; k < brkTargets.length; k++) {
              if (Math.hypot(cx - brkTargets[k].x, cz - brkTargets[k].z) < 8.5) {
                m.isVisible = false;
                m.setEnabled(false);
                break;
              }
            }
          }
        } catch (e) {}
      }
    }

    _createSharedMaterials(trackMgr, scene) {
      const steelMat = this._trackMat(new BABYLON.PBRMaterial("scnSteelMat", scene));
      steelMat.albedoColor = new BABYLON.Color3(0.24, 0.27, 0.32);
      steelMat.metallic = 0.72;
      steelMat.roughness = 0.42;
      steelMat.environmentIntensity = 0.62;

      const concreteMat = this._trackMat(new BABYLON.PBRMaterial("scnConcreteMat", scene));
      concreteMat.albedoColor = new BABYLON.Color3(0.56, 0.58, 0.61);
      concreteMat.metallic = 0.04;
      concreteMat.roughness = 0.88;
      concreteMat.environmentIntensity = 0.44;

      const roofMat = this._trackMat(new BABYLON.PBRMaterial("scnStandRoofMat", scene));
      roofMat.albedoColor = new BABYLON.Color3(0.80, 0.83, 0.88);
      roofMat.metallic = 0.14;
      roofMat.roughness = 0.60;
      roofMat.environmentIntensity = 0.48;
      roofMat.backFaceCulling = false;

      const underRoofMat = this._trackMat(new BABYLON.PBRMaterial("scnStandUnderRoofMat", scene));
      underRoofMat.albedoColor = new BABYLON.Color3(0.16, 0.19, 0.24);
      underRoofMat.metallic = 0.10;
      underRoofMat.roughness = 0.86;
      underRoofMat.environmentIntensity = 0.32;

      const darkHousingMat = this._trackMat(new BABYLON.PBRMaterial("scnDarkHousingMat", scene));
      darkHousingMat.albedoColor = new BABYLON.Color3(0.08, 0.10, 0.14);
      darkHousingMat.metallic = 0.25;
      darkHousingMat.roughness = 0.52;

      const safetyOrangeMat = this._trackMat(new BABYLON.PBRMaterial("scnSafetyOrangeMat", scene));
      safetyOrangeMat.albedoColor = new BABYLON.Color3(0.90, 0.32, 0.06);
      safetyOrangeMat.metallic = 0.06;
      safetyOrangeMat.roughness = 0.58;

      const ledRedMat = this._trackMat(new BABYLON.PBRMaterial("scnStartLedRedMat", scene));
      ledRedMat.unlit = true;
      ledRedMat.albedoColor = new BABYLON.Color3(0.95, 0.12, 0.12);

      const ledGreenMat = this._trackMat(new BABYLON.PBRMaterial("scnMarshalLedGreenMat", scene));
      ledGreenMat.unlit = true;
      ledGreenMat.albedoColor = new BABYLON.Color3(0.16, 0.94, 0.40);

      // Textura arquitectónica para cabinas de comisarios (ventanas polarizadas, marco y franja de seguridad)
      const boothTex = this._trackTex(new BABYLON.DynamicTexture("scnMarshalBoothTex", { width: 256, height: 256 }, scene, true));
      const mbc = boothTex.getContext();
      mbc.fillStyle = "#cbd5e1";
      mbc.fillRect(0, 0, 256, 256);
      // Franja inferior de hormigón oscuro + cinta naranja de seguridad
      mbc.fillStyle = "#334155";
      mbc.fillRect(0, 178, 256, 78);
      mbc.fillStyle = "#ea580c";
      mbc.fillRect(0, 160, 256, 20);
      mbc.fillStyle = "#f8fafc";
      mbc.fillRect(0, 154, 256, 6);
      // Ventana panorámica de observación polarizada con reflejo
      mbc.fillStyle = "#0f172a";
      mbc.fillRect(20, 28, 216, 108);
      mbc.fillStyle = "rgba(125, 211, 252, 0.18)";
      mbc.beginPath();
      mbc.moveTo(34, 34); mbc.lineTo(104, 34); mbc.lineTo(68, 130); mbc.lineTo(24, 130);
      mbc.closePath();
      mbc.fill();
      mbc.strokeStyle = "#475569";
      mbc.lineWidth = 8;
      mbc.strokeRect(20, 28, 216, 108);
      // Montante central de ventana
      mbc.fillStyle = "#334155";
      mbc.fillRect(124, 28, 8, 108);
      // Letrero ONK discreto
      mbc.fillStyle = "#f8fafc";
      mbc.font = "900 22px sans-serif";
      mbc.textAlign = "center";
      mbc.textBaseline = "middle";
      mbc.fillText("ONK POST", 128, 218);
      boothTex.update(true);
      upgradeTex(trackMgr, boothTex, 4);

      const marshalBoothMat = this._trackMat(new BABYLON.PBRMaterial("scnMarshalBoothMat", scene));
      marshalBoothMat.albedoTexture = boothTex;
      marshalBoothMat.metallic = 0.08;
      marshalBoothMat.roughness = 0.68;
      marshalBoothMat.environmentIntensity = 0.50;

      // Textura de gradas con público multicolor + pasillos de hormigón
      const crowdTex = this._trackTex(new BABYLON.DynamicTexture("scnCrowdTex", { width: 512, height: 256 }, scene, true));
      const cc = crowdTex.getContext();
      const rng = createRng(9103);
      cc.fillStyle = "#334155";
      cc.fillRect(0, 0, 512, 256);

      const seatColors = ["#dc2626", "#facc15", "#e2e8f0", "#2563eb", "#0f172a", "#f97316", "#16a34a", "#cbd5e1"];
      for (let row = 0; row < 12; row++) {
        const y = row * 21 + 3;
        cc.fillStyle = row % 2 === 0 ? "#475569" : "#3b4758";
        cc.fillRect(0, y + 14, 512, 7);
        for (let col = 0; col < 56; col++) {
          const x = col * 9 + 1;
          // Escaleras de hormigón cada 18 asientos
          if (col % 18 === 0) {
            cc.fillStyle = "#94a3b8";
            cc.fillRect(x, y, 8, 20);
            continue;
          }
          if (rng() > 0.20) {
            cc.fillStyle = seatColors[Math.floor(rng() * seatColors.length)];
            cc.fillRect(x, y + 4, 7, 10);
            cc.fillStyle = rng() > 0.5 ? "#f1c27d" : "#d9a066";
            cc.fillRect(x + 2, y + 1, 3, 3);
          } else {
            cc.fillStyle = "#1e293b";
            cc.fillRect(x, y + 6, 7, 8);
          }
        }
      }
      crowdTex.update(true);
      upgradeTex(trackMgr, crowdTex, 4);

      const crowdMat = this._trackMat(new BABYLON.PBRMaterial("scnCrowdMat", scene));
      crowdMat.albedoTexture = crowdTex;
      crowdMat.metallic = 0.02;
      crowdMat.roughness = 0.88;
      crowdMat.environmentIntensity = 0.44;
      crowdMat.backFaceCulling = false;

      // Malla metálica de seguridad (*catch fencing*)
      const fenceTex = this._trackTex(new BABYLON.DynamicTexture("scnFenceTex", { width: 128, height: 128 }, scene, true));
      const fc = fenceTex.getContext();
      fc.clearRect(0, 0, 128, 128);
      fc.strokeStyle = "rgba(180, 192, 206, 0.38)";
      fc.lineWidth = 2;
      for (let i = 0; i <= 128; i += 16) {
        fc.beginPath(); fc.moveTo(i, 0); fc.lineTo(i, 128); fc.stroke();
        fc.beginPath(); fc.moveTo(0, i); fc.lineTo(128, i); fc.stroke();
      }
      fc.fillStyle = "rgba(56, 66, 78, 0.85)";
      fc.fillRect(0, 0, 128, 5);
      fc.fillRect(0, 123, 128, 5);
      fenceTex.hasAlpha = true;
      fenceTex.update(true);
      upgradeTex(trackMgr, fenceTex, 4);

      const fenceMat = this._trackMat(new BABYLON.PBRMaterial("scnFenceMat", scene));
      fenceMat.albedoTexture = fenceTex;
      fenceMat.albedoColor = BABYLON.Color3.White();
      fenceMat.useAlphaFromAlbedoTexture = true;
      fenceMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      fenceMat.metallic = 0.35;
      fenceMat.roughness = 0.55;
      fenceMat.backFaceCulling = false;

      // Textura granular de grava / leca con bordes suaves difuminados (alpha feather en U)
      const gravelTex = this._trackTex(new BABYLON.DynamicTexture("scnGravelTex", { width: 256, height: 256 }, scene, true));
      const grc = gravelTex.getContext();
      const grRng = createRng(4417);
      grc.clearRect(0, 0, 256, 256);
      grc.fillStyle = "#bda786";
      grc.fillRect(0, 0, 256, 256);
      for (let y = 0; y < 256; y += 8) {
        grc.fillStyle = "rgba(82, 66, 46, 0.16)";
        grc.fillRect(0, y, 256, 3);
      }
      for (let i = 0; i < 6500; i++) {
        const x = grRng() * 256;
        const y = grRng() * 256;
        const r = grRng();
        grc.fillStyle = r > 0.6 ? "rgba(240, 228, 206, 0.42)" : (r > 0.25 ? "rgba(108, 92, 70, 0.38)" : "rgba(62, 52, 40, 0.36)");
        grc.fillRect(x, y, 2.2, 2.2);
      }
      // Difuminado de bordes izquierdo/derecho para transición natural sobre el césped
      grc.globalCompositeOperation = "destination-in";
      const grMask = grc.createLinearGradient(0, 0, 256, 0);
      grMask.addColorStop(0.00, "rgba(255,255,255,0.0)");
      grMask.addColorStop(0.11, "rgba(255,255,255,1.0)");
      grMask.addColorStop(0.89, "rgba(255,255,255,1.0)");
      grMask.addColorStop(1.00, "rgba(255,255,255,0.0)");
      grc.fillStyle = grMask;
      grc.fillRect(0, 0, 256, 256);
      grc.globalCompositeOperation = "source-over";
      gravelTex.hasAlpha = true;
      gravelTex.update(true);
      upgradeTex(trackMgr, gravelTex, 6);
      gravelTex.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;

      const gravelMat = this._trackMat(new BABYLON.PBRMaterial("scnGravelMat", scene));
      gravelMat.albedoTexture = gravelTex;
      gravelMat.albedoColor = BABYLON.Color3.White();
      gravelMat.useAlphaFromAlbedoTexture = true;
      gravelMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      gravelMat.metallic = 0.02;
      gravelMat.roughness = 0.96;
      gravelMat.environmentIntensity = 0.36;
      gravelMat.backFaceCulling = false;
      gravelMat.zOffset = -1.8;

      return {
        steelMat, concreteMat, roofMat, underRoofMat, darkHousingMat, safetyOrangeMat,
        ledRedMat, ledGreenMat, marshalBoothMat, crowdMat, fenceMat, gravelMat
      };
    }

    // 1. Anillo panorámico 360° calculado directamente desde `trackMgr.samples` (radio >= 2.650 m -> 100% fuera de toda la pista)
    _buildHorizonRing(trackMgr, scene, root) {
      const sm = trackMgr.samples;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let i = 0; i < sm.length; i++) {
        const p = sm[i] && sm[i].pos;
        if (!p) continue;
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      if (!Number.isFinite(minX)) {
        minX = -400; maxX = 1400; minZ = -700; maxZ = 1900;
      }

      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      let maxTrackR = 0;
      for (let i = 0; i < sm.length; i++) {
        const p = sm[i] && sm[i].pos;
        if (!p) continue;
        const r = Math.hypot(p.x - cx, p.z - cz);
        if (r > maxTrackR) maxTrackR = r;
      }

      // Mínimo 1.350 m más allá de la curva más alejada del circuito: nunca atraviesa pista ni cámara
      const radius = Math.max(2650, maxTrackR + 1350);

      const dt = this._trackTex(new BABYLON.DynamicTexture("scnHorizon360Tex", { width: 1024, height: 256 }, scene, true));
      const c = dt.getContext();
      c.clearRect(0, 0, 1024, 256);

      // Colinas lejanas suaves con perspectiva atmosférica natural (sin blanco lechoso)
      const hillGrad = c.createLinearGradient(0, 88, 0, 256);
      hillGrad.addColorStop(0.0, "rgba(96, 128, 146, 0.55)");
      hillGrad.addColorStop(0.55, "rgba(74, 104, 108, 0.78)");
      hillGrad.addColorStop(1.0, "rgba(42, 68, 48, 0.96)");
      c.fillStyle = hillGrad;
      c.beginPath();
      c.moveTo(0, 256);
      for (let x = 0; x <= 1024; x += 8) {
        const a = (x / 1024) * Math.PI * 2;
        const h = 104 + Math.sin(a * 3) * 28 + Math.sin(a * 7 + 1.2) * 14 + Math.cos(a * 11) * 6;
        c.lineTo(x, h);
      }
      c.lineTo(1024, 256);
      c.closePath();
      c.fill();

      // Cordón de bosque medio
      c.fillStyle = "rgba(40, 68, 44, 0.92)";
      c.beginPath();
      c.moveTo(0, 256);
      for (let x = 0; x <= 1024; x += 6) {
        const a = (x / 1024) * Math.PI * 2;
        const h = 166 + Math.sin(a * 15) * 11 + Math.cos(a * 31) * 7 + Math.sin(a * 57) * 4;
        c.lineTo(x, h);
      }
      c.lineTo(1024, 256);
      c.closePath();
      c.fill();

      // Base forestal oscura apoyada bajo el terreno
      c.fillStyle = "#1d3520";
      c.beginPath();
      c.moveTo(0, 256);
      for (let x = 0; x <= 1024; x += 4) {
        const a = (x / 1024) * Math.PI * 2;
        const h = 200 + Math.sin(a * 25 + 0.7) * 8 + Math.cos(a * 71) * 4;
        c.lineTo(x, h);
      }
      c.lineTo(1024, 256);
      c.closePath();
      c.fill();

      // Margen superior 100% transparente + CLAMP en V para evitar franja oscura horizontal en el cielo por mipmap wrap
      c.clearRect(0, 0, 1024, 6);

      dt.hasAlpha = true;
      dt.update(true);
      upgradeTex(trackMgr, dt, 4);
      dt.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
      dt.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;

      const mat = this._trackMat(new BABYLON.PBRMaterial("scnHorizon360Mat", scene));
      mat.unlit = true;
      mat.albedoTexture = dt;
      mat.albedoColor = BABYLON.Color3.White();
      mat.useAlphaFromAlbedoTexture = true;
      mat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      mat.disableDepthWrite = true;
      mat.backFaceCulling = false;
      mat.fogEnabled = false; // Evita el lavado blanco de niebla sobre la silueta lejana

      const ring = BABYLON.MeshBuilder.CreateCylinder("scnHorizon360Ring", {
        diameter: radius * 2,
        height: 210,
        tessellation: 56,
        hasRings: false,
        enclose: false,
        cap: BABYLON.Mesh.NO_CAP,
        sideOrientation: BABYLON.Mesh.BACKSIDE
      }, scene);
      ring.parent = root;
      ring.position.set(cx, 68, cz);
      ring.material = mat;
      ring.isPickable = false;
      ring.receiveShadows = false;
      ring.alphaIndex = 6;
      ring.freezeWorldMatrix();
    }

    // 2. Pórtico de Largada/Meta `VELOZ GP • ONK` + Semáforo 5 luces + Torre KRONOS + Meta PBR + Grilla
    _buildStartFinishComplex(trackMgr, scene, root, mats) {
      const hit = sampleAtDist(trackMgr, 0);
      if (!hit || !hit.s) return;
      const s = hit.s;
      const heading = Math.atan2(s.flatTan.x, s.flatTan.z);
      const pitSide = (trackMgr.pitConfig && trackMgr.pitConfig.side) || 1;

      const gAnchor = new BABYLON.TransformNode("scnStartGantryAnchor", scene);
      gAnchor.parent = root;
      gAnchor.position.set(s.pos.x, s.pos.y, s.pos.z);
      gAnchor.rotation.y = heading;

      const bL = getBarrierLat(s, -1);
      const bR = getBarrierLat(s, 1);
      const leftLegX = -Math.min(bL + 0.5, (s.halfW || 7.0) + 4.2);
      const rightLegX = (s.hasPitWall && Number.isFinite(s.pitWallLat))
        ? (pitSide * s.pitWallLat)
        : Math.min(bR + 0.5, (s.halfW || 7.0) + 4.2);
      const spanW = Math.abs(rightLegX - leftLegX);
      const midX = (leftLegX + rightLegX) * 0.5;
      const deckY = 6.70;

      for (const lx of [leftLegX, rightLegX]) {
        const col = BABYLON.MeshBuilder.CreateBox("scnStartCol_" + (lx < 0 ? "L" : "R"), {
          width: 0.42, height: deckY + 1.15, depth: 0.54
        }, scene);
        col.parent = gAnchor;
        col.position.set(lx, (deckY + 1.15) * 0.5, 0);
        col.material = mats.steelMat;
        col.isPickable = false;
        col.freezeWorldMatrix();
      }

      const mainBeam = BABYLON.MeshBuilder.CreateBox("scnStartBeam", {
        width: spanW + 0.8, height: 1.50, depth: 0.88
      }, scene);
      mainBeam.parent = gAnchor;
      mainBeam.position.set(midX, deckY + 0.35, 0);
      mainBeam.material = mats.darkHousingMat;
      mainBeam.isPickable = false;
      mainBeam.freezeWorldMatrix();

      const banTex = this._trackTex(new BABYLON.DynamicTexture("scnStartBannerTex", { width: 1024, height: 192 }, scene, true));
      const bc = banTex.getContext();
      bc.fillStyle = "#081020";
      bc.fillRect(0, 0, 1024, 192);
      bc.fillStyle = "#dc2626";
      bc.fillRect(0, 0, 1024, 18);
      bc.fillStyle = "#facc15";
      bc.fillRect(0, 174, 1024, 18);
      for (const ix of [34, 868]) {
        bc.fillStyle = "#dc2626";
        bc.fillRect(ix, 42, 122, 108);
        bc.fillStyle = "#ffffff";
        bc.font = "900 44px sans-serif";
        bc.textAlign = "center";
        bc.textBaseline = "middle";
        bc.fillText("ONK", ix + 61, 98);
      }
      bc.fillStyle = "#ffffff";
      bc.font = "900 66px sans-serif";
      bc.textAlign = "center";
      bc.textBaseline = "middle";
      bc.fillText("AUTÓDROMO VELOZ GP", 512, 82);
      bc.fillStyle = "#94a3b8";
      bc.font = "800 28px sans-serif";
      bc.fillText("ONOKI GAMES  •  PIRTON TIRES  •  KRONOS TIMING", 512, 140);
      banTex.update(true);
      upgradeTex(trackMgr, banTex, 6);

      const banMat = this._trackMat(new BABYLON.PBRMaterial("scnStartBannerMat", scene));
      banMat.unlit = true;
      banMat.albedoTexture = banTex;

      const boardW = Math.min(spanW - 0.6, 15.6);
      const frontBoard = BABYLON.MeshBuilder.CreatePlane("scnStartBannerFront", { width: boardW, height: 1.44 }, scene);
      frontBoard.parent = gAnchor;
      frontBoard.position.set(0, deckY + 0.35, -0.46);
      frontBoard.rotation.y = 0;
      frontBoard.material = banMat;
      frontBoard.isPickable = false;
      frontBoard.freezeWorldMatrix();

      const backBoard = BABYLON.MeshBuilder.CreatePlane("scnStartBannerBack", { width: boardW, height: 1.44 }, scene);
      backBoard.parent = gAnchor;
      backBoard.position.set(0, deckY + 0.35, 0.46);
      backBoard.rotation.y = Math.PI;
      backBoard.material = banMat;
      backBoard.isPickable = false;
      backBoard.freezeWorldMatrix();

      const lightBar = BABYLON.MeshBuilder.CreateBox("scnStartLightBar", { width: 5.8, height: 0.44, depth: 0.24 }, scene);
      lightBar.parent = gAnchor;
      lightBar.position.set(0, deckY - 0.72, -0.35);
      lightBar.material = mats.darkHousingMat;
      lightBar.isPickable = false;
      lightBar.freezeWorldMatrix();

      for (let i = 0; i < 5; i++) {
        const lx = -2.0 + i * 1.0;
        const lens = BABYLON.MeshBuilder.CreateCylinder("scnStartLed_" + i, { diameter: 0.25, height: 0.06, tessellation: 12 }, scene);
        lens.parent = gAnchor;
        lens.position.set(lx, deckY - 0.72, -0.48);
        lens.rotation.x = Math.PI * 0.5;
        lens.material = mats.ledRedMat;
        lens.isPickable = false;
        lens.freezeWorldMatrix();
      }

      // Torre Digital de Tiempos ONK / KRONOS al costado izquierdo
      const towerRoot = new BABYLON.TransformNode("scnTimingTowerRoot", scene);
      towerRoot.parent = gAnchor;
      towerRoot.position.set(leftLegX - 3.6, 0, 12.0);

      const tPillar = BABYLON.MeshBuilder.CreateBox("scnTowerPillar", { width: 0.9, height: 11.2, depth: 0.9 }, scene);
      tPillar.parent = towerRoot;
      tPillar.position.set(0, 5.6, 0);
      tPillar.material = mats.darkHousingMat;
      tPillar.isPickable = false;
      tPillar.freezeWorldMatrix();

      const tTex = this._trackTex(new BABYLON.DynamicTexture("scnTimingTowerTex", { width: 256, height: 512 }, scene, true));
      const tc = tTex.getContext();
      tc.fillStyle = "#060d1c";
      tc.fillRect(0, 0, 256, 512);
      tc.fillStyle = "#dc2626";
      tc.fillRect(0, 0, 256, 72);
      tc.fillStyle = "#ffffff";
      tc.font = "900 32px sans-serif";
      tc.textAlign = "center";
      tc.textBaseline = "middle";
      tc.fillText("KRONOS", 128, 36);

      const rows = [
        { p: "1", c: "#dc2626", t: "ONK  1:38.4" },
        { p: "2", c: "#facc15", t: "PIR  +0.34" },
        { p: "3", c: "#38bdf8", t: "VLX  +0.82" },
        { p: "4", c: "#4ade80", t: "KRN  +1.19" },
        { p: "5", c: "#f97316", t: "APX  +1.65" },
        { p: "6", c: "#e11d48", t: "NTR  +2.10" },
        { p: "7", c: "#a855f7", t: "TRQ  +2.88" }
      ];
      tc.textAlign = "left";
      for (let r = 0; r < rows.length; r++) {
        const y = 94 + r * 56;
        tc.fillStyle = rows[r].c;
        tc.fillRect(14, y, 36, 40);
        tc.fillStyle = "#0b1120";
        tc.font = "900 24px monospace";
        tc.fillText(rows[r].p, 25, y + 22);
        tc.fillStyle = "#f8fafc";
        tc.font = "800 23px monospace";
        tc.fillText(rows[r].t, 62, y + 22);
      }
      tTex.update(true);

      const tMat = this._trackMat(new BABYLON.PBRMaterial("scnTimingTowerMat", scene));
      tMat.unlit = true;
      tMat.albedoTexture = tTex;

      const tFace = BABYLON.MeshBuilder.CreatePlane("scnTowerScreen", { width: 2.35, height: 6.2 }, scene);
      tFace.parent = towerRoot;
      tFace.position.set(0.55, 7.6, -0.48);
      tFace.rotation.y = -0.32;
      tFace.material = tMat;
      tFace.isPickable = false;
      tFace.freezeWorldMatrix();

      // Línea de meta ajedrezada PBR realista (recibe sombras, blanco envejecido con huellas de goma)
      const checkTex = this._trackTex(new BABYLON.DynamicTexture("scnStartFinishTex", { width: 256, height: 64 }, scene, true));
      const chc = checkTex.getContext();
      const sq = 16;
      for (let y = 0; y < 64; y += sq) {
        for (let x = 0; x < 256; x += sq) {
          chc.fillStyle = (((x / sq) + (y / sq)) % 2 === 0) ? "#cfd6df" : "#1a1f28";
          chc.fillRect(x, y, sq, sq);
        }
      }
      // Desgaste sutil de huellas de goma sobre el damero
      chc.fillStyle = "rgba(18, 22, 28, 0.24)";
      chc.fillRect(46, 0, 26, 64);
      chc.fillRect(184, 0, 26, 64);
      checkTex.update(true);
      upgradeTex(trackMgr, checkTex, 6);

      const checkMat = this._trackMat(new BABYLON.PBRMaterial("scnStartFinishMat", scene));
      checkMat.albedoTexture = checkTex;
      checkMat.metallic = 0.02;
      checkMat.roughness = 0.88;
      checkMat.environmentIntensity = 0.42;
      checkMat.zOffset = -3.8;

      const finishStrip = BABYLON.MeshBuilder.CreateGround("scnStartFinishLine", {
        width: (s.halfW || 7.0) * 1.92, height: 1.38, subdivisions: 1
      }, scene);
      finishStrip.parent = gAnchor;
      finishStrip.position.set(0, 0.062, 0);
      finishStrip.material = checkMat;
      finishStrip.receiveShadows = true;
      finishStrip.isPickable = false;
      finishStrip.freezeWorldMatrix();

      // 14 cajones de grilla envejecidos sobre la recta principal
      const gridTex = this._trackTex(new BABYLON.DynamicTexture("scnGridBoxTex", { width: 128, height: 256 }, scene, true));
      const grx = gridTex.getContext();
      grx.clearRect(0, 0, 128, 256);
      grx.fillStyle = "rgba(234, 186, 20, 0.82)";
      grx.fillRect(10, 12, 108, 16);
      grx.fillStyle = "rgba(220, 226, 234, 0.78)";
      grx.fillRect(10, 28, 12, 148);
      grx.fillRect(106, 28, 12, 148);
      gridTex.hasAlpha = true;
      gridTex.update(true);

      const gridMat = this._trackMat(new BABYLON.PBRMaterial("scnGridBoxMat", scene));
      gridMat.albedoTexture = gridTex;
      gridMat.albedoColor = BABYLON.Color3.White();
      gridMat.useAlphaFromAlbedoTexture = true;
      gridMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      gridMat.metallic = 0.02;
      gridMat.roughness = 0.88;
      gridMat.environmentIntensity = 0.42;
      gridMat.disableDepthWrite = true;
      gridMat.backFaceCulling = false;
      gridMat.zOffset = -3.8;

      const masterGrid = BABYLON.MeshBuilder.CreateGround("scnGridBoxMaster", { width: 2.45, height: 5.0, subdivisions: 1 }, scene);
      masterGrid.parent = root;
      masterGrid.material = gridMat;
      masterGrid.receiveShadows = true;
      masterGrid.isPickable = false;
      masterGrid.isVisible = false;
      masterGrid.alphaIndex = 66;

      for (let slot = 0; slot < 14; slot++) {
        const dSlot = -18.0 - slot * 8.5;
        const sh = sampleAtDist(trackMgr, dSlot);
        if (!sh || !sh.s) continue;
        const ss = sh.s;
        const lat = (slot % 2 === 0 ? -1 : 1) * Math.min(2.65, (ss.halfW || 6.5) * 0.42);
        const inst = masterGrid.createInstance("scnGridSlot_" + slot);
        inst.parent = root;
        inst.position.set(
          ss.pos.x + ss.right.x * lat,
          getGroundYAtLat(ss, lat) + 0.060,
          ss.pos.z + ss.right.z * lat
        );
        inst.rotation.y = Math.atan2(ss.flatTan.x, ss.flatTan.z);
        inst.receiveShadows = true;
        inst.isPickable = false;
        inst.computeWorldMatrix(true);
        inst.freezeWorldMatrix();
        registerInSector(trackMgr, sh.idx, inst);
      }
    }

    // 3. Tribunas cubiertas con público multicolor, baranda frontal, sombreado bajo techo y cenefa propia
    _buildGrandstands(trackMgr, scene, root, spec, mats) {
      const list = (Array.isArray(spec.grandstands) && spec.grandstands.length) ? spec.grandstands : DEFAULT_GRANDSTANDS;

      for (let i = 0; i < list.length; i++) {
        const st = list[i];
        const hit = sampleAtDist(trackMgr, st.distM);
        if (!hit || !hit.s) continue;
        const s = hit.s;
        if (isBlockedByPit(trackMgr, s, st.side)) continue;

        const bLat = getBarrierLat(s, st.side);
        const standLat = st.side * (bLat + (st.depthM || 10) * 0.5 + 3.4);
        const heading = Math.atan2(s.flatTan.x, s.flatTan.z);
        const gy = getGroundYAtLat(s, st.side * (s.halfW || 6.5));

        const pivot = new BABYLON.TransformNode("scnStand_" + i, scene);
        pivot.parent = root;
        pivot.position.set(
          s.pos.x + s.right.x * standLat,
          gy,
          s.pos.z + s.right.z * standLat
        );
        pivot.rotation.y = heading + (st.side > 0 ? 0 : Math.PI);

        const W = st.widthM || 42;
        const D = st.depthM || 10;
        const backH = 7.6;

        const baseWall = BABYLON.MeshBuilder.CreateBox("scnStandBase_" + i, { width: 0.72, height: 1.65, depth: W }, scene);
        baseWall.parent = pivot;
        baseWall.position.set(-D * 0.5 + 0.36, 0.82, 0);
        baseWall.material = mats.concreteMat;
        baseWall.isPickable = false;

        // Baranda metálica delantera sobre el muro de la tribuna
        const rail = BABYLON.MeshBuilder.CreateBox("scnStandRail_" + i, { width: 0.08, height: 0.10, depth: W }, scene);
        rail.parent = pivot;
        rail.position.set(-D * 0.5 + 0.20, 2.28, 0);
        rail.material = mats.steelMat;
        rail.isPickable = false;

        const backWall = BABYLON.MeshBuilder.CreateBox("scnStandBack_" + i, { width: 0.45, height: backH, depth: W }, scene);
        backWall.parent = pivot;
        backWall.position.set(D * 0.5 - 0.22, backH * 0.5, 0);
        backWall.material = mats.concreteMat;
        backWall.isPickable = false;

        // Graderío inclinado con público y escaleras
        const deckLen = Math.hypot(D - 0.8, 4.8);
        const deck = BABYLON.MeshBuilder.CreateBox("scnStandDeck_" + i, { width: deckLen, height: 0.35, depth: W - 0.4 }, scene);
        deck.parent = pivot;
        deck.position.set(0.0, 3.85, 0);
        deck.rotation.z = Math.atan2(4.8, D - 0.8);
        deck.material = mats.crowdMat;
        deck.isPickable = false;

        // Techo en voladizo + cielo raso oscuro inferior para dar profundidad real
        const roof = BABYLON.MeshBuilder.CreateBox("scnStandRoof_" + i, { width: D + 1.8, height: 0.22, depth: W + 1.0 }, scene);
        roof.parent = pivot;
        roof.position.set(-0.2, backH + 1.42, 0);
        roof.rotation.z = -0.10;
        roof.material = mats.roofMat;
        roof.isPickable = false;

        const underRoof = BABYLON.MeshBuilder.CreateBox("scnStandUnderRoof_" + i, { width: D + 1.4, height: 0.14, depth: W + 0.4 }, scene);
        underRoof.parent = pivot;
        underRoof.position.set(-0.2, backH + 1.24, 0);
        underRoof.rotation.z = -0.10;
        underRoof.material = mats.underRoofMat;
        underRoof.isPickable = false;

        const nCols = Math.max(3, Math.round(W / 12));
        for (let c = 0; c <= nCols; c++) {
          const cz = -W * 0.46 + (c / nCols) * (W * 0.92);
          const col = BABYLON.MeshBuilder.CreateBox(`scnStandCol_${i}_${c}`, { width: 0.22, height: backH + 1.4, depth: 0.22 }, scene);
          col.parent = pivot;
          col.position.set(D * 0.44, (backH + 1.4) * 0.5, cz);
          col.material = mats.steelMat;
          col.isPickable = false;
        }

        const fTex = this._trackTex(new BABYLON.DynamicTexture("scnStandFasciaTex_" + i, { width: 512, height: 64 }, scene, true));
        const fc = fTex.getContext();
        fc.fillStyle = "#0b1324";
        fc.fillRect(0, 0, 512, 64);
        fc.fillStyle = i % 2 === 0 ? "#dc2626" : "#facc15";
        fc.fillRect(0, 0, 512, 8);
        fc.fillRect(0, 56, 512, 8);
        fc.fillStyle = "#ffffff";
        fc.font = "900 28px sans-serif";
        fc.textAlign = "center";
        fc.textBaseline = "middle";
        fc.fillText(st.label || "AUTÓDROMO VELOZ GP", 256, 33);
        fTex.update(true);

        const fMat = this._trackMat(new BABYLON.PBRMaterial("scnStandFasciaMat_" + i, scene));
        fMat.unlit = true;
        fMat.albedoTexture = fTex;

        const fascia = BABYLON.MeshBuilder.CreatePlane("scnStandFascia_" + i, { width: W, height: 0.88 }, scene);
        fascia.parent = pivot;
        fascia.position.set(-D * 0.5 - 0.85, backH + 1.88, 0);
        fascia.rotation.y = Math.PI * 0.5;
        fascia.material = fMat;
        fascia.isPickable = false;

        const children = pivot.getChildMeshes();
        for (let k = 0; k < children.length; k++) {
          children[k].computeWorldMatrix(true);
          children[k].freezeWorldMatrix();
          registerInSector(trackMgr, hit.idx, children[k]);
        }
      }
    }

    // 4. Puentes publicitarios aéreos sobre las rectas principales
    _buildOverheadBridges(trackMgr, scene, root, spec, mats) {
      const list = (Array.isArray(spec.bridges) && spec.bridges.length) ? spec.bridges : DEFAULT_BRIDGES;

      for (let i = 0; i < list.length; i++) {
        const br = list[i];
        const hit = sampleAtDist(trackMgr, br.distM);
        if (!hit || !hit.s) continue;
        const s = hit.s;
        const heading = Math.atan2(s.flatTan.x, s.flatTan.z);

        const bL = getBarrierLat(s, -1);
        const bR = getBarrierLat(s, 1);
        const leftX = -(bL + 1.2);
        const rightX = bR + 1.2;
        const spanW = rightX - leftX;
        const midX = (leftX + rightX) * 0.5;
        const deckY = 6.45;

        const pivot = new BABYLON.TransformNode("scnBridge_" + i, scene);
        pivot.parent = root;
        pivot.position.set(s.pos.x, s.pos.y, s.pos.z);
        pivot.rotation.y = heading;

        for (const lx of [leftX, rightX]) {
          const leg = BABYLON.MeshBuilder.CreateBox(`scnBridgeLeg_${i}_${lx < 0 ? "L" : "R"}`, {
            width: 0.72, height: deckY + 1.4, depth: 1.40
          }, scene);
          leg.parent = pivot;
          leg.position.set(lx, (deckY + 1.4) * 0.5, 0);
          leg.material = mats.steelMat;
          leg.isPickable = false;
        }

        const deck = BABYLON.MeshBuilder.CreateBox("scnBridgeDeck_" + i, {
          width: spanW + 1.2, height: 1.88, depth: 2.10
        }, scene);
        deck.parent = pivot;
        deck.position.set(midX, deckY + 0.55, 0);
        deck.material = mats.darkHousingMat;
        deck.isPickable = false;

        const dt = this._trackTex(new BABYLON.DynamicTexture("scnBridgeSignTex_" + i, { width: 1024, height: 192 }, scene, true));
        const c = dt.getContext();
        c.fillStyle = br.bg || "#0b1324";
        c.fillRect(0, 0, 1024, 192);
        c.fillStyle = br.accent || "#facc15";
        c.fillRect(0, 0, 1024, 20);
        c.fillRect(0, 172, 1024, 20);
        c.fillStyle = "#ffffff";
        c.font = "900 72px sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(br.title || "ONOKI GAMES", 512, 82);
        c.fillStyle = br.accent || "#facc15";
        c.font = "800 32px sans-serif";
        c.fillText(br.sub || "VELOZ GP • ONK", 512, 142);
        dt.update(true);
        upgradeTex(trackMgr, dt, 6);

        const sMat = this._trackMat(new BABYLON.PBRMaterial("scnBridgeSignMat_" + i, scene));
        sMat.unlit = true;
        sMat.albedoTexture = dt;

        const signW = Math.min(spanW - 1.2, 18.0);
        for (const faceDir of [-1, 1]) {
          const board = BABYLON.MeshBuilder.CreatePlane(`scnBridgeSign_${i}_${faceDir < 0 ? "F" : "B"}`, {
            width: signW, height: 1.76
          }, scene);
          board.parent = pivot;
          board.position.set(0, deckY + 0.55, faceDir * 1.07);
          board.rotation.y = faceDir < 0 ? 0 : Math.PI;
          board.material = sMat;
          board.isPickable = false;
        }

        const children = pivot.getChildMeshes();
        for (let k = 0; k < children.length; k++) {
          children[k].computeWorldMatrix(true);
          children[k].freezeWorldMatrix();
          registerInSector(trackMgr, hit.idx, children[k]);
        }
      }
    }

    // 5. Carteles únicos de distancia de frenado (200 / 150 / 100 / 50 m) + paneles chevron en curvas
    _buildBrakingBoardsAndChevrons(trackMgr, scene, root, spec, mats) {
      const brakingPts = (Array.isArray(spec.brakingPoints) && spec.brakingPoints.length)
        ? spec.brakingPoints
        : [
            { s: 820,  side: -1 },
            { s: 1896, side:  1 },
            { s: 3943, side:  1 },
            { s: 5023, side: -1 }
          ];

      const distances = [200, 150, 100, 50];
      const boardMasters = {};

      for (let d = 0; d < distances.length; d++) {
        const distLabel = distances[d];
        const dt = this._trackTex(new BABYLON.DynamicTexture("scnBrakeBoardTex_" + distLabel, { width: 256, height: 192 }, scene, true));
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
        c.fillText(String(distLabel), 128, 114);
        dt.update(true);
        upgradeTex(trackMgr, dt, 4);

        const bm = this._trackMat(new BABYLON.PBRMaterial("scnBrakeBoardMat_" + distLabel, scene));
        bm.albedoTexture = dt;
        bm.roughness = 0.56;
        bm.metallic = 0.04;
        bm.environmentIntensity = 0.54;
        bm.backFaceCulling = false;

        const m = BABYLON.MeshBuilder.CreatePlane("scnBrakeBoardMaster_" + distLabel, { width: 1.32, height: 0.98 }, scene);
        m.parent = root;
        m.material = bm;
        m.isPickable = false;
        m.isVisible = false;
        boardMasters[distLabel] = m;
      }

      const postMaster = BABYLON.MeshBuilder.CreateBox("scnBrakePostMaster", { width: 0.08, height: 1.05, depth: 0.08 }, scene);
      postMaster.parent = root;
      postMaster.material = mats.steelMat;
      postMaster.isPickable = false;
      postMaster.isVisible = false;

      for (let b = 0; b < brakingPts.length; b++) {
        const bp = brakingPts[b];
        const side = bp.side || -1;

        for (let d = 0; d < distances.length; d++) {
          const dm = distances[d];
          const hit = sampleAtDist(trackMgr, bp.s - dm);
          if (!hit || !hit.s) continue;
          const s = hit.s;
          if (isBlockedByPit(trackMgr, s, side)) continue;

          const bLat = getBarrierLat(s, side);
          const latM = side * Math.max((s.halfW || 6.5) + 2.2, bLat - 0.85);
          const gy = getGroundYAtLat(s, latM);
          const heading = Math.atan2(s.flatTan.x, s.flatTan.z);

          const board = boardMasters[dm].createInstance(`scnBrk_${b}_${dm}`);
          board.parent = root;
          board.position.set(
            s.pos.x + s.right.x * latM,
            gy + 1.04,
            s.pos.z + s.right.z * latM
          );
          board.rotation.y = heading + side * 0.22;
          board.isPickable = false;
          board.computeWorldMatrix(true);
          board.freezeWorldMatrix();
          registerInSector(trackMgr, hit.idx, board);

          const post = postMaster.createInstance(`scnBrkPost_${b}_${dm}`);
          post.parent = root;
          post.position.set(
            s.pos.x + s.right.x * latM,
            gy + 0.52,
            s.pos.z + s.right.z * latM
          );
          post.rotation.y = heading;
          post.isPickable = false;
          post.computeWorldMatrix(true);
          post.freezeWorldMatrix();
          registerInSector(trackMgr, hit.idx, post);
        }
      }

      const makeChevronMaster = (name, dirRight) => {
        const dt = this._trackTex(new BABYLON.DynamicTexture(name + "_tex", { width: 256, height: 128 }, scene, true));
        const c = dt.getContext();
        c.fillStyle = "#facc15";
        c.fillRect(0, 0, 256, 128);
        c.fillStyle = "#0b1120";
        for (let k = 0; k < 3; k++) {
          const ox = 22 + k * 76;
          c.beginPath();
          if (dirRight) {
            c.moveTo(ox, 12); c.lineTo(ox + 34, 12); c.lineTo(ox + 68, 64);
            c.lineTo(ox + 34, 116); c.lineTo(ox, 116); c.lineTo(ox + 34, 64);
          } else {
            c.moveTo(ox + 68, 12); c.lineTo(ox + 34, 12); c.lineTo(ox, 64);
            c.lineTo(ox + 34, 116); c.lineTo(ox + 68, 116); c.lineTo(ox + 34, 64);
          }
          c.closePath();
          c.fill();
        }
        dt.update(true);
        upgradeTex(trackMgr, dt, 4);

        const cm = this._trackMat(new BABYLON.PBRMaterial(name + "_mat", scene));
        cm.albedoTexture = dt;
        cm.roughness = 0.58;
        cm.metallic = 0.05;
        cm.environmentIntensity = 0.50;
        cm.backFaceCulling = false;

        const m = BABYLON.MeshBuilder.CreatePlane(name + "_master", { width: 4.4, height: 1.00 }, scene);
        m.parent = root;
        m.material = cm;
        m.isPickable = false;
        m.isVisible = false;
        return m;
      };

      const chevR = makeChevronMaster("scnChevR", true);
      const chevL = makeChevronMaster("scnChevL", false);

      for (let z = 0; z < DEFAULT_CHEVRON_ZONES.length; z++) {
        const cz = DEFAULT_CHEVRON_ZONES[z];
        const master = cz.dir > 0 ? chevR : chevL;
        for (let d = cz.distStart; d <= cz.distEnd; d += 12.0) {
          const hit = sampleAtDist(trackMgr, d);
          if (!hit || !hit.s) continue;
          const s = hit.s;
          if (isBlockedByPit(trackMgr, s, cz.side)) continue;

          const bLat = getBarrierLat(s, cz.side);
          const latM = cz.side * (bLat - 0.10);
          const gy = getGroundYAtLat(s, latM);
          const heading = Math.atan2(s.flatTan.x, s.flatTan.z);

          const inst = master.createInstance(`scnChev_${z}_${Math.round(d)}`);
          inst.parent = root;
          inst.position.set(
            s.pos.x + s.right.x * latM,
            gy + 1.32,
            s.pos.z + s.right.z * latM
          );
          inst.rotation.y = heading + (cz.side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
          inst.isPickable = false;
          inst.computeWorldMatrix(true);
          inst.freezeWorldMatrix();
          registerInSector(trackMgr, hit.idx, inst);
        }
      }
    }

    // 6. Cartelería de sponsors asentada al ras sobre el Armco + malla de seguridad
    _buildSponsorBoardsAndCatchFence(trackMgr, scene, root, mats) {
      const boardMasters = [];
      for (let i = 0; i < BRAND_SPONSORS.length; i++) {
        const sp = BRAND_SPONSORS[i];
        const dt = this._trackTex(new BABYLON.DynamicTexture("scnSponsorTex_" + i, { width: 512, height: 128 }, scene, true));
        const c = dt.getContext();
        c.fillStyle = sp.bg;
        c.fillRect(0, 0, 512, 128);
        c.fillStyle = sp.accent;
        c.fillRect(0, 0, 18, 128);
        c.fillRect(494, 0, 18, 128);
        c.fillRect(0, 114, 512, 14);
        c.fillStyle = sp.txt;
        c.font = "900 50px sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(sp.title, 256, 52);
        c.fillStyle = sp.accent;
        c.font = "800 24px sans-serif";
        c.fillText(sp.sub, 256, 94);
        dt.update(true);
        upgradeTex(trackMgr, dt, 4);

        const bm = this._trackMat(new BABYLON.PBRMaterial("scnSponsorMat_" + i, scene));
        bm.albedoTexture = dt;
        bm.roughness = 0.62;
        bm.metallic = 0.04;
        bm.environmentIntensity = 0.48;
        bm.backFaceCulling = false;

        const m = BABYLON.MeshBuilder.CreatePlane("scnSponsorMaster_" + i, { width: 9.0, height: 1.05 }, scene);
        m.parent = root;
        m.material = bm;
        m.isPickable = false;
        m.isVisible = false;
        boardMasters.push(m);
      }

      const tl = trackMgr.totalLength || 5793;
      let spIdx = 0;
      for (let d = 60; d < tl - 40; d += 54) {
        const hit = sampleAtDist(trackMgr, d);
        if (!hit || !hit.s) continue;
        const s = hit.s;
        const heading = Math.atan2(s.flatTan.x, s.flatTan.z);

        for (const side of [-1, 1]) {
          if (isBlockedByPit(trackMgr, s, side)) continue;
          const bLat = getBarrierLat(s, side);
          const latM = side * (bLat + 0.06);
          const gy = getGroundYAtLat(s, latM);

          const master = boardMasters[(spIdx++) % boardMasters.length];
          const inst = master.createInstance(`scnSp_${Math.round(d)}_${side < 0 ? "L" : "R"}`);
          inst.parent = root;
          inst.position.set(
            s.pos.x + s.right.x * latM,
            gy + 1.24,
            s.pos.z + s.right.z * latM
          );
          inst.rotation.y = heading + (side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
          inst.isPickable = false;
          inst.computeWorldMatrix(true);
          inst.freezeWorldMatrix();
          registerInSector(trackMgr, hit.idx, inst);
        }
      }

      const fenceMaster = BABYLON.MeshBuilder.CreatePlane("scnFenceSegMaster", { width: 14.0, height: 2.7 }, scene);
      fenceMaster.parent = root;
      fenceMaster.material = mats.fenceMat;
      fenceMaster.isPickable = false;
      fenceMaster.isVisible = false;

      for (let d = -140; d <= 180; d += 14.0) {
        const hit = sampleAtDist(trackMgr, d);
        if (!hit || !hit.s) continue;
        const s = hit.s;
        const bLat = getBarrierLat(s, -1);
        const latM = -(bLat + 0.22);
        const gy = getGroundYAtLat(s, latM);

        const inst = fenceMaster.createInstance("scnFenceMain_" + Math.round(d + 200));
        inst.parent = root;
        inst.position.set(
          s.pos.x + s.right.x * latM,
          gy + 2.35,
          s.pos.z + s.right.z * latM
        );
        inst.rotation.y = Math.atan2(s.flatTan.x, s.flatTan.z) - Math.PI * 0.5;
        inst.isPickable = false;
        inst.computeWorldMatrix(true);
        inst.freezeWorldMatrix();
        registerInSector(trackMgr, hit.idx, inst);
      }
    }

    // 7. Puestos de comisarios detallados (ventanas polarizadas + techo naranja + mástil LED) + grava con bordes suaves
    _buildMarshalPostsAndGravel(trackMgr, scene, root, spec, mats) {
      const tl = trackMgr.totalLength || 5793;

      const boothMaster = BABYLON.MeshBuilder.CreateBox("scnMarshalBoothMaster", { width: 1.55, height: 2.10, depth: 1.55 }, scene);
      boothMaster.parent = root;
      boothMaster.material = mats.marshalBoothMat;
      boothMaster.isPickable = false;
      boothMaster.isVisible = false;

      const roofMaster = BABYLON.MeshBuilder.CreateBox("scnMarshalRoofMaster", { width: 1.88, height: 0.14, depth: 1.88 }, scene);
      roofMaster.parent = root;
      roofMaster.material = mats.safetyOrangeMat;
      roofMaster.isPickable = false;
      roofMaster.isVisible = false;

      const mastMaster = BABYLON.MeshBuilder.CreateCylinder("scnMarshalMastMaster", { diameter: 0.08, height: 2.8, tessellation: 8 }, scene);
      mastMaster.parent = root;
      mastMaster.material = mats.steelMat;
      mastMaster.isPickable = false;
      mastMaster.isVisible = false;

      const ledBoxMaster = BABYLON.MeshBuilder.CreateBox("scnMarshalLedMaster", { width: 0.64, height: 0.64, depth: 0.14 }, scene);
      ledBoxMaster.parent = root;
      ledBoxMaster.material = mats.ledGreenMat;
      ledBoxMaster.isPickable = false;
      ledBoxMaster.isVisible = false;

      for (let m = 0; m < 10; m++) {
        const d = 320 + m * ((tl - 520) / 10);
        const hit = sampleAtDist(trackMgr, d);
        if (!hit || !hit.s) continue;
        const s = hit.s;
        const side = (m % 2 === 0) ? -1 : 1;
        if (isBlockedByPit(trackMgr, s, side)) continue;

        const bLat = getBarrierLat(s, side);
        const latM = side * (bLat + 1.55);
        const gy = getGroundYAtLat(s, latM);
        const heading = Math.atan2(s.flatTan.x, s.flatTan.z);

        const bx = s.pos.x + s.right.x * latM;
        const bz = s.pos.z + s.right.z * latM;

        const booth = boothMaster.createInstance("scnMarshalB_" + m);
        booth.parent = root; booth.position.set(bx, gy + 1.05, bz); booth.rotation.y = heading;
        booth.isPickable = false; booth.computeWorldMatrix(true); booth.freezeWorldMatrix();
        registerInSector(trackMgr, hit.idx, booth);

        const roof = roofMaster.createInstance("scnMarshalR_" + m);
        roof.parent = root; roof.position.set(bx, gy + 2.16, bz); roof.rotation.y = heading;
        roof.isPickable = false; roof.computeWorldMatrix(true); roof.freezeWorldMatrix();
        registerInSector(trackMgr, hit.idx, roof);

        const mx = s.pos.x + s.right.x * (side * (bLat + 0.35));
        const mz = s.pos.z + s.right.z * (side * (bLat + 0.35));

        const mast = mastMaster.createInstance("scnMarshalMast_" + m);
        mast.parent = root; mast.position.set(mx, gy + 1.40, mz);
        mast.isPickable = false; mast.computeWorldMatrix(true); mast.freezeWorldMatrix();
        registerInSector(trackMgr, hit.idx, mast);

        const led = ledBoxMaster.createInstance("scnMarshalLed_" + m);
        led.parent = root; led.position.set(mx, gy + 2.75, mz);
        led.rotation.y = heading + side * 0.18;
        led.isPickable = false; led.computeWorldMatrix(true); led.freezeWorldMatrix();
        registerInSector(trackMgr, hit.idx, led);
      }

      const gZones = (Array.isArray(spec.gravelZones) && spec.gravelZones.length) ? spec.gravelZones : DEFAULT_GRAVEL_ZONES;
      for (let g = 0; g < gZones.length; g++) {
        const gz = gZones[g];
        const pa = [], ua = [], ia = [];
        let prev = null;
        let acc = 0;
        let midHit = null;

        for (let d = gz.distStart; d <= gz.distEnd; d += 6.0) {
          const hit = sampleAtDist(trackMgr, d);
          if (!hit || !hit.s) continue;
          const s = hit.s;
          if (isBlockedByPit(trackMgr, s, gz.side)) continue;
          if (!midHit && d >= (gz.distStart + gz.distEnd) * 0.5) midHit = hit;

          const hw = Number.isFinite(s.halfW) ? s.halfW : 6.5;
          const bLat = getBarrierLat(s, gz.side);
          const innerAbs = hw + 1.95;
          const outerAbs = Math.max(innerAbs + 2.0, Math.min(bLat - 0.30, innerAbs + (gz.widthM || 7.5)));
          const yG = getGroundYAtLat(s, gz.side * hw) + 0.052;

          const x0 = s.pos.x + s.right.x * (gz.side * innerAbs);
          const z0 = s.pos.z + s.right.z * (gz.side * innerAbs);
          const x1 = s.pos.x + s.right.x * (gz.side * outerAbs);
          const z1 = s.pos.z + s.right.z * (gz.side * outerAbs);

          if (prev) acc += Math.hypot(x0 - prev.p0[0], z0 - prev.p0[2]);
          const v = acc / 8.0;
          const cur = { p0: [x0, yG, z0], p1: [x1, yG, z1], v };
          if (prev) {
            if (gz.side > 0) pushQuad(pa, ua, ia, prev.p0, prev.p1, cur.p1, cur.p0, 0, 1, prev.v, cur.v);
            else             pushQuad(pa, ua, ia, prev.p1, prev.p0, cur.p0, cur.p1, 0, 1, prev.v, cur.v);
          }
          prev = cur;
        }

        if (ia.length) {
          const m = new BABYLON.Mesh("scnGravelTrap_" + g, scene);
          const vd = new BABYLON.VertexData();
          const nm = [];
          vd.positions = pa;
          vd.uvs = ua;
          vd.indices = ia;
          BABYLON.VertexData.ComputeNormals(pa, ia, nm);
          vd.normals = nm;
          vd.applyToMesh(m);
          m.material = mats.gravelMat;
          m.receiveShadows = true;
          m.isPickable = false;
          m.parent = root;
          m.computeWorldMatrix(true);
          m.freezeWorldMatrix();
          if (midHit) registerInSector(trackMgr, midHit.idx, m);
        }
      }
    }

    // 8. Huellas oscuras de frenada antes de las 4 frenadas fuertes
    _buildBrakingRubberMarks(trackMgr, scene, root, spec) {
      const dt = this._trackTex(new BABYLON.DynamicTexture("scnSkidMarksTex", { width: 128, height: 256 }, scene, true));
      const c = dt.getContext();
      c.clearRect(0, 0, 128, 256);

      const drawTrack = (cx) => {
        const g = c.createLinearGradient(0, 0, 0, 256);
        g.addColorStop(0.00, "rgba(10, 12, 15, 0.00)");
        g.addColorStop(0.28, "rgba(10, 12, 15, 0.34)");
        g.addColorStop(0.80, "rgba(10, 12, 15, 0.42)");
        g.addColorStop(1.00, "rgba(10, 12, 15, 0.00)");
        c.fillStyle = g;
        c.fillRect(cx - 10, 0, 20, 256);
      };
      drawTrack(34);
      drawTrack(94);
      dt.hasAlpha = true;
      dt.update(true);

      const skidMat = this._trackMat(new BABYLON.PBRMaterial("scnSkidMarksMat", scene));
      skidMat.unlit = true;
      skidMat.albedoTexture = dt;
      skidMat.albedoColor = BABYLON.Color3.White();
      skidMat.useAlphaFromAlbedoTexture = true;
      skidMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      skidMat.disableDepthWrite = true;
      skidMat.backFaceCulling = false;
      skidMat.zOffset = -3.4;

      const brakingPts = (Array.isArray(spec.brakingPoints) && spec.brakingPoints.length)
        ? spec.brakingPoints
        : [{ s: 820, side: -1 }, { s: 1896, side: 1 }, { s: 3943, side: 1 }, { s: 5023, side: -1 }];

      const masterSkid = BABYLON.MeshBuilder.CreateGround("scnSkidMaster", { width: 2.35, height: 28.0, subdivisions: 1 }, scene);
      masterSkid.parent = root;
      masterSkid.material = skidMat;
      masterSkid.isPickable = false;
      masterSkid.isVisible = false;
      masterSkid.alphaIndex = 58;

      for (let i = 0; i < brakingPts.length; i++) {
        const bp = brakingPts[i];
        const side = bp.side || -1;
        for (const offset of [95, 62, 32]) {
          const hit = sampleAtDist(trackMgr, bp.s - offset);
          if (!hit || !hit.s) continue;
          const s = hit.s;
          const lat = side * Math.min(3.4, (s.halfW || 6.5) * 0.56);
          const inst = masterSkid.createInstance(`scnSkid_${i}_${offset}`);
          inst.parent = root;
          inst.position.set(
            s.pos.x + s.right.x * lat,
            getGroundYAtLat(s, lat) + 0.056,
            s.pos.z + s.right.z * lat
          );
          inst.rotation.y = Math.atan2(s.flatTan.x, s.flatTan.z);
          inst.isPickable = false;
          inst.computeWorldMatrix(true);
          inst.freezeWorldMatrix();
          registerInSector(trackMgr, hit.idx, inst);
        }
      }
    }

    // 9. Segunda línea de bosque lejano del parque con 4 siluetas distintas (evita árboles repetidos y reduce overdraw)
    _buildSecondaryForestLayer(trackMgr, scene) {
      const tl = trackMgr.totalLength || 5793;
      const rng = createRng(7719);
      const positions = [];

      for (let d = 26; d < tl; d += 36) {
        const hit = sampleAtDist(trackMgr, d);
        if (!hit || !hit.s) continue;
        const s = hit.s;
        const secIdx = (typeof trackMgr._sectorIndexForSample === "function")
          ? trackMgr._sectorIndexForSample(hit.idx)
          : 0;

        for (const side of [-1, 1]) {
          if (isBlockedByPit(trackMgr, s, side)) continue;
          if (side < 0 && (d < 175 || d > tl - 145)) continue;

          const bLat = getBarrierLat(s, side);
          const gy = getGroundYAtLat(s, side * (s.halfW || 6.5));
          // Solo una línea trasera más profunda (26–54 m) para profundidad natural sin tapar ni clonar los árboles cercanos
          if (rng() > 0.62) continue;
          const dep = bLat + 26.0 + rng() * 28.0;
          const lat = side * dep;
          const jitterT = (rng() - 0.5) * 18.0;
          const h = 13.5 + rng() * 10.0;
          positions.push({
            x: s.pos.x + s.right.x * lat + s.flatTan.x * jitterT,
            y: gy + h * 0.43,
            z: s.pos.z + s.right.z * lat + s.flatTan.z * jitterT,
            w: h * (0.86 + rng() * 0.34),
            h,
            cell: Math.floor(rng() * 4),
            tint: 0.78 + rng() * 0.22,
            sectorIdx: secIdx
          });
        }
      }

      if (!positions.length || !this._root || this._root.isDisposed()) return;

      try {
        // Atlas procedural liviano de 4 siluetas distintas de árboles del Parque de Monza (512x128 -> 4 celdas de 128x128)
        const atlasCvs = document.createElement("canvas");
        atlasCvs.width = 512;
        atlasCvs.height = 128;
        const g = atlasCvs.getContext("2d");
        g.clearRect(0, 0, 512, 128);

        const drawCanopyTree = (ox, seed, style) => {
          const r = createRng(seed);
          // Tronco natural con corteza oscura y horquilla sutil
          g.fillStyle = "#342a1f";
          const tw = style === 2 ? 5 : 8;
          g.fillRect(ox + 64 - tw * 0.5, 86, tw, 40);
          g.fillStyle = "#241d15";
          g.fillRect(ox + 64, 88, Math.max(2, tw * 0.45), 38);

          // Paleta realista olivo/bosque de Monza calibrada al tono fotográfico de tree_monza.webp
          const pal = [
            ["#152112", "#223319", "#344822", "#4b5f2c", "#627337"],
            ["#172313", "#26381b", "#394d24", "#51642e", "#69793a"],
            ["#121f14", "#1d311d", "#2c4527", "#3d5932", "#506c3d"],
            ["#1a2513", "#2b3b1b", "#405224", "#586a2f", "#71803c"]
          ][style];

          // Base oscura interna para volumen y oclusión ambiental de copa
          const cores = style === 2
            ? [[0, 62, 16], [0, 44, 13], [0, 28, 9]]
            : (style === 3
              ? [[-18, 56, 22], [18, 52, 22], [0, 46, 20]]
              : [[0, 56, 28], [-12, 46, 20], [12, 48, 19]]);
          g.fillStyle = pal[0];
          for (let c = 0; c < cores.length; c++) {
            g.beginPath();
            g.arc(ox + 64 + cores[c][0], cores[c][1], cores[c][2], 0, Math.PI * 2);
            g.fill();
          }

          // 190 racimos finos de follaje irregular (cero círculos planos tipo dibujo)
          const leaves = style === 2 ? 150 : 210;
          for (let i = 0; i < leaves; i++) {
            let cx, cy;
            if (style === 2) {
              const t = r();
              cx = ox + 64 + (r() - 0.5) * (8 + t * 34);
              cy = 16 + t * 76;
            } else if (style === 3) {
              const lobe = (i % 3 === 0) ? -19 : ((i % 3 === 1) ? 19 : 0);
              const ang = r() * Math.PI * 2;
              const dist = Math.sqrt(r()) * 26;
              cx = ox + 64 + lobe + Math.cos(ang) * dist;
              cy = 52 + Math.sin(ang) * dist * 0.78;
            } else if (style === 1) {
              const ang = r() * Math.PI * 2;
              const dist = Math.sqrt(r()) * 34;
              cx = ox + 64 + Math.cos(ang) * dist * 0.88;
              cy = 48 + Math.sin(ang) * dist * 0.96;
            } else {
              const ang = r() * Math.PI * 2;
              const dist = Math.sqrt(r()) * 36;
              cx = ox + 64 + Math.cos(ang) * dist;
              cy = 55 + Math.sin(ang) * dist * 0.82;
            }
            const sunBias = clamp((1.0 - (cy - 14) / 82) * 0.75 + ((cx - (ox + 64)) / 90) * 0.25 + (r() - 0.4) * 0.45, 0, 0.99);
            g.fillStyle = pal[Math.floor(sunBias * pal.length)];
            const rx = 2.6 + r() * 4.8;
            const ry = 2.2 + r() * 4.0;
            g.beginPath();
            g.ellipse(cx, cy, rx, ry, r() * Math.PI, 0, Math.PI * 2);
            g.fill();
          }
        };

        drawCanopyTree(0,   1103, 0);
        drawCanopyTree(128, 2207, 1);
        drawCanopyTree(256, 3313, 2);
        drawCanopyTree(384, 4421, 3);

        const dataUrl = atlasCvs.toDataURL("image/png");
        const mgr = new BABYLON.SpriteManager(
          "scnForestCanopyMgr",
          dataUrl,
          positions.length,
          { width: 128, height: 128 },
          scene
        );
        mgr.isPickable = false;
        mgr.fogEnabled = true;
        if (mgr.texture) mgr.texture.anisotropicFilteringLevel = 2;
        this._spriteMgrs.push(mgr);

        const sectors = trackMgr._sectors || [];
        for (let i = 0; i < positions.length; i++) {
          const p = positions[i];
          const sp = new BABYLON.Sprite("scnForestTree_" + i, mgr);
          sp.cellIndex = p.cell;
          sp.position.set(p.x, p.y, p.z);
          sp.width = p.w;
          sp.height = p.h;
          sp.invertU = (i % 2 === 1);
          sp.color = new BABYLON.Color4(p.tint * 0.90, p.tint, p.tint * 0.88, 1.0);
          const sec = sectors[p.sectorIdx];
          if (sec && Array.isArray(sec.sprites)) {
            sp.isVisible = !!sec.visible;
            sec.sprites.push(sp);
          }
        }
      } catch (e) {}
    }
  }

  GT.TrackSceneryBuilder = new TrackSceneryBuilder();
})(window.GT = window.GT || {});
