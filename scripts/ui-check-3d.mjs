// One screenshot of the 3D map, for scripts/ui-check.sh: Chrome draws WebGL in software (SwiftShader), and the
// picture is taken once the map is idle (MapLibre's idle event: everything in sight drawn, nothing moving) and has
// stayed so for a while, not after a fixed time. Chrome's stderr, with the console of the page, goes to the log,
// which ui-check.sh searches for errors as it does for the other shots.
// Usage: node scripts/ui-check-3d.mjs <url> <width> <height> <png> <log> <profile-dir>
// Needs Node 22 or newer (WebSocket). CHROME overrides the browser, as in ui-check.sh.
import {spawn} from 'node:child_process';
import {createWriteStream} from 'node:fs';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const [url, width, height, png, logFile, profile] = process.argv.slice(2);
if(!profile) {
    console.error('usage: ui-check-3d.mjs <url> <width> <height> <png> <log> <profile-dir>');
    process.exit(2);
}
const TIMEOUT = 90000;
/** The map must stay idle this long: a tile that arrives late makes it busy again. */
const IDLE_FOR = 1500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = createWriteStream(logFile);
const chrome = spawn(process.env.CHROME || 'google-chrome', [
    '--headless=new', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`, '--enable-logging=stderr', '--hide-scrollbars',
    // WebGL without a GPU.
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    '--remote-debugging-port=0',
    '--host-resolver-rules=MAP *.googletagmanager.com ~NOTFOUND, MAP *.google-analytics.com ~NOTFOUND',
    'about:blank'
], {stdio: ['ignore', 'ignore', 'pipe']});
chrome.stderr.pipe(log);

let socket = null;
const stop = () => {
    socket?.close();
    if(chrome.exitCode === null) {
        chrome.kill('SIGTERM');
    }
};
const fail = (message) => {
    console.error(message);
    stop();
    process.exit(1);
};
const timer = setTimeout(() => fail(`timed out after ${TIMEOUT / 1000}s`), TIMEOUT);

/** Chrome writes the port it chose to this file of the profile. */
async function devToolsPort() {
    for(let i = 0; i < 200; i++) {
        try {
            const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n');
            if(port) {
                return port;
            }
        } catch {
            // not written yet
        }
        await sleep(100);
    }
    throw new Error('Chrome did not open its DevTools port');
}

let nextId = 0;
const pending = new Map();
function send(method, params = {}) {
    const id = ++nextId;
    socket.send(JSON.stringify({id, method, params}));
    return new Promise((resolve, reject) => pending.set(id, {resolve, reject}));
}

async function evaluate(expression) {
    const {result, exceptionDetails} = await send('Runtime.evaluate', {expression, returnByValue: true});
    if(exceptionDetails) {
        throw new Error(exceptionDetails.text);
    }
    return result.value;
}

try {
    const port = await devToolsPort();
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = () => reject(new Error('could not connect to Chrome'));
    });
    socket.onmessage = ({data}) => {
        const message = JSON.parse(data);
        const call = pending.get(message.id);
        if(call) {
            pending.delete(message.id);
            if(message.error) {
                call.reject(new Error(message.error.message));
            } else {
                call.resolve(message.result);
            }
        }
    };

    await send('Page.enable');
    await send('Runtime.enable');
    // The window of headless Chrome has a smallest size, and its frame takes some of it: the page gets the size asked for.
    // Not as a mobile device, as the other shots of ui-check.sh.
    await send('Emulation.setDeviceMetricsOverride', {width: Number(width), height: Number(height), deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url});

    const idle = `document.body.classList.contains('is-3d') && document.getElementById('map3d').dataset.idle !== undefined
        && document.getElementById('apploader').hidden`;
    let since = null;
    while(since === null || Date.now() - since < IDLE_FOR) {
        await sleep(250);
        if(await evaluate(idle)) {
            since ??= Date.now();
        } else {
            since = null;
        }
    }
    const {data} = await send('Page.captureScreenshot', {format: 'png'});
    await writeFile(png, Buffer.from(data, 'base64'));
    clearTimeout(timer);
    await send('Browser.close').catch(() => {});
    await new Promise((resolve) => chrome.exitCode === null ? chrome.once('exit', resolve) : resolve());
    log.end();
} catch(e) {
    fail(String(e));
}
