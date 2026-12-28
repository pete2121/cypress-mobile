"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
function selectBackend(platform = process.platform, arch = process.arch, requested = process.env.MOBILE_BACKEND || 'auto') {
    if (!['auto', 'docker', 'windows'].includes(requested))
        throw new Error('MOBILE_BACKEND must be auto, docker or windows');
    if (arch !== 'x64')
        throw new Error('Supported hosts are x86_64 Windows and Linux; ARM is not supported by this release');
    if (requested === 'windows' || (requested === 'auto' && platform === 'win32')) {
        if (platform !== 'win32')
            throw new Error('The Windows native backend requires Windows x64');
        return 'windows';
    }
    if (platform !== 'linux')
        throw new Error('The Docker/KVM backend requires a Linux host (or a WSL2 Linux environment with working /dev/kvm). On Windows use the managed native backend.');
    return 'docker';
}
function emulatorPort(value = process.env.MOBILE_EMULATOR_PORT || '5554') {
    const port = Number(value);
    if (!Number.isInteger(port) || port < 5554 || port > 5682 || port % 2)
        throw new Error('MOBILE_EMULATOR_PORT must be an even number between 5554 and 5682');
    return port;
}
module.exports = { selectBackend, emulatorPort };
