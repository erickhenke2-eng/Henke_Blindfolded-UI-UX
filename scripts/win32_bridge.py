#!/usr/bin/env python3
"""
Pure-stdlib Win32 DPI-aware UI bridge for Henke Blindfolded UI-UX (Windows 10/11 x64).

Capabilities:
  - Per-Monitor V2 DPI awareness
  - Persistent stdin/stdout JSON-lines server mode (--server) and single-shot CLI mode
  - Zero-cursor-hijack inspection & input via GetCursorPos, PrintWindow(PW_RENDERFULLCONTENT=2),
    PostMessageW, and SetWindowPos(SWP_NOACTIVATE)
  - Pure stdlib PNG encoding (zlib + struct) with zero third-party dependencies

NEVER calls SetCursorPos, mouse_event, or SendInput.
"""

from __future__ import annotations

import argparse
import base64
import ctypes
from ctypes import wintypes
import json
import os
import struct
import sys
import time
import zlib
from typing import Any, Dict, List, Optional, Tuple


# ---------------------------------------------------------------------------
# Win32 Constants & Structures
# ---------------------------------------------------------------------------

DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = ctypes.c_void_p(-4)
DWMWA_EXTENDED_FRAME_BOUNDS = 9
PW_RENDERFULLCONTENT = 0x00000002
DIB_RGB_COLORS = 0
BI_RGB = 0

GWL_STYLE = -16
GWL_EXSTYLE = -20

SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_NOZORDER = 0x0004
SWP_NOACTIVATE = 0x0010
SWP_NOOWNERZORDER = 0x0200

CWP_SKIPINVISIBLE = 0x0001
CWP_SKIPDISABLED = 0x0002

PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

WM_MOUSEMOVE = 0x0200
WM_LBUTTONDOWN = 0x0201
WM_LBUTTONUP = 0x0202
WM_LBUTTONDBLCLK = 0x0203
WM_RBUTTONDOWN = 0x0204
WM_RBUTTONUP = 0x0205
WM_MBUTTONDOWN = 0x0207
WM_MBUTTONUP = 0x0208
WM_MOUSEWHEEL = 0x020A
WM_MOUSEHWHEEL = 0x020E
WM_CONTEXTMENU = 0x007B

WM_KEYDOWN = 0x0100
WM_KEYUP = 0x0101
WM_CHAR = 0x0102

MK_LBUTTON = 0x0001
MK_RBUTTON = 0x0002
MK_MBUTTON = 0x0010

WHEEL_DELTA = 120

VK_MAP: Dict[str, int] = {
    "backspace": 0x08,
    "tab": 0x09,
    "enter": 0x0D,
    "return": 0x0D,
    "shift": 0x10,
    "control": 0x11,
    "ctrl": 0x11,
    "alt": 0x12,
    "menu": 0x12,
    "pause": 0x13,
    "capslock": 0x14,
    "escape": 0x1B,
    "esc": 0x1B,
    "space": 0x20,
    " ": 0x20,
    "pageup": 0x21,
    "pagedown": 0x22,
    "end": 0x23,
    "home": 0x24,
    "arrowleft": 0x25,
    "left": 0x25,
    "arrowup": 0x26,
    "up": 0x26,
    "arrowright": 0x27,
    "right": 0x27,
    "arrowdown": 0x28,
    "down": 0x28,
    "insert": 0x2D,
    "delete": 0x2E,
    "meta": 0x5B,
    "lwin": 0x5B,
    "f1": 0x70,
    "f2": 0x71,
    "f3": 0x72,
    "f4": 0x73,
    "f5": 0x74,
    "f6": 0x75,
    "f7": 0x76,
    "f8": 0x77,
    "f9": 0x78,
    "f10": 0x79,
    "f11": 0x7A,
    "f12": 0x7B,
}


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD),
        ("biWidth", wintypes.LONG),
        ("biHeight", wintypes.LONG),
        ("biPlanes", wintypes.WORD),
        ("biBitCount", wintypes.WORD),
        ("biCompression", wintypes.DWORD),
        ("biSizeImage", wintypes.DWORD),
        ("biXPelsPerMeter", wintypes.LONG),
        ("biYPelsPerMeter", wintypes.LONG),
        ("biClrUsed", wintypes.DWORD),
        ("biClrImportant", wintypes.DWORD),
    ]


class BITMAPINFO(ctypes.Structure):
    _fields_ = [
        ("bmiHeader", BITMAPINFOHEADER),
        ("bmiColors", wintypes.DWORD * 3),
    ]


# ---------------------------------------------------------------------------
# DPI Awareness Initialization & Win32 DLL Bindings
# ---------------------------------------------------------------------------

