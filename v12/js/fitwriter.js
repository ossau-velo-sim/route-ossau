// Écrit le .fit de la séance avec le SDK FIT de Garmin.
import { Encoder, Profile } from '../vendor/fitsdk/index.js';
const SEMI = 2 ** 31 / 180;
export function buildFit({ start, records, laps, totals, weightKg }) {
  const M = Profile.MesgNum, enc = new Encoder();
  const t0 = new Date(start);
  enc.onMesg(M.FILE_ID, { type: 'activity', manufacturer: 'development', product: 1, timeCreated: t0, serialNumber: 1 });
  enc.onMesg(M.DEVICE_INFO, { timestamp: t0, manufacturer: 'development', product: 1, deviceIndex: 'creator', productName: 'Simulateur Ossau' });
  if (weightKg) enc.onMesg(M.USER_PROFILE, { weight: weightKg });
  enc.onMesg(M.EVENT, { timestamp: t0, event: 'timer', eventType: 'start', eventGroup: 0 });
  for (const r of records) {
    const m = { timestamp: new Date(r.t), distance: r.dist, speed: r.speed, altitude: r.alt, positionLat: Math.round(r.lat * SEMI), positionLong: Math.round(r.lon * SEMI) };
    if (r.power != null) m.power = Math.round(r.power);
    if (r.cad != null) m.cadence = Math.round(r.cad);
    if (r.hr != null) m.heartRate = Math.round(r.hr);
    if (r.grade != null) m.grade = r.grade;
    enc.onMesg(M.RECORD, m);
  }
  const tEnd = new Date(records.length ? records[records.length - 1].t : start);
  enc.onMesg(M.EVENT, { timestamp: tEnd, event: 'timer', eventType: 'stopAll', eventGroup: 0 });
  laps.forEach((l, i) => enc.onMesg(M.LAP, { messageIndex: i, timestamp: new Date(l.end), startTime: new Date(l.start), totalElapsedTime: (l.end - l.start) / 1000, totalTimerTime: (l.end - l.start) / 1000, totalDistance: l.dist, avgPower: l.avgPower, maxPower: l.maxPower, avgHeartRate: l.avgHr, maxHeartRate: l.maxHr, avgCadence: l.avgCad, totalAscent: Math.round(l.ascent), totalDescent: Math.round(l.descent), event: 'lap', eventType: 'stop', lapTrigger: i < laps.length - 1 ? 'positionMarked' : 'sessionEnd', sport: 'cycling', subSport: 'virtualActivity' }));
  enc.onMesg(M.SESSION, { messageIndex: 0, timestamp: tEnd, startTime: t0, totalElapsedTime: (tEnd - t0) / 1000, totalTimerTime: (tEnd - t0) / 1000, totalDistance: totals.dist, avgSpeed: totals.dist / Math.max(1, (tEnd - t0) / 1000), avgPower: totals.avgPower, maxPower: totals.maxPower, avgHeartRate: totals.avgHr, maxHeartRate: totals.maxHr, avgCadence: totals.avgCad, totalAscent: Math.round(totals.ascent), totalDescent: Math.round(totals.descent), totalWork: Math.round(totals.work), totalCalories: Math.round(totals.work / 1000 / 4.184 / 0.24), sport: 'cycling', subSport: 'virtualActivity', firstLapIndex: 0, numLaps: laps.length, trigger: 'activityEnd', event: 'session', eventType: 'stop' });
  enc.onMesg(M.ACTIVITY, { timestamp: tEnd, totalTimerTime: (tEnd - t0) / 1000, numSessions: 1, type: 'manual', event: 'activity', eventType: 'stop', localTimestamp: Math.round((tEnd.getTime() - tEnd.getTimezoneOffset() * 60000) / 1000) - 631065600 });
  return enc.close();
}
