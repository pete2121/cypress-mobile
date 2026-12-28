#!/usr/bin/env bash
set -euo pipefail
[[ "$(timeout 4s adb -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == "1" ]]
curl -fsS --max-time 3 http://127.0.0.1:4723/status | node -e "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{try{process.exit(JSON.parse(s).value.ready===true?0:1)}catch{process.exit(1)}})"
