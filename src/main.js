/**
 * STRIKE ZONE: PROTOCOL — application entry point.
 * Loads persisted state, wires the HUD/shop/settings, then starts the loop.
 */

import './styles.css';
import { startGame } from './game/engine.js';

function boot() {
    try {
        startGame();
    } catch (err) {
        console.error('[STRIKE ZONE] boot failure', err);
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;inset:0;z-index:999;display:flex;align-items:center;justify-content:center;background:#05070a;color:#f87171;font-family:Vazirmatn,sans-serif;text-align:center;padding:24px;direction:rtl';
        box.innerHTML = `<div><h1 style="font-size:22px;font-weight:900;margin-bottom:8px">خطا در راه‌اندازی موتور بازی</h1>
            <p style="color:#94a3b8;font-size:13px;max-width:520px;line-height:1.9">مرورگر شما از WebGL2 پشتیبانی نمی‌کند یا سخت‌افزار گرافیکی در دسترس نیست.
            لطفاً مرورگر را به‌روزرسانی کنید یا شتاب سخت‌افزاری را فعال نمایید.</p>
            <pre style="direction:ltr;text-align:left;color:#475569;font-size:11px;margin-top:16px;white-space:pre-wrap">${String(err && err.message ? err.message : err)}</pre></div>`;
        document.body.appendChild(box);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
    boot();
}