def init_dpi_awareness() -> str:
    if sys.platform != "win32":
        return "non-win32"
    user32 = ctypes.windll.user32
    try:
        user32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
        user32.SetProcessDpiAwarenessContext.restype = wintypes.BOOL
        if user32.SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2):
            return "per-monitor-v2"
    except Exception:
        pass
    try:
        shcore = ctypes.windll.shcore
        if shcore.SetProcessDpiAwareness(2) == 0:
            return "per-monitor-v1"
    except Exception:
        pass
    try:
        user32.SetProcessDPIAware()
        return "system-aware"
    except Exception:
        return "unaware"


if sys.platform == "win32":
    user32 = ctypes.windll.user32
    gdi32 = ctypes.windll.gdi32
    kernel32 = ctypes.windll.kernel32
    try:
        dwmapi = ctypes.windll.dwmapi
    except Exception:
        dwmapi = None

    user32.GetCursorPos.argtypes = [ctypes.POINTER(wintypes.POINT)]
    user32.GetCursorPos.restype = wintypes.BOOL
    user32.IsWindow.argtypes = [wintypes.HWND]
    user32.IsWindow.restype = wintypes.BOOL
    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    user32.IsWindowVisible.restype = wintypes.BOOL
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user32.GetWindowThreadProcessId.restype = wintypes.DWORD
    user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    user32.GetWindowTextLengthW.restype = ctypes.c_int
    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.GetWindowTextW.restype = ctypes.c_int
    user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    user32.GetWindowRect.restype = wintypes.BOOL
    user32.GetClientRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    user32.GetClientRect.restype = wintypes.BOOL
    user32.ClientToScreen.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.POINT)]
    user32.ClientToScreen.restype = wintypes.BOOL
    user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    user32.PostMessageW.restype = wintypes.BOOL
    user32.PrintWindow.argtypes = [wintypes.HWND, wintypes.HDC, wintypes.UINT]
    user32.PrintWindow.restype = wintypes.BOOL
    user32.GetDC.argtypes = [wintypes.HWND]
    user32.GetDC.restype = wintypes.HDC
    user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
    user32.ReleaseDC.restype = ctypes.c_int
    user32.ChildWindowFromPointEx.argtypes = [wintypes.HWND, wintypes.POINT, wintypes.UINT]
    user32.ChildWindowFromPointEx.restype = wintypes.HWND
    user32.MapWindowPoints.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.POINTER(wintypes.POINT), wintypes.UINT]
    user32.MapWindowPoints.restype = ctypes.c_int
    user32.SetWindowPos.argtypes = [
        wintypes.HWND,
        wintypes.HWND,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        wintypes.UINT,
    ]
    user32.SetWindowPos.restype = wintypes.BOOL
    user32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.GetWindowLongW.restype = wintypes.LONG
    user32.GetMenu.argtypes = [wintypes.HWND]
    user32.GetMenu.restype = wintypes.HMENU

    gdi32.CreateCompatibleDC.argtypes = [wintypes.HDC]
    gdi32.CreateCompatibleDC.restype = wintypes.HDC
    gdi32.DeleteDC.argtypes = [wintypes.HDC]
    gdi32.DeleteDC.restype = wintypes.BOOL
    gdi32.CreateDIBSection.argtypes = [
        wintypes.HDC,
        ctypes.POINTER(BITMAPINFO),
        wintypes.UINT,
        ctypes.POINTER(ctypes.c_void_p),
        wintypes.HANDLE,
        wintypes.DWORD,
    ]
    gdi32.CreateDIBSection.restype = wintypes.HBITMAP
    gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
    gdi32.SelectObject.restype = wintypes.HGDIOBJ
    gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
    gdi32.DeleteObject.restype = wintypes.BOOL
    gdi32.GdiFlush.argtypes = []
    gdi32.GdiFlush.restype = wintypes.BOOL
else:
    user32 = None
    gdi32 = None
    kernel32 = None
    dwmapi = None


# ---------------------------------------------------------------------------
# Pure-Stdlib PNG Encoder
# ---------------------------------------------------------------------------

def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type)
    crc = zlib.crc32(data, crc) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def encode_rgba_to_png(rgba: bytes, width: int, height: int) -> bytes:
    if width <= 0 or height <= 0:
        raise ValueError(f"Invalid image dimensions: {width}x{height}")
    expected_len = width * height * 4
    if len(rgba) != expected_len:
        raise ValueError(f"RGBA buffer length mismatch: got {len(rgba)}, expected {expected_len}")

    stride = width * 4
    # Build filter-0 scanlines using slice-free bytearray copy
    raw_scanlines = bytearray(height * (stride + 1))
    mv_src = memoryview(rgba)
    mv_dst = memoryview(raw_scanlines)
    for y in range(height):
        dst_row = y * (stride + 1)
        raw_scanlines[dst_row] = 0
        src_row = y * stride
        mv_dst[dst_row + 1 : dst_row + 1 + stride] = mv_src[src_row : src_row + stride]

    compressed = zlib.compress(bytes(raw_scanlines), level=1)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", compressed)
        + _png_chunk(b"IEND", b"")
    )


