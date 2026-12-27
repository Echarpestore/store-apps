// بيبني pos/printer-fix.cmd (ASCII + CRLF بس — العربي متخزن base64 عشان PowerShell 5 ميكسرهوش)
// التشغيل: node tools/build-printer-fix.js
'use strict';
const fs = require('fs'), path = require('path');
const T = s => "(T '" + Buffer.from(s, 'utf8').toString('base64') + "')";
const ps = `
$ErrorActionPreference = 'Continue'
function T($b) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b)) }
function Show-Box($text, $buttons, $icon) {
  Add-Type -AssemblyName System.Windows.Forms
  $o = [Windows.Forms.MessageBoxOptions]'RightAlign, RtlReading, DefaultDesktopOnly'
  [string][Windows.Forms.MessageBox]::Show($text, ${T('إصلاح الطابعات')}, $buttons, $icon, 'Button1', $o)
}
$virtual = 'pdf|xps|onenote|fax|anydesk|teamviewer'
$zebra = 'zebra|zdesigner|\\b(t?lp|gk|gx|gc|zd)[ -]?\\d{3,4}'
$rep = New-Object Collections.ArrayList
function Say($s) { [void]$rep.Add($s) }
function Get-Real { @(Get-WmiObject Win32_Printer | Where-Object { $_.Name -notmatch $virtual }) }

# 1) stop spooler, delete stuck jobs only, start again
Write-Host '[1/4] Clearing stuck print jobs...'
try { Stop-Service Spooler -Force -ErrorAction Stop } catch { Stop-Process -Name spoolsv -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
$dir = Join-Path $env:SystemRoot 'System32/spool/PRINTERS'
$jobs = @(Get-ChildItem $dir -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -match '^\\.(spl|shd|tmp)$' })
$n = @($jobs | Where-Object { $_.Extension -match 'spl' }).Count
$jobs | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }
Set-Service Spooler -StartupType Automatic -ErrorAction SilentlyContinue
Start-Service Spooler -ErrorAction SilentlyContinue
& sc.exe failure Spooler reset= 86400 actions= restart/5000/restart/5000/restart/30000 | Out-Null
Start-Sleep -Seconds 5
if ((Get-Service Spooler).Status -ne 'Running') {
  [void](Show-Box ${T('خدمة الطباعة في ويندوز مش راضية تشتغل.\nاعمل Restart للكمبيوتر وشغّل الملف ده تاني.')} 'OK' 'Error')
  return
}
if ($n -gt 0) { Say (${T('✅ اتمسح أوامر معلّقة: ')} + $n) } else { Say ${T('✅ خدمة الطباعة اشتغلت من جديد')} }

# 2) USB moved to another socket: Windows made "Name (Copy 1)". Point the old name at the live port.
Write-Host '[2/4] Checking USB ports...'
$all = Get-Real
foreach ($p in $all) {
  if (-not $p.WorkOffline) { continue }
  $rx = '^' + [regex]::Escape($p.Name) + ' \\(.*\\d+\\)$'
  $live = @($all | Where-Object { $_.Name -match $rx -and -not $_.WorkOffline -and $_.DriverName -eq $p.DriverName -and $_.PortName -ne $p.PortName })
  if ($live.Count -eq 1) {
    try { Set-Printer -Name $p.Name -PortName $live[0].PortName -ErrorAction Stop; Say (${T('✅ الكابل كان اتنقل لفتحة تانية واتظبط: ')} + $p.Name) } catch { }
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
if ($now.Count -eq 0) { Say ${T('❌ ويندوز مش شايف ولا طابعة — الكهربا وكابل الـUSB')} }
foreach ($p in $now) {
  if ($p.WorkOffline) { Say (${T('❌ مش متوصلة (الكهربا أو الكابل): ')} + $p.Name) }
  elseif ($was -contains $p.Name) { Say (${T('⚠️ كانت Offline ورجّعناها — لو مطبعتش يبقى الكهربا أو الكابل: ')} + $p.Name) }
  else { Say (${T('✅ جاهزة: ')} + $p.Name) }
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
  $q = ${T('طابعة الليبل فيها مشكلة (ليبلات فاضية أو كلام مش في مكانه)؟\n\nYes = تتظبط دلوقتي وهتطلّع كام ليبل فاضي\nNo = سيبها\n\n')} + $p.Name
  if ((Show-Box $q 'YesNo' 'Question') -ne 'Yes') { continue }
  if (-not ('RawPrn' -as [type])) { Add-Type -TypeDefinition $src }
  $cr = [string][char]13 + [char]10
  if ([RawPrn]::Send($p.Name, $cr + 'xa' + $cr + '~JC' + $cr)) { Say (${T('✅ اتبعت أمر الظبط لطابعة الليبل: ')} + $p.Name) } else { Say (${T('❌ طابعة الليبل مردتش: ')} + $p.Name) }
}
[void](Show-Box ((@($rep) -join [Environment]::NewLine) + [Environment]::NewLine + [Environment]::NewLine + ${T('افتح الكاشير ← 🩺 دكتور الطابعات ← «افحص وصلّح» وجرّب.')}) 'OK' 'Information')
`;
const cmd = `@echo off
title Printer Fix
set "PFIX=%~f0"
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath $env:PFIX -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:PFIX); $m='#PS'+'BEGIN'; Invoke-Expression $s.Substring($s.IndexOf($m))"
exit /b
#PSBEGIN`;
const out = (cmd + ps).replace(/\r?\n/g, '\r\n');
if(/[^\x00-\x7f]/.test(out)) throw new Error('لازم ASCII');
fs.writeFileSync(path.join(__dirname, '..', 'pos', 'printer-fix.cmd'), out);
