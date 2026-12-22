// src/core/AdsManager.js — Gestor Modular de Publicidad Web No-Intrusiva (v1.0)
// - Aísla el banner 320x50 de Adsterra dentro de un <iframe srcdoc> dedicado (cero document.write sobre el juego, cero bloqueos de FPS)
// - Visible únicamente en pantallas de menú (GARAGE, TRACK_SELECT, PAUSED) y 100% oculto al conducir en pista (RACE)
// - Protección automática anti-tráfico inválido en localhost/Spck Editor y auto-desactivación dentro de portales externos (CrazyGames/Poki/itch/etc.)
(function (GT) {
    "use strict";

    const DEFAULT_CONFIG = {
        mode: "web_banner", // "web_banner" | "portal" | "off"
        provider: "adsterra",
        key: "3b8a41cfb53924b1bab93626db5d4d57",
        scriptSrc: "https://bauval.org/22/3b8a41cfb53924b1bab93626db5d4d57",
        width: 320,
        height: 50,
        showModes: ["GARAGE", "TRACK_SELECT", "PAUSED"],
        minRefreshSec: 75
    };

    const PORTAL_HOST_RE = /(crazygames|poki|gamedistribution|gamemonetize|gamepix|yandex|itch\.io|itch\.zone|lagged|y8\.com|kongregate|newgrounds)/i;

    function isLocalDevHost() {
        try {
            const proto = window.location.protocol || "";
            const host = (window.location.hostname || "").toLowerCase();
            if (proto !== "https:" && proto !== "http:") return true;
            if (!host || host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host.endsWith(".local")) return true;
            if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) return true;
            return false;
        } catch (e) {
            return true;
        }
    }

    function isInsideExternalPortal() {
        try {
            if (window.self === window.top) return false;
            const ref = (document.referrer || "").toLowerCase();
            if (PORTAL_HOST_RE.test(ref)) return true;
            return false;
        } catch (e) {
            return true;
        }
    }

    function hasDisableQuery() {
        try {
            const q = new URLSearchParams(window.location.search || "");
            const v = (q.get("ads") || "").toLowerCase();
            return v === "0" || v === "off" || v === "false";
        } catch (e) {
            return false;
        }
    }

    class AdsManager {
        constructor(userConfig = {}) {
            this.name = "AdsManager";
            this.cfg = Object.assign({}, DEFAULT_CONFIG, GT.ADS_CONFIG || {}, userConfig || {});
            this.ctx = null;
            this._slotEl = null;
            this._iframeEl = null;
            this._styleEl = null;
            this._mounted = false;
            this._visible = false;
            this._currentMode = "BOOT";
            this._lastMountTs = 0;
            this._disabled = false;
            this._isDevPreview = false;
        }

        init(ctx) {
            this.ctx = ctx;

            if (this.cfg.mode === "off" || this.cfg.mode === "portal" || hasDisableQuery() || isInsideExternalPortal()) {
                this._disabled = true;
                return;
            }

            this._isDevPreview = isLocalDevHost();
            this._injectStyles();
            this._createSlot();

            if (ctx && ctx.bus && typeof ctx.bus.on === "function") {
                ctx.bus.on("state:mode", (ev) => {
                    const nextMode = (ev && ev.value) ? String(ev.value) : "BOOT";
                    this.setScreenMode(nextMode);
                });
            }

            const initMode = (ctx && ctx.state && typeof ctx.state.get === "function")
                ? (ctx.state.get("mode") || "BOOT")
                : "BOOT";
            this.setScreenMode(initMode);
        }

        _injectStyles() {
            if (document.getElementById("gtAdsBannerCss")) return;
            const st = document.createElement("style");
            st.id = "gtAdsBannerCss";
            st.textContent = `
                .gt-ad-banner-slot {
                    position: fixed;
                    z-index: 95;
                    width: 320px;
                    height: 50px;
                    display: none;
                    align-items: center;
                    justify-content: center;
                    border-radius: 8px;
                    overflow: hidden;
                    background: rgba(8, 13, 24, 0.78);
                    border: 1px solid rgba(255, 255, 255, 0.12);
                    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.42);
                    pointer-events: auto;
                    user-select: none;
                    -webkit-user-select: none;
                }
                .gt-ad-banner-slot.visible {
                    display: flex;
                }
                .gt-ad-banner-slot.pos-garage {
                    top: max(8px, env(safe-area-inset-top));
                    left: 50%;
                    right: auto;
                    bottom: auto;
                    transform: translateX(-50%);
                }
                .gt-ad-banner-slot.pos-bottom {
                    top: auto;
                    right: auto;
                    bottom: max(10px, env(safe-area-inset-bottom));
                    left: 50%;
                    transform: translateX(-50%);
                }
                .gt-ad-banner-iframe {
                    width: 320px;
                    height: 50px;
                    border: 0;
                    margin: 0;
                    padding: 0;
                    overflow: hidden;
                    display: block;
                    background: transparent;
                }
                .gt-ad-dev-pill {
                    width: 100%;
                    height: 100%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    gap: 8px;
                    font: 700 10px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                    letter-spacing: 0.9px;
                    color: rgba(148, 163, 184, 0.85);
                    text-transform: uppercase;
                }
                .gt-ad-dev-dot {
                    width: 6px;
                    height: 6px;
                    border-radius: 50%;
                    background: #22c55e;
                    flex: 0 0 auto;
                }
                @media (max-width: 959px) and (min-width: 640px) {
                    .gt-ad-banner-slot.pos-garage {
                        left: auto;
                        right: max(148px, calc(134px + env(safe-area-inset-right)));
                        transform: none;
                    }
                }
                @media (max-width: 639px) {
                    .gt-ad-banner-slot.pos-garage {
                        top: max(54px, calc(48px + env(safe-area-inset-top)));
                        left: 50%;
                        right: auto;
                        transform: translateX(-50%) scale(0.90);
                        transform-origin: top center;
                    }
                    .gt-ad-banner-slot.pos-bottom {
                        transform: translateX(-50%) scale(0.90);
                        transform-origin: bottom center;
                    }
                }
            `;
            document.head.appendChild(st);
            this._styleEl = st;
        }

        _createSlot() {
            const old = document.getElementById("gtAdBannerSlot");
            if (old) old.remove();

            const slot = document.createElement("div");
            slot.id = "gtAdBannerSlot";
            slot.className = "gt-ad-banner-slot pos-garage";
            slot.setAttribute("aria-label", "Publicidad");
            document.body.appendChild(slot);
            this._slotEl = slot;
        }

        _buildBannerSrcdoc() {
            const key = String(this.cfg.key || "").replace(/[^a-zA-Z0-9_-]/g, "");
            const w = Number(this.cfg.width) || 320;
            const h = Number(this.cfg.height) || 50;
            const src = String(this.cfg.scriptSrc || "");
            return [
                "<!DOCTYPE html>",
                "<html><head><meta charset=\"utf-8\"><base target=\"_blank\">",
                "<style>html,body{margin:0;padding:0;width:" + w + "px;height:" + h + "px;overflow:hidden;background:transparent;display:flex;align-items:center;justify-content:center;}</style>",
                "</head><body>",
                "<script>",
                "  atOptions = {",
                "    'key' : '" + key + "',",
                "    'format' : 'iframe',",
                "    'height' : " + h + ",",
                "    'width' : " + w + ",",
                "    'params' : {}",
                "  };",
                "</scr" + "ipt>",
                "<script data-cfasync=\"false\" src=\"" + src + "\"></scr" + "ipt>",
                "</body></html>"
            ].join("\n");
        }

        _mountBannerIfNeeded(allowRefresh = false) {
            if (!this._slotEl || this._disabled) return;
            const now = performance.now();

            if (this._isDevPreview) {
                if (!this._mounted) {
                    this._slotEl.innerHTML = `<div class="gt-ad-dev-pill"><span class="gt-ad-dev-dot"></span><span>Banner 320×50 · Activo en Web</span></div>`;
                    this._mounted = true;
                    this._lastMountTs = now;
                }
                return;
            }

            const elapsedSec = (now - this._lastMountTs) / 1000;
            if (this._mounted && (!allowRefresh || elapsedSec < (this.cfg.minRefreshSec || 75))) {
                return;
            }

            try {
                this._slotEl.innerHTML = "";
                const ifr = document.createElement("iframe");
                ifr.className = "gt-ad-banner-iframe";
                ifr.width = String(this.cfg.width || 320);
                ifr.height = String(this.cfg.height || 50);
                ifr.setAttribute("frameborder", "0");
                ifr.setAttribute("scrolling", "no");
                ifr.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
                ifr.setAttribute("title", "Anuncio");
                ifr.srcdoc = this._buildBannerSrcdoc();
                this._slotEl.appendChild(ifr);
                this._iframeEl = ifr;
                this._mounted = true;
                this._lastMountTs = now;
            } catch (e) {
                console.warn("[AdsManager] No se pudo montar banner:", e && e.message ? e.message : e);
            }
        }

        setScreenMode(mode) {
            if (this._disabled || !this._slotEl) return;
            const prevMode = this._currentMode;
            this._currentMode = String(mode || "BOOT").toUpperCase();

            const allowed = Array.isArray(this.cfg.showModes) && this.cfg.showModes.indexOf(this._currentMode) !== -1;
            if (!allowed) {
                this._visible = false;
                this._slotEl.classList.remove("visible");
                return;
            }

            const isGarage = this._currentMode === "GARAGE";
            this._slotEl.classList.toggle("pos-garage", isGarage);
            this._slotEl.classList.toggle("pos-bottom", !isGarage);

            // Solo refresca si el usuario volvió desde RACE tras superar el enfriamiento mínimo (respeta políticas CPM)
            const returningFromRace = prevMode === "RACE";
            this._mountBannerIfNeeded(returningFromRace);

            this._visible = true;
            this._slotEl.classList.add("visible");
        }

        dispose() {
            if (this._slotEl) {
                try { this._slotEl.remove(); } catch (e) {}
                this._slotEl = null;
            }
            this._iframeEl = null;
            this._mounted = false;
            this._visible = false;
        }
    }

    GT.AdsManager = AdsManager;
})(window.GT = window.GT || {});
