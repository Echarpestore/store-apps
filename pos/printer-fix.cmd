@echo off
title Printer Fix
set "PFIX=%~f0"
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath $env:PFIX -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:PFIX); $m='#PS'+'BEGIN'; Invoke-Expression $s.Substring($s.IndexOf($m))"
exit /b
#PSBEGIN
$ErrorActionPreference = 'Continue'
function T($b) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b)) }
function Show-Box($text, $buttons, $icon) {
  Add-Type -AssemblyName System.Windows.Forms
  $o = [Windows.Forms.MessageBoxOptions]'RightAlign, RtlReading, DefaultDesktopOnly'
  [string][Windows.Forms.MessageBox]::Show($text, (T '2KXYtdmE2KfYrSDYp9mE2LfYp9io2LnYp9iq'), $buttons, $icon, 'Button1', $o)
}
$virtual = 'pdf|xps|onenote|fax|anydesk|teamviewer'
$zebra = 'zebra|zdesigner|\b(t?lp|gk|gx|gc|zd)[ -]?\d{3,4}'
$rep = New-Object Collections.ArrayList
function Say($s) { [void]$rep.Add($s) }
function Get-Real { @(Get-WmiObject Win32_Printer | Where-Object { $_.Name -notmatch $virtual }) }

# 1) stop spooler, delete stuck jobs only, start again
Write-Host '[1/4] Clearing stuck print jobs...'
try { Stop-Service Spooler -Force -ErrorAction Stop } catch { Stop-Process -Name spoolsv -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
$dir = Join-Path $env:SystemRoot 'System32/spool/PRINTERS'
$jobs = @(Get-ChildItem $dir -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -match '^\.(spl|shd|tmp)$' })
$n = @($jobs | Where-Object { $_.Extension -match 'spl' }).Count
$jobs | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }
Set-Service Spooler -StartupType Automatic -ErrorAction SilentlyContinue
Start-Service Spooler -ErrorAction SilentlyContinue
& sc.exe failure Spooler reset= 86400 actions= restart/5000/restart/5000/restart/30000 | Out-Null
Start-Sleep -Seconds 5
if ((Get-Service Spooler).Status -ne 'Running') {
  [void](Show-Box (T '2K7Yr9mF2Kkg2KfZhNi32KjYp9i52Kkg2YHZiiDZiNmK2YbYr9mI2LIg2YXYtCDYsdin2LbZitipINiq2LTYqti62YQuCtin2LnZhdmEIFJlc3RhcnQg2YTZhNmD2YXYqNmK2YjYqtixINmI2LTYutmR2YQg2KfZhNmF2YTZgSDYr9mHINiq2KfZhtmKLg==') 'OK' 'Error')
  return
}
if ($n -gt 0) { Say ((T '4pyFINin2KrZhdiz2K0g2KPZiNin2YXYsSDZhdi52YTZkdmC2Kk6IA==') + $n) } else { Say (T '4pyFINiu2K/ZhdipINin2YTYt9io2KfYudipINin2LTYqti62YTYqiDZhdmGINis2K/Zitiv') }

# 2) USB moved to another socket: Windows made "Name (Copy 1)". Point the old name at the live port.
Write-Host '[2/4] Checking USB ports...'
$all = Get-Real
foreach ($p in $all) {
  if (-not $p.WorkOffline) { continue }
  $rx = '^' + [regex]::Escape($p.Name) + ' \(.*\d+\)$'
  $live = @($all | Where-Object { $_.Name -match $rx -and -not $_.WorkOffline -and $_.DriverName -eq $p.DriverName -and $_.PortName -ne $p.PortName })
  if ($live.Count -eq 1) {
    try { Set-Printer -Name $p.Name -PortName $live[0].PortName -ErrorAction Stop; Say ((T '4pyFINin2YTZg9in2KjZhCDZg9in2YYg2KfYqtmG2YLZhCDZhNmB2KrYrdipINiq2KfZhtmK2Kkg2YjYp9iq2LjYqNi3OiA=') + $p.Name) } catch { }
  }
}