def bgra_dib_to_rgba_crop(
    bgra: bytes,
    src_w: int,
    src_h: int,
    crop_x: int,
    crop_y: int,
    crop_w: int,
    crop_h: int,
) -> bytes:
    if crop_x == 0 and crop_y == 0 and crop_w == src_w and crop_h == src_h:
        rgba = bytearray(bgra)
    else:
        rgba = bytearray(crop_w * crop_h * 4)
        src_stride = src_w * 4
        dst_stride = crop_w * 4
        mv_src = memoryview(bgra)
        mv_dst = memoryview(rgba)
        for y in range(crop_h):
            s_off = (crop_y + y) * src_stride + crop_x * 4
            d_off = y * dst_stride
            mv_dst[d_off : d_off + dst_stride] = mv_src[s_off : s_off + dst_stride]

    # Swap B and R in-place and normalize GDI alpha byte to 255
    rgba[0::4], rgba[2::4] = rgba[2::4], rgba[0::4]
    rgba[3::4] = b"\xff" * (crop_w * crop_h)
    return bytes(rgba)


# ---------------------------------------------------------------------------
# Win32 Helpers
# ---------------------------------------------------------------------------

def _assert_win32() -> None:
    if sys.platform != "win32" or user32 is None or gdi32 is None or kernel32 is None:
        raise RuntimeError("win32_bridge.py requires Windows (win32)")


def _makelparam(x: int, y: int) -> int:
    return ((int(y) & 0xFFFF) << 16) | (int(x) & 0xFFFF)


def _makewparam_high_low(low: int, high: int) -> int:
    return ((int(high) & 0xFFFF) << 16) | (int(low) & 0xFFFF)


def _get_dpi_for_window(hwnd: int) -> int:
    try:
        user32.GetDpiForWindow.argtypes = [wintypes.HWND]
        user32.GetDpiForWindow.restype = wintypes.UINT
        dpi = int(user32.GetDpiForWindow(hwnd))
        if dpi > 0:
            return dpi
    except Exception:
        pass
    return 96


def _get_process_basename(pid: int) -> str:
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return ""
    try:
        buf_len = wintypes.DWORD(1024)
        buf = ctypes.create_unicode_buffer(1024)
        kernel32.QueryFullProcessImageNameW.argtypes = [
            wintypes.HANDLE,
            wintypes.DWORD,
            wintypes.LPWSTR,
            ctypes.POINTER(wintypes.DWORD),
        ]
        kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL
        if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(buf_len)):
            return os.path.basename(buf.value)
        return ""
    finally:
        kernel32.CloseHandle(handle)


def _get_window_title(hwnd: int) -> str:
    length = user32.GetWindowTextLengthW(hwnd)
    if length <= 0:
        return ""
    buf = ctypes.create_unicode_buffer(length + 1)
    user32.GetWindowTextW(hwnd, buf, length + 1)
    return buf.value


def _require_hwnd(params: Dict[str, Any]) -> int:
    hwnd = int(params.get("hwnd", 0))
    if hwnd <= 0 or not user32.IsWindow(hwnd):
        raise ValueError(f"Invalid or closed HWND: {hwnd}")
    return hwnd


def cmd_get_cursor_pos(_params: Dict[str, Any]) -> Dict[str, int]:
    _assert_win32()
    pt = wintypes.POINT()
    if not user32.GetCursorPos(ctypes.byref(pt)):
        raise OSError("GetCursorPos failed")
    return {"x": int(pt.x), "y": int(pt.y)}


def cmd_find_window(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    target_hwnd = params.get("hwnd")
    target_pid = params.get("pid")
    target_process = params.get("processName")
    target_title = params.get("titleContains")
    include_invisible = bool(params.get("includeInvisible", False))

    if target_hwnd is not None:
        hwnd_int = int(target_hwnd)
        if hwnd_int > 0 and user32.IsWindow(hwnd_int):
            if include_invisible or user32.IsWindowVisible(hwnd_int):
                pid_out = wintypes.DWORD()
                user32.GetWindowThreadProcessId(hwnd_int, ctypes.byref(pid_out))
                return {"found": True, "hwnd": hwnd_int, "pid": int(pid_out.value)}
        return {"found": False, "hwnd": None, "pid": None}

    matches: List[Tuple[int, int, int]] = []
    target_proc_norm = str(target_process).lower() if target_process else None
    target_title_norm = str(target_title).lower() if target_title else None
    target_pid_int = int(target_pid) if target_pid is not None else None

    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def _enum_cb(hwnd: int, _lparam: int) -> bool:
        if not include_invisible and not user32.IsWindowVisible(hwnd):
            return True

        pid_dw = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid_dw))
        pid_val = int(pid_dw.value)

        if target_pid_int is not None and pid_val != target_pid_int:
            return True

        if target_proc_norm is not None:
            proc_name = _get_process_basename(pid_val).lower()
            proc_stem = proc_name[:-4] if proc_name.endswith(".exe") else proc_name
            wanted_stem = (
                target_proc_norm[:-4] if target_proc_norm.endswith(".exe") else target_proc_norm
            )
            if proc_name != target_proc_norm and proc_stem != wanted_stem:
                return True

        if target_title_norm is not None:
            title = _get_window_title(hwnd).lower()
            if target_title_norm not in title:
                return True

        client = wintypes.RECT()
        user32.GetClientRect(hwnd, ctypes.byref(client))
        area = max(0, (client.right - client.left) * (client.bottom - client.top))
        matches.append((area, int(hwnd), pid_val))
        return True

    cb = WNDENUMPROC(_enum_cb)
    user32.EnumWindows(cb, 0)

    if not matches:
        return {"found": False, "hwnd": None, "pid": None}

    # Prefer largest visible client area when multiple top-level windows belong to a PID
    matches.sort(key=lambda item: item[0], reverse=True)
    _, best_hwnd, best_pid = matches[0]
    return {"found": True, "hwnd": best_hwnd, "pid": best_pid}


