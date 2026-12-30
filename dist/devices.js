"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT = exports.PROFILES = void 0;
exports.profile = profile;
exports.androidVersion = androidVersion;
exports.resolveDevice = resolveDevice;
exports.apiLevel = apiLevel;
exports.systemImage = systemImage;
exports.selectionLabel = selectionLabel;
exports.avdName = avdName;
exports.selectionFromAvd = selectionFromAvd;
exports.profileOverrides = profileOverrides;
exports.PROFILES = [
    { id: 'samsung-s24', label: 'Samsung Galaxy S24-like', versions: [14], width: 1080, height: 2340, density: 420 },
    { id: 'samsung-s25', label: 'Samsung Galaxy S25-like', versions: [15], width: 1080, height: 2340, density: 420 },
    { id: 'pixel-8', label: 'Google Pixel 8-like', versions: [14], width: 1080, height: 2400, density: 420 },
    { id: 'pixel-9', label: 'Google Pixel 9-like', versions: [15], width: 1080, height: 2424, density: 420 },
    { id: 'tablet', label: 'Android Tablet', versions: [14, 15], width: 1600, height: 2560, density: 320 },
];
exports.DEFAULT = { device: 'samsung-s24', android: 14 };
function profile(id) {
    const found = exports.PROFILES.find(p => p.id === id);
    if (!found)
        throw new Error('Invalid arguments: unknown device "' + id + '". Run cypress-mobile devices.');
    return found;
}
function androidVersion(value) {
    if (value === '14' || value === '15')
        return Number(value);
    throw new Error('Invalid arguments: --android must be 14 or 15.');
}
function resolveDevice(request = {}, previous = exports.DEFAULT) {
    const selected = profile(request.device ?? previous.device);
    const android = request.android ?? (request.device && request.device !== previous.device ? selected.versions[0] : previous.android);
    if (!selected.versions.includes(android))
        throw new Error(selected.id + ' supports Android ' + selected.versions.join(' or ') + '. Run cypress-mobile devices.');
    return { device: selected.id, android };
}
function apiLevel(android) { return android === 14 ? 34 : 35; }
function systemImage(android) { return 'system-images;android-' + apiLevel(android) + ';google_apis;x86_64'; }
function selectionLabel(selection) { return profile(selection.device).label + ' · Android ' + selection.android + ' · API ' + apiLevel(selection.android); }
function avdName(base, selection) {
    return selection.device === exports.DEFAULT.device && selection.android === exports.DEFAULT.android ? base : base + '-' + selection.device + '-api' + apiLevel(selection.android);
}
function selectionFromAvd(base, name) {
    for (const p of exports.PROFILES)
        for (const android of p.versions) {
            const selection = { device: p.id, android };
            if (avdName(base, selection) === name)
                return selection;
        }
}
function profileOverrides(selection) {
    const p = profile(selection.device);
    return ['hw.lcd.width=' + p.width, 'hw.lcd.height=' + p.height, 'hw.lcd.density=' + p.density, 'skin.name=' + p.width + 'x' + p.height, 'skin.path=_no_skin', 'showDeviceFrame=no'].join('\n') + '\n';
}
