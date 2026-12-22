// data/vehicles/registry.js — Registro Modular Plug-and-Play de Vehículos de GTsimulation
(function (GT) {
    "use strict";

    class VehicleRegistry {
        constructor() {
            this._specs = new Map();
            this._registerBuiltinSpecs();
        }

        _registerBuiltinSpecs() {
            const loaded = GT.VehicleSpecs || {};
            Object.keys(loaded).forEach((key) => {
                this.register(loaded[key]);
            });
        }

        validate(spec) {
            if (!spec || !spec.id) throw new Error("[VehicleRegistry] Falta spec.id");
            if (!spec.chassis || !spec.chassis.massKg) throw new Error(`[VehicleRegistry] ${spec.id}: falta chassis.massKg`);
            if (!spec.engine || !Array.isArray(spec.engine.torqueCurve)) throw new Error(`[VehicleRegistry] ${spec.id}: falta engine.torqueCurve`);
            if (!spec.drivetrain || !Array.isArray(spec.drivetrain.gearRatios)) throw new Error(`[VehicleRegistry] ${spec.id}: falta drivetrain.gearRatios`);
            if (!Array.isArray(spec.wheels) || spec.wheels.length !== 4) throw new Error(`[VehicleRegistry] ${spec.id}: se requieren exactamente 4 ruedas`);
            return true;
        }

        register(spec) {
            this.validate(spec);
            this._specs.set(spec.id, spec);
            return spec;
        }

        get(id) {
            if (this._specs.has(id)) return this._specs.get(id);
            const first = this._specs.values().next().value;
            return first || null;
        }

        list() {
            return Array.from(this._specs.values());
        }
    }

    GT.VehicleRegistry = VehicleRegistry;
})(window.GT = window.GT || {});