def cmd_get_window_info(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)

    win_rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(win_rect))

    ext_rect = wintypes.RECT()
    ext_ok = False
    if dwmapi is not None:
        try:
            hr = dwmapi.DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                ctypes.byref(ext_rect),
                ctypes.sizeof(wintypes.RECT),
            )
            ext_ok = hr == 0
        except Exception:
            ext_ok = False
    if not ext_ok:
        ext_rect = win_rect

    client_rect = wintypes.RECT()
    user32.GetClientRect(hwnd, ctypes.byref(client_rect))
    client_pt = wintypes.POINT(0, 0)
    user32.ClientToScreen(hwnd, ctypes.byref(client_pt))

    dpi = _get_dpi_for_window(hwnd)
    scale_factor = round(dpi / 96.0, 4)
    dpi_percent = round((dpi / 96.0) * 100)

    pid_dw = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid_dw))

    return {
        "hwnd": hwnd,
        "pid": int(pid_dw.value),
        "windowRect": {
            "left": int(win_rect.left),
            "top": int(win_rect.top),
            "right": int(win_rect.right),
            "bottom": int(win_rect.bottom),
            "width": int(win_rect.right - win_rect.left),
            "height": int(win_rect.bottom - win_rect.top),
        },
        "extendedFrameBounds": {
            "left": int(ext_rect.left),
            "top": int(ext_rect.top),
            "right": int(ext_rect.right),
            "bottom": int(ext_rect.bottom),
            "width": int(ext_rect.right - ext_rect.left),
            "height": int(ext_rect.bottom - ext_rect.top),
        },
        "clientRect": {
            "width": int(client_rect.right - client_rect.left),
            "height": int(client_rect.bottom - client_rect.top),
            "screenX": int(client_pt.x),
            "screenY": int(client_pt.y),
        },
        "dpi": dpi,
        "scaleFactor": scale_factor,
        "dpiScalePercent": dpi_percent,
    }


