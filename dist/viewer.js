"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const path = require('node:path');
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function isPng(buffer) {
    return Buffer.isBuffer(buffer) && buffer.length >= 24 && buffer.subarray(0, 8).equals(PNG);
}
function makeAdbCapture(adb, serial) {
    if (!path.isAbsolute(adb) || !/^emulator-\d{4}$/.test(serial))
        throw new Error('Viewer needs the managed ADB executable and emulator serial');
    return () => new Promise((resolve, reject) => {
        execFile(adb, ['-s', serial, 'exec-out', 'screencap', '-p'], {
            encoding: 'buffer', windowsHide: true, shell: false, timeout: 2500, maxBuffer: 16 * 1024 * 1024
        }, (error, stdout) => {
            if (error)
                return reject(new Error('Android screenshot unavailable'));
            if (!isPng(stdout))
                return reject(new Error('Android returned an invalid screenshot'));
            resolve(stdout);
        });
    });
}
const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Android step preview</title>
<style>
*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;overflow:hidden}body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#10151d;color:#eef2f6}
main{position:fixed;inset:0;display:flex;flex-direction:column;overflow:hidden;gap:8px;padding:10px 12px}
header{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;margin:0 auto}
h1{font-size:14px;font-weight:650;margin:0}#status{display:flex;align-items:center;gap:6px;font-size:12px;color:#c5cdd7}#dot{height:8px;width:8px;border-radius:50%;background:#e5a645}#dot.ready{background:#45d59c}
.stage{position:relative;flex:1 1 0;min-height:0;min-width:0;overflow:hidden;display:flex;align-items:center;justify-content:center}
#screen{position:absolute;inset:0;display:none;width:100%;height:100%;object-fit:contain;object-position:center}
#screen.ready{display:block}#waiting{color:#a7b3c2;font-size:14px;text-align:center;padding:12px}
</style></head>
<body><main><header><h1>Android device</h1><div id="status" role="status"><span id="dot"></span><span id="state">Waiting for first step</span></div></header>
<div class="stage"><div id="waiting">Waiting for Android screen…</div><img id="screen" alt="Android emulator screen" draggable="false"></div></main>
<script>
(function(){
  let image=document.getElementById('screen');
  const waiting=document.getElementById('waiting'),
    state=document.getElementById('state'), dot=document.getElementById('dot');
  let stopped=false, timer=null, revision=0;
  function loadFrame(version){
    return new Promise((resolve,reject)=>{
      const next=new Image();next.id='screen';next.alt='Android emulator screen';next.draggable=false;
      const deadline=setTimeout(()=>{next.onload=null;next.onerror=null;next.removeAttribute('src');reject(new Error('Frame timed out'));},5000);
      next.onload=()=>{clearTimeout(deadline);resolve(next);};
      next.onerror=()=>{clearTimeout(deadline);reject(new Error('Frame unavailable'));};
      next.src='frame.png?v='+version;
    });
  }
  async function refresh(){
    if(stopped)return;
    try{
      if(!document.hidden){
        // Metadata only; a browser refresh can never initiate an ADB command.
        const response=await fetch('state.json',{cache:'no-store',signal:AbortSignal.timeout(3000)});
        if(!response.ok)throw new Error('Preview unavailable');
        const status=await response.json();
        if(status.hasFrame && status.revision!==revision){
          const next=await loadFrame(status.revision);
          if(stopped)return;
          next.classList.add('ready');image.replaceWith(next);image=next;
          waiting.hidden=true;revision=status.revision;
        }
        state.textContent=status.hasFrame?'Last completed step · read-only':'Waiting for first step';
        dot.classList.toggle('ready',status.hasFrame);
      }
    }catch(error){if(!stopped){state.textContent='Preview unavailable';dot.classList.remove('ready');}}
    finally{if(!stopped)timer=setTimeout(refresh,1500);}
  }
  window.addEventListener('pagehide',()=>{stopped=true;if(timer)clearTimeout(timer);},{once:true});
  refresh();
})();
</script></body></html>`;
class MobileViewer {
    capture;
    minInterval;
    retryDelay;
    server;
    started;
    route = '/' + randomUUID() + '/';
    frame;
    revision = 0;
    capturedAt = 0;
    retryAfter = 0;
    inflight;
    constructor(capture, minInterval = 1500, retryDelay = 15000) {
        this.capture = capture;
        this.minInterval = minInterval;
        this.retryDelay = retryDelay;
    }
    publish(frame) {
        if (!isPng(frame))
            throw new Error('Invalid PNG screenshot');
        this.frame = frame;
        this.revision++;
        this.capturedAt = Date.now();
    }
    async captureStep() {
        if (!this.started)
            return false;
        if (this.inflight)
            return this.inflight;
        if (Date.now() < this.retryAfter || (this.frame && Date.now() - this.capturedAt < this.minInterval))
            return false;
        this.inflight = (async () => {
            try {
                this.publish(await this.capture());
                return true;
            }
            catch {
                this.retryAfter = Date.now() + this.retryDelay;
                return false;
            }
        })();
        try {
            return await this.inflight;
        }
        finally {
            this.inflight = undefined;
        }
    }
    request(req, res) {
        res.setHeader('Cache-Control', 'no-store, max-age=0');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        let pathname;
        try {
            pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
        }
        catch {
            res.writeHead(400);
            res.end();
            return;
        }
        if (req.method !== 'GET') {
            res.writeHead(405, { 'Allow': 'GET' });
            res.end();
            return;
        }
        if (pathname === this.route) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(PAGE);
            return;
        }
        if (pathname === this.route + 'state.json') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ hasFrame: !!this.frame, revision: this.revision }));
            return;
        }
        if (pathname === this.route + 'frame.png') {
            const frame = this.frame;
            if (frame) {
                res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': frame.length });
                res.end(frame);
            }
            else {
                res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Waiting for Android step snapshot');
            }
            return;
        }
        res.writeHead(404);
        res.end();
    }
    url() {
        if (this.started)
            return this.started;
        const server = http.createServer((req, res) => { try {
            this.request(req, res);
        }
        catch {
            if (!res.headersSent)
                res.writeHead(500);
            res.end();
        } });
        this.server = server;
        this.started = new Promise((resolve, reject) => {
            const failed = (error) => { this.server = undefined; this.started = undefined; reject(error); };
            server.once('error', failed);
            server.listen(0, '127.0.0.1', () => {
                server.removeListener('error', failed);
                server.on('error', error => console.warn('[cypress-mobile] viewer:', error.message));
                const address = server.address();
                if (!address || typeof address === 'string') {
                    server.close();
                    failed(new Error('Invalid viewer address'));
                    return;
                }
                server.unref();
                resolve('http://127.0.0.1:' + address.port + this.route);
            });
        });
        return this.started;
    }
    async close() {
        if (this.started)
            try {
                await this.started;
            }
            catch { }
        const server = this.server;
        if (this.inflight)
            await this.inflight;
        this.server = undefined;
        this.started = undefined;
        this.frame = undefined;
        this.capturedAt = 0;
        this.revision = 0;
        this.retryAfter = 0;
        if (server)
            await new Promise(resolve => {
                server.close(() => resolve());
                server.closeAllConnections();
            });
    }
}
function createManagedViewer() {
    if (process.env.CYPRESS_MOBILE_VIEWER !== '1' || process.env.CYPRESS_MOBILE_BACKEND !== 'windows')
        return;
    const adb = process.env.CYPRESS_MOBILE_ADB;
    const serial = process.env.CYPRESS_MOBILE_UDID;
    if (!adb || !serial) {
        console.warn('[cypress-mobile] viewer disabled: missing managed ADB details');
        return;
    }
    try {
        return new MobileViewer(makeAdbCapture(adb, serial));
    }
    catch (error) {
        console.warn('[cypress-mobile] viewer disabled:', error.message);
        return;
    }
}
module.exports = { MobileViewer, makeAdbCapture, isPng, createManagedViewer };
