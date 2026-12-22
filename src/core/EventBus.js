// src/core/EventBus.js — Bus de eventos desacoplado para todos los módulos de GTsimulation
(function (GT) {
    "use strict";

    class EventBus {
        constructor() {
            this._listeners = new Map();
        }

        on(eventName, callback) {
            if (!this._listeners.has(eventName)) {
                this._listeners.set(eventName, new Set());
            }
            const set = this._listeners.get(eventName);
            set.add(callback);
            return () => set.delete(callback);
        }

        once(eventName, callback) {
            const off = this.on(eventName, (payload) => {
                off();
                callback(payload);
            });
            return off;
        }

        emit(eventName, payload = null) {
            const set = this._listeners.get(eventName);
            if (!set || set.size === 0) return;
            for (const fn of set) {
                try {
                    fn(payload);
                } catch (err) {
                    console.error(`[EventBus] Error en listener de "${eventName}":`, err);
                }
            }
        }

        clear(eventName = null) {
            if (eventName) this._listeners.delete(eventName);
            else this._listeners.clear();
        }
    }

    // Cola serializada global para ImportMeshAsync (evita carreras concurrentes entre GLBs Meshopt/WebGPU)
    let _glbQueueTail = Promise.resolve();
    GT.enqueueGlbLoad = function enqueueGlbLoad(taskFn) {
        const next = _glbQueueTail.then(
            () => taskFn(),
            () => taskFn()
        );
        _glbQueueTail = next.catch(() => {});
        return next;
    };

    GT.EventBus = EventBus;
})(window.GT = window.GT || {});