def capture_hwnd_png(hwnd: int, client_only: bool = True) -> Dict[str, Any]:
    _assert_win32()
    win_rect = wintypes.RECT()
    if not user32.GetWindowRect(hwnd, ctypes.byref(win_rect)):
        raise OSError("GetWindowRect failed")
    win_w = int(win_rect.right - win_rect.left)
    win_h = int(win_rect.bottom - win_rect.top)
    if win_w <= 0 or win_h <= 0:
        raise ValueError(f"Window has non-positive bounds: {win_w}x{win_h}")

    client_rect = wintypes.RECT()
    user32.GetClientRect(hwnd, ctypes.byref(client_rect))
    client_w = int(client_rect.right - client_rect.left)
    client_h = int(client_rect.bottom - client_rect.top)
    client_pt = wintypes.POINT(0, 0)
    user32.ClientToScreen(hwnd, ctypes.byref(client_pt))

    if client_only and client_w > 0 and client_h > 0:
        crop_x = max(0, int(client_pt.x - win_rect.left))
        crop_y = max(0, int(client_pt.y - win_rect.top))
        crop_w = min(client_w, max(1, win_w - crop_x))
        crop_h = min(client_h, max(1, win_h - crop_y))
    else:
        crop_x, crop_y, crop_w, crop_h = 0, 0, win_w, win_h

    screen_dc = user32.GetDC(0)
    if not screen_dc:
        raise OSError("GetDC(0) failed")
    mem_dc = gdi32.CreateCompatibleDC(screen_dc)
    if not mem_dc:
        user32.ReleaseDC(0, screen_dc)
        raise OSError("CreateCompatibleDC failed")

    bmi = BITMAPINFO()
    bmi.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
    bmi.bmiHeader.biWidth = win_w
    bmi.bmiHeader.biHeight = -win_h  # Top-down DIB
    bmi.bmiHeader.biPlanes = 1
    bmi.bmiHeader.biBitCount = 32
    bmi.bmiHeader.biCompression = BI_RGB
    bmi.bmiHeader.biSizeImage = win_w * win_h * 4

    bits_ptr = ctypes.c_void_p()
    hbmp = gdi32.CreateDIBSection(
        screen_dc,
        ctypes.byref(bmi),
        DIB_RGB_COLORS,
        ctypes.byref(bits_ptr),
        None,
        0,
    )
    if not hbmp or not bits_ptr.value:
        gdi32.DeleteDC(mem_dc)
        user32.ReleaseDC(0, screen_dc)
        raise OSError("CreateDIBSection failed")

    old_obj = gdi32.SelectObject(mem_dc, hbmp)
    try:
        ok = user32.PrintWindow(hwnd, mem_dc, PW_RENDERFULLCONTENT)
        if not ok:
            # Fallback to PrintWindow without PW_RENDERFULLCONTENT for legacy GDI windows
            ok = user32.PrintWindow(hwnd, mem_dc, 0)
        if not ok:
            raise OSError(f"PrintWindow failed for HWND {hwnd}")
        gdi32.GdiFlush()
        raw_bgra = ctypes.string_at(bits_ptr.value, win_w * win_h * 4)
    finally:
        gdi32.SelectObject(mem_dc, old_obj)
        gdi32.DeleteObject(hbmp)
        gdi32.DeleteDC(mem_dc)
        user32.ReleaseDC(0, screen_dc)

    rgba = bgra_dib_to_rgba_crop(raw_bgra, win_w, win_h, crop_x, crop_y, crop_w, crop_h)
    png_bytes = encode_rgba_to_png(rgba, crop_w, crop_h)
    dpi = _get_dpi_for_window(hwnd)
    scale_factor = round(dpi / 96.0, 4)

    return {
        "width": crop_w,
        "height": crop_h,
        "dpi": dpi,
        "scaleFactor": scale_factor,
        "dpiScalePercent": round((dpi / 96.0) * 100),
        "pngBase64": base64.b64encode(png_bytes).decode("ascii"),
    }


def cmd_capture_window(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)
    client_only = bool(params.get("clientOnly", True))
    return capture_hwnd_png(hwnd, client_only=client_only)


def _resolve_target_child(hwnd: int, x: int, y: int) -> Tuple[int, int, int]:
    pt = wintypes.POINT(int(x), int(y))
    child = user32.ChildWindowFromPointEx(
        hwnd, pt, CWP_SKIPINVISIBLE | CWP_SKIPDISABLED
    )
    if child and child != hwnd and user32.IsWindow(child):
        mapped = wintypes.POINT(int(x), int(y))
        user32.MapWindowPoints(hwnd, child, ctypes.byref(mapped), 1)
        return int(child), int(mapped.x), int(mapped.y)
    return hwnd, int(x), int(y)


def _button_messages(button: str) -> Tuple[int, int, int]:
    btn = button.lower()
    if btn == "right":
        return WM_RBUTTONDOWN, WM_RBUTTONUP, MK_RBUTTON
    if btn == "middle":
        return WM_MBUTTONDOWN, WM_MBUTTONUP, MK_MBUTTON
    return WM_LBUTTONDOWN, WM_LBUTTONUP, MK_LBUTTON


def cmd_post_click(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)
    x = int(round(float(params["x"])))
    y = int(round(float(params["y"])))
    button = str(params.get("button", "left"))
    click_count = max(1, int(params.get("clickCount", 1)))
    delay_ms = max(0, int(params.get("delayMs", 15)))

    target_hwnd, tx, ty = _resolve_target_child(hwnd, x, y)
    lparam = _makelparam(tx, ty)
    down_msg, up_msg, mk_flag = _button_messages(button)

    user32.PostMessageW(target_hwnd, WM_MOUSEMOVE, 0, lparam)
    for i in range(click_count):
        if i == 1 and button.lower() == "left":
            user32.PostMessageW(target_hwnd, WM_LBUTTONDBLCLK, mk_flag, lparam)
        else:
            user32.PostMessageW(target_hwnd, down_msg, mk_flag, lparam)
        if delay_ms > 0:
            time.sleep(delay_ms / 1000.0)
        user32.PostMessageW(target_hwnd, up_msg, 0, lparam)

    time.sleep(0.03)
    return {"ok": True, "targetHwnd": target_hwnd, "x": tx, "y": ty}


def _resolve_flick_delta(direction: str, distance_px: float) -> Tuple[float, float]:
    d = float(distance_px) if float(distance_px) > 0 else 24.0
    norm = direction.strip().lower()
    if norm == "up":
        return 0.0, -d
    if norm == "right":
        return d, 0.0
    if norm == "down":
        return 0.0, d
    if norm == "left":
        return -d, 0.0
    raise ValueError(f"Invalid flick direction: {direction!r}")


