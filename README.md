# FluentPhoto

FluentPhoto 是一款 Windows 11 Fluent 风格的轻量图片查看器，用来替代 Windows 自带的“照片”查看器。

> 说明：本软件是**图片查看器**，不是图片编辑器——打开图片只用于浏览（支持缩放、旋转、翻转、幻灯片、缩略图切换等），不提供裁剪、滤镜、标注、修图等编辑功能。

## 功能特性

- 无边框 Win11 风格窗口：自绘标题栏与最小化 / 最大化 / 关闭按钮，随主题色与背景渐变联动
- 左右边缘悬停出现上一张 / 下一张按钮（类微信图片查看器），支持键盘 ← → 切换
- 右侧“图库”切换栏：展开时展示同文件夹所有图片的两列大缩略图，点击直接切换；侧栏展开时展示区自动向左让位，收起后回弹
- 顶部居中仅显示纯文字文件名
- 工具栏支持置顶（融入标题栏）或置底（悬浮工具条）两种布局，可在设置中切换
- 设置面板：多套预设主题色 + 自定义颜色，浅色主题色自动适配按钮文字对比度
- 图片信息面板：文件名、尺寸、大小、格式、修改时间、位置、序号
- 性能：GPU 缩放 / 平移、相邻图片预加载、磁盘缩略图缓存、ResizeObserver 自适应
- 空状态：线形单色图标 + “开始查看图片”引导

## 界面

- 顶部：打开、缩小 / 缩放百分比 / 放大、旋转 / 翻转 / 删除 | 文件名 | 幻灯片、信息、设置、全屏 | 窗口控制按钮
- 右侧：鼠标贴近右边缘出现“图库”标签，点击后侧栏从上往下掉落展开，顶部“收起”按钮可收起
- 底部：在“设置 → 导航栏位置”选择“底部”时显示悬浮工具条

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl + O` | 打开图片 |
| `←` / `→` / `PageUp` / `PageDown` / `Space` | 上一张 / 下一张 |
| `Home` / `End` | 第一张 / 最后一张 |
| 鼠标滚轮 | 以指针为中心缩放 |
| `+` / `-` | 放大 / 缩小 |
| `0` / 点击缩放百分比 | 适应窗口 |
| `1` | 原始大小 1:1 |
| 双击图片 | 适应窗口 ↔ 1:1 |
| `R` / `Shift + R` | 向右 / 向左旋转 90° |
| `F` | 水平翻转 |
| `Delete` / `Backspace` | 删除到回收站 |
| `I` | 图片信息 |
| `Ctrl + ,` | 设置 |
| `F5` | 幻灯片播放 |
| `F11` | 全屏 |
| `Esc` | 关闭面板 / 退出全屏 |
| `Ctrl + 滚轮` 或拖动 | 平移已放大的图片 |

## 直接运行

已打包的程序在 `release/` 目录：

1. 运行 `release/FluentPhoto.exe` 即可（`release/_internal/` 需与 exe 保持在同一目录）；
2. 如需将其设为图片默认打开程序，可在 PowerShell 中运行 `scripts/register_associations.ps1`。

设置文件保存于 `%APPDATA%\FluentPhoto\settings.json`，缩略图缓存位于 `%LOCALAPPDATA%\FluentPhoto\thumbs`。

## 从源码构建

源码位于 `src/`：

- `src/main.py`：Python 后端（pywebview + WebView2，负责文件对话框、文件夹扫描、缩略图生成、删除到回收站、主题检测等）
- `src/ui/index.html`、`style.css`、`app.js`：前端界面与交互
- `src/assets/icon.ico`、`icon.png`：应用图标

环境要求：Windows 10/11、Python 3.10+、WebView2 Runtime（Win11 自带）。

```powershell
pip install pywebview==6.2.1 pythonnet send2trash pillow
python src/main.py
```

打包（PyInstaller）：

```powershell
pyinstaller --noconfirm --clean --windowed --name FluentPhoto ^
  --icon src/assets/icon.ico ^
  --add-data "src/ui;ui" --add-data "src/assets;assets" ^
  --collect-all webview ^
  --hidden-import webview.platforms.winforms ^
  --hidden-import webview.platforms.edgechromium ^
  --hidden-import clr_loader --hidden-import pythonnet ^
  --exclude-module tkinter --exclude-module PIL --exclude-module numpy ^
  --exclude-module matplotlib --exclude-module fontTools --exclude-module unittest ^
  --exclude-module setuptools --exclude-module pkg_resources --exclude-module PyInstaller ^
  src/main.py
```

## 说明

- 删除图片采用“移到回收站”方式，可从回收站还原
- 全屏模式与幻灯片模式会自动隐藏工具栏和侧栏
- 本软件仅做图片查看，不包含任何图片编辑（裁剪、滤镜、标注等）功能

## 许可

MIT License