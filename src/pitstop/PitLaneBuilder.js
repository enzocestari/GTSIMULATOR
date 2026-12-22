// src/pitstop/PitLaneBuilder.js — Constructor Arquitectónico AAA de Calle de Boxes, Garajes y Puesto de Ingenieros (v1.2)
// - v1.2 (Auditoría de Video):
//   * Fix UVs horizontales en fachada de garajes (`pitSide > 0` invertía `BOX 02` en `20 XOB`): ahora `BOX 01`–`BOX 04` se leen 100% al derecho
//   * Puesto de Ingenieros (Pit Wall Telemetry Stand) montado sobre el muro frente a tu cajón (monitores iluminados + techo, 0 invasión de pista/boxes)
//   * Cajón `STOP / BOX` estilo GT3/Endurance con marcas en L para ruedas delanteras/traseras y líneas de zona de mecánicos
//   * Reemplaza el cartel colgante que se superponía al HUD por cenefa `ONOKI • BOX 01` en la marquesina y pórticos `PIT 80` / `PIT EXIT` de alto contraste
(function (GT) {
  "use strict";

  function createRng(seed) {
    let s = seed;
    return () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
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

  // Textura PBR de calle de boxes: unión de asfalto + carril rápido oscuro + playa de hormigón de cajones
  function createPitRoadMaterial(trackMgr, scene) {
    const dt = new BABYLON.DynamicTexture("gtPitRoadProTex", { width: 512, height: 256 }, scene, true);
    const c = dt.getContext();
    const rand = createRng(6247);

    // 0..16%: asfalto de transición desde el borde de pista / bajo el muro
    c.fillStyle = "#363b43";
    c.fillRect(0, 0, 84, 256);

    // 16..58%: carril rápido de boxes (asfalto oscuro de alto agarre)
    c.fillStyle = "#2b2f37";
    c.fillRect(84, 0, 214, 256);

    // 58..95%: playa de trabajo / cajones (hormigón gris claro estilo circuito GP)
    c.fillStyle = "#565c66";
    c.fillRect(298, 0, 190, 256);

    // 95..100%: franja junto a los portones de garaje
    c.fillStyle = "#3d424b";
    c.fillRect(488, 0, 24, 256);

    // Juntas de dilatación de losas de hormigón
    c.fillStyle = "rgba(20, 24, 30, 0.34)";
    c.fillRect(298, 0, 190, 3);
    c.fillRect(298, 128, 190, 2);
    c.fillRect(392, 0, 2, 256);

    // Grano mineral fino sobre toda la calzada
    for (let i = 0; i < 9500; i++) {
      const x = rand() * 512;
      const y = rand() * 256;
      c.fillStyle = rand() > 0.5 ? "rgba(210,216,226,0.10)" : "rgba(12,14,18,0.16)";
      c.fillRect(x, y, 1.8, 1.8);
    }

    // Huella de goma sutil en el centro del carril rápido
    const gr = c.createLinearGradient(130, 0, 250, 0);
    gr.addColorStop(0.0, "rgba(12,14,18,0.0)");
    gr.addColorStop(0.5, "rgba(12,14,18,0.24)");
    gr.addColorStop(1.0, "rgba(12,14,18,0.0)");
    c.fillStyle = gr;
    c.fillRect(130, 0, 120, 256);

    // Línea blanca continua junto al muro
    c.fillStyle = "rgba(240, 244, 248, 0.92)";
    c.fillRect(82, 0, 6, 256);

    // Línea blanca discontinua separando carril rápido vs playa de trabajo
    c.fillStyle = "rgba(244, 246, 250, 0.94)";
    c.fillRect(295, 16, 7, 88);
    c.fillRect(295, 144, 7, 88);

    // Borde rojo/blanco de seguridad frente a los garajes
    c.fillStyle = "#dc2626";
    c.fillRect(486, 0, 10, 128);
    c.fillStyle = "#f8fafc";
    c.fillRect(486, 128, 10, 128);

    dt.update(true);
    trackMgr._upgradeTexture(dt, 8);

    const mat = new BABYLON.PBRMaterial("gtPitRoadProMat", scene);
    mat.albedoTexture = dt;
    mat.metallic = 0.04;
    mat.roughness = 0.84;
    mat.environmentIntensity = 0.58;
    mat.backFaceCulling = false;
    mat.zOffset = -2.4;
    mat.metadata = { gtStaticFreezable: true };
    if (mat.detailMap) {
      mat.detailMap.texture = trackMgr._createAsphaltDetailMap(scene);
      mat.detailMap.isEnabled = true;
      mat.detailMap.diffuseBlendLevel = 0.28;
      mat.detailMap.bumpLevel = 0.42;
    }
    return mat;
  }

  // Textura 1024x512 de edificio moderno de boxes (2° piso Sala de Control + 4 portones de taller)
  function createPitBuildingMaterial(trackMgr, scene) {
    const dt = new BABYLON.DynamicTexture("gtPitGaragesProTex", { width: 1024, height: 512 }, scene, true);
    const gc = dt.getContext();

    // Cornisa superior y estructura metálica del 2° piso (0..226 px)
    gc.fillStyle = "#c8cfd8";
    gc.fillRect(0, 0, 1024, 226);
    gc.fillStyle = "#1e293b";
    gc.fillRect(0, 0, 1024, 24);
    gc.fillStyle = "#b91c1c";
    gc.fillRect(0, 24, 1024, 14);
    gc.fillStyle = "#f8fafc";
    gc.fillRect(0, 38, 1024, 6);

    // Ventanales panorámicos polarizados de Sala de Control / Hospitality en el 2° piso
    for (let w = 0; w < 8; w++) {
      const wx = w * 128 + 10;
      const wg = gc.createLinearGradient(0, 58, 0, 178);
      wg.addColorStop(0.0, "#1d3557");
      wg.addColorStop(0.45, "#0f172a");
      wg.addColorStop(0.55, "#2b4568");
      wg.addColorStop(1.0, "#0b1120");
      gc.fillStyle = wg;
      gc.fillRect(wx, 58, 108, 120);

      // Reflejo diagonal sutil en el vidrio
      gc.fillStyle = "rgba(186, 230, 253, 0.14)";
      gc.beginPath();
      gc.moveTo(wx + 12, 58);
      gc.lineTo(wx + 44, 58);
      gc.lineTo(wx + 20, 178);
      gc.lineTo(wx, 178);
      gc.closePath();
      gc.fill();

      gc.strokeStyle = "#475569";
      gc.lineWidth = 4;
      gc.strokeRect(wx, 58, 108, 120);
    }

    // Faja divisoria entre pisos con branding propio (encaja a la altura de la marquesina 4.80 m)
    gc.fillStyle = "#0f172a";
    gc.fillRect(0, 194, 1024, 32);
    gc.fillStyle = "#dc2626";
    gc.fillRect(0, 226, 1024, 10);

    gc.fillStyle = "rgba(248, 250, 252, 0.88)";
    gc.font = "900 16px sans-serif";
    gc.textAlign = "center";
    gc.textBaseline = "middle";
    gc.fillText("ONOKI MOTORSPORT", 256, 210);
    gc.fillText("PIRTON RACING TIRES", 768, 210);

    // Planta baja: 4 portones de taller con columnas estructurales, luz interior y numeración al derecho
    gc.fillStyle = "#cbd5e1";
    gc.fillRect(0, 236, 1024, 276);

    const bayLabels = ["BOX 01", "BOX 02", "BOX 03", "BOX 04"];
    for (let bay = 0; bay < 4; bay++) {
      const bx = bay * 256 + 18;
      const bw = 220;

      // Dintel oscuro y placa amarilla de box
      gc.fillStyle = "#1e293b";
      gc.fillRect(bx - 4, 244, bw + 8, 34);
      gc.fillStyle = "#facc15";
      gc.fillRect(bx + 62, 249, 96, 24);
      gc.fillStyle = "#0b1120";
      gc.font = "900 17px sans-serif";
      gc.textAlign = "center";
      gc.textBaseline = "middle";
      gc.fillText(bayLabels[bay], bx + 110, 261);

      // Interior profundo de garaje con tubos LED blancos y reflejo suave en piso de taller
      gc.fillStyle = "#0b111e";
      gc.fillRect(bx, 280, bw, 232);

      const lg = gc.createLinearGradient(0, 280, 0, 465);
      lg.addColorStop(0.0, "rgba(241, 245, 249, 0.44)");
      lg.addColorStop(0.20, "rgba(186, 230, 253, 0.16)");
      lg.addColorStop(0.68, "rgba(30, 41, 59, 0.08)");
      lg.addColorStop(1.0, "rgba(15, 23, 42, 0.0)");
      gc.fillStyle = lg;
      gc.fillRect(bx + 8, 282, bw - 16, 188);

      // Barra de luz LED en el techo del taller
      gc.fillStyle = "rgba(248, 250, 252, 0.88)";
      gc.fillRect(bx + 36, 286, bw - 72, 6);

      // Banco de herramientas rojo + estantería de telemetría al fondo
      gc.fillStyle = "rgba(185, 28, 28, 0.42)";
      gc.fillRect(bx + 18, 434, 56, 52);
      gc.fillStyle = "rgba(15, 23, 42, 0.85)";
      gc.fillRect(bx + 24, 444, 44, 6);
      gc.fillRect(bx + 24, 458, 44, 6);

      gc.fillStyle = "rgba(51, 65, 85, 0.50)";
      gc.fillRect(bx + 146, 420, 58, 66);
      gc.fillStyle = "rgba(56, 189, 248, 0.45)";
      gc.fillRect(bx + 152, 428, 46, 20);

      // Franja de seguridad en la base de las columnas laterales
      gc.fillStyle = "#facc15";
      gc.fillRect(bay * 256 + 2, 474, 14, 38);
      gc.fillStyle = "#111827";
      gc.fillRect(bay * 256 + 2, 486, 14, 12);
    }

    dt.update(true);
    trackMgr._upgradeTexture(dt, 6);

    const mat = new BABYLON.PBRMaterial("gtPitGaragesProMat", scene);
    mat.albedoTexture = dt;
    mat.metallic = 0.10;
    mat.roughness = 0.68;
    mat.environmentIntensity = 0.62;
    mat.backFaceCulling = false;
    return mat;
  }

  function buildOverheadGantrySign(scene, parentRoot, sample, midLat, wSpan, name, text, accentHex) {
    if (!sample) return null;
    const gAnchor = new BABYLON.TransformNode(name + "_anchor", scene);
    gAnchor.parent = parentRoot;
    gAnchor.position.set(
      sample.pos.x + sample.right.x * midLat,
      sample.pos.y,
      sample.pos.z + sample.right.z * midLat
    );
    gAnchor.rotation.y = Math.atan2(sample.flatTan.x, sample.flatTan.z);

    const steelMat = new BABYLON.PBRMaterial(name + "_steelMat", scene);
    steelMat.albedoColor = new BABYLON.Color3(0.22, 0.25, 0.30);
    steelMat.metallic = 0.74;
    steelMat.roughness = 0.40;

    const gHalfW = Math.max(3.8, wSpan * 0.52);
    for (const sx of [-gHalfW, gHalfW]) {
      const col = BABYLON.MeshBuilder.CreateBox(name + "_col_" + (sx < 0 ? "L" : "R"), {
        width: 0.24, height: 4.95, depth: 0.24
      }, scene);
      col.parent = gAnchor;
      col.position.set(sx, 2.48, 0);
      col.material = steelMat;
      col.isPickable = false;
      col.freezeWorldMatrix();
    }

    const beam = BABYLON.MeshBuilder.CreateBox(name + "_beam", {
      width: gHalfW * 2 + 0.4, height: 0.28, depth: 0.26
    }, scene);
    beam.parent = gAnchor;
    beam.position.set(0, 4.90, 0);
    beam.material = steelMat;
    beam.isPickable = false;
    beam.freezeWorldMatrix();

    // Balizas LED laterales de alta visibilidad en el pórtico
    const beaconMat = new BABYLON.PBRMaterial(name + "_beaconMat", scene);
    beaconMat.unlit = true;
    beaconMat.albedoColor = BABYLON.Color3.FromHexString(accentHex);
    for (const bx of [-3.15, 3.15]) {
      const led = BABYLON.MeshBuilder.CreateBox(name + "_led_" + (bx < 0 ? "L" : "R"), {
        width: 0.28, height: 0.28, depth: 0.16
      }, scene);
      led.parent = gAnchor;
      led.position.set(bx, 4.52, -0.18);
      led.material = beaconMat;
      led.isPickable = false;
      led.freezeWorldMatrix();
    }

    const tex = new BABYLON.DynamicTexture(name + "_signTex", { width: 512, height: 128 }, scene, true);
    const sc = tex.getContext();
    sc.fillStyle = "#070e1d";
    sc.fillRect(0, 0, 512, 128);
    sc.strokeStyle = accentHex;
    sc.lineWidth = 10;
    sc.strokeRect(5, 5, 502, 118);
    sc.fillStyle = "#ffffff";
    sc.font = "900 42px sans-serif";
    sc.textAlign = "center";
    sc.textBaseline = "middle";
    sc.fillText(text, 256, 66);
    tex.update();

    const signMat = new BABYLON.PBRMaterial(name + "_signMat", scene);
    signMat.unlit = true;
    signMat.albedoTexture = tex;
    signMat.backFaceCulling = false;

    const board = BABYLON.MeshBuilder.CreatePlane(name + "_board", { width: 5.5, height: 1.18 }, scene);
    board.parent = gAnchor;
    board.position.set(0, 4.52, -0.16);
    board.rotation.y = 0; // Orientado hacia -Z (legible al derecho al llegar)
    board.material = signMat;
    board.isPickable = false;
    board.freezeWorldMatrix();
    return gAnchor;
  }

  // Puesto de Ingenieros (Pit Wall Telemetry Stand) montado sobre el muro frente a tu cajón
  function buildPitWallStand(scene, anchor, wallLocalX, pitSide) {
    const standRoot = new BABYLON.TransformNode("trkPitWallStandRoot", scene);
    standRoot.parent = anchor;
    standRoot.position.set(wallLocalX, 1.06, 0.35);

    const frameMat = new BABYLON.PBRMaterial("gtPitStandFrameMat", scene);
    frameMat.albedoColor = new BABYLON.Color3(0.14, 0.17, 0.22);
    frameMat.metallic = 0.72;
    frameMat.roughness = 0.38;

    const deskMat = new BABYLON.PBRMaterial("gtPitStandDeskMat", scene);
    deskMat.albedoColor = new BABYLON.Color3(0.75, 0.08, 0.10);
    deskMat.metallic = 0.20;
    deskMat.roughness = 0.45;

    // Base apoyada sobre el muro + techo liviano
    const desk = BABYLON.MeshBuilder.CreateBox("pitStandDesk", { width: 0.72, height: 0.24, depth: 4.4 }, scene);
    desk.parent = standRoot;
    desk.position.set(0, 0.12, 0);
    desk.material = deskMat;
    desk.isPickable = false;
    desk.freezeWorldMatrix();

    for (const pz of [-2.05, 0.0, 2.05]) {
      const post = BABYLON.MeshBuilder.CreateBox("pitStandPost_" + pz, { width: 0.08, height: 1.85, depth: 0.08 }, scene);
      post.parent = standRoot;
      post.position.set(-pitSide * 0.24, 0.96, pz);
      post.material = frameMat;
      post.isPickable = false;
      post.freezeWorldMatrix();
    }

    const roof = BABYLON.MeshBuilder.CreateBox("pitStandRoof", { width: 1.08, height: 0.10, depth: 4.65 }, scene);
    roof.parent = standRoot;
    roof.position.set(pitSide * 0.10, 1.92, 0);
    roof.material = frameMat;
    roof.isPickable = false;
    roof.freezeWorldMatrix();

    // Pantalla panorámica de telemetría mirando hacia el cajón de boxes
    const monTex = new BABYLON.DynamicTexture("gtPitStandMonTex", { width: 256, height: 64 }, scene, true);
    const mc = monTex.getContext();
    mc.fillStyle = "#061124";
    mc.fillRect(0, 0, 256, 64);
    mc.strokeStyle = "#38bdf8";
    mc.lineWidth = 3;
    mc.strokeRect(2, 2, 252, 60);
    mc.fillStyle = "#4ade80";
    mc.font = "900 15px monospace";
    mc.fillText("P1  F40  TELEMETRIA", 12, 22);
    mc.fillStyle = "#facc15";
    mc.font = "700 12px monospace";
    mc.fillText("BOX 01 • PIRTON • LIVE", 12, 46);
    // Gráfico de telemetría simple
    mc.strokeStyle = "#ef4444";
    mc.lineWidth = 2;
    mc.beginPath();
    mc.moveTo(196, 48); mc.lineTo(208, 30); mc.lineTo(222, 42); mc.lineTo(234, 18); mc.lineTo(246, 36);
    mc.stroke();
    monTex.update();

    const monMat = new BABYLON.PBRMaterial("gtPitStandMonMat", scene);
    monMat.unlit = true;
    monMat.albedoTexture = monTex;
    monMat.backFaceCulling = false;

    const screen = BABYLON.MeshBuilder.CreatePlane("pitStandMonitors", { width: 2.8, height: 0.56 }, scene);
    screen.parent = standRoot;
    screen.position.set(pitSide * 0.28, 1.24, 0);
    screen.rotation.y = pitSide > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
    screen.material = monMat;
    screen.isPickable = false;
    screen.freezeWorldMatrix();

    return standRoot;
  }

  const PitLaneBuilder = {
    build(trackMgr, scene) {
      const cfg = trackMgr.pitConfig;
      const sm = trackMgr.samples;
      const pIdx = trackMgr._pitIndices;
      if (!cfg || !cfg.enabled || !pIdx || !pIdx.length || !sm || !sm.length) return;

      const n = sm.length;
      const tl = trackMgr.totalLength || 5793;
      const pitSide = cfg.side || 1;

      // 1. CINTA CONTINUA DE ASFALTO + PLAYA DE HORMIGÓN (cubre runoff y elimina costura blanca en embudos)
      const roadMat = createPitRoadMaterial(trackMgr, scene);
      const aP = [], aU = [], aI = [];
      let prevR = null;
      let accDist = 0;

      for (let k = 0; k < pIdx.length; k++) {
        const s = sm[pIdx[k]];
        if (k > 0) {
          const sp = sm[pIdx[k - 1]];
          accDist += Math.hypot(s.pos.x - sp.pos.x, s.pos.z - sp.pos.z);
        }
        const innerOverlap = (s.isPitEntryFunnel || s.isPitExitFunnel) ? 0.55 : 0.22;
        const innerLat = s.halfW - innerOverlap;
        const outerLat = s.pitOuter + 0.58;
        const yBase = s.pos.y + Math.sin(s.bankRad) * (pitSide * s.halfW);
        const yIn  = yBase + 0.056;
        const yOut = yBase + 0.058;

        const x0 = s.pos.x + s.right.x * pitSide * innerLat;
        const z0 = s.pos.z + s.right.z * pitSide * innerLat;
        const x1 = s.pos.x + s.right.x * pitSide * outerLat;
        const z1 = s.pos.z + s.right.z * pitSide * outerLat;
        const v  = accDist / 9.5;

        const cur = { p0: [x0, yIn, z0], p1: [x1, yOut, z1], v };
        if (prevR) {
          pushQuad(aP, aU, aI, prevR.p0, prevR.p1, cur.p1, cur.p0, 0, 1, prevR.v, cur.v);
        }
        prevR = cur;
      }
      if (aI.length) {
        trackMgr._buildStaticMesh(scene, "trkPitAsphaltPro", aP, aU, aI, roadMat, true);
      }

      // 2. MURO DE BOXES DE HORMIGÓN + FRANJA ROJA/BLANCA + ATENUADOR AMARILLO/NEGRO
      const wTex = new BABYLON.DynamicTexture("gtPitWallTex", { width: 128, height: 64 }, scene, true);
      const wg = wTex.getContext();
      wg.fillStyle = "#b8bcc2";
      wg.fillRect(0, 0, 128, 64);
      wg.fillStyle = "#d91e28";
      wg.fillRect(0, 0, 64, 15);
      wg.fillStyle = "#f4f6f8";
      wg.fillRect(64, 0, 64, 15);
      wg.fillStyle = "rgba(30,34,40,0.32)";
      wg.fillRect(0, 54, 128, 10);
      wTex.update(true);
      trackMgr._upgradeTexture(wTex, 4);

      const wMat = new BABYLON.PBRMaterial("gtPitWallMat", scene);
      wMat.albedoTexture = wTex;
      wMat.metallic = 0.05;
      wMat.roughness = 0.78;
      wMat.environmentIntensity = 0.60;
      wMat.backFaceCulling = false;

      const wP = [], wU = [], wI = [];
      let prevW = null;
      let firstWallSample = null;
      let wallDist = 0;

      for (let k = 0; k < pIdx.length; k++) {
        const s = sm[pIdx[k]];
        if (!s.hasPitWall) {
          prevW = null;
          continue;
        }
        if (!firstWallSample) firstWallSample = s;
        if (prevW && k > 0) {
          const sp = sm[pIdx[k - 1]];
          wallDist += Math.hypot(s.pos.x - sp.pos.x, s.pos.z - sp.pos.z);
        }
        const cLat = s.pitWallLat;
        const dA = cLat - 0.26;
        const dB = cLat + 0.26;
        const y0 = s.pos.y + 0.02;
        const y1 = s.pos.y + 1.08;
        const xA = s.pos.x + s.right.x * pitSide * dA;
        const zA = s.pos.z + s.right.z * pitSide * dA;
        const xB = s.pos.x + s.right.x * pitSide * dB;
        const zB = s.pos.z + s.right.z * pitSide * dB;
        const u = wallDist / 4.0;
        const cur = {
          ab: [xA, y0, zA], at: [xA, y1, zA],
          bb: [xB, y0, zB], bt: [xB, y1, zB],
          u
        };
        if (prevW) {
          pushQuad(wP, wU, wI, prevW.ab, cur.ab, cur.at, prevW.at, prevW.u, cur.u, 1, 0);
          pushQuad(wP, wU, wI, prevW.at, cur.at, cur.bt, prevW.bt, prevW.u, cur.u, 0, 0.25);
          pushQuad(wP, wU, wI, cur.bb, prevW.bb, prevW.bt, cur.bt, cur.u, prevW.u, 1, 0);
        }
        prevW = cur;
      }
      if (wI.length) {
        trackMgr._buildStaticMesh(scene, "trkPitWallGP", wP, wU, wI, wMat, true);
      }

      if (firstWallSample) {
        const attTex = new BABYLON.DynamicTexture("gtPitAttTex", { width: 64, height: 64 }, scene, true);
        const atc = attTex.getContext();
        atc.fillStyle = "#facc15";
        atc.fillRect(0, 0, 64, 64);
        atc.fillStyle = "#111827";
        for (let y = -64; y < 128; y += 20) {
          atc.beginPath();
          atc.moveTo(0, y); atc.lineTo(64, y + 32); atc.lineTo(64, y + 42); atc.lineTo(0, y + 10);
          atc.closePath();
          atc.fill();
        }
        attTex.update();
        const attMat = new BABYLON.PBRMaterial("gtPitAttMat", scene);
        attMat.albedoTexture = attTex;
        attMat.roughness = 0.65;
        const att = BABYLON.MeshBuilder.CreateBox("trkPitWallNose", { width: 0.72, height: 1.06, depth: 1.45 }, scene);
        att.position.set(
          firstWallSample.pos.x + firstWallSample.right.x * pitSide * firstWallSample.pitWallLat - firstWallSample.flatTan.x * 0.65,
          firstWallSample.pos.y + 0.56,
          firstWallSample.pos.z + firstWallSample.right.z * pitSide * firstWallSample.pitWallLat - firstWallSample.flatTan.z * 0.65
        );
        att.rotation.y = Math.atan2(firstWallSample.flatTan.x, firstWallSample.flatTan.z);
        att.material = attMat;
        att.isPickable = false;
        att.parent = trackMgr.trackRoot;
        att.freezeWorldMatrix();
      }

      // 3. COMPLEJO ARQUITECTÓNICO FINITO DE BOXES (~225 m) + UVs AL DERECHO + MARQUESINA 4.80 m
      const garageMat = createPitBuildingMaterial(trackMgr, scene);

      const roofMat = new BABYLON.PBRMaterial("gtPitCanopyMat", scene);
      roofMat.albedoColor = new BABYLON.Color3(0.18, 0.21, 0.27);
      roofMat.metallic = 0.34;
      roofMat.roughness = 0.60;
      roofMat.environmentIntensity = 0.55;
      roofMat.backFaceCulling = false;

      const capMat = new BABYLON.PBRMaterial("gtPitEndCapMat", scene);
      capMat.albedoColor = new BABYLON.Color3(0.76, 0.79, 0.84);
      capMat.metallic = 0.08;
      capMat.roughness = 0.74;
      capMat.environmentIntensity = 0.55;
      capMat.backFaceCulling = false;

      const gP = [], gU = [], gI = [];
      const rP = [], rI = [];
      const capP = [], capI = [];
      let prevG = null;
      let firstG = null;
      let lastG = null;
      let gDist = 0;

      for (let k = 0; k < pIdx.length; k += 2) {
        const s = sm[pIdx[k]];
        if (!s.hasPitGarage) {
          prevG = null;
          continue;
        }
        if (prevG && k >= 2) {
          const sp = sm[pIdx[k - 2]];
          gDist += Math.hypot(s.pos.x - sp.pos.x, s.pos.z - sp.pos.z);
        }
        const fLat = s.pitOuter + 0.55;
        const cLat = s.pitOuter - 2.60;
        const bLat = s.pitOuter + 7.50;
        const y0 = s.pos.y + 0.04;
        const yCanopy = s.pos.y + 4.80;
        const yRoof = s.pos.y + 7.85;

        const fx = s.pos.x + s.right.x * pitSide * fLat;
        const fz = s.pos.z + s.right.z * pitSide * fLat;
        const cx = s.pos.x + s.right.x * pitSide * cLat;
        const cz = s.pos.z + s.right.z * pitSide * cLat;
        const bx = s.pos.x + s.right.x * pitSide * bLat;
        const bz = s.pos.z + s.right.z * pitSide * bLat;
        const u = gDist / 28.0;

        const cur = {
          fb: [fx, y0, fz], ft: [fx, yRoof, fz],
          cf: [fx, yCanopy, fz], co: [cx, yCanopy, cz],
          coTop: [cx, yCanopy + 0.24, cz],
          rb: [bx, yRoof, bz], rLow: [bx, y0, bz],
          u
        };
        if (!firstG) firstG = cur;
        lastG = cur;

        if (prevG) {
          // Para pitSide > 0, `cur` queda a la izquierda al mirar el garaje desde el carril -> signo negativo en U para leer BOX 01..04 al derecho
          const u0 = pitSide > 0 ? -cur.u : cur.u;
          const u1 = pitSide > 0 ? -prevG.u : prevG.u;
          pushQuad(gP, gU, gI, cur.fb, prevG.fb, prevG.ft, cur.ft, u0, u1, 1, 0);
          pushQuad(rP, null, rI, prevG.co, cur.co, cur.cf, prevG.cf);
          pushQuad(rP, null, rI, cur.co, prevG.co, prevG.coTop, cur.coTop);
          pushQuad(rP, null, rI, prevG.ft, cur.ft, cur.rb, prevG.rb);
        }
        prevG = cur;
      }

      if (firstG) {
        pushQuad(capP, null, capI, firstG.fb, firstG.rLow, firstG.rb, firstG.ft);
      }
      if (lastG) {
        pushQuad(capP, null, capI, lastG.rLow, lastG.fb, lastG.ft, lastG.rb);
      }

      if (gI.length)   trackMgr._buildStaticMesh(scene, "trkPitGaragesFacade", gP, gU, gI, garageMat, true);
      if (rI.length)   trackMgr._buildStaticMesh(scene, "trkPitGaragesRoof", rP, null, rI, roofMat, false);
      if (capI.length) trackMgr._buildStaticMesh(scene, "trkPitGaragesEndCaps", capP, null, capI, capMat, true);

      const sampleAtDist = (d) => sm[Math.floor((((d % tl) + tl) % tl / tl) * n) % n];

      // 4. FLECHAS AMARILLAS GUÍA EN EL EMBUDO DE ENTRADA HACIA `PIT 80`
      const arrowTex = new BABYLON.DynamicTexture("gtPitEntryArrowTex", { width: 128, height: 128 }, scene, true);
      const ac = arrowTex.getContext();
      ac.clearRect(0, 0, 128, 128);
      ac.fillStyle = "rgba(250, 204, 21, 0.94)";
      ac.beginPath();
      ac.moveTo(64, 10);
      ac.lineTo(116, 70);
      ac.lineTo(94, 92);
      ac.lineTo(64, 58);
      ac.lineTo(34, 92);
      ac.lineTo(12, 70);
      ac.closePath();
      ac.fill();
      arrowTex.hasAlpha = true;
      arrowTex.update();

      const arrowMat = new BABYLON.PBRMaterial("gtPitEntryArrowMat", scene);
      arrowMat.unlit = true;
      arrowMat.albedoTexture = arrowTex;
      arrowMat.albedoColor = BABYLON.Color3.White();
      arrowMat.useAlphaFromAlbedoTexture = true;
      arrowMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      arrowMat.disableDepthWrite = true;
      arrowMat.backFaceCulling = false;
      arrowMat.zOffset = -4.2;

      const entrySpan = ((cfg.speedLineInDistM - cfg.entryDistM) + tl) % tl;
      for (let k = 0; k < 4; k++) {
        const frac = (k + 0.5) / 4.5;
        const dArrow = (cfg.entryDistM + entrySpan * frac) % tl;
        const s = sampleAtDist(dArrow);
        const midLat = pitSide * (s.pitInner + (s.pitOuter - s.pitInner) * 0.42);
        const arr = BABYLON.MeshBuilder.CreateGround("trkPitEntryArrow_" + k, { width: 2.4, height: 2.8, subdivisions: 1 }, scene);
        arr.position.set(s.pos.x + s.right.x * midLat, s.pos.y + 0.088, s.pos.z + s.right.z * midLat);
        arr.rotation.y = Math.atan2(s.flatTan.x, s.flatTan.z);
        arr.material = arrowMat;
        arr.isPickable = false;
        arr.alphaIndex = 84;
        arr.parent = trackMgr.trackRoot;
        arr.freezeWorldMatrix();
      }

      // 5. LÍNEAS PINTADAS + PÓRTICOS AÉREOS `PIT LANE • 80 KM/H` Y `PIT EXIT • LIBRE`
      const makeStripDecal = (name, distM, label, bgHex, txtHex, lenM = 2.6) => {
        const s = sampleAtDist(distM);
        const wSpan = Math.max(5.8, (s.pitOuter - s.pitInner) - 0.3);
        const midLat = pitSide * (s.pitInner + (s.pitOuter - s.pitInner) * 0.48);

        const dt = new BABYLON.DynamicTexture(name + "_tex", { width: 256, height: 128 }, scene, true);
        const c = dt.getContext();
        c.clearRect(0, 0, 256, 128);
        c.fillStyle = bgHex;
        c.fillRect(0, 42, 256, 44);
        c.fillStyle = txtHex;
        c.font = "900 38px sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(label, 128, 65);
        dt.hasAlpha = true;
        dt.update();
        trackMgr._upgradeTexture(dt, 4);

        const mat = new BABYLON.PBRMaterial(name + "_mat", scene);
        mat.unlit = true;
        mat.albedoTexture = dt;
        mat.albedoColor = BABYLON.Color3.White();
        mat.useAlphaFromAlbedoTexture = true;
        mat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
        mat.disableDepthWrite = true;
        mat.backFaceCulling = false;
        mat.zOffset = -4.2;

        const m = BABYLON.MeshBuilder.CreateGround(name, { width: wSpan, height: lenM, subdivisions: 1 }, scene);
        m.position.set(
          s.pos.x + s.right.x * midLat,
          s.pos.y + 0.088,
          s.pos.z + s.right.z * midLat
        );
        m.rotation.y = Math.atan2(s.flatTan.x, s.flatTan.z);
        m.material = mat;
        m.isPickable = false;
        m.alphaIndex = 86;
        m.parent = trackMgr.trackRoot;
        m.freezeWorldMatrix();
        return { s, wSpan, midLat };
      };

      const lineIn  = makeStripDecal("trkPitLineIn",  cfg.speedLineInDistM,  "PIT 80", "rgba(250,204,21,0.95)", "#0b1120", 2.8);
      const lineOut = makeStripDecal("trkPitLineOut", cfg.speedLineOutDistM, "EXIT",   "rgba(34,197,94,0.94)",  "#0b1120", 2.6);

      if (lineIn && lineIn.s) {
        buildOverheadGantrySign(scene, trackMgr.trackRoot, lineIn.s, lineIn.midLat, lineIn.wSpan, "trkPitGantryIn", "PIT LANE  •  80 KM/H", "#facc15");
      }
      if (lineOut && lineOut.s) {
        buildOverheadGantrySign(scene, trackMgr.trackRoot, lineOut.s, lineOut.midLat, lineOut.wSpan, "trkPitGantryOut", "PIT EXIT  •  LIBRE", "#4ade80");
      }

      // 6. CAJÓN DE PARADA `pitBoxAnchor` + MARCAS DE RUEDAS + PUESTO DE INGENIEROS EN MURO
      const anchor = new BABYLON.TransformNode("pitBoxAnchor", scene);
      anchor.parent = trackMgr.trackRoot;
      anchor.position.set(cfg.boxPos.x, cfg.boxPos.y, cfg.boxPos.z);
      anchor.rotation.y = cfg.boxHeading;
      cfg.pitBoxAnchor = anchor;

      const boxTex = new BABYLON.DynamicTexture("gtPitBoxTex", { width: 256, height: 512 }, scene, true);
      const bc = boxTex.getContext();
      bc.clearRect(0, 0, 256, 512);

      // Fondo sutil de cajón + huellas de goma de paradas previas
      bc.fillStyle = "rgba(250, 204, 21, 0.10)";
      bc.fillRect(14, 14, 228, 484);
      bc.fillStyle = "rgba(10, 12, 16, 0.28)";
      bc.fillRect(42, 70, 34, 380);
      bc.fillRect(180, 70, 34, 380);

      // Perímetro amarillo + barra roja frontal `STOP`
      bc.strokeStyle = "#facc15";
      bc.lineWidth = 12;
      bc.strokeRect(18, 18, 220, 476);
      bc.fillStyle = "#ef4444";
      bc.fillRect(18, 18, 220, 26);

      // Guías blancas en L para las 4 ruedas (estilo GT3/F1 real)
      bc.strokeStyle = "rgba(255, 255, 255, 0.90)";
      bc.lineWidth = 6;
      const drawCornerMark = (cx, cy, sx, sy) => {
        bc.beginPath();
        bc.moveTo(cx + sx * 24, cy);
        bc.lineTo(cx, cy);
        bc.lineTo(cx, cy + sy * 28);
        bc.stroke();
      };
      drawCornerMark(34, 96, 1, 1);
      drawCornerMark(222, 96, -1, 1);
      drawCornerMark(34, 378, 1, -1);
      drawCornerMark(222, 378, -1, -1);

      bc.font = "900 30px sans-serif";
      bc.textAlign = "center";
      bc.textBaseline = "middle";
      bc.fillStyle = "#fde047";
      bc.fillText("STOP", 128, 72);

      // Flecha guía central
      bc.fillStyle = "rgba(255, 255, 255, 0.85)";
      bc.beginPath();
      bc.moveTo(128, 134);
      bc.lineTo(176, 198);
      bc.lineTo(148, 198);
      bc.lineTo(148, 258);
      bc.lineTo(108, 258);
      bc.lineTo(108, 198);
      bc.lineTo(80, 198);
      bc.closePath();
      bc.fill();

      bc.font = "900 46px sans-serif";
      bc.fillStyle = "rgba(255, 255, 255, 0.92)";
      bc.fillText("BOX 01", 128, 434);
      boxTex.hasAlpha = true;
      boxTex.update();
      trackMgr._upgradeTexture(boxTex, 4);

      const boxMat = new BABYLON.PBRMaterial("gtPitBoxMat", scene);
      boxMat.unlit = true;
      boxMat.albedoTexture = boxTex;
      boxMat.albedoColor = BABYLON.Color3.White();
      boxMat.useAlphaFromAlbedoTexture = true;
      boxMat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      boxMat.disableDepthWrite = true;
      boxMat.backFaceCulling = false;
      boxMat.zOffset = -4.4;

      const boxPlane = BABYLON.MeshBuilder.CreateGround("trkPitBoxDecal", { width: 3.6, height: 7.8, subdivisions: 1 }, scene);
      boxPlane.parent = anchor;
      boxPlane.position.set(0, 0.092, 0.35);
      boxPlane.material = boxMat;
      boxPlane.isPickable = false;
      boxPlane.alphaIndex = 92;

      // Cenefa discreta `ONOKI • BOX 01` montada en lo alto de la marquesina (nunca tapa HUD ni cámara)
      const fasciaTex = new BABYLON.DynamicTexture("gtPitFasciaTex", { width: 512, height: 96 }, scene, true);
      const fc = fasciaTex.getContext();
      fc.fillStyle = "#0b1324";
      fc.fillRect(0, 0, 512, 96);
      fc.fillStyle = "#dc2626";
      fc.fillRect(0, 0, 512, 10);
      fc.fillStyle = "#facc15";
      fc.fillRect(0, 86, 512, 10);
      fc.fillStyle = "#ffffff";
      fc.font = "900 34px sans-serif";
      fc.textAlign = "center";
      fc.textBaseline = "middle";
      fc.fillText("TEAM ONOKI  •  BOX 01", 256, 48);
      fasciaTex.update();

      const fasciaMat = new BABYLON.PBRMaterial("gtPitFasciaMat", scene);
      fasciaMat.unlit = true;
      fasciaMat.albedoTexture = fasciaTex;
      fasciaMat.backFaceCulling = false;

      const fasciaBoard = BABYLON.MeshBuilder.CreatePlane("trkPitBoxFasciaBoard", { width: 4.8, height: 0.72 }, scene);
      fasciaBoard.parent = anchor;
      fasciaBoard.position.set(pitSide * 2.95, 4.78, 0.35);
      fasciaBoard.rotation.y = pitSide > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      fasciaBoard.material = fasciaMat;
      fasciaBoard.isPickable = false;

      // Puesto de Ingenieros sobre el muro de boxes frente a tu cajón
      const boxSample = sampleAtDist(cfg.boxDistM);
      if (boxSample && boxSample.hasPitWall) {
        const wallLocalX = pitSide * (boxSample.pitWallLat - Math.abs(cfg.boxLatM));
        cfg.boxPitWallLocalX = wallLocalX;
        buildPitWallStand(scene, anchor, wallLocalX, pitSide);
      }
    }
  };

  GT.PitLaneBuilder = PitLaneBuilder;
})(window.GT = window.GT || {});
