#!/usr/bin/env python3
"""
Persistent JSON-lines offscreen/blind GUI harness for PySide6, PyQt6, and Tkinter.

Supports:
  - pyside6 / pyqt6: enforces QT_QPA_PLATFORM=offscreen, captures via QWidget.grab(),
    dispatches QMouseEvent / QKeyEvent / QWheelEvent via QApplication.sendEvent.
  - tkinter: Per-Monitor V2 DPI awareness on Windows, places root window unobtrusively
    offscreen without stealing focus, captures real pixels via Win32 PrintWindow,
    dispatches widget-targeted Tkinter events without moving the Windows cursor.

Shares pure-stdlib PNG encoding and Win32 helpers from win32_bridge.py.
"""

from __future__ import annotations

import argparse
import base64
import ctypes
import importlib
import importlib.util
import json
import os
import queue
import sys
import threading
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)

import win32_bridge as wb  # noqa: E402


TK_KEYSYM_MAP: Dict[str, str] = {
    " ": "space",
    "space": "space",
    "enter": "Return",
    "return": "Return",
    "tab": "Tab",
    "backspace": "BackSpace",
    "delete": "Delete",
    "escape": "Escape",
    "esc": "Escape",
    "arrowleft": "Left",
    "left": "Left",
    "arrowright": "Right",
    "right": "Right",
    "arrowup": "Up",
    "up": "Up",
    "arrowdown": "Down",
    "down": "Down",
    "home": "Home",
    "end": "End",
    "pageup": "Prior",
    "pagedown": "Next",
    "-": "minus",
    "_": "underscore",
    ".": "period",
    ",": "comma",
    ":": "colon",
    ";": "semicolon",
    "/": "slash",
    "\\": "backslash",
    "@": "at",
    "!": "exclam",
    "?": "question",
    "+": "plus",
    "=": "equal",
    "(": "parenleft",
    ")": "parenright",
    "[": "bracketleft",
    "]": "bracketright",
    "{": "braceleft",
    "}": "braceright",
    "'": "apostrophe",
    '"': "quotedbl",
    "#": "numbersign",
    "$": "dollar",
    "%": "percent",
    "&": "ampersand",
    "*": "asterisk",
}