def cmd_post_right_click(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)
    x = int(round(float(params["x"])))
    y = int(round(float(params["y"])))
    delay_ms = max(0, int(params.get("delayMs", 15)))

    target_hwnd, tx, ty = _resolve_target_child(hwnd, x, y)
    lparam = _makelparam(tx, ty)

    user32.PostMessageW(target_hwnd, WM_MOUSEMOVE, 0, lparam)
    user32.PostMessageW(target_hwnd, WM_RBUTTONDOWN, MK_RBUTTON, lparam)
    if delay_ms > 0:
        time.sleep(min(0.05, delay_ms / 1000.0))
    user32.PostMessageW(target_hwnd, WM_RBUTTONUP, 0, lparam)

    screen_pt = wintypes.POINT(tx, ty)
    user32.ClientToScreen(target_hwnd, ctypes.byref(screen_pt))
    user32.PostMessageW(
        target_hwnd,
        WM_CONTEXTMENU,
        target_hwnd,
        _makelparam(screen_pt.x, screen_pt.y),
    )
    time.sleep(0.03)
    return {"ok": True, "targetHwnd": target_hwnd, "x": tx, "y": ty}


def cmd_post_flick_right(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)
    x = int(round(float(params["x"])))
    y = int(round(float(params["y"])))
    direction = str(params["direction"])
    distance_px = float(params.get("distancePx", 24))
    duration_ms = min(180, max(20, int(params.get("durationMs", 120))))
    dx, dy = _resolve_flick_delta(direction, distance_px)
    steps = 4
    step_sleep = min(0.035, (duration_ms / float(steps)) / 1000.0)

    target_hwnd, sx, sy = _resolve_target_child(hwnd, x, y)
    ex = int(round(sx + dx))
    ey = int(round(sy + dy))

    user32.PostMessageW(target_hwnd, WM_MOUSEMOVE, 0, _makelparam(sx, sy))
    user32.PostMessageW(target_hwnd, WM_RBUTTONDOWN, MK_RBUTTON, _makelparam(sx, sy))
    try:
        for step in range(1, steps + 1):
            t = step / float(steps)
            cx = int(round(sx + dx * t))
            cy = int(round(sy + dy * t))
            user32.PostMessageW(target_hwnd, WM_MOUSEMOVE, MK_RBUTTON, _makelparam(cx, cy))
            if step < steps:
                time.sleep(step_sleep)
    finally:
        user32.PostMessageW(target_hwnd, WM_RBUTTONUP, 0, _makelparam(ex, ey))
    time.sleep(0.02)
    return {"ok": True, "targetHwnd": target_hwnd, "x": ex, "y": ey}


def cmd_post_hold_ab(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)
    x = int(round(float(params["x"])))
    y = int(round(float(params["y"])))
    duration_ms = max(10, int(params.get("durationMs", 250)))

    target_hwnd, tx, ty = _resolve_target_child(hwnd, x, y)
    lparam = _makelparam(tx, ty)

    user32.PostMessageW(target_hwnd, WM_MOUSEMOVE, 0, lparam)
    user32.PostMessageW(target_hwnd, WM_LBUTTONDOWN, MK_LBUTTON, lparam)
    try:
        time.sleep(duration_ms / 1000.0)
        capture = capture_hwnd_png(hwnd, client_only=True)
    finally:
        user32.PostMessageW(target_hwnd, WM_LBUTTONUP, 0, lparam)
    time.sleep(0.02)
    return {"ok": True, "targetHwnd": target_hwnd, "capture": capture}


def cmd_post_double_click(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)
    x = int(round(float(params["x"])))
    y = int(round(float(params["y"])))

    target_hwnd, tx, ty = _resolve_target_child(hwnd, x, y)
    lparam = _makelparam(tx, ty)

    user32.PostMessageW(target_hwnd, WM_MOUSEMOVE, 0, lparam)
    user32.PostMessageW(target_hwnd, WM_LBUTTONDOWN, MK_LBUTTON, lparam)
    user32.PostMessageW(target_hwnd, WM_LBUTTONUP, 0, lparam)
    time.sleep(0.015)
    user32.PostMessageW(target_hwnd, WM_LBUTTONDBLCLK, MK_LBUTTON, lparam)
    user32.PostMessageW(target_hwnd, WM_LBUTTONUP, 0, lparam)
    time.sleep(0.03)
    return {"ok": True, "targetHwnd": target_hwnd, "x": tx, "y": ty}


