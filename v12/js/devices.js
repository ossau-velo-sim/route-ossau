// Connexions Bluetooth : Elite Justo 2 (FTMS, mode simulation) et Fēnix (fréquence cardiaque).
export class Trainer {
  constructor(onData, onState, log) { this.onData = onData; this.onState = onState; this.log = log; this.cp = null; this.dev = null; this.lastSent = null; }
  async connect(reuse) {
    if (!navigator.bluetooth) throw new Error('Web Bluetooth absent : utilisez Chrome sur Android.');
    if (!reuse || !this.dev) this.dev = await navigator.bluetooth.requestDevice({ filters: [{ services: ['fitness_machine'] }] });
    this.dev.addEventListener('gattserverdisconnected', () => { this.cp = null; this.onState('off'); }, { once: true });
    this.onState('wait');
    const srv = await this.dev.gatt.connect(), f = await srv.getPrimaryService('fitness_machine');
    const ibd = await f.getCharacteristic('indoor_bike_data');
    ibd.addEventListener('characteristicvaluechanged', e => this.parse(e.target.value));
    await ibd.startNotifications();
    this.cp = await f.getCharacteristic('fitness_machine_control_point');
    this.cp.addEventListener('characteristicvaluechanged', e => { const v = new Uint8Array(e.target.value.buffer); if (v[0] === 0x80 && v[2] !== 1) this.log('Justo 2 : commande 0x' + v[1].toString(16) + ' refusée (' + v[2] + ')'); });
    await this.cp.startNotifications();
    await this.write([0x00]);           // demande de contrôle
    try { await this.write([0x07]); } catch (e) { /* démarrage facultatif */ }
    this.lastSent = null; this.onState('on'); return this.dev.name || 'Justo 2';
  }
  async write(bytes) { if (this.cp) await this.cp.writeValueWithResponse(bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes)); }
  async setSim(grade, crr, cw) {
    if (!this.cp) return;
    const b = new DataView(new ArrayBuffer(7)); b.setUint8(0, 0x11); b.setInt16(1, 0, true);
    b.setInt16(3, Math.round(Math.max(-20, Math.min(20, grade)) * 100), true); b.setUint8(5, Math.round(crr * 10000)); b.setUint8(6, Math.round(cw * 100));
    try { await this.write(b.buffer); this.lastSent = grade; } catch (e) { this.log('Envoi de pente : ' + e.message); }
  }
  parse(v) {
    const f = v.getUint16(0, true); let o = 2, cad = null, pwr = null;
    if (!(f & 1)) o += 2; if (f & 2) o += 2; if (f & 4) { cad = v.getUint16(o, true) / 2; o += 2; } if (f & 8) o += 2; if (f & 16) o += 3; if (f & 32) o += 2; if (f & 64) { pwr = v.getInt16(o, true); o += 2; }
    this.onData({ cad, pwr });
  }
}
export class HeartRate {
  constructor(onHr, onState) { this.onHr = onHr; this.onState = onState; this.dev = null; }
  async connect(reuse) {
    if (!navigator.bluetooth) throw new Error('Web Bluetooth absent : utilisez Chrome sur Android.');
    if (!reuse || !this.dev) this.dev = await navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] });
    this.dev.addEventListener('gattserverdisconnected', () => this.onState('off'), { once: true });
    this.onState('wait');
    const c = await (await (await this.dev.gatt.connect()).getPrimaryService('heart_rate')).getCharacteristic('heart_rate_measurement');
    c.addEventListener('characteristicvaluechanged', e => { const v = e.target.value; this.onHr(v.getUint8(0) & 1 ? v.getUint16(1, true) : v.getUint8(1)); });
    await c.startNotifications(); this.onState('on'); return this.dev.name || 'Fēnix';
  }
}
