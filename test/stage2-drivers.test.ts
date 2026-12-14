import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  PythonQtOffscreenDriver,
  WINDOWS_DPI_PRESETS,
  WebPlaywrightDriver,
  WebView2CdpDriver,
  Win32HwndDriver,
  WindowsCursorGuard,
  buildWebView2LaunchEnv,
  findChromeExecutable,
  findEdgeExecutable,
  resolvePythonExecutable,
  type CursorPoint,
} from '../src/drivers/index.js';
import { BlindfoldError, compareFrames } from '../src/jail/index.js';

const tempPathsToCleanup: string[] = [];
const activeCleanups: Array<() => Promise<void>> = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempPathsToCleanup.push(dir);
  return dir;
}

function getSampleRgba(
  rgba: Buffer,
  width: number,
  x: number,
  y: number,
): { r: number; g: number; b: number; a: number } {
  const idx = (y * width + x) * 4;
  return {
    r: rgba[idx] ?? 0,
    g: rgba[idx + 1] ?? 0,
    b: rgba[idx + 2] ?? 0,
    a: rgba[idx + 3] ?? 0,
  };
}

async function startInteractiveTestServer(): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Blindfold Test App</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #0f172a; color: #f8fafc; font-family: Arial, sans-serif; }
    #action-btn {
      position: absolute;
      left: 60px;
      top: 60px;
      width: 260px;
      height: 80px;
      border: none;
      background: #dc2626;
      color: #ffffff;
      font-size: 24px;
      font-weight: bold;
      cursor: pointer;
    }
    #action-btn.active {
      background: #16a34a;
    }
    #text-input {
      position: absolute;
      left: 60px;
      top: 170px;
      width: 360px;
      height: 52px;
      font-size: 24px;
      padding: 8px 12px;
      background: #ffffff;
      color: #000000;
      border: 3px solid #38bdf8;
    }
    #scroll-box {
      position: absolute;
      left: 60px;
      top: 250px;
      width: 440px;
      height: 220px;
      overflow-y: scroll;
      border: 3px solid #94a3b8;
      background: #1e293b;
    }
    .block-top { height: 260px; background: #2563eb; }
    .block-bottom { height: 260px; background: #f97316; }
  </style>
</head>
<body>
  <button id="action-btn" type="button">CLICK 0</button>
  <input id="text-input" type="text" value="" />
  <div id="scroll-box">
    <div class="block-top"></div>
    <div class="block-bottom"></div>
  </div>
  <script>
    let count = 0;
    const btn = document.getElementById('action-btn');
    btn.addEventListener('click', () => {
      count += 1;
      btn.textContent = 'CLICK ' + count;
      btn.classList.toggle('active');
    });
  </script>
</body>
</html>`;

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${addr.port}/`;
  return {
    url,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

describe('Stage 2 Blindfolded Drivers (Windows 10/11 x64)', () => {
  let cursorGuard: WindowsCursorGuard;
  let initialCursor: CursorPoint;

  beforeAll(async () => {
    cursorGuard = new WindowsCursorGuard();
    initialCursor = await cursorGuard.getCursorPos();
  });

  afterEach(async () => {
    while (activeCleanups.length > 0) {
      const fn = activeCleanups.pop();
      if (fn) {
        await fn();
      }
    }
    const after = await cursorGuard.getCursorPos();
    expect(after).toEqual(initialCursor);
  });

  afterAll(async () => {
    await cursorGuard.close();
    for (const dir of tempPathsToCleanup) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup.
      }
    }
  });

  it('WebPlaywrightDriver supports real interaction, all 4 Windows DPI presets, post-session jail lock, and 0px cursor displacement', async () => {
    const srv = await startInteractiveTestServer();
    activeCleanups.push(srv.close);

    const unlockToken = 'stage4-unlock-secret-token';
    const driver = new WebPlaywrightDriver({ postSessionUnlockToken: unlockToken });
    activeCleanups.push(() => driver.close());

    const { before, after } = await cursorGuard.assertCursorStatic(
      'WebPlaywrightDriver full flow',
      async () => {
        await driver.launch({
          url: srv.url,
          viewport: 'desktop1080p',
          headless: true,
        });

        // Verify post-session geometry cannot be extracted while blind-locked
        await expect(
          driver.collectPostSessionGeometry(unlockToken),
        ).rejects.toMatchObject({
          code: 'ERR_REPO_JAIL_VIOLATION',
        });

        const frameInitial = await driver.captureRgbaFrame();
        expect(frameInitial.width).toBe(WINDOWS_DPI_PRESETS.desktop1080p.width);
        expect(frameInitial.height).toBe(WINDOWS_DPI_PRESETS.desktop1080p.height);
        expect(frameInitial.dpiScalePercent).toBe(100);

        // Click button at (180, 100)
        await driver.dispatchClick(180, 100);
        const frameAfterClick = await driver.captureRgbaFrame();
        const clickDiff = compareFrames(
          frameInitial.pngBuffer,
          frameAfterClick.pngBuffer,
        );
        expect(clickDiff.changedPixelPercent).toBeGreaterThan(0.5);

        // Click text input at (180, 195) and type
        await driver.dispatchClick(180, 195);
        await driver.dispatchType('BlindfoldWin11');
        const frameAfterType = await driver.captureRgbaFrame();
        const typeDiff = compareFrames(
          frameAfterClick.pngBuffer,
          frameAfterType.pngBuffer,
        );
        expect(typeDiff.changedPixelPercent).toBeGreaterThan(0.05);

        // Scroll inside scroll-box at (200, 350)
        await driver.dispatchScroll(200, 350, 0, 320);
        const frameAfterScroll = await driver.captureRgbaFrame();
        const scrollDiff = compareFrames(
          frameAfterType.pngBuffer,
          frameAfterScroll.pngBuffer,
        );
        expect(scrollDiff.changedPixelPercent).toBeGreaterThan(1.0);

        // Switch across remaining 3 Windows DPI presets
        const presetNames = ['win125', 'laptop768p', 'win150'] as const;
        for (const presetName of presetNames) {
          const expected = WINDOWS_DPI_PRESETS[presetName];
          const vp = await driver.resizeViewport(presetName);
          expect(vp.width).toBe(expected.width);
          expect(vp.height).toBe(expected.height);
          expect(vp.scaleFactor).toBe(expected.scaleFactor);
          const f = await driver.captureRgbaFrame();
          expect(f.width).toBe(expected.width);
          expect(f.height).toBe(expected.height);
          expect(f.scaleFactor).toBe(expected.scaleFactor);
          expect(f.dpiScalePercent).toBe(expected.dpiScalePercent);
        }

        // Wrong token must still throw ERR_REPO_JAIL_VIOLATION
        expect(() => driver.unlockPostSession('wrong-token')).toThrowError(
          BlindfoldError,
        );
        driver.unlockPostSession(unlockToken);
        const geom = await driver.collectPostSessionGeometry(unlockToken);
        expect(geom.elementCount).toBeGreaterThan(0);
      },
    );

    expect(after).toEqual(before);
  }, 45000);

  it('WebView2CdpDriver builds launch env, drives real Edge/Chrome CDP, blocks forbidden CDP domains, and moves cursor 0px', async () => {
    const env = buildWebView2LaunchEnv(9555, {
      EXISTING_VAR: 'keep',
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--disable-gpu --remote-debugging-port=9000',
    });
    expect(env['EXISTING_VAR']).toBe('keep');
    expect(env['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']).toBe(
      '--disable-gpu --remote-debugging-port=9555',
    );

    const browserExe = findEdgeExecutable() ?? findChromeExecutable();
    expect(browserExe).toBeTruthy();

    const srv = await startInteractiveTestServer();
    activeCleanups.push(srv.close);

    const driver = new WebView2CdpDriver();
    activeCleanups.push(() => driver.close());

    const { before, after } = await cursorGuard.assertCursorStatic(
      'WebView2CdpDriver real CDP session',
      async () => {
        await driver.launch({
          executablePath: browserExe,
          url: srv.url,
          viewport: 'win150',
          headless: true,
        });

        const frame1 = await driver.captureRgbaFrame();
        expect(frame1.width).toBe(1280);
        expect(frame1.height).toBe(720);

        await driver.dispatchClick(180, 100);
        const frame2 = await driver.captureRgbaFrame();
        const clickDiff = compareFrames(frame1.pngBuffer, frame2.pngBuffer);
        expect(clickDiff.changedPixelPercent).toBeGreaterThan(0.5);

        await driver.dispatchClick(180, 195);
        await driver.dispatchType('CDP_OK');
        const frame3 = await driver.captureRgbaFrame();
        const typeDiff = compareFrames(frame2.pngBuffer, frame3.pngBuffer);
        expect(typeDiff.changedPixelPercent).toBeGreaterThan(0.05);

        await driver.resizeViewport('laptop768p');
        const frame4 = await driver.captureRgbaFrame();
        expect(frame4.width).toBe(1366);
        expect(frame4.height).toBe(768);

        await expect(
          driver.sendCdpCommand('DOM.getDocument'),
        ).rejects.toMatchObject({
          code: 'ERR_CDP_FORBIDDEN_DOMAIN',
        });
        await expect(
          driver.sendCdpCommand('Runtime.evaluate', { expression: '1+1' }),
        ).rejects.toMatchObject({
          code: 'ERR_CDP_FORBIDDEN_DOMAIN',
        });
        await expect(
          driver.sendCdpCommand('Accessibility.getFullAXTree'),
        ).rejects.toMatchObject({
          code: 'ERR_CDP_FORBIDDEN_DOMAIN',
        });
      },
    );

    expect(after).toEqual(before);
  }, 45000);

  it('PythonQtOffscreenDriver runs real Tkinter GUI app, detects click, double-click, drag, scroll, typing, key+modifiers, resizes, and moves cursor 0px', async () => {
    const tmpDir = makeTempDir('henke-tk-app-');
    const scriptPath = path.join(tmpDir, 'tk_sample_app.py');
    fs.writeFileSync(
      scriptPath,
      `import tkinter as tk

def create_app():
    root = tk.Tk()
    root.configure(bg="#111827")
    state = {"clicked": False, "dbl": False, "ctrl_k": False}

    btn = tk.Button(
        root,
        text="RED",
        bg="#dc2626",
        fg="#ffffff",
        activebackground="#dc2626",
        font=("Segoe UI", 18, "bold"),
        borderwidth=0,
    )
    def on_click():
        state["clicked"] = not state["clicked"]
        if state["clicked"]:
            btn.configure(text="GREEN", bg="#16a34a", activebackground="#16a34a")
        else:
            btn.configure(text="RED", bg="#dc2626", activebackground="#dc2626")
    btn.configure(command=on_click)
    btn.place(x=40, y=40, width=260, height=90)

    dbl_box = tk.Frame(root, bg="#1d4ed8")
    dbl_box.place(x=340, y=40, width=220, height=90)
    def on_dbl(_ev):
        state["dbl"] = True
        dbl_box.configure(bg="#f59e0b")
    dbl_box.bind("<Double-Button-1>", on_dbl)

    entry = tk.Entry(root, font=("Segoe UI", 18), bg="#ffffff", fg="#111827")
    entry.place(x=40, y=160, width=340, height=48)
    def on_ctrl_k(_ev):
        state["ctrl_k"] = True
        root.configure(bg="#7c3aed")
        return "break"
    entry.bind("<Control-k>", on_ctrl_k)

    canvas = tk.Canvas(root, bg="#0f172a", highlightthickness=0, scrollregion=(0, 0, 500, 900))
    canvas.create_rectangle(0, 0, 500, 220, fill="#0284c7", outline="")
    canvas.create_rectangle(0, 220, 500, 900, fill="#ea580c", outline="")
    drag_rect = canvas.create_rectangle(20, 20, 120, 100, fill="#fef08a", outline="")
    def on_drag(ev):
        canvas.coords(drag_rect, ev.x - 50, ev.y - 40, ev.x + 50, ev.y + 40)
    canvas.bind("<B1-Motion>", on_drag)
    def on_wheel(ev):
        canvas.yview_scroll(-1 if ev.delta > 0 else 1, "units")
    canvas.bind("<MouseWheel>", on_wheel)
    canvas.place(x=40, y=230, width=520, height=200)
    return root
`,
      'utf8',
    );

    const driver = new PythonQtOffscreenDriver();
    activeCleanups.push(() => driver.close());

    const { before, after } = await cursorGuard.assertCursorStatic(
      'PythonQtOffscreenDriver Tkinter session',
      async () => {
        await driver.launch({
          scriptPath,
          appFactory: 'create_app',
          toolkit: 'tkinter',
          viewport: { width: 640, height: 480 },
        });

        const frame1 = await driver.captureRgbaFrame();
        expect(frame1.width).toBe(640);
        expect(frame1.height).toBe(480);

        // Button sample should initially be reddish
        const pxBefore = getSampleRgba(frame1.rgba, frame1.width, 80, 80);
        expect(pxBefore.r).toBeGreaterThan(150);
        expect(pxBefore.g).toBeLessThan(80);

        // Click button at (160, 85)
        await driver.dispatchClick(160, 85);
        const frame2 = await driver.captureRgbaFrame();
        const clickDiff = compareFrames(frame1.pngBuffer, frame2.pngBuffer);
        expect(clickDiff.changedPixelPercent).toBeGreaterThan(0.5);

        const pxAfter = getSampleRgba(frame2.rgba, frame2.width, 80, 80);
        expect(pxAfter.g).toBeGreaterThan(120);

        // Double-click blue box at (440, 85) -> must fire <Double-Button-1> and turn amber (#f59e0b)
        const dblBefore = getSampleRgba(frame2.rgba, frame2.width, 440, 85);
        expect(dblBefore.b).toBeGreaterThan(150);
        await driver.dispatchDoubleClick(440, 85);
        const frameAfterDbl = await driver.captureRgbaFrame();
        const dblDiff = compareFrames(frame2.pngBuffer, frameAfterDbl.pngBuffer);
        expect(dblDiff.changedPixelPercent).toBeGreaterThan(0.5);
        const dblAfter = getSampleRgba(frameAfterDbl.rgba, frameAfterDbl.width, 440, 85);
        expect(dblAfter.r).toBeGreaterThan(200);
        expect(dblAfter.b).toBeLessThan(60);

        // Click entry at (160, 184), type, and fire Control+k modifier hotkey
        await driver.dispatchClick(160, 184);
        await driver.dispatchType('TkBlind');
        const frameAfterType = await driver.captureRgbaFrame();
        const typeDiff = compareFrames(frameAfterDbl.pngBuffer, frameAfterType.pngBuffer);
        expect(typeDiff.changedPixelPercent).toBeGreaterThan(0.05);

        await driver.dispatchKey('k', ['Control']);
        const frameAfterModKey = await driver.captureRgbaFrame();
        const modDiff = compareFrames(frameAfterType.pngBuffer, frameAfterModKey.pngBuffer);
        expect(modDiff.changedPixelPercent).toBeGreaterThan(1.0);

        // Drag inside canvas from (110, 290) to (350, 290)
        await driver.dispatchDrag(110, 290, 350, 290, 8);
        const frameAfterDrag = await driver.captureRgbaFrame();
        const dragDiff = compareFrames(frameAfterModKey.pngBuffer, frameAfterDrag.pngBuffer);
        expect(dragDiff.changedPixelPercent).toBeGreaterThan(0.3);

        // Scroll inside canvas at (300, 330)
        await driver.dispatchScroll(300, 330, 0, 300);
        const frameAfterScroll = await driver.captureRgbaFrame();
        const scrollDiff = compareFrames(frameAfterDrag.pngBuffer, frameAfterScroll.pngBuffer);
        expect(scrollDiff.changedPixelPercent).toBeGreaterThan(0.5);

        // Resize window
        const resized = await driver.resizeViewport({ width: 800, height: 600 });
        expect(resized.width).toBe(800);
        expect(resized.height).toBe(600);
        const frame4 = await driver.captureRgbaFrame();
        expect(frame4.width).toBe(800);
        expect(frame4.height).toBe(600);
      },
    );

    expect(after).toEqual(before);
  }, 30000);

  it('Win32HwndDriver attaches to native CreateWindowExW HWND, captures PrintWindow, injects PostMessageW click/dblclick/drag/scroll/type/key, resizes, and moves cursor 0px', async () => {
    const tmpDir = makeTempDir('henke-win32-app-');
    const winAppPath = path.join(tmpDir, 'native_win32_app.py');
    fs.writeFileSync(
      winAppPath,
      `import ctypes
from ctypes import wintypes
import sys

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
kernel32 = ctypes.windll.kernel32

user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))

WS_OVERLAPPEDWINDOW = 0x00CF0000
WS_EX_NOACTIVATE = 0x08000000
SW_SHOWNOACTIVATE = 4
WM_DESTROY = 0x0002
WM_PAINT = 0x000F
WM_KEYDOWN = 0x0100
WM_MOUSEMOVE = 0x0200
WM_LBUTTONDOWN = 0x0201
WM_LBUTTONUP = 0x0202
WM_LBUTTONDBLCLK = 0x0203
WM_MOUSEWHEEL = 0x020A
WM_CHAR = 0x0102
MK_LBUTTON = 0x0001
CS_HREDRAW = 0x0002
CS_VREDRAW = 0x0001
CS_DBLCLKS = 0x0008
TRANSPARENT = 1

WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

class PAINTSTRUCT(ctypes.Structure):
    _fields_ = [
        ("hdc", wintypes.HDC),
        ("fErase", wintypes.BOOL),
        ("rcPaint", wintypes.RECT),
        ("fRestore", wintypes.BOOL),
        ("fIncUpdate", wintypes.BOOL),
        ("rgbReserved", ctypes.c_byte * 32),
    ]

class WNDCLASSEXW(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.UINT),
        ("style", wintypes.UINT),
        ("lpfnWndProc", WNDPROC),
        ("cbClsExtra", ctypes.c_int),
        ("cbWndExtra", ctypes.c_int),
        ("hInstance", wintypes.HINSTANCE),
        ("hIcon", wintypes.HICON),
        ("hCursor", wintypes.HICON),
        ("hbrBackground", wintypes.HBRUSH),
        ("lpszMenuName", wintypes.LPCWSTR),
        ("lpszClassName", wintypes.LPCWSTR),
        ("hIconSm", wintypes.HICON),
    ]

user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.DefWindowProcW.restype = ctypes.c_ssize_t

state = {
    "clicked": False,
    "dblclicked": False,
    "drag_x": 80,
    "scroll_y": 240,
    "key_hits": 0,
    "text": "",
}

def wnd_proc(hwnd, msg, wparam, lparam):
    if msg == WM_LBUTTONDOWN:
        x = ctypes.c_short(lparam & 0xFFFF).value
        y = ctypes.c_short((lparam >> 16) & 0xFFFF).value
        if 40 <= x <= 280 and 40 <= y <= 140:
            state["clicked"] = not state["clicked"]
            user32.InvalidateRect(hwnd, None, True)
            return 0
    elif msg == WM_LBUTTONDBLCLK:
        x = ctypes.c_short(lparam & 0xFFFF).value
        y = ctypes.c_short((lparam >> 16) & 0xFFFF).value
        if 300 <= x <= 520 and 40 <= y <= 140:
            state["dblclicked"] = True
            user32.InvalidateRect(hwnd, None, True)
            return 0
    elif msg == WM_MOUSEMOVE and (wparam & MK_LBUTTON):
        x = ctypes.c_short(lparam & 0xFFFF).value
        state["drag_x"] = max(40, min(460, x))
        user32.InvalidateRect(hwnd, None, True)
        return 0
    elif msg == WM_MOUSEWHEEL:
        delta = ctypes.c_short((wparam >> 16) & 0xFFFF).value
        state["scroll_y"] = max(220, min(340, state["scroll_y"] + (-40 if delta < 0 else 40)))
        user32.InvalidateRect(hwnd, None, True)
        return 0
    elif msg == WM_KEYDOWN:
        if wparam == 0x0D:  # VK_RETURN
            state["key_hits"] += 1
            user32.InvalidateRect(hwnd, None, True)
            return 0
    elif msg == WM_CHAR:
        ch = chr(wparam & 0xFFFF)
        if ch.isprintable():
            state["text"] += ch
            user32.InvalidateRect(hwnd, None, True)
            return 0
    elif msg == WM_PAINT:
        ps = PAINTSTRUCT()
        hdc = user32.BeginPaint(hwnd, ctypes.byref(ps))
        client = wintypes.RECT()
        user32.GetClientRect(hwnd, ctypes.byref(client))
        bg_brush = gdi32.CreateSolidBrush(0x2A170F)  # BGR
        user32.FillRect(hdc, ctypes.byref(client), bg_brush)
        gdi32.DeleteObject(bg_brush)

        btn_color = 0x4A9616 if state["clicked"] else 0x2626DC  # BGR (green vs red)
        btn_brush = gdi32.CreateSolidBrush(btn_color)
        btn_rect = wintypes.RECT(40, 40, 280, 140)
        user32.FillRect(hdc, ctypes.byref(btn_rect), btn_brush)
        gdi32.DeleteObject(btn_brush)

        dbl_color = 0x0BF59E if state["dblclicked"] else 0xD84E1D  # BGR (amber vs blue)
        dbl_brush = gdi32.CreateSolidBrush(dbl_color)
        dbl_rect = wintypes.RECT(300, 40, 520, 140)
        user32.FillRect(hdc, ctypes.byref(dbl_rect), dbl_brush)
        gdi32.DeleteObject(dbl_brush)

        drag_brush = gdi32.CreateSolidBrush(0x8AEFF0)  # BGR yellow
        drag_rect = wintypes.RECT(state["drag_x"] - 30, state["scroll_y"], state["drag_x"] + 30, state["scroll_y"] + 60)
        user32.FillRect(hdc, ctypes.byref(drag_rect), drag_brush)
        gdi32.DeleteObject(drag_brush)

        if state["key_hits"] > 0:
            key_brush = gdi32.CreateSolidBrush(0xF65C8B)
            key_rect = wintypes.RECT(40, 320, 180, 380)
            user32.FillRect(hdc, ctypes.byref(key_rect), key_brush)
            gdi32.DeleteObject(key_brush)

        if state["text"]:
            font = gdi32.CreateFontW(36, 0, 0, 0, 700, 0, 0, 0, 1, 0, 0, 0, 0, "Segoe UI")
            old_font = gdi32.SelectObject(hdc, font)
            gdi32.SetTextColor(hdc, 0x00FFFFFF)
            gdi32.SetBkMode(hdc, TRANSPARENT)
            txt = state["text"]
            gdi32.TextOutW(hdc, 40, 165, txt, len(txt))
            gdi32.SelectObject(hdc, old_font)
            gdi32.DeleteObject(font)

        user32.EndPaint(hwnd, ctypes.byref(ps))
        return 0
    elif msg == WM_DESTROY:
        user32.PostQuitMessage(0)
        return 0
    return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

wnd_proc_cb = WNDPROC(wnd_proc)
hinst = kernel32.GetModuleHandleW(None)
cls_name = "HenkeBlindfoldWin32TestWindow"

wc = WNDCLASSEXW()
wc.cbSize = ctypes.sizeof(WNDCLASSEXW)
wc.style = CS_HREDRAW | CS_VREDRAW | CS_DBLCLKS
wc.lpfnWndProc = wnd_proc_cb
wc.hInstance = hinst
wc.lpszClassName = cls_name
user32.RegisterClassExW(ctypes.byref(wc))

hwnd = user32.CreateWindowExW(
    WS_EX_NOACTIVATE,
    cls_name,
    "HenkeNativeWin32Probe",
    WS_OVERLAPPEDWINDOW,
    -2200,
    100,
    600,
    450,
    None,
    None,
    hinst,
    None,
)
user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE)
user32.UpdateWindow(hwnd)
sys.stdout.write(f"READY hwnd={hwnd}\\n")
sys.stdout.flush()

msg = wintypes.MSG()
while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
    user32.TranslateMessage(ctypes.byref(msg))
    user32.DispatchMessageW(ctypes.byref(msg))
`,
      'utf8',
    );

    const py = resolvePythonExecutable();
    const spawnArgs = py.command === 'py' ? ['-3', '-B', winAppPath] : ['-B', winAppPath];
    const nativeChild: ChildProcess = spawn(py.command, spawnArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false,
    });
    activeCleanups.push(async () => {
      if (!nativeChild.killed) {
        nativeChild.kill();
      }
    });

    const hwnd = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Native Win32 window timed out')), 10000);
      let stdoutBuf = '';
      let stderrBuf = '';
      nativeChild.stderr?.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
      });
      nativeChild.stdout?.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8');
        const match = /READY hwnd=(\d+)/.exec(stdoutBuf);
        if (match?.[1]) {
          clearTimeout(timer);
          resolve(Number.parseInt(match[1], 10));
        }
      });
      nativeChild.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Native Win32 app exited early (${String(code)}): ${stderrBuf}`));
      });
    });

    const driver = new Win32HwndDriver();
    activeCleanups.push(() => driver.close());

    const { before, after } = await cursorGuard.assertCursorStatic(
      'Win32HwndDriver native HWND session',
      async () => {
        await driver.attach({ hwnd });

        const frame1 = await driver.captureRgbaFrame();
        expect(frame1.width).toBeGreaterThan(300);
        expect(frame1.height).toBeGreaterThan(200);

        // Inside button (100, 90) should initially be red (BGR 0x2626DC -> R=0xDC=220, G=0x26=38, B=0x26=38)
        const pxBefore = getSampleRgba(frame1.rgba, frame1.width, 100, 90);
        expect(pxBefore.r).toBeGreaterThan(190);
        expect(pxBefore.g).toBeLessThan(60);

        // PostMessageW click inside button (150, 90)
        await driver.dispatchClick(150, 90);
        const frame2 = await driver.captureRgbaFrame();
        const clickDiff = compareFrames(frame1.pngBuffer, frame2.pngBuffer);
        expect(clickDiff.changedPixelPercent).toBeGreaterThan(0.5);

        const pxAfter = getSampleRgba(frame2.rgba, frame2.width, 100, 90);
        expect(pxAfter.g).toBeGreaterThan(120);

        // PostMessageW WM_LBUTTONDBLCLK inside right panel (400, 90)
        await driver.dispatchDoubleClick(400, 90);
        const frameAfterDbl = await driver.captureRgbaFrame();
        const dblDiff = compareFrames(frame2.pngBuffer, frameAfterDbl.pngBuffer);
        expect(dblDiff.changedPixelPercent).toBeGreaterThan(0.5);

        // PostMessageW drag moves yellow block from x=80 to x=360
        await driver.dispatchDrag(80, 260, 360, 260, 6);
        const frameAfterDrag = await driver.captureRgbaFrame();
        const dragDiff = compareFrames(frameAfterDbl.pngBuffer, frameAfterDrag.pngBuffer);
        expect(dragDiff.changedPixelPercent).toBeGreaterThan(0.3);

        // PostMessageW WM_MOUSEWHEEL shifts block vertically
        await driver.dispatchScroll(360, 260, 0, -200);
        const frameAfterScroll = await driver.captureRgbaFrame();
        const scrollDiff = compareFrames(frameAfterDrag.pngBuffer, frameAfterScroll.pngBuffer);
        expect(scrollDiff.changedPixelPercent).toBeGreaterThan(0.3);

        // PostMessageW WM_KEYDOWN (Enter with Shift modifier) paints purple box
        await driver.dispatchKey('Enter', ['Shift']);
        const frameAfterKey = await driver.captureRgbaFrame();
        const keyDiff = compareFrames(frameAfterScroll.pngBuffer, frameAfterKey.pngBuffer);
        expect(keyDiff.changedPixelPercent).toBeGreaterThan(0.5);

        // PostMessageW typing updates WM_PAINT text
        await driver.dispatchType('WIN32_OK');
        const frame3 = await driver.captureRgbaFrame();
        const typeDiff = compareFrames(frameAfterKey.pngBuffer, frame3.pngBuffer);
        expect(typeDiff.changedPixelPercent).toBeGreaterThan(0.05);

        // Resize via SetWindowPos(SWP_NOACTIVATE)
        const resized = await driver.resizeViewport({ width: 720, height: 520 });
        expect(resized.width).toBe(720);
        expect(resized.height).toBe(520);
        const frame4 = await driver.captureRgbaFrame();
        expect(frame4.width).toBe(720);
        expect(frame4.height).toBe(520);
      },
    );

    expect(after).toEqual(before);
  }, 30000);
});