# 3) resume + online + no USB sleep
Write-Host '[3/4] Bringing printers online...'
$was = @()
foreach ($p in Get-Real) {
  try { [void]$p.Resume() } catch { }
  if ($p.WorkOffline) { if (@($all | Where-Object { $_.Name -eq $p.Name -and $_.WorkOffline }).Count) { $was += $p.Name }; try { $p.WorkOffline = $false; [void]$p.Put() } catch { } }
}
foreach ($m in '/setacvalueindex', '/setdcvalueindex') {
  & powercfg.exe $m SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0 | Out-Null
}
& powercfg.exe /setactive SCHEME_CURRENT | Out-Null
Start-Sleep -Seconds 2
$now = Get-Real
if ($now.Count -eq 0) { Say (T '4p2MINmI2YrZhtiv2YjYsiDZhdi0INi02KfZitmBINmI2YTYpyDYt9in2KjYudipIOKAlCDYp9mE2YPZh9ix2KjYpyDZiNmD2KfYqNmEINin2YTZgFVTQg==') }
foreach ($p in $now) {
  if ($p.WorkOffline) { Say ((T '4p2MINmF2LQg2YXYqtmI2LXZhNipICjYp9mE2YPZh9ix2KjYpyDYo9mIINin2YTZg9in2KjZhCk6IA==') + $p.Name) }
  elseif ($was -contains $p.Name) { Say ((T '4pqg77iPINmD2KfZhtiqIE9mZmxpbmUg2YjYsdis2ZHYudmG2KfZh9inIOKAlCDZhNmIINmF2LfYqNi52KrYtCDZitio2YLZiSDYp9mE2YPZh9ix2KjYpyDYo9mIINin2YTZg9in2KjZhDog') + $p.Name) }
  else { Say ((T '4pyFINis2KfZh9iy2Kk6IA==') + $p.Name) }
}

# 4) label printer: auto sense (EPL "xa" for old LP/TLP, ZPL "~JC" for the rest)
Write-Host '[4/4] Label printer...'
$src = @'
using System; using System.Runtime.InteropServices;
public class RawPrn {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public class DI { public string N; public string O; public string T; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinterW(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinterW(IntPtr h, int l, [In] DI d);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] b, int c, out int w);
  [DllImport("winspool.drv")] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv")] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv")] static extern bool ClosePrinter(IntPtr h);
  public static bool Send(string name, string s) {
    IntPtr h; int w = 0; bool ok = false; byte[] b = System.Text.Encoding.ASCII.GetBytes(s);
    if (!OpenPrinterW(name, out h, IntPtr.Zero)) return false;
    DI d = new DI(); d.N = "calibrate"; d.T = "RAW";
    if (StartDocPrinterW(h, 1, d) != 0) { if (StartPagePrinter(h)) { ok = WritePrinter(h, b, b.Length, out w); EndPagePrinter(h); } EndDocPrinter(h); }
    ClosePrinter(h); return ok && w == b.Length;
  }
}
'@
$z = @($now | Where-Object { $_.Name -match $zebra -and -not $_.WorkOffline } | Sort-Object PortName -Unique)
foreach ($p in $z) {
  $q = (T '2LfYp9io2LnYqSDYp9mE2YTZitio2YQg2YHZitmH2Kcg2YXYtNmD2YTYqSAo2YTZitio2YTYp9iqINmB2KfYttmK2Kkg2KPZiCDZg9mE2KfZhSDZhdi0INmB2Yog2YXZg9in2YbZhynYnwoKWWVzID0g2KrYqti42KjYtyDYr9mE2YjZgtiq2Yog2YjZh9iq2LfZhNmR2Lkg2YPYp9mFINmE2YrYqNmEINmB2KfYttmKCk5vID0g2LPZitio2YfYpwoK') + $p.Name
  if ((Show-Box $q 'YesNo' 'Question') -ne 'Yes') { continue }
  if (-not ('RawPrn' -as [type])) { Add-Type -TypeDefinition $src }
  $cr = [string][char]13 + [char]10
  if ([RawPrn]::Send($p.Name, $cr + 'xa' + $cr + '~JC' + $cr)) { Say ((T '4pyFINin2KrYqNi52Kog2KPZhdixINin2YTYuNio2Lcg2YTYt9in2KjYudipINin2YTZhNmK2KjZhDog') + $p.Name) } else { Say ((T '4p2MINi32KfYqNi52Kkg2KfZhNmE2YrYqNmEINmF2LHYr9iq2LQ6IA==') + $p.Name) }
}
[void](Show-Box ((@($rep) -join [Environment]::NewLine) + [Environment]::NewLine + [Environment]::NewLine + (T '2KfZgdiq2K0g2KfZhNmD2KfYtNmK2LEg4oaQIPCfqbog2K/Zg9iq2YjYsSDYp9mE2LfYp9io2LnYp9iqIOKGkCDCq9in2YHYrdi1INmI2LXZhNmR2K3CuyDZiNis2LHZkdioLg==')) 'OK' 'Information')
