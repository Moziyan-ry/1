# FluentPhoto 文件关联注册脚本（写入当前用户注册表，无需管理员权限）
$ErrorActionPreference = 'Stop'
$exe = 'E:\Apps\FluentPhoto\FluentPhoto.exe'
$progId = 'FluentPhoto.Image'
$appName = 'FluentPhoto'
$exts = @('.jpg', '.jpeg', '.jfif', '.png', '.gif', '.webp', '.bmp', '.avif')

# 1. ProgID
$progKey = "HKCU:\Software\Classes\$progId"
New-Item -Path $progKey -Force | Out-Null
Set-ItemProperty -Path $progKey -Name '(default)' -Value '图片文件'
New-Item -Path "$progKey\DefaultIcon" -Force | Out-Null
Set-ItemProperty -Path "$progKey\DefaultIcon" -Name '(default)' -Value "`"$exe`",0"
New-Item -Path "$progKey\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path "$progKey\shell\open\command" -Name '(default)' -Value "`"$exe`" `"%1`""

# 2. Applications 条目（让“打开方式”菜单里出现）
$appKey = "HKCU:\Software\Classes\Applications\FluentPhoto.exe"
New-Item -Path "$appKey\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path "$appKey\shell\open\command" -Name '(default)' -Value "`"$exe`" `"%1`""
Set-ItemProperty -Path $appKey -Name 'FriendlyAppName' -Value 'FluentPhoto'
New-Item -Path "$appKey\SupportedTypes" -Force | Out-Null
foreach ($ext in $exts) {
    Set-ItemProperty -Path "$appKey\SupportedTypes" -Name $ext -Value ''
}

# 3. Capabilities（让“设置 → 默认应用”里出现 FluentPhoto）
$capKey = "HKCU:\Software\FluentPhoto\Capabilities"
New-Item -Path "$capKey\FileAssociations" -Force | Out-Null
Set-ItemProperty -Path $capKey -Name 'ApplicationName' -Value 'FluentPhoto'
Set-ItemProperty -Path $capKey -Name 'ApplicationDescription' -Value 'Win11 风格的轻量图片查看器'
Set-ItemProperty -Path $capKey -Name 'ApplicationIcon' -Value "`"$exe`",0"
foreach ($ext in $exts) {
    Set-ItemProperty -Path "$capKey\FileAssociations" -Name $ext -Value $progId
}
Set-ItemProperty -Path 'HKCU:\Software\RegisteredApplications' -Name 'FluentPhoto' -Value 'Software\FluentPhoto\Capabilities'

# 4. 在每个扩展名的 OpenWithProgids 里登记
foreach ($ext in $exts) {
    $k = "HKCU:\Software\Classes\$ext\OpenWithProgids"
    New-Item -Path $k -Force | Out-Null
    New-ItemProperty -Path $k -Name $progId -Value '' -PropertyType String -Force | Out-Null
}

# 5. 通知资源管理器刷新
$sig = '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int eventId, int flags, IntPtr item1, IntPtr item2);'
$sh = Add-Type -MemberDefinition $sig -Name 'ShellNotify' -Namespace 'Win32' -PassThru
$sh::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Output 'FluentPhoto 文件关联已注册'