def cmd_post_drag(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)
    from_x = int(round(float(params["fromX"])))
    from_y = int(round(float(params["fromY"])))
    to_x = int(round(float(params["toX"])))
    to_y = int(round(float(params["toY"])))
    steps = max(2, int(params.get("steps", 10)))

    target_hwnd, sx, sy = _resolve_target_child(hwnd, from_x, from_y)
    pt_end = wintypes.POINT(to_x, to_y)
    if target_hwnd != hwnd:
        user32.MapWindowPoints(hwnd, target_hwnd, ctypes.byref(pt_end), 1)
    ex, ey = int(pt_end.x), int(pt_end.y)

    user32.PostMessageW(target_hwnd, WM_MOUSEMOVE, 0, _makelparam(sx, sy))
    user32.PostMessageW(target_hwnd, WM_LBUTTONDOWN, MK_LBUTTON, _makelparam(sx, sy))
    for step in range(1, steps + 1):
        t = step / float(steps)
        cx = int(round(sx + (ex - sx) * t))
        cy = int(round(sy + (ey - sy) * t))
        user32.PostMessageW(target_hwnd, WM_MOUSEMOVE, MK_LBUTTON, _makelparam(cx, cy))
        time.sleep(0.008)
    user32.PostMessageW(target_hwnd, WM_LBUTTONUP, 0, _makelparam(ex, ey))
    time.sleep(0.03)
    return {"ok": True, "targetHwnd": target_hwnd}


def _resolve_vk(key: str) -> Tuple[int, Optional[str]]:
    norm = key.strip()
    lower = norm.lower()
    if lower in VK_MAP:
        vk = VK_MAP[lower]
        ch = "\r" if vk == 0x0D else ("\t" if vk == 0x09 else (" " if vk == 0x20 else None))
        return vk, ch
    if len(norm) == 1:
        code = ord(norm)
        if "a" <= lower <= "z":
            return ord(lower.upper()), norm
        if "0" <= norm <= "9":
            return code, norm
        # Use VkKeyScanW for punctuation
        user32.VkKeyScanW.argtypes = [wintypes.WCHAR]
        user32.VkKeyScanW.restype = ctypes.c_short
        scanned = int(user32.VkKeyScanW(norm))
        vk = scanned & 0xFF if scanned != -1 else code
        return vk, norm
    raise ValueError(f"Unsupported key name for Win32 PostMessageW: {key!r}")


def cmd_post_key(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)
    key = str(params["key"])
    modifiers = [str(m) for m in params.get("modifiers", [])]

    target_hwnd = int(params.get("targetHwnd") or hwnd)
    if not user32.IsWindow(target_hwnd):
        target_hwnd = hwnd

    mod_vks: List[int] = []
    for mod in modifiers:
        vk_mod, _ = _resolve_vk(mod)
        mod_vks.append(vk_mod)
        user32.PostMessageW(target_hwnd, WM_KEYDOWN, vk_mod, 0)

    vk, ch = _resolve_vk(key)
    user32.PostMessageW(target_hwnd, WM_KEYDOWN, vk, 0)
    if ch is not None and not modifiers:
        user32.PostMessageW(target_hwnd, WM_CHAR, ord(ch), 0)
    user32.PostMessageW(target_hwnd, WM_KEYUP, vk, 0)

    for vk_mod in reversed(mod_vks):
        user32.PostMessageW(target_hwnd, WM_KEYUP, vk_mod, 0)

    time.sleep(0.025)
    return {"ok": True, "targetHwnd": target_hwnd, "vk": vk}


def cmd_post_type(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)
    text = str(params["text"])
    target_hwnd = int(params.get("targetHwnd") or hwnd)
    if not user32.IsWindow(target_hwnd):
        target_hwnd = hwnd

    for ch in text:
        code = 0x0D if ch == "\n" else ord(ch)
        user32.PostMessageW(target_hwnd, WM_CHAR, code, 0)
    time.sleep(0.025)
    return {"ok": True, "targetHwnd": target_hwnd, "length": len(text)}


def cmd_post_scroll(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)
    x = int(round(float(params["x"])))
    y = int(round(float(params["y"])))
    delta_x = float(params.get("deltaX", 0))
    delta_y = float(params.get("deltaY", 0))

    target_hwnd, tx, ty = _resolve_target_child(hwnd, x, y)
    pt = wintypes.POINT(tx, ty)
    user32.ClientToScreen(target_hwnd, ctypes.byref(pt))
    screen_lparam = _makelparam(pt.x, pt.y)

    if delta_y != 0:
        # Web deltaY > 0 scrolls down; Win32 WM_MOUSEWHEEL delta < 0 scrolls down
        wheel_notches = -delta_y / 100.0 if abs(delta_y) >= 1 else (-1.0 if delta_y > 0 else 1.0)
        win32_delta = int(round(wheel_notches * WHEEL_DELTA))
        if win32_delta == 0:
            win32_delta = -WHEEL_DELTA if delta_y > 0 else WHEEL_DELTA
        user32.PostMessageW(
            target_hwnd,
            WM_MOUSEWHEEL,
            _makewparam_high_low(0, win32_delta),
            screen_lparam,
        )

    if delta_x != 0:
        h_notches = delta_x / 100.0 if abs(delta_x) >= 1 else (1.0 if delta_x > 0 else -1.0)
        win32_hdelta = int(round(h_notches * WHEEL_DELTA))
        if win32_hdelta == 0:
            win32_hdelta = WHEEL_DELTA if delta_x > 0 else -WHEEL_DELTA
        user32.PostMessageW(
            target_hwnd,
            WM_MOUSEHWHEEL,
            _makewparam_high_low(0, win32_hdelta),
            screen_lparam,
        )

    time.sleep(0.03)
    return {"ok": True, "targetHwnd": target_hwnd}


