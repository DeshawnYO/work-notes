param([switch]$Apply)
$ErrorActionPreference='Stop'
$taskRoot=Split-Path -Parent $PSScriptRoot
$taskSource=Join-Path $taskRoot 'assets/brand/work-notes.ico'
$taskHash=(Get-FileHash -LiteralPath $taskSource -Algorithm SHA256).Hash.ToLowerInvariant()
$taskCache=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'WorkNotes/BrandIcons'
$taskNewIcon=Join-Path $taskCache ('work-notes-'+$taskHash.Substring(0,16)+'.ico')
$taskLinkPaths=@(
 (Join-Path ([Environment]::GetFolderPath('Desktop')) '工作笔记.lnk'),
 (Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Microsoft/Windows/Start Menu/Programs/工作笔记.lnk'),
 (Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Microsoft/Internet Explorer/Quick Launch/User Pinned/TaskBar/工作笔记.lnk')
)
$taskShell=New-Object -ComObject WScript.Shell
$taskItems=@()
foreach($taskLinkPath in $taskLinkPaths){
 if(!(Test-Path -LiteralPath $taskLinkPath)){continue}
 $taskShortcut=$taskShell.CreateShortcut($taskLinkPath)
 if([IO.Path]::GetFileName($taskShortcut.TargetPath) -ne '工作笔记.exe' -or !(Test-Path -LiteralPath $taskShortcut.TargetPath)){
  throw "快捷方式目标不符合预期，未修改：$taskLinkPath"
 }
 $taskItems+= [pscustomobject]@{Link=$taskLinkPath;Target=$taskShortcut.TargetPath;Arguments=$taskShortcut.Arguments;IconBefore=$taskShortcut.IconLocation;IconAfter=($taskNewIcon+',0');WorkingDirectory=$taskShortcut.WorkingDirectory}
}
if(!$Apply){[pscustomobject]@{Apply=$false;SourceHash=$taskHash;Icon=$taskNewIcon;Shortcuts=$taskItems}|ConvertTo-Json -Depth 4;exit}
if(!$taskItems.Count){throw '没有找到工作笔记快捷方式，未执行修改。'}
$taskBackupDir=Join-Path $taskRoot ('.local/icon-repairs/'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[guid]::NewGuid().ToString('N').Substring(0,6))
New-Item -ItemType Directory -Path $taskBackupDir,$taskCache -Force | Out-Null
Copy-Item -LiteralPath $taskSource -Destination $taskNewIcon -Force
if((Get-FileHash -LiteralPath $taskNewIcon -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskHash){throw '图标复制校验失败，尚未修改快捷方式。'}
$taskManifest=@();$taskIndex=0
foreach($taskItem in $taskItems){
 $taskBackup=Join-Path $taskBackupDir ($taskIndex.ToString()+'-工作笔记.lnk')
 Copy-Item -LiteralPath $taskItem.Link -Destination $taskBackup
 $taskManifest+= [pscustomobject]@{Link=$taskItem.Link;Backup=$taskBackup;IconBefore=$taskItem.IconBefore;IconAfter=$taskItem.IconAfter;Target=$taskItem.Target;TargetHash=(Get-FileHash -LiteralPath $taskItem.Target -Algorithm SHA256).Hash}
 $taskIndex++
}
$taskManifest|ConvertTo-Json -Depth 4|Set-Content -LiteralPath (Join-Path $taskBackupDir 'manifest.json') -Encoding utf8
try{
 foreach($taskItem in $taskItems){
  $taskShortcut=$taskShell.CreateShortcut($taskItem.Link);$taskShortcut.IconLocation=$taskItem.IconAfter;$taskShortcut.Save()
  $taskCheck=$taskShell.CreateShortcut($taskItem.Link)
  if($taskCheck.IconLocation -ne $taskItem.IconAfter -or $taskCheck.TargetPath -ne $taskItem.Target -or $taskCheck.Arguments -ne $taskItem.Arguments -or $taskCheck.WorkingDirectory -ne $taskItem.WorkingDirectory){throw '快捷方式校验失败'}
 }
}catch{
 foreach($taskEntry in $taskManifest){Copy-Item -LiteralPath $taskEntry.Backup -Destination $taskEntry.Link -Force}
 throw
}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WorkNotesIconRefresh {
 [DllImport("shell32.dll",CharSet=CharSet.Unicode)] public static extern void SHChangeNotify(uint action,uint flags,string path,IntPtr unused);
}
'@
# Notify only these files and their parent directories; no Explorer restart or global cache deletion.
[WorkNotesIconRefresh]::SHChangeNotify(0x2000,0x5,$taskNewIcon,[IntPtr]::Zero)
foreach($taskItem in $taskItems){
 [WorkNotesIconRefresh]::SHChangeNotify(0x2000,0x5,$taskItem.Link,[IntPtr]::Zero)
 [WorkNotesIconRefresh]::SHChangeNotify(0x1000,0x5,(Split-Path -Parent $taskItem.Link),[IntPtr]::Zero)
}
foreach($taskEntry in $taskManifest){if((Get-FileHash -LiteralPath $taskEntry.Target -Algorithm SHA256).Hash -ne $taskEntry.TargetHash){throw '程序文件在验证期间发生变化'}}
[pscustomobject]@{Apply=$true;SourceHash=$taskHash;Icon=$taskNewIcon;Backup=$taskBackupDir;ShortcutsVerified=$taskItems.Count;ExecutableUnchanged=$true;ExplorerRestarted=$false}|ConvertTo-Json -Depth 4
