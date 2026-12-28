#!/usr/bin/env bash
set -Eeuo pipefail
export DISPLAY=:99
pids=()
cleanup() {
  trap - EXIT INT TERM
  if (("${#pids[@]}" > 0)); then
    kill "${pids[@]}" 2>/dev/null || true
    wait "${pids[@]}" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
[[ -r /dev/kvm && -w /dev/kvm ]] || { echo "KVM device unavailable" >&2; exit 1; }
adb start-server
Xvfb "${DISPLAY}" -screen 0 1440x2700x24 -ac +extension GLX -nolisten tcp &
pids+=("$!")
for i in {1..50}; do
  if xdpyinfo -display "${DISPLAY}" >/dev/null 2>&1; then break; fi
  sleep 0.2
done
xdpyinfo -display "${DISPLAY}" >/dev/null
# VNC is only reachable on container-local loopback; websockify exposes the browser viewer.
x11vnc -display "${DISPLAY}" -forever -shared -nopw -localhost -rfbport 5900 -noxdamage &
pids+=("$!")
websockify --web /usr/share/novnc 6080 127.0.0.1:5900 &
pids+=("$!")
# No data snapshots: session state persists only for the lifetime of the container.
emulator -avd samsung-s24 -port 5554 -accel on -gpu "${EMULATOR_GPU:-swiftshader_indirect}" \
  -no-audio -no-snapshot -no-boot-anim -no-metrics -skin 1080x2340 &
emulator_pid="$!"
pids+=("$emulator_pid")
deadline=$((SECONDS+480))
echo "Waiting for Android boot..."
while true; do
  kill -0 "$emulator_pid" 2>/dev/null || { echo "Emulator died during startup" >&2; exit 1; }
  boot="$(timeout 5s adb -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
  if [[ "$boot" == "1" ]]; then break; fi
  if ((SECONDS >= deadline)); then echo "Android boot deadline exceeded" >&2; exit 1; fi
  sleep 2
done
adb -s emulator-5554 shell input keyevent 82 || true
for option in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb -s emulator-5554 shell settings put global "$option" 0 || true
done
echo "Android ready. Starting Appium..."
# No relaxed security and no insecure feature flags. Only publish ports on host loopback.
appium --address 0.0.0.0 --port 4723 --base-path / --log-level info &
pids+=("$!")
# Any essential child exiting makes the container fail, rather than advertising stale readiness.
set +e
wait -n "${pids[@]}"
echo "A managed process exited; stopping stack" >&2
exit 1