def cmd_resize_window(params: Dict[str, Any]) -> Dict[str, Any]:
    _assert_win32()
    hwnd = _require_hwnd(params)
    width = max(1, int(round(float(params["width"]))))
    height = max(1, int(round(float(params["height"]))))

    style = user32.GetWindowLongW(hwnd, GWL_STYLE)
    ex_style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
    has_menu = bool(user32.GetMenu(hwnd))
    dpi = _get_dpi_for_window(hwnd)

    rect = wintypes.RECT(0, 0, width, height)
    adjusted = False
    try:
        user32.AdjustWindowRectExForDpi.argtypes = [
            ctypes.POINTER(wintypes.RECT),
            wintypes.DWORD,
            wintypes.BOOL,
            wintypes.DWORD,
            wintypes.UINT,
        ]
        user32.AdjustWindowRectExForDpi.restype = wintypes.BOOL
        adjusted = bool(
            user32.AdjustWindowRectExForDpi(
                ctypes.byref(rect), style, has_menu, ex_style, dpi
            )
        )
    except Exception:
        adjusted = False

    if not adjusted:
        user32.AdjustWindowRectEx.argtypes = [
            ctypes.POINTER(wintypes.RECT),
            wintypes.DWORD,
            wintypes.BOOL,
            wintypes.DWORD,
        ]
        user32.AdjustWindowRectEx.restype = wintypes.BOOL
        user32.AdjustWindowRectEx(ctypes.byref(rect), style, has_menu, ex_style)

    outer_w = int(rect.right - rect.left)
    outer_h = int(rect.bottom - rect.top)
    flags = SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOMOVE | SWP_NOOWNERZORDER
    if not user32.SetWindowPos(hwnd, 0, 0, 0, outer_w, outer_h, flags):
        raise OSError(f"SetWindowPos failed for HWND {hwnd}")

    time.sleep(0.03)
    return cmd_get_window_info({"hwnd": hwnd})


COMMANDS = {
    "get_cursor_pos": cmd_get_cursor_pos,
    "find_window": cmd_find_window,
    "get_window_info": cmd_get_window_info,
    "capture_window": cmd_capture_window,
    "post_click": cmd_post_click,
    "post_double_click": cmd_post_double_click,
    "post_right_click": cmd_post_right_click,
    "post_flick_right": cmd_post_flick_right,
    "post_hold_ab": cmd_post_hold_ab,
    "post_drag": cmd_post_drag,
    "post_key": cmd_post_key,
    "post_type": cmd_post_type,
    "post_scroll": cmd_post_scroll,
    "resize_window": cmd_resize_window,
}


def dispatch_request(req: Dict[str, Any]) -> Dict[str, Any]:
    req_id = req.get("id")
    cmd = req.get("cmd")
    params = req.get("params") or {}
    if cmd == "ping":
        return {"id": req_id, "ok": True, "result": {"pong": True, "dpiMode": DPI_MODE}}
    if cmd not in COMMANDS:
        return {"id": req_id, "ok": False, "error": f"Unknown command: {cmd!r}"}
    try:
        result = COMMANDS[cmd](params)
        return {"id": req_id, "ok": True, "result": result}
    except Exception as exc:
        return {"id": req_id, "ok": False, "error": f"{type(exc).__name__}: {exc}"}


DPI_MODE = init_dpi_awareness()


def main() -> int:
    parser = argparse.ArgumentParser(description="Win32 Blindfolded UI-UX bridge")
    parser.add_argument("--server", action="store_true", help="Run JSON-lines server on stdin/stdout")
    parser.add_argument("--cmd", type=str, help="Single-shot command name")
    parser.add_argument("--params", type=str, default="{}", help="Single-shot JSON params")
    args = parser.parse_args()

    if args.server:
        for line in sys.stdin:
            raw = line.strip()
            if not raw:
                continue
            try:
                req = json.loads(raw)
            except json.JSONDecodeError as exc:
                resp = {"id": None, "ok": False, "error": f"Invalid JSON: {exc}"}
            else:
                if req.get("cmd") == "shutdown":
                    sys.stdout.write(json.dumps({"id": req.get("id"), "ok": True, "result": {"shutdown": True}}) + "\n")
                    sys.stdout.flush()
                    break
                resp = dispatch_request(req)
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()
        return 0

    if not args.cmd:
        parser.error("Either --server or --cmd is required")

    params = json.loads(args.params)
    resp = dispatch_request({"id": 1, "cmd": args.cmd, "params": params})
    sys.stdout.write(json.dumps(resp) + "\n")
    sys.stdout.flush()
    return 0 if resp.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
