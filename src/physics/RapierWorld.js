// src/physics/RapierWorld.js — Motor Rapier3D WASM (120 Hz + Grupos de Colisión + Cuerpo Cinemático + Raycast de Terreno)
(function (GT) {
    "use strict";

    const RAPIER_CDN_URLS = [
        "https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-compat@0.12.0/+esm",
        "https://esm.sh/@dimforge/rapier3d-compat@0.12.0",
        "https://unpkg.com/@dimforge/rapier3d-compat@0.12.0/rapier.es.js"
    ];

    // Máscaras de colisión Rapier (16 bits superiores = membresía, 16 bits inferiores = filtro)
    const GROUP_GROUND  = 0x0001; // Suelo, pistas GLB, pianos, lomas, puentes
    const GROUP_VEHICLE = 0x0002; // Chasis del vehículo del jugador
    const GROUP_DYNAMIC = 0x0004; // Conos, objetos dinámicos, rivales

    const MASK_GROUND  = (GROUP_GROUND  << 16) | 0xFFFF;
    const MASK_VEHICLE = (GROUP_VEHICLE << 16) | (GROUP_GROUND | GROUP_DYNAMIC);
    const MASK_DYNAMIC = (GROUP_DYNAMIC << 16) | 0xFFFF;
    const QUERY_GROUND_ONLY = (0xFFFF << 16) | GROUP_GROUND;

    function importWithTimeout(url, timeoutMs) {
        return Promise.race([
            import(url),
            new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout cargando " + url)), timeoutMs))
        ]);
    }

    class RapierWorld {
        constructor(eventBus) {
            this.bus = eventBus;
            this.RAPIER = null;
            this.world = null;
            this.version = "N/A";
            this.ready = false;

            this.fixedStep = 1 / 120;
            this.maxSubSteps = 6;
            this._accumulator = 0;

            this._syncedBodies = new Map();
            this.lastRayHitCount = 0;
            this._rayRes = { toi: 0, normal: { x: 0, y: 1, z: 0 }, collider: null };
        }

        async init(gravity = { x: 0.0, y: -9.81, z: 0.0 }, onStatus = () => {}) {
            let lastErr = null;
            for (let i = 0; i < RAPIER_CDN_URLS.length; i++) {
                const url = RAPIER_CDN_URLS[i];
                try {
                    onStatus(`Cargando Rapier3D WASM (servidor ${i + 1}/${RAPIER_CDN_URLS.length})...`);
                    const mod = await importWithTimeout(url, 8000);
                    const RAPIER = mod.default || mod;
                    if (typeof RAPIER.init === "function") await RAPIER.init();
                    this.RAPIER = RAPIER;
                    this.version = (typeof RAPIER.version === "function") ? RAPIER.version() : "0.12.x";
                    break;
                } catch (err) {
                    lastErr = err;
                    console.warn(`[RapierWorld] Falló ${url}:`, err && err.message ? err.message : err);
                }
            }

            if (!this.RAPIER) {
                throw new Error("No se pudo cargar Rapier3D WASM: " + (lastErr ? lastErr.message : "sin conexión"));
            }

            this.world = new this.RAPIER.World(gravity);
            this.world.timestep = this.fixedStep;
            if (this.world.integrationParameters) this.world.integrationParameters.dt = this.fixedStep;

            document.addEventListener("visibilitychange", () => {
                if (!document.hidden) this._accumulator = 0;
            });

            this.ready = true;
            this.bus.emit("physics:ready", { version: this.version, hz: Math.round(1 / this.getActualTimestep()) });
            return this.world;
        }

        getActualTimestep() {
            if (this.world && typeof this.world.timestep === "number" && this.world.timestep > 0.001) {
                return this.world.timestep;
            }
            return this.fixedStep;
        }

        createStaticBox(id, pos, halfExtents, friction = 1.0, restitution = 0.05, rotationQuat = null) {
            const R = this.RAPIER;
            const bodyDesc = R.RigidBodyDesc.fixed().setTranslation(pos.x, pos.y, pos.z);
            if (rotationQuat) {
                bodyDesc.setRotation({ x: rotationQuat.x, y: rotationQuat.y, z: rotationQuat.z, w: rotationQuat.w });
            }
            const body = this.world.createRigidBody(bodyDesc);
            const colDesc = R.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
                .setFriction(friction)
                .setRestitution(restitution)
                .setCollisionGroups(MASK_GROUND);
            const collider = this.world.createCollider(colDesc, body);
            return { id, body, collider };
        }

        /**
         * Cuerpo cinemático del vehículo para arquitectura híbrida GT7:
         * Empuja y colisiona contra conos/objetos dinámicos en Rapier3D, pero su dinámica vehicular
         * es resuelta por el solver dedicado de 4 ruedas sin rebotes ni hundimientos.
         */
        createKinematicBox(id, { pos, halfExtents }) {
            const R = this.RAPIER;
            const bodyDesc = R.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y, pos.z);
            const body = this.world.createRigidBody(bodyDesc);
            const colDesc = R.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
                .setFriction(0.35)
                .setRestitution(0.15)
                .setCollisionGroups(MASK_VEHICLE);
            const collider = this.world.createCollider(colDesc, body);
            return { id, body, collider };
        }

        createDynamicBox(id, meshOrNode, { pos, halfExtents, mass = 1100, linearDamping = 0.04, angularDamping = 0.45, friction = 0.25 }) {
            const R = this.RAPIER;
            const bodyDesc = R.RigidBodyDesc.dynamic()
                .setTranslation(pos.x, pos.y, pos.z)
                .setLinearDamping(linearDamping)
                .setAngularDamping(angularDamping)
                .setCanSleep(false);
            const body = this.world.createRigidBody(bodyDesc);
            const colDesc = R.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
                .setMass(mass)
                .setFriction(friction)
                .setRestitution(0.05)
                .setCollisionGroups(MASK_DYNAMIC);
            const collider = this.world.createCollider(colDesc, body);

            if (meshOrNode && !meshOrNode.rotationQuaternion) {
                meshOrNode.rotationQuaternion = BABYLON.Quaternion.Identity();
            }
            const entry = { id, body, collider, node: meshOrNode };
            this._syncedBodies.set(id, entry);
            return entry;
        }

        createDynamicCylinder(id, meshOrNode, { pos, halfHeight, radius, mass = 6, friction = 0.7, restitution = 0.25 }) {
            const R = this.RAPIER;
            const bodyDesc = R.RigidBodyDesc.dynamic()
                .setTranslation(pos.x, pos.y, pos.z)
                .setLinearDamping(0.3)
                .setAngularDamping(0.4);
            const body = this.world.createRigidBody(bodyDesc);
            const colDesc = R.ColliderDesc.cylinder(halfHeight, radius)
                .setMass(mass)
                .setFriction(friction)
                .setRestitution(restitution)
                .setCollisionGroups(MASK_DYNAMIC);
            const collider = this.world.createCollider(colDesc, body);

            if (meshOrNode && !meshOrNode.rotationQuaternion) {
                meshOrNode.rotationQuaternion = BABYLON.Quaternion.Identity();
            }
            const entry = { id, body, collider, node: meshOrNode };
            this._syncedBodies.set(id, entry);
            return entry;
        }

        /**
         * Sonda vertical Rapier3D exclusiva contra superficies fijas (GROUP_GROUND: pista, pianos, lomas, puentes).
         * Nunca impacta el propio chasis ni los conos dinámicos.
         */
        castGroundRay(origin, dir, maxToi, excludeRigidBody = null) {
            if (!this.ready || !this.world) return null;
            const ray = new this.RAPIER.Ray(
                { x: origin.x, y: origin.y, z: origin.z },
                { x: dir.x,    y: dir.y,    z: dir.z }
            );
            const hit = this.world.castRayAndGetNormal(
                ray,
                maxToi,
                true,
                undefined,
                QUERY_GROUND_ONLY,
                undefined,
                excludeRigidBody || undefined
            );
            if (!hit) return null;

            const toi = (hit.timeOfImpact !== undefined) ? hit.timeOfImpact : hit.toi;
            if (!Number.isFinite(toi) || toi < 0) return null;

            const n = hit.normal;
            const nLenSq = n ? (n.x * n.x + n.y * n.y + n.z * n.z) : 0;
            this._rayRes.toi = toi;
            if (n && nLenSq > 0.25) {
                const invL = 1.0 / Math.sqrt(nLenSq);
                this._rayRes.normal.x = n.x * invL;
                this._rayRes.normal.y = n.y * invL;
                this._rayRes.normal.z = n.z * invL;
            } else {
                this._rayRes.normal.x = 0;
                this._rayRes.normal.y = 1;
                this._rayRes.normal.z = 0;
            }
            this._rayRes.collider = hit.collider;
            return this._rayRes;
        }

        step(frameDt, onFixedStep = null) {
            if (!this.ready || !this.world) return 0;
            const clampedDt = Math.min(0.05, Math.max(0.0, frameDt));
            this._accumulator += clampedDt;

            this.world.timestep = this.fixedStep;
            const actualDt = this.getActualTimestep();

            let subSteps = 0;
            while (this._accumulator >= actualDt && subSteps < this.maxSubSteps) {
                if (onFixedStep) onFixedStep(actualDt);
                this.world.step();
                this._accumulator -= actualDt;
                subSteps++;
            }
            if (this._accumulator > actualDt * 2) this._accumulator = 0;

            this.syncVisualNodes();
            return subSteps;
        }

        syncVisualNodes() {
            for (const entry of this._syncedBodies.values()) {
                const { body, node } = entry;
                if (!node || !body) continue;
                const t = body.translation();
                const r = body.rotation();
                node.position.set(t.x, t.y, t.z);
                if (!node.rotationQuaternion) {
                    node.rotationQuaternion = new BABYLON.Quaternion(r.x, r.y, r.z, r.w);
                } else {
                    node.rotationQuaternion.set(r.x, r.y, r.z, r.w);
                }
            }
        }

        getBodyCount() {
            return this.world ? this.world.bodies.len() : 0;
        }

        removeBody(id) {
            const entry = this._syncedBodies.get(id);
            if (!entry) return;
            if (this.world && entry.body) this.world.removeRigidBody(entry.body);
            this._syncedBodies.delete(id);
        }
    }

    GT.RapierWorld = RapierWorld;
})(window.GT = window.GT || {});
