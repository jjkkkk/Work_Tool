"""Windows UI Automation. Enumerate Chrome/Whale browser tabs without reading cookies."""
import json
import subprocess
import os
from pathlib import Path

SCRIPT=r"""
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new()
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$ae=[Windows.Automation.AutomationElement]
$scope=[Windows.Automation.TreeScope]
$tab=New-Object Windows.Automation.PropertyCondition($ae::ControlTypeProperty,[Windows.Automation.ControlType]::TabItem)
$apps=@(Get-Process chrome,whale,msedge -ErrorAction SilentlyContinue | ForEach-Object {$_.Id})
$rows=@()
foreach($w in $ae::RootElement.FindAll($scope::Children,[Windows.Automation.Condition]::TrueCondition)){
  try {
    if($apps -notcontains $w.Current.ProcessId -or $w.Current.ClassName -notlike 'Chrome_WidgetWin*'){continue}
    $hwnd=$w.Current.NativeWindowHandle
    foreach($t in $w.FindAll($scope::Descendants,$tab)){
      $id=$t.GetRuntimeId() -join '.'
      $s=$t.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
      if($env:WT_TAB){
        if($env:WT_TAB -eq "$hwnd/$id" -and $env:WT_NAME -ceq $t.Current.Name){
          $s.Select()
          if($s.Current.IsSelected){$rows+=@{handle=$hwnd}}
        }
      } else {
        $rows+=@{key="$hwnd/$id";name=$t.Current.Name;selected=$s.Current.IsSelected;handle=$hwnd}
      }
    }
  } catch {}
}
ConvertTo-Json -InputObject $rows -Compress
"""


def tabs(item=None):
    env=dict(os.environ,WT_TAB='',WT_NAME='')
    if item:
        env.update(WT_TAB=item['key'],WT_NAME=item['name'])
    exe=Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe'
    data=subprocess.check_output([str(exe),'-NoProfile','-NonInteractive','-Command',SCRIPT],
            env=env,stderr=subprocess.DEVNULL,timeout=14,creationflags=subprocess.CREATE_NO_WINDOW)
    return json.loads(data.decode('utf-8-sig'))


def activate(item):
    import ctypes
    user=ctypes.windll.user32
    hwnd=item['handle']
    if user.IsIconic(hwnd):
        user.ShowWindow(hwnd,9)
    matches=tabs(item)
    if not matches or matches[0]['handle']!=hwnd:
        return False
    user.SetForegroundWindow(hwnd)
    return user.GetForegroundWindow()==hwnd
