# -*- coding: utf-8 -*-
"""FluentPhoto - 轻量的 Win11 风格图片查看器"""
import os
import time

_T0 = time.perf_counter()


def _bootlog(msg: str):
    """启动耗时诊断：仅当设置环境变量 FLUENTPHOTO_BOOT_LOG 时写入日志文件"""
    path = os.environ.get("FLUENTPHOTO_BOOT_LOG")
    if not path:
        return
    try:
        with open(path, "a", encoding="utf-8") as f:
            f.write(f"+{(time.perf_counter() - _T0) * 1000:6.0f} ms  {msg}\n")
    except Exception:  # noqa: BLE001
        pass


_bootlog("main.py started")
import ctypes
import hashlib
import json
import re
import sys
import threading
import winreg
from ctypes import wintypes
from datetime import datetime
from pathlib import Path

import webview

_bootlog("imports done")


def _patch_platform_probe():
    """启动加速：Windows 下 platform.system() / platform.machine() 默认会走 WMI 查询
    （各耗时 100~200ms，pywebview 初始化时共调用 3 次）。程序只运行在 Windows 上，
    直接返回已知值即可，省掉约 0.2~0.3s 启动时间。"""
    try:
        import platform as _platform
        _platform.system = lambda: "Windows"
        _arch = os.environ.get("PROCESSOR_ARCHITECTURE", "AMD64").lower()
        _platform.machine = lambda: "x86" if _arch == "x86" else "AMD64"
    except Exception:  # noqa: BLE001
        pass


_patch_platform_probe()

APP_NAME = "FluentPhoto"
VERSION = "1.0.0"

IMAGE_EXTS = {
    ".jpg", ".jpeg", ".jfif", ".png", ".gif", ".webp", ".bmp", ".ico", ".svg", ".avif",
}

DIALOG_TYPES = (
    "图片文件 (*.jpg;*.jpeg;*.jfif;*.png;*.gif;*.webp;*.bmp;*.ico;*.svg;*.avif)",
    "所有文件 (*.*)",
)

DEFAULT_SETTINGS = {"accent": "", "bar": "top"}
ACCENT_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

# ---------- 缩略图缓存（右侧图片切换栏用） ----------
THUMB_MAX = 256            # 缩略图最长边（物理像素，两列大缩略图在 125%/150% 缩放下也清晰）
_THUMB_LOCK = threading.Lock()
_thumb_new_count = 0


def thumb_cache_dir() -> Path:
    d = local_data_dir() / "thumbs"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _prune_thumbs(d: Path, keep: int = 900, trigger: int = 1200):
    """缩略图缓存超过上限时按最近使用时间清理最旧的一批"""
    try:
        items = []
        for e in os.scandir(d):
            try:
                if e.is_file():
                    items.append((e.stat().st_mtime, e.path))
            except OSError:
                continue
        if len(items) <= trigger:
            return
        items.sort()
        for _, p in items[: max(0, len(items) - keep)]:
            try:
                os.remove(p)
            except OSError:
                pass
    except Exception:  # noqa: BLE001
        pass