def _load_target_module(script_path: str) -> Any:
    resolved = os.path.abspath(script_path)
    if not os.path.exists(resolved):
        raise FileNotFoundError(f"Target script not found: {resolved}")
    script_dir = os.path.dirname(resolved)
    if script_dir not in sys.path:
        sys.path.insert(0, script_dir)
    spec = importlib.util.spec_from_file_location("blindfold_target_app", resolved)
    if spec is None or spec.loader is None:
        raise ImportError(f"Unable to load Python module spec from: {resolved}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _resolve_factory(module: Any, factory_name: Optional[str]) -> Optional[Callable[..., Any]]:
    if factory_name:
        fn = getattr(module, factory_name, None)
        if fn is None or not callable(fn):
            raise AttributeError(f"Factory {factory_name!r} not found or not callable")
        return fn
    for candidate in ("create_app", "build_app", "create_widget", "create_window", "main"):
        fn = getattr(module, candidate, None)
        if callable(fn):
            return fn
    return None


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


# ---------------------------------------------------------------------------
# Qt Backend (PySide6 / PyQt6)
# ---------------------------------------------------------------------------

class QtBackend:
    def __init__(self, toolkit: str) -> None:
        os.environ["QT_QPA_PLATFORM"] = "offscreen"
        if toolkit == "pyside6":
            pkg = "PySide6"
        elif toolkit == "pyqt6":
            pkg = "PyQt6"
        else:
            raise ValueError(f"Unsupported Qt toolkit: {toolkit}")

        QtCore = importlib.import_module(f"{pkg}.QtCore")
        QtGui = importlib.import_module(f"{pkg}.QtGui")
        QtWidgets = importlib.import_module(f"{pkg}.QtWidgets")

        self.toolkit = toolkit
        self.QtCore = QtCore
        self.QtGui = QtGui
        self.QtWidgets = QtWidgets
        self.app = QtWidgets.QApplication.instance() or QtWidgets.QApplication(["blindfold-qt"])
        self.root_widget: Any = None
        self.focus_widget: Any = None
        self.width = 1280
        self.height = 720
        self.scale_factor = 1.0

    def launch(self, params: Dict[str, Any]) -> Dict[str, Any]:
        script_path = params["scriptPath"]
        factory_name = params.get("appFactory")
        self.width = max(1, int(params.get("width", 1280)))
        self.height = max(1, int(params.get("height", 720)))
        self.scale_factor = float(params.get("scaleFactor", 1.0))

        module = _load_target_module(script_path)
        factory = _resolve_factory(module, factory_name)

        created = factory() if factory is not None else None
        if isinstance(created, self.QtWidgets.QWidget):
            self.root_widget = created
        elif isinstance(created, tuple) and created and isinstance(created[0], self.QtWidgets.QWidget):
            self.root_widget = created[0]
        else:
            # Inspect module attributes for a QWidget instance
            for attr_name in ("window", "widget", "root", "main_window", "app_widget"):
                candidate = getattr(module, attr_name, None)
                if isinstance(candidate, self.QtWidgets.QWidget):
                    self.root_widget = candidate
                    break

        if self.root_widget is None:
            raise RuntimeError("Qt script did not return or expose a QWidget instance")

        self.root_widget.resize(self.width, self.height)
        self.root_widget.show()
        self.app.processEvents()
        return self.get_viewport()

    def get_viewport(self) -> Dict[str, Any]:
        w = int(self.root_widget.width()) if self.root_widget is not None else self.width
        h = int(self.root_widget.height()) if self.root_widget is not None else self.height
        return {
            "width": w,
            "height": h,
            "scaleFactor": self.scale_factor,
            "dpiScalePercent": round(self.scale_factor * 100),
        }

    def resize(self, params: Dict[str, Any]) -> Dict[str, Any]:
        self.width = max(1, int(params["width"]))
        self.height = max(1, int(params["height"]))
        if "scaleFactor" in params:
            self.scale_factor = float(params["scaleFactor"])
        self.root_widget.resize(self.width, self.height)
        self.app.processEvents()
        return self.get_viewport()

    def capture(self) -> Dict[str, Any]:
        self.app.processEvents()
        pixmap = self.root_widget.grab()
        qimg = pixmap.toImage().convertToFormat(self.QtGui.QImage.Format.Format_RGBA8888)
        w = int(qimg.width())
        h = int(qimg.height())
        byte_count = w * h * 4
        if self.toolkit == "pyside6":
            rgba = bytes(qimg.constBits())[:byte_count]
        else:
            ptr = qimg.bits()
            ptr.setsize(byte_count)
            rgba = bytes(ptr)
        png_bytes = wb.encode_rgba_to_png(rgba, w, h)
        return {
            "width": w,
            "height": h,
            "scaleFactor": self.scale_factor,
            "dpiScalePercent": round(self.scale_factor * 100),
            "pngBase64": base64.b64encode(png_bytes).decode("ascii"),
        }

    def _qt_button(self, name: str) -> Any:
        mb = self.QtCore.Qt.MouseButton
        low = name.lower()
        if low == "right":
            return mb.RightButton
        if low == "middle":
            return mb.MiddleButton
        return mb.LeftButton

    def _resolve_child(self, x: float, y: float) -> Tuple[Any, Any]:
        pt = self.QtCore.QPoint(int(round(x)), int(round(y)))
        child = self.root_widget.childAt(pt)
        target = child if child is not None else self.root_widget
        local_pt = target.mapFrom(self.root_widget, pt)
        return target, self.QtCore.QPointF(float(local_pt.x()), float(local_pt.y()))

    def _send_mouse(self, event_type: Any, target: Any, local_pt: Any, global_pt: Any, button: Any, buttons: Any) -> None:
        ev = self.QtGui.QMouseEvent(
            event_type,
            local_pt,
            global_pt,
            button,
            buttons,
            self.QtCore.Qt.KeyboardModifier.NoModifier,
        )
        self.app.sendEvent(target, ev)

    def click(self, params: Dict[str, Any]) -> Dict[str, Any]:
        x = float(params["x"])
        y = float(params["y"])
        button = self._qt_button(str(params.get("button", "left")))
        count = max(1, int(params.get("clickCount", 1)))
        target, local_pt = self._resolve_child(x, y)
        global_pt = self.QtCore.QPointF(x, y)
        et = self.QtCore.QEvent.Type
        no_btn = self.QtCore.Qt.MouseButton.NoButton

        self._send_mouse(et.MouseMove, target, local_pt, global_pt, no_btn, no_btn)
        for idx in range(count):
            press_type = et.MouseButtonDblClick if idx == 1 else et.MouseButtonPress
            self._send_mouse(press_type, target, local_pt, global_pt, button, button)
            self._send_mouse(et.MouseButtonRelease, target, local_pt, global_pt, button, no_btn)
        target.setFocus()
        self.focus_widget = target
        self.app.processEvents()
        return {"ok": True}

    def double_click(self, params: Dict[str, Any]) -> Dict[str, Any]:
        return self.click({**params, "clickCount": 2})

    def right_click(self, params: Dict[str, Any]) -> Dict[str, Any]:
        x = float(params["x"])
        y = float(params["y"])
        delay_ms = max(0, int(params.get("delayMs", 12)))
        target, local_pt = self._resolve_child(x, y)
        global_pt = self.QtCore.QPointF(x, y)
        et = self.QtCore.QEvent.Type
        rb = self.QtCore.Qt.MouseButton.RightButton
        nb = self.QtCore.Qt.MouseButton.NoButton

        self._send_mouse(et.MouseMove, target, local_pt, global_pt, nb, nb)
        self._send_mouse(et.MouseButtonPress, target, local_pt, global_pt, rb, rb)
        if delay_ms > 0:
            time.sleep(min(0.05, delay_ms / 1000.0))
        ctx_ev = self.QtGui.QContextMenuEvent(
            self.QtGui.QContextMenuEvent.Reason.Mouse,
            local_pt.toPoint(),
            global_pt.toPoint(),
        )
        self.app.sendEvent(target, ctx_ev)
        self._send_mouse(et.MouseButtonRelease, target, local_pt, global_pt, rb, nb)
        target.setFocus()
        self.focus_widget = target
        self.app.processEvents()
        return {"ok": True}

    def flick_right(self, params: Dict[str, Any]) -> Dict[str, Any]:
        fx, fy = float(params["x"]), float(params["y"])
        direction = str(params["direction"])
        distance_px = float(params.get("distancePx", 24))
        duration_ms = min(180, max(20, int(params.get("durationMs", 120))))
        dx, dy = _resolve_flick_delta(direction, distance_px)
        tx, ty = fx + dx, fy + dy
        steps = 4
        step_sleep = min(0.04, (duration_ms / float(steps)) / 1000.0)
        target, local_start = self._resolve_child(fx, fy)
        et = self.QtCore.QEvent.Type
        rb = self.QtCore.Qt.MouseButton.RightButton
        nb = self.QtCore.Qt.MouseButton.NoButton

        self._send_mouse(et.MouseMove, target, local_start, self.QtCore.QPointF(fx, fy), nb, nb)
        self._send_mouse(et.MouseButtonPress, target, local_start, self.QtCore.QPointF(fx, fy), rb, rb)
        try:
            for i in range(1, steps + 1):
                t = i / float(steps)
                cx = fx + dx * t
                cy = fy + dy * t
                mapped = target.mapFrom(self.root_widget, self.QtCore.QPoint(int(round(cx)), int(round(cy))))
                self._send_mouse(
                    et.MouseMove,
                    target,
                    self.QtCore.QPointF(float(mapped.x()), float(mapped.y())),
                    self.QtCore.QPointF(cx, cy),
                    nb,
                    rb,
                )
                if i < steps:
                    time.sleep(step_sleep)
        finally:
            mapped_end = target.mapFrom(self.root_widget, self.QtCore.QPoint(int(round(tx)), int(round(ty))))
            self._send_mouse(
                et.MouseButtonRelease,
                target,
                self.QtCore.QPointF(float(mapped_end.x()), float(mapped_end.y())),
                self.QtCore.QPointF(tx, ty),
                rb,
                nb,
            )
            self.app.processEvents()
        return {"ok": True}

    def hold_ab(self, params: Dict[str, Any]) -> Dict[str, Any]:
        x, y = float(params["x"]), float(params["y"])
        duration_ms = max(10, int(params.get("durationMs", 250)))
        target, local_pt = self._resolve_child(x, y)
        global_pt = self.QtCore.QPointF(x, y)
        et = self.QtCore.QEvent.Type
        lb = self.QtCore.Qt.MouseButton.LeftButton
        nb = self.QtCore.Qt.MouseButton.NoButton

        self._send_mouse(et.MouseMove, target, local_pt, global_pt, nb, nb)
        self._send_mouse(et.MouseButtonPress, target, local_pt, global_pt, lb, lb)
        try:
            self.app.processEvents()
            time.sleep(duration_ms / 1000.0)
            self.app.processEvents()
            return self.capture()
        finally:
            self._send_mouse(et.MouseButtonRelease, target, local_pt, global_pt, lb, nb)
            self.app.processEvents()

    def drag(self, params: Dict[str, Any]) -> Dict[str, Any]:
        fx, fy = float(params["fromX"]), float(params["fromY"])
        tx, ty = float(params["toX"]), float(params["toY"])
        steps = max(2, int(params.get("steps", 10)))
        target, local_start = self._resolve_child(fx, fy)
        et = self.QtCore.QEvent.Type
        lb = self.QtCore.Qt.MouseButton.LeftButton
        nb = self.QtCore.Qt.MouseButton.NoButton

        self._send_mouse(et.MouseButtonPress, target, local_start, self.QtCore.QPointF(fx, fy), lb, lb)
        for i in range(1, steps + 1):
            t = i / float(steps)
            cx = fx + (tx - fx) * t
            cy = fy + (ty - fy) * t
            mapped = target.mapFrom(self.root_widget, self.QtCore.QPoint(int(round(cx)), int(round(cy))))
            self._send_mouse(
                et.MouseMove,
                target,
                self.QtCore.QPointF(float(mapped.x()), float(mapped.y())),
                self.QtCore.QPointF(cx, cy),
                nb,
                lb,
            )
        mapped_end = target.mapFrom(self.root_widget, self.QtCore.QPoint(int(round(tx)), int(round(ty))))
        self._send_mouse(
            et.MouseButtonRelease,
            target,
            self.QtCore.QPointF(float(mapped_end.x()), float(mapped_end.y())),
            self.QtCore.QPointF(tx, ty),
            lb,
            nb,
        )
        self.app.processEvents()
        return {"ok": True}

    def type_text(self, params: Dict[str, Any]) -> Dict[str, Any]:
        text = str(params["text"])
        target = self.app.focusWidget() or self.focus_widget or self.root_widget
        et = self.QtCore.QEvent.Type
        nm = self.QtCore.Qt.KeyboardModifier.NoModifier
        for ch in text:
            qt_key = self.QtCore.Qt.Key.Key_Return if ch == "\n" else ord(ch.upper())
            press = self.QtGui.QKeyEvent(et.KeyPress, qt_key, nm, ch)
            release = self.QtGui.QKeyEvent(et.KeyRelease, qt_key, nm, ch)
            self.app.sendEvent(target, press)
            self.app.sendEvent(target, release)
        self.app.processEvents()
        return {"ok": True}

    def _qt_modifiers(self, modifiers: List[str]) -> Any:
        mod_enum = self.QtCore.Qt.KeyboardModifier
        combined = mod_enum.NoModifier
        for mod in modifiers:
            m = str(mod).strip().lower()
            if m in ("control", "ctrl"):
                combined = combined | mod_enum.ControlModifier
            elif m == "shift":
                combined = combined | mod_enum.ShiftModifier
            elif m == "alt":
                combined = combined | mod_enum.AltModifier
            elif m == "meta":
                combined = combined | mod_enum.MetaModifier
        return combined

    def key(self, params: Dict[str, Any]) -> Dict[str, Any]:
        raw_key = str(params["key"])
        modifiers = [str(m) for m in params.get("modifiers", [])]
        target = self.app.focusWidget() or self.focus_widget or self.root_widget
        et = self.QtCore.QEvent.Type
        qt_mods = self._qt_modifiers(modifiers)
        kmap = {
            "enter": self.QtCore.Qt.Key.Key_Return,
            "return": self.QtCore.Qt.Key.Key_Return,
            "tab": self.QtCore.Qt.Key.Key_Tab,
            "escape": self.QtCore.Qt.Key.Key_Escape,
            "esc": self.QtCore.Qt.Key.Key_Escape,
            "backspace": self.QtCore.Qt.Key.Key_Backspace,
            "delete": self.QtCore.Qt.Key.Key_Delete,
            "space": self.QtCore.Qt.Key.Key_Space,
            "left": self.QtCore.Qt.Key.Key_Left,
            "arrowleft": self.QtCore.Qt.Key.Key_Left,
            "right": self.QtCore.Qt.Key.Key_Right,
            "arrowright": self.QtCore.Qt.Key.Key_Right,
            "up": self.QtCore.Qt.Key.Key_Up,
            "arrowup": self.QtCore.Qt.Key.Key_Up,
            "down": self.QtCore.Qt.Key.Key_Down,
            "arrowdown": self.QtCore.Qt.Key.Key_Down,
        }
        qt_key = kmap.get(raw_key.lower(), ord(raw_key.upper()) if len(raw_key) == 1 else 0)
        text = raw_key if len(raw_key) == 1 and not modifiers else ""
        self.app.sendEvent(target, self.QtGui.QKeyEvent(et.KeyPress, qt_key, qt_mods, text))
        self.app.sendEvent(target, self.QtGui.QKeyEvent(et.KeyRelease, qt_key, qt_mods, text))
        self.app.processEvents()
        return {"ok": True}

    def scroll(self, params: Dict[str, Any]) -> Dict[str, Any]:
        x = float(params["x"])
        y = float(params["y"])
        dx = float(params.get("deltaX", 0))
        dy = float(params.get("deltaY", 0))
        target, local_pt = self._resolve_child(x, y)
        ev = self.QtGui.QWheelEvent(
            local_pt,
            self.QtCore.QPointF(x, y),
            self.QtCore.QPoint(0, 0),
            self.QtCore.QPoint(int(round(-dx)), int(round(-dy))),
            self.QtCore.Qt.MouseButton.NoButton,
            self.QtCore.Qt.KeyboardModifier.NoModifier,
            self.QtCore.Qt.ScrollPhase.NoScrollPhase,
            False,
        )
        self.app.sendEvent(target, ev)
        self.app.processEvents()
        return {"ok": True}

    def close(self) -> None:
        if self.root_widget is not None:
            self.root_widget.close()
            self.app.processEvents()
            self.root_widget = None


# ---------------------------------------------------------------------------
# Tkinter Backend (Windows PrintWindow + Widget Event Dispatch)
# ---------------------------------------------------------------------------

class TkinterBackend:
    def __init__(self) -> None:
        import tkinter as tk  # noqa: PLC0415

        self.tk = tk
        self.root: Optional[tk.Tk] = None
        self.hwnd: int = 0
        self.width: int = 1280
        self.height: int = 720
        self.scale_factor: float = 1.0
        self.last_focused_widget: Any = None
        self._dragging_widget: Any = None
        self._event_time_ms: int = 1000

    def _apply_unobtrusive_window_flags(self, hwnd: int) -> None:
        if sys.platform != "win32" or hwnd <= 0:
            return
        user32 = ctypes.windll.user32
        ex_style = user32.GetWindowLongW(hwnd, wb.GWL_EXSTYLE)
        user32.SetWindowLongW(hwnd, wb.GWL_EXSTYLE, ex_style | 0x08000000)  # WS_EX_NOACTIVATE
        user32.SetWindowPos(
            hwnd,
            1,  # HWND_BOTTOM
            0,
            0,
            0,
            0,
            wb.SWP_NOACTIVATE | wb.SWP_NOMOVE | wb.SWP_NOSIZE,
        )

    def _refresh_hwnd(self) -> int:
        assert self.root is not None
        self.root.update_idletasks()
        self.root.update()
        wid = int(self.root.winfo_id())
        if sys.platform == "win32":
            parent = int(ctypes.windll.user32.GetParent(wid))
            self.hwnd = parent if parent else wid
            self._apply_unobtrusive_window_flags(self.hwnd)
        else:
            self.hwnd = wid
        return self.hwnd

    def launch(self, params: Dict[str, Any]) -> Dict[str, Any]:
        script_path = params["scriptPath"]
        factory_name = params.get("appFactory")
        self.width = max(1, int(params.get("width", 1280)))
        self.height = max(1, int(params.get("height", 720)))
        self.scale_factor = float(params.get("scaleFactor", 1.0))

        module = _load_target_module(script_path)
        factory = _resolve_factory(module, factory_name)

        # Prevent target scripts from blocking forever inside root.mainloop()
        orig_mainloop = self.tk.Misc.mainloop
        setattr(self.tk.Misc, "mainloop", lambda _self, n=0: None)
        try:
            created = factory() if factory is not None else None
        finally:
            setattr(self.tk.Misc, "mainloop", orig_mainloop)

        if isinstance(created, self.tk.Tk):
            self.root = created
        elif isinstance(created, tuple) and created and isinstance(created[0], self.tk.Tk):
            self.root = created[0]
        else:
            for attr_name in ("root", "window", "app", "tk_root"):
                candidate = getattr(module, attr_name, None)
                if isinstance(candidate, self.tk.Tk):
                    self.root = candidate
                    break

        if self.root is None:
            raise RuntimeError("Tkinter script did not return or expose a tk.Tk root instance")

        # Keep unobtrusive behind other windows without stealing desktop focus
        # while staying within display bounds so DWM renders Frame/Canvas surfaces
        self.root.geometry(f"{self.width}x{self.height}+40+40")
        self._refresh_hwnd()
        return self.get_viewport()

    def get_viewport(self) -> Dict[str, Any]:
        assert self.root is not None
        self.root.update_idletasks()
        w = int(self.root.winfo_width()) or self.width
        h = int(self.root.winfo_height()) or self.height
        return {
            "width": w,
            "height": h,
            "scaleFactor": self.scale_factor,
            "dpiScalePercent": round(self.scale_factor * 100),
        }

    def resize(self, params: Dict[str, Any]) -> Dict[str, Any]:
        assert self.root is not None
        self.width = max(1, int(params["width"]))
        self.height = max(1, int(params["height"]))
        if "scaleFactor" in params:
            self.scale_factor = float(params["scaleFactor"])
        self.root.geometry(f"{self.width}x{self.height}+40+40")
        self._refresh_hwnd()
        return self.get_viewport()

    def capture(self) -> Dict[str, Any]:
        assert self.root is not None
        self.root.update_idletasks()
        self.root.update()
        hwnd = self._refresh_hwnd()
        return wb.capture_hwnd_png(hwnd, client_only=True)

    def _find_child_at(self, widget: Any, screen_x: int, screen_y: int) -> Any:
        for child in reversed(widget.winfo_children()):
            try:
                if not child.winfo_ismapped():
                    continue
                cx = int(child.winfo_rootx())
                cy = int(child.winfo_rooty())
                cw = int(child.winfo_width())
                ch = int(child.winfo_height())
                if cx <= screen_x < cx + cw and cy <= screen_y < cy + ch:
                    return self._find_child_at(child, screen_x, screen_y)
            except Exception:
                continue
        return widget

    def _resolve_widget_at(self, x: float, y: float) -> Tuple[Any, int, int]:
        assert self.root is not None
        self.root.update_idletasks()
        screen_x = int(self.root.winfo_rootx() + round(x))
        screen_y = int(self.root.winfo_rooty() + round(y))
        # Walk Tkinter's own widget hierarchy instead of winfo_containing so
        # hit-testing works even when the HWND is occluded at HWND_BOTTOM.
        widget = self._find_child_at(self.root, screen_x, screen_y)
        lx = int(screen_x - widget.winfo_rootx())
        ly = int(screen_y - widget.winfo_rooty())
        return widget, lx, ly

    def click(self, params: Dict[str, Any]) -> Dict[str, Any]:
        assert self.root is not None
        x = float(params["x"])
        y = float(params["y"])
        btn_name = str(params.get("button", "left")).lower()
        btn_num = 3 if btn_name == "right" else (2 if btn_name == "middle" else 1)
        count = max(1, int(params.get("clickCount", 1)))

        widget, lx, ly = self._resolve_widget_at(x, y)
        try:
            widget.focus_set()
        except Exception:
            pass
        self.last_focused_widget = widget

        widget.event_generate("<Enter>", x=lx, y=ly)
        widget.event_generate("<Motion>", x=lx, y=ly)
        # Advance monotonic Tk event timestamp outside double-click window between
        # separate click() calls, and stay within 40ms across clicks of a multi-click burst.
        self._event_time_ms += 1500
        for idx in range(count):
            t_press = self._event_time_ms + idx * 40
            t_release = t_press + 10
            widget.event_generate(
                f"<ButtonPress-{btn_num}>",
                button=btn_num,
                x=lx,
                y=ly,
                time=t_press,
            )
            widget.event_generate(
                f"<ButtonRelease-{btn_num}>",
                button=btn_num,
                x=lx,
                y=ly,
                time=t_release,
            )
        self._event_time_ms += count * 40

        self.root.update_idletasks()
        self.root.update()
        return {"ok": True}

    def double_click(self, params: Dict[str, Any]) -> Dict[str, Any]:
        return self.click({**params, "clickCount": 2})

    def right_click(self, params: Dict[str, Any]) -> Dict[str, Any]:
        assert self.root is not None
        x = float(params["x"])
        y = float(params["y"])
        delay_ms = max(0, int(params.get("delayMs", 12)))
        widget, lx, ly = self._resolve_widget_at(x, y)
        try:
            widget.focus_set()
        except Exception:
            pass
        self.last_focused_widget = widget
        widget.event_generate("<Enter>", x=lx, y=ly)
        widget.event_generate("<Motion>", x=lx, y=ly)
        self._event_time_ms += 1500
        t_press = self._event_time_ms
        widget.event_generate("<ButtonPress-3>", button=3, x=lx, y=ly, time=t_press)
        if delay_ms > 0:
            time.sleep(min(0.05, delay_ms / 1000.0))
        t_release = t_press + max(10, delay_ms)
        widget.event_generate("<ButtonRelease-3>", button=3, x=lx, y=ly, time=t_release)
        self._event_time_ms = t_release + 40
        self.root.update_idletasks()
        self.root.update()
        return {"ok": True}

    def flick_right(self, params: Dict[str, Any]) -> Dict[str, Any]:
        assert self.root is not None
        fx, fy = float(params["x"]), float(params["y"])
        direction = str(params["direction"])
        distance_px = float(params.get("distancePx", 24))
        duration_ms = min(180, max(20, int(params.get("durationMs", 120))))
        dx, dy = _resolve_flick_delta(direction, distance_px)
        tx, ty = fx + dx, fy + dy
        steps = 4
        step_sleep = min(0.035, (duration_ms / float(steps)) / 1000.0)

        widget, sx, sy = self._resolve_widget_at(fx, fy)
        widget.event_generate("<Enter>", x=sx, y=sy)
        self._event_time_ms += 1500
        widget.event_generate("<ButtonPress-3>", button=3, x=sx, y=sy, time=self._event_time_ms)
        try:
            for i in range(1, steps + 1):
                t = i / float(steps)
                cx = fx + dx * t
                cy = fy + dy * t
                lx = int(self.root.winfo_rootx() + round(cx) - widget.winfo_rootx())
                ly = int(self.root.winfo_rooty() + round(cy) - widget.winfo_rooty())
                widget.event_generate("<B3-Motion>", x=lx, y=ly, time=self._event_time_ms + i * 10)
                if i < steps:
                    time.sleep(step_sleep)
        finally:
            ex = int(self.root.winfo_rootx() + round(tx) - widget.winfo_rootx())
            ey = int(self.root.winfo_rooty() + round(ty) - widget.winfo_rooty())
            self._event_time_ms += steps * 10 + 10
            widget.event_generate("<ButtonRelease-3>", button=3, x=ex, y=ey, time=self._event_time_ms)
            self.root.update_idletasks()
            self.root.update()
        return {"ok": True}

    def hold_ab(self, params: Dict[str, Any]) -> Dict[str, Any]:
        assert self.root is not None
        x = float(params["x"])
        y = float(params["y"])
        duration_ms = max(10, int(params.get("durationMs", 250)))
        widget, lx, ly = self._resolve_widget_at(x, y)
        try:
            widget.focus_set()
        except Exception:
            pass
        self.last_focused_widget = widget
        widget.event_generate("<Enter>", x=lx, y=ly)
        widget.event_generate("<Motion>", x=lx, y=ly)
        self._event_time_ms += 1500
        widget.event_generate("<ButtonPress-1>", button=1, x=lx, y=ly, time=self._event_time_ms)
        try:
            self.root.update_idletasks()
            self.root.update()
            time.sleep(duration_ms / 1000.0)
            self.root.update_idletasks()
            self.root.update()
            return self.capture()
        finally:
            self._event_time_ms += max(10, duration_ms)
            widget.event_generate("<ButtonRelease-1>", button=1, x=lx, y=ly, time=self._event_time_ms)
            self.root.update_idletasks()
            self.root.update()

    def drag(self, params: Dict[str, Any]) -> Dict[str, Any]:
        assert self.root is not None
        fx, fy = float(params["fromX"]), float(params["fromY"])
        tx, ty = float(params["toX"]), float(params["toY"])
        steps = max(2, int(params.get("steps", 10)))

        widget, sx, sy = self._resolve_widget_at(fx, fy)
        self._dragging_widget = widget
        widget.event_generate("<Enter>", x=sx, y=sy)
        widget.event_generate("<ButtonPress-1>", button=1, x=sx, y=sy)

        for i in range(1, steps + 1):
            t = i / float(steps)
            cx = fx + (tx - fx) * t
            cy = fy + (ty - fy) * t
            lx = int(self.root.winfo_rootx() + round(cx) - widget.winfo_rootx())
            ly = int(self.root.winfo_rooty() + round(cy) - widget.winfo_rooty())
            widget.event_generate("<B1-Motion>", x=lx, y=ly)

        ex = int(self.root.winfo_rootx() + round(tx) - widget.winfo_rootx())
        ey = int(self.root.winfo_rooty() + round(ty) - widget.winfo_rooty())
        widget.event_generate("<ButtonRelease-1>", button=1, x=ex, y=ey)
        self._dragging_widget = None
        self.root.update_idletasks()
        self.root.update()
        return {"ok": True}

    def _active_focus_widget(self) -> Any:
        assert self.root is not None
        return self.root.focus_get() or self.last_focused_widget or self.root

    def _send_tk_keysym(self, target: Any, keysym: str, state: int = 0) -> None:
        target.event_generate("<KeyPress>", keysym=keysym, state=state)
        target.event_generate("<KeyRelease>", keysym=keysym, state=state)

    def _tk_modifier_state(self, modifiers: List[str]) -> Tuple[int, List[str]]:
        state = 0
        mod_keysyms: List[str] = []
        for mod in modifiers:
            m = str(mod).strip().lower()
            if m == "shift":
                state |= 0x0001
                mod_keysyms.append("Shift_L")
            elif m in ("control", "ctrl"):
                state |= 0x0004
                mod_keysyms.append("Control_L")
            elif m == "alt":
                state |= 0x20000
                mod_keysyms.append("Alt_L")
            elif m == "meta":
                state |= 0x0008
                mod_keysyms.append("Super_L")
        return state, mod_keysyms

    def type_text(self, params: Dict[str, Any]) -> Dict[str, Any]:
        assert self.root is not None
        text = str(params["text"])
        target = self._active_focus_widget()
        for ch in text:
            if ch == "\n":
                self._send_tk_keysym(target, "Return")
            elif ch in TK_KEYSYM_MAP:
                self._send_tk_keysym(target, TK_KEYSYM_MAP[ch])
            elif ch.isalnum():
                self._send_tk_keysym(target, ch)
            else:
                try:
                    target.insert(self.tk.INSERT, ch)
                except Exception:
                    pass
        self.root.update_idletasks()
        self.root.update()
        return {"ok": True}

    def key(self, params: Dict[str, Any]) -> Dict[str, Any]:
        assert self.root is not None
        raw_key = str(params["key"])
        modifiers = [str(m) for m in params.get("modifiers", [])]
        target = self._active_focus_widget()
        lower = raw_key.strip().lower()
        keysym = TK_KEYSYM_MAP.get(lower)
        if keysym is None:
            keysym = raw_key if len(raw_key) == 1 and raw_key.isalnum() else raw_key

        mod_state, mod_keysyms = self._tk_modifier_state(modifiers)
        for msym in mod_keysyms:
            target.event_generate("<KeyPress>", keysym=msym)
        self._send_tk_keysym(target, keysym, state=mod_state)
        for msym in reversed(mod_keysyms):
            target.event_generate("<KeyRelease>", keysym=msym)

        self.root.update_idletasks()
        self.root.update()
        return {"ok": True}

    def scroll(self, params: Dict[str, Any]) -> Dict[str, Any]:
        assert self.root is not None
        x = float(params["x"])
        y = float(params["y"])
        delta_y = float(params.get("deltaY", 0))
        widget, lx, ly = self._resolve_widget_at(x, y)
        if delta_y != 0:
            notches = -delta_y / 100.0 if abs(delta_y) >= 1 else (-1.0 if delta_y > 0 else 1.0)
            tk_delta = int(round(notches * 120)) or (-120 if delta_y > 0 else 120)
            widget.event_generate("<MouseWheel>", delta=tk_delta, x=lx, y=ly)
        self.root.update_idletasks()
        self.root.update()
        return {"ok": True}

    def close(self) -> None:
        if self.root is not None:
            try:
                self.root.destroy()
            except Exception:
                pass
            self.root = None


# ---------------------------------------------------------------------------
# Harness Server Loop (Main-thread safe for Tkinter + Qt)
# ---------------------------------------------------------------------------

def _detect_auto_toolkit(script_path: str) -> str:
    try:
        with open(script_path, "r", encoding="utf-8") as fh:
            src = fh.read()
    except OSError:
        src = ""
    if "PySide6" in src:
        return "pyside6"
    if "PyQt6" in src:
        return "pyqt6"
    if "tkinter" in src:
        return "tkinter"
    for mod_name, tk_name in (("PySide6", "pyside6"), ("PyQt6", "pyqt6"), ("tkinter", "tkinter")):
        try:
            __import__(mod_name)
            return tk_name
        except ImportError:
            continue
    return "tkinter"


def _create_backend(toolkit: str) -> Any:
    if toolkit in ("pyside6", "pyqt6"):
        return QtBackend(toolkit)
    if toolkit == "tkinter":
        return TkinterBackend()
    raise ValueError(f"Unknown toolkit: {toolkit!r}")


def _write_json_line(payload: Dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()


def run_server() -> int:
    wb.init_dpi_awareness()
    req_queue: "queue.Queue[Optional[Dict[str, Any]]]" = queue.Queue()

    def _stdin_reader() -> None:
        for line in sys.stdin:
            raw = line.strip()
            if not raw:
                continue
            try:
                req = json.loads(raw)
                req_queue.put(req)
            except json.JSONDecodeError as exc:
                _write_json_line({"id": None, "ok": False, "error": f"Invalid JSON: {exc}"})
        req_queue.put(None)

    reader = threading.Thread(target=_stdin_reader, daemon=True)
    reader.start()

    backend: Any = None

    def _handle_one(req: Dict[str, Any]) -> bool:
        nonlocal backend
        req_id = req.get("id")
        cmd = req.get("cmd")
        params = req.get("params") or {}

        if cmd == "ping":
            _write_json_line({"id": req_id, "ok": True, "result": {"pong": True}})
            return True

        if cmd == "shutdown":
            if backend is not None:
                backend.close()
                backend = None
            _write_json_line({"id": req_id, "ok": True, "result": {"shutdown": True}})
            return False

        try:
            if cmd == "launch":
                if backend is not None:
                    backend.close()
                toolkit = params.get("toolkit") or _detect_auto_toolkit(params["scriptPath"])
                backend = _create_backend(str(toolkit).lower())
                res = backend.launch(params)
                _write_json_line({"id": req_id, "ok": True, "result": {"toolkit": toolkit, **res}})
                return True

            if backend is None:
                raise RuntimeError("No GUI application has been launched yet.")

            if cmd == "capture":
                res = backend.capture()
            elif cmd == "click":
                res = backend.click(params)
            elif cmd == "double_click":
                res = backend.double_click(params)
            elif cmd == "right_click":
                res = backend.right_click(params)
            elif cmd == "flick_right":
                res = backend.flick_right(params)
            elif cmd == "hold_ab":
                res = backend.hold_ab(params)
            elif cmd == "drag":
                res = backend.drag(params)
            elif cmd == "type":
                res = backend.type_text(params)
            elif cmd == "key":
                res = backend.key(params)
            elif cmd == "scroll":
                res = backend.scroll(params)
            elif cmd == "resize":
                res = backend.resize(params)
            elif cmd == "get_viewport":
                res = backend.get_viewport()
            else:
                raise ValueError(f"Unknown harness command: {cmd!r}")

            _write_json_line({"id": req_id, "ok": True, "result": res})
        except Exception as exc:
            _write_json_line({"id": req_id, "ok": False, "error": f"{type(exc).__name__}: {exc}"})
        return True

    while True:
        try:
            req = req_queue.get(timeout=0.02)
        except queue.Empty:
            # Keep active GUI event loop ticking between commands on main thread
            if isinstance(backend, TkinterBackend) and backend.root is not None:
                try:
                    backend.root.update()
                except Exception:
                    pass
            elif isinstance(backend, QtBackend):
                try:
                    backend.app.processEvents()
                except Exception:
                    pass
            continue

        if req is None:
            if backend is not None:
                backend.close()
            break

        should_continue = _handle_one(req)
        if not should_continue:
            break

    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Blindfolded Python Qt/Tkinter offscreen harness")
    parser.add_argument("--server", action="store_true", help="Run persistent JSON-lines server")
    args = parser.parse_args()
    if not args.server:
        parser.error("--server is required")
    return run_server()


if __name__ == "__main__":
    sys.exit(main())
