// data/tracks/registry.js — Registro Modular Plug-and-Play de Circuitos de GTsimulation
(function (GT) {
    "use strict";

    class TrackRegistry {
        constructor() {
            this._specs = new Map();
            const loaded = GT.TrackSpecs || {};
            Object.keys(loaded).forEach((k) => this.register(loaded[k]));
        }

        register(spec) {
            if (!spec || !spec.id) throw new Error("[TrackRegistry] Falta spec.id");
            this._specs.set(spec.id, spec);
            return spec;
        }

        get(id) {
            if (this._specs.has(id)) return this._specs.get(id);
            return this._specs.values().next().value || null;
        }

        list() {
            return Array.from(this._specs.values());
        }
    }

    GT.TrackRegistry = TrackRegistry;
})(window.GT = window.GT || {});