def _make_thumb(src: str) -> Path | None:
    """用 GDI+（随 pythonnet 已加载）把图片缩小成缩略图并写入磁盘缓存；失败返回 None 由前端回退原图"""
    global _thumb_new_count
    try:
        p = Path(src)
        st = p.stat()
        if st.st_size <= 0 or p.suffix.lower() == ".svg":
            return None
        key = hashlib.sha1(
            f"{str(p).lower()}|{st.st_mtime_ns}|{st.st_size}|{THUMB_MAX}".encode("utf-8")
        ).hexdigest()[:24]
        d = thumb_cache_dir()
        out = d / f"{key}.jpg"
        if out.exists():
            return out
        with _THUMB_LOCK:
            if out.exists():
                return out
            from System.Drawing import Bitmap, Graphics, Image, Rectangle
            from System.Drawing.Drawing2D import (
                CompositingQuality,
                InterpolationMode,
                PixelOffsetMode,
            )
            from System.Drawing.Imaging import ImageFormat

            img = Image.FromFile(str(p))
            try:
                w, h = int(img.Width), int(img.Height)
                if w <= 0 or h <= 0:
                    return None
                scale = min(THUMB_MAX / float(max(w, h)), 1.0)
                tw = max(1, int(round(w * scale)))
                th = max(1, int(round(h * scale)))
                bmp = Bitmap(tw, th)
                try:
                    g = Graphics.FromImage(bmp)
                    try:
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic
                        g.PixelOffsetMode = PixelOffsetMode.HighQuality
                        g.CompositingQuality = CompositingQuality.HighQuality
                        g.DrawImage(img, Rectangle(0, 0, tw, th))
                        tmp = d / f"{key}.tmp"
                        bmp.Save(str(tmp), ImageFormat.Jpeg)
                        os.replace(tmp, out)
                    finally:
                        g.Dispose()
                finally:
                    bmp.Dispose()
            finally:
                img.Dispose()
        _thumb_new_count += 1
        if _thumb_new_count % 32 == 0:
            _prune_thumbs(d)
        return out
    except Exception:  # noqa: BLE001
        return None


def resource_path(rel: str) -> str:
    base = getattr(sys, "_MEIPASS", None)
    if base:
        return os.path.join(base, rel)
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), rel)


def app_data_dir() -> Path:
    base = os.environ.get("APPDATA") or str(Path.home())
    return Path(base) / APP_NAME


def local_data_dir() -> Path:
    base = os.environ.get("LOCALAPPDATA") or os.environ.get("TEMP") or str(Path.home())
    return Path(base) / APP_NAME


def load_settings() -> dict:
    s = dict(DEFAULT_SETTINGS)
    try:
        with open(app_data_dir() / "settings.json", "r", encoding="utf-8") as f:
            raw = json.load(f)
        if isinstance(raw, dict):
            acc = raw.get("accent", "")
            if isinstance(acc, str) and (acc == "" or ACCENT_RE.match(acc)):
                s["accent"] = acc.lower()
            if raw.get("bar") in ("top", "bottom"):
                s["bar"] = raw["bar"]
    except Exception:  # noqa: BLE001
        pass
    return s


def natural_key(s: str):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def read_theme():
    """返回 (是否深色, 系统强调色 #rrggbb)"""
    dark = True
    accent = "#0078d4"
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                            r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize") as k:
            val, _ = winreg.QueryValueEx(k, "AppsUseLightTheme")
            dark = (val == 0)
    except OSError:
        pass
    override = os.environ.get("FLUENTPHOTO_THEME", "").strip().lower()
    if override == "light":
        dark = False
    elif override == "dark":
        dark = True
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\DWM") as k:
            val, _ = winreg.QueryValueEx(k, "AccentColor")  # 0xAABBGGRR
        r, g, b = val & 0xFF, (val >> 8) & 0xFF, (val >> 16) & 0xFF
        accent = f"#{r:02x}{g:02x}{b:02x}"
    except OSError:
        pass
    return dark, accent


def apply_window_style(form, dark: bool):
    """无边框窗口：适配深/浅色系统控件，并开启 Win11 圆角"""
    try:
        hwnd = int(form.Handle.ToInt64())
        dwm = ctypes.windll.dwmapi
        immersive_dark = ctypes.c_int(1 if dark else 0)
        dwm.DwmSetWindowAttribute(hwnd, 20, ctypes.byref(immersive_dark), ctypes.sizeof(immersive_dark))
        corner = ctypes.c_int(2)  # DWMWCP_ROUND
        dwm.DwmSetWindowAttribute(hwnd, 33, ctypes.byref(corner), ctypes.sizeof(corner))
    except Exception:  # noqa: BLE001
        pass


# 注意：pywebview 会把 js_api 对象的公开属性暴露给前端，窗口对象不能挂在 Api 的公开属性上
_WINDOW = None

