// webxdc.js – minimal shim for standalone browser testing ONLY.
// In production (Delta Chat) or with webxdc-dev, window.webxdc
// is already injected, so this file does nothing.

if (!window.webxdc) {
  window.webxdc = (() => {
    let updateListener = (_u) => {};
    let serial = 0;
    const updates = [];

    const selfAddr = "dev-" + Math.random().toString(36).slice(2, 8);
    const selfName = "";

    class RealtimeChannel {
      constructor() { this._listener = null; }
      setListener(cb) { this._listener = cb; }
      send(_data) {}
      leave() { this._listener = null; }
    }

    return {
      selfAddr,
      selfName,
      setUpdateListener(cb, startingSerial) {
        updateListener = cb;
        const start = startingSerial || 0;
        for (const u of updates) { if (u.serial > start) cb(u); }
        return Promise.resolve();
      },
      sendUpdate(update, descr) {
        serial++;
        const u = { ...update, serial, max_serial: serial };
        updates.push(u);
        try { updateListener(u); } catch (_) {}
      },
      joinRealtimeChannel() { return new RealtimeChannel(); },
      getAllUpdates() { return Promise.resolve(updates); },
    };
  })();
}