_USER32 = ctypes.windll.user32
_SENDMSG_ARGS = [wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
_WM_NCLBUTTONDOWN = 0x00A1
_HTCAPTION = 2
_RESIZE_CODES = {
    "left": 10, "right": 11, "top": 12, "topleft": 13,
    "topright": 14, "bottom": 15, "bottomleft": 16, "bottomright": 17,
}


def _hwnd() -> int | None:
    try:
        return int(_WINDOW.native.Handle.ToInt64())
    except Exception:  # noqa: BLE001
        return None


def _send_nc_lbuttondown(code: int, lparam: int = 0) -> bool:
    try:
        _USER32.ReleaseCapture()
        _USER32.SendMessageW.argtypes = _SENDMSG_ARGS
        _USER32.SendMessageW.restype = ctypes.c_ssize_t
        _USER32.SendMessageW(_hwnd(), _WM_NCLBUTTONDOWN, code, lparam)
        return True
    except Exception:  # noqa: BLE001
        return False


def _set_workarea_max_bounds():
    """无边框窗体默认最大化会盖住任务栏，这里限定到当前屏幕的工作区"""
    try:
        from System.Drawing import Rectangle
        from System.Windows.Forms import Screen
        form = _WINDOW.native
        screen = Screen.FromHandle(form.Handle)
        form.MaximizedBounds = screen.WorkingArea
    except Exception:  # noqa: BLE001
        pass


def _clear_max_bounds():
    try:
        from System.Drawing import Rectangle
        _WINDOW.native.MaximizedBounds = Rectangle.Empty
    except Exception:  # noqa: BLE001
        pass


def _run_on_ui(fn):
    """在 WinForms 界面线程执行（拖动/缩放需要在该线程释放鼠标捕获）"""
    try:
        form = _WINDOW.native
        if form.InvokeRequired:
            from System import Action
            form.Invoke(Action(fn))
        else:
            fn()
        return True
    except Exception:  # noqa: BLE001
        return False


class Api:
    def __init__(self, initial_arg: str | None):
        self._initial_arg = initial_arg
        self._dark = None
        self._fullscreen = False
        self._settings = load_settings()

    # ---------- 启动数据 ----------
    def get_boot(self):
        _bootlog("js get_boot")
        dark, accent = read_theme()
        data = {
            "dark": dark,
            "accent": accent,
            "settings": dict(self._settings),
            "version": VERSION,
            "arg": self._initial_arg or "",
            "bootlog": bool(os.environ.get("FLUENTPHOTO_BOOT_LOG")),
        }
        # 启动时直接把首张图片所在文件夹列表一起带回去，省掉开机后的第二次 IPC 往返
        if self._initial_arg:
            data["folder"] = self.list_folder(self._initial_arg)
        return data

    def front_log(self, msg):
        """前端调试日志（仅在设置 FLUENTPHOTO_BOOT_LOG 时落盘，用于启动/切图耗时诊断）"""
        _bootlog("js: " + str(msg)[:200])
        return True

    def get_theme(self):
        dark, accent = read_theme()
        if self._dark != dark:
            self._apply_native(dark)
        return {"dark": dark, "accent": accent}

    def _apply_native(self, dark: bool):
        self._dark = dark
        if _WINDOW is not None:
            try:
                apply_window_style(_WINDOW.native, dark)
            except Exception:  # noqa: BLE001
                pass

    def sync_theme(self):
        """前端切换主题时主动调用，确保窗口样式同步"""
        dark, _ = read_theme()
        self._apply_native(dark)
        return True

    # ---------- 设置 ----------
    def save_settings(self, data):
        cur = dict(self._settings)
        if isinstance(data, dict):
            if "accent" in data:
                acc = data.get("accent") or ""
                if isinstance(acc, str) and (acc == "" or ACCENT_RE.match(acc)):
                    cur["accent"] = acc.lower()
            if "bar" in data and data.get("bar") in ("top", "bottom"):
                cur["bar"] = data["bar"]
        self._settings = cur
        try:
            d = app_data_dir()
            d.mkdir(parents=True, exist_ok=True)
            tmp = d / "settings.json.tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(cur, f, ensure_ascii=False)
            os.replace(tmp, d / "settings.json")
        except Exception:  # noqa: BLE001
            pass
        return dict(cur)

    # ---------- 文件 ----------
    def list_folder(self, target: str):
        """target 可以是图片文件也可以是文件夹；返回该文件夹下的图片列表与当前索引"""
        try:
            p = Path(target)
            if p.is_dir():
                folder, current = p, None
            else:
                folder, current = p.parent, p.name
            files = []
            for entry in os.scandir(folder):
                try:
                    if entry.is_file() and os.path.splitext(entry.name)[1].lower() in IMAGE_EXTS:
                        files.append({"name": entry.name, "path": entry.path, "url": Path(entry.path).as_uri()})
                except OSError:
                    continue
            files.sort(key=lambda f: natural_key(f["name"]))
            index = 0
            if current is not None:
                for i, f in enumerate(files):
                    if f["name"].lower() == current.lower():
                        index = i
                        break
            return {"ok": True, "dir": str(folder), "files": files, "index": index}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": str(e)}

    def dialog_open(self):
        try:
            result = _WINDOW.create_file_dialog(
                webview.FileDialog.OPEN, allow_multiple=False, file_types=DIALOG_TYPES
            )
            if result:
                return result[0] if isinstance(result, (list, tuple)) else result
        except Exception:  # noqa: BLE001
            pass
        return ""

    def file_info(self, path: str):
        try:
            st = os.stat(path)
            return {
                "size": st.st_size,
                "mtime": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"),
                "ext": os.path.splitext(path)[1].lstrip(".").upper() or "—",
            }
        except Exception:  # noqa: BLE001
            return None

    def get_thumb(self, path: str):
        """返回缩略图的 file:// 地址（磁盘缓存）；失败时 ok=False，前端改用原图"""
        try:
            out = _make_thumb(path)
            if out is not None:
                return {"ok": True, "url": out.as_uri()}
        except Exception:  # noqa: BLE001
            pass
        return {"ok": False}

    def delete_file(self, path: str):
        try:
            from send2trash import send2trash
            send2trash(path)
            return {"ok": True}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": str(e)}

    def reveal_in_folder(self, path: str):
        try:
            os.startfile(os.path.dirname(path))
            return True
        except Exception:  # noqa: BLE001
            return False

    def copy_path(self, path: str):
        """把图片路径写入剪贴板"""
        try:
            kernel32 = ctypes.windll.kernel32
            kernel32.GlobalAlloc.restype = ctypes.c_void_p
            kernel32.GlobalLock.restype = ctypes.c_void_p
            _USER32.SetClipboardData.restype = ctypes.c_void_p
            data = (path + "\0").encode("utf-16-le")
            kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
            _USER32.SetClipboardData.argtypes = [wintypes.UINT, ctypes.c_void_p]
            if not _USER32.OpenClipboard(None):
                return False
            try:
                _USER32.EmptyClipboard()
                h = kernel32.GlobalAlloc(0x0042, len(data))
                ptr = kernel32.GlobalLock(h)
                ctypes.memmove(ptr, data, len(data))
                kernel32.GlobalUnlock(h)
                _USER32.SetClipboardData(13, h)  # CF_UNICODETEXT
            finally:
                _USER32.CloseClipboard()
            return True
        except Exception:  # noqa: BLE001
            return False

    # ---------- 窗口 ----------
    def set_title(self, text: str):
        try:
            if _WINDOW is not None:
                _WINDOW.set_title(text)
        except Exception:  # noqa: BLE001
            pass
        return True

    def minimize_app(self):
        try:
            _WINDOW.minimize()
            return True
        except Exception:  # noqa: BLE001
            return False

    def is_maximized(self):
        h = _hwnd()
        try:
            return bool(h and _USER32.IsZoomed(h))
        except Exception:  # noqa: BLE001
            return False

    def toggle_maximize(self):
        try:
            h = _hwnd()
            if not h or self._fullscreen:
                return bool(h and _USER32.IsZoomed(h))
            if _USER32.IsZoomed(h):
                _WINDOW.restore()
                _clear_max_bounds()
                return False
            _set_workarea_max_bounds()
            _WINDOW.maximize()
            return True
        except Exception:  # noqa: BLE001
            return False

    def start_drag(self):
        """无边框窗口拖动：交给系统原生标题栏拖动（自带 Aero Snap）"""
        if self._fullscreen:
            return False
        return _run_on_ui(lambda: _send_nc_lbuttondown(_HTCAPTION))

    def start_resize(self, edge: str):
        """无边框窗口边缘缩放：交给系统原生缩放循环"""
        if self._fullscreen:
            return False
        code = _RESIZE_CODES.get(str(edge))
        if not code:
            return False
        try:
            pt = wintypes.POINT()
            _USER32.GetCursorPos(ctypes.byref(pt))
            lparam = ((pt.y & 0xFFFF) << 16) | (pt.x & 0xFFFF)
        except Exception:  # noqa: BLE001
            lparam = 0
        return _run_on_ui(lambda: _send_nc_lbuttondown(code, lparam))

    def toggle_fullscreen(self):
        try:
            if _WINDOW is not None:
                _WINDOW.toggle_fullscreen()
                self._fullscreen = not self._fullscreen
                if not self._fullscreen:
                    apply_window_style(_WINDOW.native, self._dark if self._dark is not None else True)
                return self._fullscreen
        except Exception:  # noqa: BLE001
            pass
        return self._fullscreen

    def close_app(self):
        try:
            if _WINDOW is not None:
                _WINDOW.destroy()
        except Exception:  # noqa: BLE001
            pass
        return True


def find_initial_arg() -> str | None:
    for a in sys.argv[1:]:
        if a.startswith("-"):
            continue
        try:
            if os.path.exists(a):
                return os.path.abspath(a)
        except OSError:
            continue
    return None


def logical_screen_size():
    """返回主屏逻辑尺寸（已除过 DPI 缩放），与 pywebview 的窗口尺寸单位一致"""
    try:
        u = _USER32
        sw, sh = u.GetSystemMetrics(0), u.GetSystemMetrics(1)
        try:
            dpi = u.GetDpiForSystem() or 96
        except Exception:  # noqa: BLE001
            dpi = 96
        scale = dpi / 96.0
        return int(sw / scale), int(sh / scale)
    except Exception:  # noqa: BLE001
        return 1280, 800


def main():
    _bootlog("main() enter")
    dark, _ = read_theme()
    settings = load_settings()
    initial = find_initial_arg()
    api = Api(initial)
    api._settings = settings
    ui_index = Path(resource_path(os.path.join("ui", "index.html"))).as_uri()
    scr_w, scr_h = logical_screen_size()
    win_w = min(1180, max(760, scr_w - 140))
    win_h = min(760, max(540, scr_h - 120))
    win = webview.create_window(
        APP_NAME,
        url=ui_index,
        js_api=api,
        width=win_w,
        height=win_h,
        min_size=(760, 540),
        frameless=True,
        easy_drag=False,
        shadow=True,
        background_color="#202020" if dark else "#f3f3f3",
        text_select=False,
        zoomable=False,
    )
    global _WINDOW
    _WINDOW = win
    _bootlog("window created")

    def after_start():
        _bootlog("after_start (gui created)")
        try:
            win.move((scr_w - win_w) // 2, (scr_h - win_h) // 2)
        except Exception:  # noqa: BLE001
            pass
        api._apply_native(dark)

    storage = local_data_dir() / "WebView2"
    try:
        storage.mkdir(parents=True, exist_ok=True)
    except Exception:  # noqa: BLE001
        storage = None
    webview.start(
        after_start,
        gui="edgechromium",
        icon=resource_path(os.path.join("assets", "icon.ico")),
        private_mode=False,
        storage_path=str(storage) if storage else None,
    )


if __name__ == "__main__":
    main()