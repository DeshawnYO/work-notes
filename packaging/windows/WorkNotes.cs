using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly:System.Reflection.AssemblyTitle("Puppy Assistant")]
[assembly:System.Reflection.AssemblyProduct("Puppy Assistant")]
[assembly:System.Reflection.AssemblyInformationalVersion("__PRODUCT_VERSION__")]
[assembly:System.Reflection.AssemblyVersion("2.0.0.0")]
[assembly:System.Reflection.AssemblyFileVersion("2.0.0.0")]

internal static class Program {
    internal static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    internal static string Root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
    internal static string Backend = Path.Combine(Root,"backend");
    internal static string ConfigRoot;
    internal static EventWaitHandle WakeSignal;
    internal static string PendingUpdateInstaller = null;
    internal static Dictionary<string,string> Flags = new Dictionary<string,string>();
    internal static string Quote(string value) { int tails=value.Length-value.TrimEnd('\\').Length;return "\"" + value.Substring(0,value.Length-tails).Replace("\"","\\\"")+new string('\\',tails*2)+"\""; }
    internal static string Flag(string key,string fallback="") { return Flags.ContainsKey(key)?Flags[key]:fallback; }
    internal static void Trace(string value) {if(Flag("qa")=="")return;Directory.CreateDirectory(ConfigRoot);File.AppendAllText(Path.Combine(ConfigRoot,"qa-lifecycle.log"),DateTime.Now.ToString("O")+" pid="+Process.GetCurrentProcess().Id+" "+value+Environment.NewLine);}
    internal static void ResetFloatingLog() {try{if(string.IsNullOrEmpty(ConfigRoot))return;Directory.CreateDirectory(ConfigRoot);File.WriteAllText(Path.Combine(ConfigRoot,"floating-pet.log"),DateTime.Now.ToString("O")+" pid="+Process.GetCurrentProcess().Id+" session-start version="+Application.ProductVersion+Environment.NewLine,Encoding.UTF8);}catch{}}
    internal static void LogFloating(string value) {try{if(string.IsNullOrEmpty(ConfigRoot))return;Directory.CreateDirectory(ConfigRoot);File.AppendAllText(Path.Combine(ConfigRoot,"floating-pet.log"),DateTime.Now.ToString("O")+" pid="+Process.GetCurrentProcess().Id+" "+value+Environment.NewLine,Encoding.UTF8);}catch{}}
    internal static Icon AppIcon { get { return new Icon(Path.Combine(Root,"work-notes.ico")); } }
    internal static void SaveLocation(string path) {
        Directory.CreateDirectory(ConfigRoot);
        string file=Path.Combine(ConfigRoot,"location.json"), temp=file+".tmp";
        File.WriteAllText(temp,Json.Serialize(new Dictionary<string,string>{{"data_dir",path}}),new UTF8Encoding(false));
        if(File.Exists(file))File.Replace(temp,file,null);else File.Move(temp,file);
    }
    internal static string LoadLocation() {
        string path=Path.Combine(ConfigRoot,"location.json");
        if(!File.Exists(path))return null;
        return Json.Deserialize<Dictionary<string,string>>(File.ReadAllText(path))["data_dir"];
    }
    internal static Task<Dictionary<string,object>> Storage(string action,string target,string source=null) {
        return Task.Run(()=>{
            ProcessStartInfo start=new ProcessStartInfo(Path.Combine(Backend,"runtime","python.exe"));
            start.Arguments="-s -E -B -X utf8 "+Quote(Path.Combine(Backend,"data_storage.py"))+" "+action+" --target "+Quote(target)+(source==null?"":" --source "+Quote(source));
            start.WorkingDirectory=Backend;start.UseShellExecute=false;start.CreateNoWindow=true;
            start.RedirectStandardOutput=true;start.RedirectStandardError=true;start.StandardOutputEncoding=Encoding.UTF8;start.StandardErrorEncoding=Encoding.UTF8;
            start.EnvironmentVariables["PERSONAL_WORKBENCH_DATA_DIR"]=target;
            using(Process process=Process.Start(start)) {
                var errors=process.StandardError.ReadToEndAsync();string output=process.StandardOutput.ReadToEnd();process.WaitForExit();
                if(process.ExitCode!=0) {
                    try { var fail=Json.Deserialize<Dictionary<string,object>>(output);throw new ApplicationException(Convert.ToString(fail["error"])); }
                    catch(ArgumentException) { throw new ApplicationException("数据检查未完成："+errors.Result); }
                }
                return Json.Deserialize<Dictionary<string,object>>(output);
            }
        });
    }
    [STAThread] static void Main(string[] args) {
        Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        string markdownPath=MarkdownArgument(args);
        foreach(string arg in args) { if(!arg.StartsWith("--"))continue;int at=arg.IndexOf('=');Flags[arg.Substring(2,at<0?arg.Length-2:at-2)]=at<0?"1":arg.Substring(at+1); }
        ConfigRoot=Flag("config-dir",Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"WorkNotes"));
        if(Flag("wait")!="")Thread.Sleep(2000);
        // An installation owns one UI/backend; a second click brings that UI forward.
        string defaultConfig=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"WorkNotes");
        string mutexId=Path.GetFullPath(ConfigRoot).Equals(Path.GetFullPath(defaultConfig),StringComparison.OrdinalIgnoreCase)?"Local\\WorkNotes-Desktop":"Local\\WorkNotes-"+Convert.ToBase64String(Encoding.UTF8.GetBytes(Path.GetFullPath(ConfigRoot).ToLowerInvariant())).Replace('/','_').Replace('+','_');
        bool created;
        using(Mutex mutex=new Mutex(true,mutexId,out created)) {
            Trace("mutex="+mutexId+" created="+created);
            if(!created) {
                if(Flag("startup")==""){
                    QueueMarkdown(markdownPath);
                    try{using(EventWaitHandle signal=EventWaitHandle.OpenExisting(mutexId+"-Wake")){signal.Set();}}
                    catch(WaitHandleCannotBeOpenedException){Native.PostMessage(Native.HWND_BROADCAST,Native.ShowMessage,IntPtr.Zero,IntPtr.Zero);}
                }
                return;
            }
            WakeSignal=new EventWaitHandle(false,EventResetMode.AutoReset,mutexId+"-Wake");
            try {
                if(Flag("qa-wizard")!="") {
                    using(SetupForm setup=new SetupForm()) { setup.Show();Application.DoEvents();using(Bitmap bitmap=new Bitmap(setup.Width,setup.Height)) { setup.DrawToBitmap(bitmap,new Rectangle(0,0,bitmap.Width,bitmap.Height));bitmap.Save(Flag("qa-wizard")); }setup.Close(); }
                    return;
                }
                string data=Flag("data-dir");
                if(data=="") {
                    try { data=LoadLocation(); }
                    catch(Exception) { MessageBox.Show("保存的数据位置无法读取，请重新选择已有数据目录。","Puppy Assistant"); }
                }
                if(!string.IsNullOrEmpty(data)) {
                    try { Storage("inspect",data).GetAwaiter().GetResult(); }
                    catch(Exception ex) { if(Flag("qa")!=""||Flag("startup")!="")throw;MessageBox.Show(ex.Message+"\n请重新选择已有数据，原记录不会被清空。","Puppy Assistant");data=null; }
                }
                if(string.IsNullOrEmpty(data)||Flag("setup")!="") {
                    if(Flag("startup")!="")return;
                    using(SetupForm setup=new SetupForm()) { if(setup.ShowDialog()!=DialogResult.OK)return;data=setup.DataPath; }
                }
                SaveLocation(data);
                QueueMarkdown(markdownPath);
                Application.Run(new NotebookForm(data));
            } catch(Exception ex) {
                Directory.CreateDirectory(ConfigRoot);File.AppendAllText(Path.Combine(ConfigRoot,"startup-error.log"),DateTime.Now+" "+ex+Environment.NewLine);
                if(Flag("qa")!=""||Flag("startup")!=""){Environment.ExitCode=1;return;}
                MessageBox.Show("Puppy Assistant 未能打开："+ex.Message+"\n可查看："+Path.Combine(ConfigRoot,"startup-error.log"),"Puppy Assistant",MessageBoxButtons.OK,MessageBoxIcon.Error);
            }
        }
        if(!string.IsNullOrEmpty(PendingUpdateInstaller)&&File.Exists(PendingUpdateInstaller)) {
            try {
                Process.Start(new ProcessStartInfo(PendingUpdateInstaller,"/SILENT /CLOSEAPPLICATIONS /NORESTART"){UseShellExecute=true});
            } catch(Exception ex) {
                MessageBox.Show("无法启动更新安装包："+ex.Message+"\n请手动运行："+PendingUpdateInstaller,"Puppy Assistant",MessageBoxButtons.OK,MessageBoxIcon.Error);
            }
        }
    }
    static string MarkdownArgument(string[] args){
        int index=Array.IndexOf(args,"--open-markdown");
        string path=index>=0&&index+1<args.Length?args[index+1]:args.FirstOrDefault(arg=>!arg.StartsWith("--"));
        if(string.IsNullOrEmpty(path))return null;
        try{return string.Equals(Path.GetExtension(path),".md",StringComparison.OrdinalIgnoreCase)?Path.GetFullPath(path):null;}
        catch(ArgumentException){return null;}
        catch(NotSupportedException){return null;}
        catch(IOException){return null;}
    }
    internal static string OpenQueue { get { return Path.Combine(ConfigRoot,"open-markdown"); } }
    static void QueueMarkdown(string path){
        if(path==null)return;
        try{
            Directory.CreateDirectory(OpenQueue);
            string temporary=Path.Combine(OpenQueue,Guid.NewGuid().ToString("N")+".tmp");
            File.WriteAllText(temporary,path,Encoding.UTF8);
            File.Move(temporary,Path.ChangeExtension(temporary,".request"));
        }catch(IOException){MessageBox.Show("暂时无法将 Markdown 文件交给 Puppy Assistant。","Puppy Assistant");}
        catch(UnauthorizedAccessException){MessageBox.Show("无法访问 Puppy Assistant 的本机配置目录。","Puppy Assistant");}
    }
}

internal class SetupForm:Form {
    RadioButton create,reuse,migrate;
    TextBox target,source;
    Button confirm;
    Label status,sourceLabel;
    Button sourceBrowse;
    internal string DataPath;bool saving=false;
    internal SetupForm() {
        Text="欢迎使用 Puppy Assistant";Icon=Program.AppIcon;ClientSize=new Size(610,465);FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;MinimizeBox=false;StartPosition=FormStartPosition.CenterScreen;
        Font=new Font("Microsoft YaHei UI",10);BackColor=Color.FromArgb(245,247,250);
        Label title=new Label{Text="把日常工作交给你的本机搭子",Font=new Font(Font.FontFamily,20),Location=new Point(30,24),AutoSize=true};Controls.Add(title);
        Controls.Add(new Label{Text="先选择数据位置。升级和卸载程序后，历史记录仍会保留。",Location=new Point(32,75),Size=new Size(550,25)});
        create=new RadioButton{Text="创建新工作空间",Location=new Point(32,123),AutoSize=true,Checked=true};
        reuse=new RadioButton{Text="打开已有数据",Location=new Point(224,123),AutoSize=true};
        migrate=new RadioButton{Text="迁移旧工作台数据",Location=new Point(394,123),AutoSize=true};Controls.AddRange(new Control[]{create,reuse,migrate});
        Controls.Add(new Label{Text="数据存储文件夹",Location=new Point(32,179),AutoSize=true});
        target=new TextBox{Location=new Point(32,207),Size=new Size(443,29),Text=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),"Puppy Assistant 数据")};
        Button browse=new Button{Text="选择…",Location=new Point(486,205),Size=new Size(89,31)};browse.Click+=(s,e)=>Browse(target);Controls.AddRange(new Control[]{target,browse});
        sourceLabel=new Label{Text="旧工作台的 data 文件夹（包含 workbench.sqlite3）",Location=new Point(32,250),AutoSize=true,Visible=false};
        source=new TextBox{Location=new Point(32,278),Size=new Size(443,29),Visible=false};
        sourceBrowse=new Button{Text="选择…",Location=new Point(486,276),Size=new Size(89,31),Visible=false};sourceBrowse.Click+=(s,e)=>Browse(source);Controls.AddRange(new Control[]{sourceLabel,source,sourceBrowse});
        status=new Label{Location=new Point(32,326),Size=new Size(540,70),ForeColor=Color.FromArgb(100,116,139),Text="记录、草稿、图片与备份保存在数据目录。正式 Word 归档到项目文件夹。"};Controls.Add(status);
        confirm=new Button{Text="开始使用",Location=new Point(434,413),Size=new Size(140,34),BackColor=Color.FromArgb(37,99,235),ForeColor=Color.White,FlatStyle=FlatStyle.Flat};
        Button cancel=new Button{Text="稍后再说",Location=new Point(315,413),Size=new Size(105,34),DialogResult=DialogResult.Cancel};Controls.AddRange(new Control[]{confirm,cancel});CancelButton=cancel;
        create.CheckedChanged+=(s,e)=>Mode();reuse.CheckedChanged+=(s,e)=>Mode();migrate.CheckedChanged+=(s,e)=>Mode();
        confirm.Click+=async(s,e)=>{
            saving=true;confirm.Enabled=false;cancel.Enabled=false;create.Enabled=reuse.Enabled=migrate.Enabled=false;
            try {
                if(string.IsNullOrWhiteSpace(target.Text))throw new ApplicationException("请选择数据存储文件夹");
                if(migrate.Checked&&string.IsNullOrWhiteSpace(source.Text))throw new ApplicationException("请选择旧工作台数据来源");
                status.Text=migrate.Checked?"正在生成快照并迁移，请勿关闭窗口；旧数据和项目原文件保留。":"正在检查数据目录…";
                UseWaitCursor=true;var result=await Program.Storage(migrate.Checked?"migrate":reuse.Checked?"inspect":"create",target.Text.Trim(),migrate.Checked?source.Text.Trim():null);
                DataPath=Convert.ToString(result["data_dir"]);saving=false;DialogResult=DialogResult.OK;Close();
            }catch(Exception ex){status.Text=ex.Message;MessageBox.Show(this,ex.Message,"请选择合适的数据位置",MessageBoxButtons.OK,MessageBoxIcon.Information);}
            finally{saving=false;UseWaitCursor=false;confirm.Enabled=true;cancel.Enabled=true;create.Enabled=reuse.Enabled=migrate.Enabled=true;}
        };
        FormClosing+=(s,e)=>{if(saving)e.Cancel=true;};
    }
    void Mode(){sourceLabel.Visible=source.Visible=sourceBrowse.Visible=migrate.Checked;status.Text=migrate.Checked?"迁移记录、设置和历史备份，保留原项目关联；不会删除旧数据。":reuse.Checked?"打开已有历史数据，不会清空或覆盖。":"只存放记录、目标、报告、设置和备份。项目继续关联原文件夹。";}
    void Browse(TextBox input){using(FolderBrowserDialog picker=new FolderBrowserDialog()){picker.Description="选择 Puppy Assistant 数据文件夹";if(Directory.Exists(input.Text))picker.SelectedPath=input.Text;if(picker.ShowDialog(this)==DialogResult.OK)input.Text=picker.SelectedPath;}}
}

internal class NotebookForm:Form {
    WebView2 web=new WebView2();NotifyIcon tray;ToolStripMenuItem trayFloatItem;Process backend;string data,url,token;bool exiting=false;System.Windows.Forms.Timer qaTimer;
    CoreWebView2Environment webEnv;FloatingWidgetHost floatingHost;
    RegisteredWaitHandle wakeWait;
    bool markdownReady;
    protected override CreateParams CreateParams {
        get {
            var cp=base.CreateParams;
            // Keep the custom title bar, but let the shell minimize and restore this top-level window.
            cp.Style|=0x00040000|0x00080000|0x00020000|0x00010000; // WS_THICKFRAME, WS_SYSMENU, WS_MINIMIZEBOX, WS_MAXIMIZEBOX
            return cp;
        }
    }
    internal string PortraitFolder { get { return Path.Combine(data,"portraits"); } }
    internal NotebookForm(string dataPath) {
        data=dataPath;Text="Puppy Assistant V"+Application.ProductVersion;Icon=Program.AppIcon;
        Rectangle work=Screen.FromPoint(Cursor.Position).WorkingArea;
        StartPosition=FormStartPosition.Manual;
        MinimumSize=new Size(Math.Min(820,work.Width),Math.Min(600,work.Height));
        Bounds=FitToWorkArea(work,new Size(1420,950));
        FormBorderStyle=FormBorderStyle.None;BackColor=Color.FromArgb(246,248,247);
        if(Program.Flag("startup")!=""){Opacity=0;ShowInTaskbar=false;}
        if(Program.Flag("qa")!=""){StartPosition=FormStartPosition.Manual;Location=new Point(-20000,-20000);}
        wakeWait=ThreadPool.RegisterWaitForSingleObject(Program.WakeSignal,(s,t)=>{Program.Trace("wake received");if(!IsDisposed&&IsHandleCreated)BeginInvoke((Action)WakeNotebook);},null,-1,false);
        web.Dock=DockStyle.Fill;Controls.Add(web);
        ContextMenuStrip trayMenu=new ContextMenuStrip();
        trayMenu.Items.Add("打开 Puppy Assistant",null,(s,e)=>ShowNotebook());
        trayFloatItem=new ToolStripMenuItem("显示桌面悬浮窗"){Checked=true};
        trayFloatItem.Click+=(s,e)=>{if(floatingHost!=null)floatingHost.SetEnabledFromMenu(!trayFloatItem.Checked);};
        trayMenu.Items.Add(trayFloatItem);
        trayMenu.Items.Add("召回桌面伙伴到当前屏幕",null,(s,e)=>{if(floatingHost!=null)floatingHost.RecallToActiveScreen(true);});
        trayMenu.Items.Add("打开数据文件夹",null,(s,e)=>Process.Start(new ProcessStartInfo(data){UseShellExecute=true}));
        trayMenu.Items.Add("切换数据位置…",null,async(s,e)=>await SwitchData());
        trayMenu.Items.Add("退出 Puppy Assistant",null,async(s,e)=>await ExitNotebook());
        tray=new NotifyIcon{Icon=Icon,Text="Puppy Assistant",ContextMenuStrip=trayMenu,Visible=Program.Flag("qa")==""};tray.DoubleClick+=(s,e)=>ShowNotebook();
        Shown+=async(s,e)=>{
            bool startup=Program.Flag("startup")!="";
            if(startup){Hide();Opacity=1;ShowInTaskbar=true;}
            bool failed=false;
            try { await StartNotebook(); }
            catch(Exception ex){
                Directory.CreateDirectory(Program.ConfigRoot);
                File.AppendAllText(Path.Combine(Program.ConfigRoot,"startup-error.log"),ex+Environment.NewLine);
                if(Program.Flag("qa")==""&&!startup)MessageBox.Show(this,ex.Message,"打开 Puppy Assistant 失败",MessageBoxButtons.OK,MessageBoxIcon.Error);
                Environment.ExitCode=1;failed=true;
            }
            if(failed)await ExitNotebook(true);
        };
        FormClosing+=(s,e)=>{Program.Trace("closing reason="+e.CloseReason+" exiting="+exiting);if(!exiting&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;Hide();if(Program.Flag("qa")==""){tray.ShowBalloonTip(2200,"Puppy Assistant 在后台运行","双击托盘图标可重新打开，右键可完整退出。",ToolTipIcon.Info);}}};
        FormClosed+=(s,e)=>{if(exiting)return;wakeWait.Unregister(null);if(floatingHost!=null){floatingHost.Dispose();floatingHost=null;}tray.Visible=false;tray.Dispose();web.Dispose();if(backend!=null){try{if(!backend.HasExited)backend.Kill();}catch(InvalidOperationException){}finally{backend.Dispose();backend=null;}}};
    }
    static Rectangle FitToWorkArea(Rectangle work, Size size){
        int w=Math.Min(size.Width,Math.Max(820,work.Width-48)),h=Math.Min(size.Height,Math.Max(600,work.Height-48));
        w=Math.Min(w,work.Width);h=Math.Min(h,work.Height);
        return new Rectangle(work.Left+(work.Width-w)/2,work.Top+(work.Height-h)/2,w,h);
    }
    [StructLayout(LayoutKind.Sequential)]
    struct MinMaxInfo {public Point reserved,maxSize,maxPosition,minTrack,maxTrack;}
    internal static Rectangle LocalWorkArea(Rectangle monitor, Rectangle work){
        return new Rectangle(work.Left-monitor.Left,work.Top-monitor.Top,work.Width,work.Height);
    }
    void RecoverWindow(){
        if(IsDisposed || !Visible || WindowState==FormWindowState.Minimized)return;
        var title=new Rectangle(Left,Top,Width,Math.Min(44,Height));
        if(Screen.AllScreens.Any(sc=>{Rectangle r=Rectangle.Intersect(sc.WorkingArea,title);return r.Width>=160 && r.Height>=24;}))return;
        bool maximized=WindowState==FormWindowState.Maximized;
        if(maximized)WindowState=FormWindowState.Normal;
        Bounds=FitToWorkArea(Screen.FromPoint(Cursor.Position).WorkingArea,Size);
        if(maximized)WindowState=FormWindowState.Maximized;
    }
    internal static int ResizeHit(Point p,Size size,int depth){
        if(p.X<0||p.Y<0||p.X>=size.Width||p.Y>=size.Height)return 0;
        int right=size.Width-1-p.X, bottom=size.Height-1-p.Y, corner=depth*3;
        if(Math.Min(Math.Min(p.X,right),Math.Min(p.Y,bottom))>=depth)return 0;
        if(p.Y<corner && p.X<corner)return 13;
        if(p.Y<corner && right<corner)return 14;
        if(bottom<corner && p.X<corner)return 16;
        if(bottom<corner && right<corner)return 17;
        return p.X<depth?10:right<depth?11:p.Y<depth?12:15;
    }
    protected override void WndProc(ref Message message){
        // Keep the custom title bar without sacrificing native modal sizing, cursors or snap.
        if(message.Msg==0x84 && WindowState==FormWindowState.Normal){
            long xy=message.LParam.ToInt64();
            Point client=new Point(unchecked((short)xy)-Left,unchecked((short)(xy>>16))-Top);
            int hit=ResizeHit(client,Size,Math.Max(6,(Width-ClientSize.Width)/2));
            if(hit!=0){message.Result=new IntPtr(hit);return;}
        }
        bool restoring=message.Msg==0x0112 && (message.WParam.ToInt64()&0xfff0)==0xf120 && Native.IsIconic(message.HWnd);
        if(message.Msg==Native.ShowMessage)WakeNotebook();
        else if(message.Msg==0x0016 /* WM_ENDSESSION */ && message.WParam!=IntPtr.Zero){exiting=true;}
        base.WndProc(ref message);
        if(restoring){
            RestoreNotebook();
        }else if(message.Msg==0x0006 && (message.WParam.ToInt64()&0xffff)!=0 && Native.IsIconic(message.HWnd)){
            // Some shell activations of a borderless window arrive without SC_RESTORE.
            BeginInvoke((Action)(()=>{if(!IsDisposed&&Visible&&IsHandleCreated&&Native.IsIconic(Handle))RestoreNotebook();}));
        }else if(message.Msg==0x0024 && message.LParam!=IntPtr.Zero){ // WM_GETMINMAXINFO
            // USER32 adds the monitor origin. Only supply the taskbar inset and usable size.
            Screen screen=Screen.FromHandle(message.HWnd);
            Rectangle area=LocalWorkArea(screen.Bounds,screen.WorkingArea);
            var limits=(MinMaxInfo)Marshal.PtrToStructure(message.LParam,typeof(MinMaxInfo));
            limits.maxSize=new Point(area.Width,area.Height);
            limits.maxPosition=area.Location;
            limits.minTrack=new Point(Math.Min(820,area.Width),Math.Min(600,area.Height));
            Marshal.StructureToPtr(limits,message.LParam,false);
            message.Result=IntPtr.Zero;
        }else if(message.Msg==0x007e && IsHandleCreated && !IsDisposed){ // WM_DISPLAYCHANGE
            BeginInvoke((Action)RecoverWindow);
        }
    }
    void PublishWindowState(){if(web.CoreWebView2!=null)web.CoreWebView2.PostWebMessageAsJson("{\"type\":\"window-state\",\"maximized\":"+(WindowState==FormWindowState.Maximized?"true":"false")+"}");}
    void ToggleMaximize(){
        WindowState=WindowState==FormWindowState.Maximized?FormWindowState.Normal:FormWindowState.Maximized;
        RecoverWindow();
        PublishWindowState();
    }
    async void CheckPartnerSwitch(){
        bool allowed=false;
        try{allowed=floatingHost==null||!await floatingHost.HasUnsentChat();}
        catch(Exception){Program.LogFloating("cannot check pending reply");}
        finally{NotifyMainWeb(new {type="partner-check",allowed=allowed});}
    }
    internal void NotifyMainWeb(object payload){if(!IsDisposed&&web.CoreWebView2!=null)web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(payload));}
    void WakeNotebook(){ShowNotebook();DeliverMarkdownRequests();}
    void DeliverMarkdownRequests(){
        if(!markdownReady||!Directory.Exists(Program.OpenQueue))return;
        try{
            foreach(string file in Directory.GetFiles(Program.OpenQueue,"*.request").OrderBy(File.GetCreationTimeUtc)){
                var entry=new FileInfo(file);
                if(entry.Length<=131072){
                    string path=File.ReadAllText(file,Encoding.UTF8);
                    NotifyMainWeb(new {type="open-markdown",path=path});
                }
                File.Delete(file);
            }
        }catch(IOException){Program.Trace("Markdown open request could not be read");}
        catch(UnauthorizedAccessException){Program.Trace("Markdown open request access denied");}
    }
    internal void SyncTrayFloatState(bool enabled){if(trayFloatItem!=null)trayFloatItem.Checked=enabled;}
    internal void OpenMainAt(string targetPage){
        ShowNotebook();
        if(web.CoreWebView2==null)return;
        if(targetPage=="companion-memory"||targetPage=="companion-models")NotifyMainWeb(new {type="open-"+targetPage});
        else if(targetPage=="floating-settings")NotifyMainWeb(new {type="open-floating-settings"});
        else if(!string.IsNullOrEmpty(targetPage))web.ExecuteScriptAsync("if(typeof page==='function')page('"+targetPage.Replace("'","")+"');");
    }
    [System.Runtime.InteropServices.DllImport("shell32.dll")]
    static extern int SHQueryUserNotificationState(out int state);
    DateTime puppyLastNotice=DateTime.MinValue;
    bool printingNote;
    bool applyingUpdate;
    void WindowCommand(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        // Only the exact local application origin may operate this native window.
        Uri source;if(!Uri.TryCreate(e.Source,UriKind.Absolute,out source)||source.GetLeftPart(UriPartial.Authority)!=url)return;
        string command;try{command=e.TryGetWebMessageAsString();}catch(ArgumentException){return;}
        if(command!=null && command.StartsWith("puppy-notice:",StringComparison.Ordinal)){
            int count, mode;
            if(Program.Flag("qa")=="" && tray!=null && !Visible && int.TryParse(command.Substring(13),out count)
                && count>0 && (DateTime.Now-puppyLastNotice).TotalMinutes>=60
                && SHQueryUserNotificationState(out mode)==0 && mode==5){
                tray.ShowBalloonTip(2800,"Puppy Assistant","我给你留了 "+count+" 条小提醒。忙完了点点我，咱们一起看。",ToolTipIcon.Info);
                puppyLastNotice=DateTime.Now;
            }
        }
        else if(command=="minimize")Native.ShowWindow(Handle,6); // SW_MINIMIZE
        else if(command=="maximize")ToggleMaximize();
        else if(command=="close")Close(); // Existing close-to-tray behavior preserves live drafts.
        else if(command=="companion-happy"){if(floatingHost!=null)floatingHost.ReplyReaction();}
        else if(command=="partner-check")CheckPartnerSwitch();
        else if(command=="floating-sync"){if(floatingHost!=null)BeginInvoke((Action)(()=>floatingHost.SyncFromBackend()));}
        else if(command=="floating-reset-position"){if(floatingHost!=null)BeginInvoke((Action)(()=>floatingHost.ResetPosition()));}
        else if(command=="apply-update"){BeginInvoke((Action)(()=>ApplyDownloadedUpdate()));}
        else if(command=="markdown-ready"){markdownReady=true;DeliverMarkdownRequests();}
        else if(command!=null&&command.StartsWith("notes-pdf:",StringComparison.Ordinal)){
            string title=command.Substring("notes-pdf:".Length);
            BeginInvoke((Action)(()=>PrintNotePdf(title)));
        }
        else if(command=="drag"){Native.ReleaseCapture();Native.SendMessage(Handle,0xA1,new IntPtr(2),IntPtr.Zero);}

    }
    void PublishUpdateResult(bool ok,string message){
        if(web.CoreWebView2!=null)web.CoreWebView2.PostWebMessageAsJson(
            Program.Json.Serialize(new {type="apply-update-result",ok=ok,message=message}));
    }
    static string ComputeSha256Hex(string filePath){
        using(var sha=SHA256.Create())
        using(var stream=File.OpenRead(filePath)){
            byte[] hash=sha.ComputeHash(stream);
            var sb=new StringBuilder(hash.Length*2);
            foreach(byte b in hash)sb.Append(b.ToString("x2"));
            return sb.ToString();
        }
    }
    async void ApplyDownloadedUpdate(){
        if(applyingUpdate||exiting)return;
        applyingUpdate=true;
        try{
            if(!await CanExit()){PublishUpdateResult(false,"请先保存未完成内容后再安装更新");return;}
            var plan=Get("/api/update/install-plan");
            if(!plan.ContainsKey("ready")||!Convert.ToBoolean(plan["ready"])){
                PublishUpdateResult(false,plan.ContainsKey("error")?Convert.ToString(plan["error"]):"安装包尚未准备好");
                return;
            }
            string rawPath=Convert.ToString(plan["path"]);
            string expectedSha=Convert.ToString(plan["sha256"]).Trim().ToLowerInvariant();
            string expectedDir=Path.GetFullPath(Path.Combine(Path.GetTempPath(),"WorkNotes-Updates")).TrimEnd(Path.DirectorySeparatorChar);
            string fullPath=Path.GetFullPath(rawPath);
            string actualDir=Path.GetDirectoryName(fullPath).TrimEnd(Path.DirectorySeparatorChar);
            if(!actualDir.Equals(expectedDir,StringComparison.OrdinalIgnoreCase)||!fullPath.EndsWith(".exe",StringComparison.OrdinalIgnoreCase)||!File.Exists(fullPath)){
                PublishUpdateResult(false,"安装包路径校验未通过，请重新下载");
                return;
            }
            if(expectedSha.Length!=64||!ComputeSha256Hex(fullPath).Equals(expectedSha,StringComparison.OrdinalIgnoreCase)){
                PublishUpdateResult(false,"安装包完整性校验失败，已取消安装");
                return;
            }
            Program.PendingUpdateInstaller=fullPath;
            await ExitNotebook(true);
        }catch(Exception ex){
            Program.Trace("apply update: "+ex.GetType().Name);
            PublishUpdateResult(false,"启动更新失败："+ex.Message);
        }finally{
            applyingUpdate=false;
        }
    }
    async void PrintNotePdf(string title){
        if(printingNote)return;
        printingNote=true;
        string message="PDF 导出失败，请检查本地导出目录。";
        bool ok=false, created=false;
        string path=null;
        try{
            if(await web.ExecuteScriptAsync("Boolean(document.querySelector('#notes-print-sheet'))")!="true")
                throw new InvalidOperationException("打印内容未准备好");
            foreach(char ch in Path.GetInvalidFileNameChars())title=title.Replace(ch,'_');
            if(title.Length>110)title=title.Substring(0,110);
            title=title.Trim().TrimEnd('.');
            if(title.Length==0)title="随手记录";
            string folder=Path.Combine(data,"exports");
            Directory.CreateDirectory(folder);
            path=Path.Combine(folder,title+".pdf");
            if(File.Exists(path))path=Path.Combine(folder,title+"-"+DateTime.Now.ToString("yyyyMMdd-HHmmssfff")+".pdf");
            var settings=web.CoreWebView2.Environment.CreatePrintSettings();
            settings.PageWidth=8.27;settings.PageHeight=11.69;
            settings.MarginTop=settings.MarginBottom=settings.MarginLeft=settings.MarginRight=0.6;
            settings.ShouldPrintBackgrounds=true;settings.ShouldPrintHeaderAndFooter=false;
            using(var pdf=await web.CoreWebView2.PrintToPdfStreamAsync(settings)){
                if(pdf==null)throw new IOException("打印组件没有返回内容");
                using(var file=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                    created=true;
                    await pdf.CopyToAsync(file);
                }
            }
            ok=true;message="PDF 已导出到数据目录的 exports 文件夹";
        }catch(Exception ex){
            Program.Trace("note pdf: "+ex.GetType().Name);
            if(created&&path!=null){try{File.Delete(path);}catch(IOException){}catch(UnauthorizedAccessException){}}
            if(ex is NotImplementedException)message="当前 WebView2 不支持 PDF 导出";
        }finally{
            printingNote=false;
            if(web.CoreWebView2!=null)web.CoreWebView2.PostWebMessageAsJson(
                Program.Json.Serialize(new {type="notes-pdf-result",ok=ok,message=message}));
        }
    }
    void RestoreNotebook(){
        if(Native.IsIconic(Handle))Native.ShowWindow(Handle,9); // SW_RESTORE preserves restore-to-maximized
        RecoverWindow();
        PublishWindowState();
    }
    internal void ShowNotebook(){
        Program.Trace("show notebook");
        if(!Visible)Show();
        RestoreNotebook();
        Activate();
        Native.SetForegroundWindow(Handle);
    }
    async Task TestWindowButtons(string report){
        // Exercise the WebView title bar and the native shell restore message on real monitors.
        var checks=new List<object>();
        Rectangle saved=Bounds;
        Opacity=0;
        try{
            foreach(Screen screen in Screen.AllScreens){
                var work=screen.WorkingArea;
                foreach(bool maximize in new[]{false,true}){
                    WindowState=FormWindowState.Normal;
                    Bounds=FitToWorkArea(work,new Size(960,640));
                    await Task.Delay(180);
                    if(maximize){
                        await web.ExecuteScriptAsync("document.querySelector('[data-window=maximize]').click()");
                        await Task.Delay(260);
                    }
                    var before=Bounds;
                    await web.ExecuteScriptAsync("document.querySelector('[data-window=minimize]').click()");
                    await Task.Delay(260);
                    bool minimized=Native.IsIconic(Handle);
                    Native.SendMessage(Handle,0x0112,new IntPtr(0xf120),IntPtr.Zero);
                    await Task.Delay(320);
                    bool live=await web.ExecuteScriptAsync("!!document.querySelector('.matrix') && innerWidth>0 && innerHeight>0 && document.visibilityState==='visible'")=="true";
                    checks.Add(new {screen=screen.DeviceName,maximize,minimized,live,bounds=Bounds.ToString(),
                        pass=minimized && live && !Native.IsIconic(Handle) && Bounds==before && work.Contains(Bounds)
                            && (maximize ? Bounds==work : WindowState==FormWindowState.Normal)});
                }
            }
        }finally{
            WindowState=FormWindowState.Normal;
            Bounds=saved;
            Opacity=1;
            File.WriteAllText(report,Program.Json.Serialize(checks),Encoding.UTF8);
        }
    }
    internal Dictionary<string,object> Get(string path){using(WebClient client=new WebClient()){client.Proxy=null;client.Encoding=Encoding.UTF8;return Program.Json.Deserialize<Dictionary<string,object>>(client.DownloadString(url+path));}}
    internal Dictionary<string,object> PostJson(string path,object payload){
        using(WebClient client=new WebClient()){
            client.Proxy=null;client.Encoding=Encoding.UTF8;
            if(!string.IsNullOrEmpty(token))client.Headers["X-Workbench-Token"]=token;
            client.Headers["Content-Type"]="application/json";
            string raw=client.UploadString(url+path,"POST",Program.Json.Serialize(payload));
            return Program.Json.Deserialize<Dictionary<string,object>>(raw);
        }
    }
    async Task StartNotebook() {
        int port;TcpListener listener=new TcpListener(IPAddress.Loopback,0);try{listener.Start();port=((IPEndPoint)listener.LocalEndpoint).Port;}finally{listener.Stop();}
        url="http://127.0.0.1:"+port;Directory.CreateDirectory(Path.Combine(data,"logs"));
        var start=new ProcessStartInfo(Path.Combine(Program.Backend,"runtime","pythonw.exe"));
        start.Arguments="-s -E -B -X utf8 "+Program.Quote(Path.Combine(Program.Backend,"desktop_backend.py"));start.WorkingDirectory=Program.Backend;start.UseShellExecute=false;start.CreateNoWindow=true;
        start.EnvironmentVariables["PERSONAL_WORKBENCH_DATA_DIR"]=data;start.EnvironmentVariables["PERSONAL_WORKBENCH_PORT"]=port.ToString();
        start.EnvironmentVariables["PERSONAL_WORKBENCH_MCP_ENDPOINT"]=Path.Combine(Program.ConfigRoot,"mcp-endpoint.json");
        start.EnvironmentVariables["PERSONAL_WORKBENCH_STARTUP_PREF"]=Path.Combine(Program.ConfigRoot,"startup-preference");
        start.EnvironmentVariables.Remove("PERSONAL_WORKBENCH_DESKTOP_EXE");
        if(Program.Flag("qa")==""&&Program.Flag("config-dir")==""&&Program.Flag("data-dir")=="")
            start.EnvironmentVariables["PERSONAL_WORKBENCH_DESKTOP_EXE"]=Application.ExecutablePath;
        if(Program.Flag("qa")!="")start.EnvironmentVariables["PERSONAL_WORKBENCH_DISABLE_SCHEDULER"]="1";
        backend=Process.Start(start);
        bool ready=false;
        for(int i=0;i<120;i++){try{var health=Get("/api/health");if(Convert.ToString(health["data_dir"])==Path.GetFullPath(data)&&Convert.ToString(health["installation"])==Program.Backend){ready=true;break;}}catch(WebException){}if(backend.HasExited)break;await Task.Delay(150);}
        if(!ready)throw new ApplicationException("本地服务未能启动，请查看数据目录中的 logs\\desktop-server.log。其他工作台不会被关闭。");
        var options=new CoreWebView2EnvironmentOptions();if(Program.Flag("qa")!="")options.AdditionalBrowserArguments="--disable-background-networking --proxy-server=http://127.0.0.1:9 --proxy-bypass-list=127.0.0.1;localhost";
        var environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(data,"browser"),options);webEnv=environment;await web.EnsureCoreWebView2Async(environment);
        await web.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("if(location.origin==='"+url+"')Object.defineProperty(window,'WorkNotesDesktop',{value:true});");
        web.CoreWebView2.WebMessageReceived+=WindowCommand;
        Resize+=(s,e)=>PublishWindowState();
        web.CoreWebView2.Settings.AreDevToolsEnabled=Program.Flag("qa")!="";web.CoreWebView2.Settings.IsStatusBarEnabled=false;web.CoreWebView2.Settings.IsZoomControlEnabled=true;
        web.CoreWebView2.NavigationStarting+=(s,e)=>{if(!e.Uri.StartsWith(url+"/",StringComparison.OrdinalIgnoreCase)&&e.Uri!="about:blank"){e.Cancel=true;if(e.Uri.StartsWith("https://")||e.Uri.StartsWith("http://"))Process.Start(new ProcessStartInfo(e.Uri){UseShellExecute=true});}else markdownReady=false;};
        web.CoreWebView2.NewWindowRequested+=(s,e)=>{e.Handled=true;if(e.Uri.StartsWith("https://")||e.Uri.StartsWith("http://"))Process.Start(new ProcessStartInfo(e.Uri){UseShellExecute=true});};
        web.CoreWebView2.DownloadStarting+=(s,e)=>{string folder=Path.Combine(data,"exports");Directory.CreateDirectory(folder);string name=Path.GetFileName(e.ResultFilePath);string path=Path.Combine(folder,name);if(File.Exists(path))path=Path.Combine(folder,Path.GetFileNameWithoutExtension(name)+"-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")+Path.GetExtension(name));e.ResultFilePath=path;};
        web.NavigationCompleted+=async(s,e)=>{
            if(!e.IsSuccess)return;
            token=await web.ExecuteScriptAsync("document.querySelector('meta[name=workbench-token]').content");token=Program.Json.Deserialize<string>(token);
            PublishWindowState();
            if(floatingHost==null&&(Program.Flag("qa")==""||Program.Flag("qa-floating")!="")){
                Program.ResetFloatingLog();
                var candidate=new FloatingWidgetHost(this,webEnv,url);
                floatingHost=candidate;
                try {
                    await candidate.InitializeAsync();
                } catch(Exception fex) {
                    Program.LogFloating("init-exception: "+fex);
                    if(floatingHost==candidate){floatingHost=null;try{candidate.Dispose();}catch{}}
                }
            }
            if(Program.Flag("qa")=="")return;
            string qaPage=Program.Flag("qa-page");
            string qaReadyScript=qaPage=="writing"?"Boolean(document.querySelector('#writing-app .w-lib'))":qaPage=="appearance"?"Boolean(document.querySelector('.pearl-theme-grid'))":qaPage=="floating"?"Boolean(document.querySelector('#float-pet-preview-canvas'))":qaPage=="templates"?"Boolean(document.querySelector('#v22-template-body'))":qaPage=="projects"?"Boolean(document.querySelector('.project-detail'))":qaPage=="notes"?"Boolean(document.querySelector('[data-drop-folder]'))":"Boolean(document.querySelector('.day-strip') && document.querySelector('.matrix-head h2')?.textContent==='今日事项')";
            for(int i=0;i<100;i++){if(await web.ExecuteScriptAsync(qaReadyScript)=="true")break;await Task.Delay(100);}
            for(int i=0;i<30;i++){if(await web.ExecuteScriptAsync("document.getAnimations().some(a=>a.playState==='running') || (typeof gsap!=='undefined' && gsap.globalTimeline.getChildren(false,true,true).some(t=>t.isActive()))")=="false")break;await Task.Delay(100);}
            if(Program.Flag("qa-window")!="")await TestWindowButtons(Program.Flag("qa-window"));
            if(Program.Flag("qa-floating")!=""&&floatingHost!=null)await floatingHost.RunQaCaptureAsync(Program.Flag("qa-floating"));
            string proof=await web.ExecuteScriptAsync("JSON.stringify({title:document.title,page:state.page,writingReady:!!document.querySelector('#writing-app .w-lib'),version:state.data.product_version,days:document.querySelectorAll('.day-btn').length,datePicker:!!document.querySelector('#home-date'),heading:document.querySelector('.matrix-head h2')?.textContent,quadrants:document.querySelectorAll('.quadrant').length,data:state.data.tasks.length,notePanes:document.querySelectorAll('.notes-pane').length,overflow:document.documentElement.scrollWidth>innerWidth})");
            if(Program.Flag("qa-report")!=""){var qaEvidence=Program.Json.Deserialize<Dictionary<string,object>>(Program.Json.Deserialize<string>(proof));int menuCount=0;foreach(Control c in Controls)if(c is MenuStrip)menuCount++;qaEvidence["native_menu_count"]=menuCount;qaEvidence["native_title"]=Text;File.WriteAllText(Program.Flag("qa-report"),Program.Json.Serialize(qaEvidence),Encoding.UTF8);}
            if(Program.Flag("qa-screenshot")!="")using(var stream=File.Create(Program.Flag("qa-screenshot")))await web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
            if(Program.Flag("qa-download")!=""){web.CoreWebView2.DownloadStarting+=(ds,de)=>{de.DownloadOperation.StateChanged+=(os,oe)=>{if(de.DownloadOperation.State==CoreWebView2DownloadState.Completed)File.WriteAllText(Program.Flag("qa-download"),de.ResultFilePath,Encoding.UTF8);};};await web.ExecuteScriptAsync("(()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['# 离线导出验收'],{type:'text/markdown'}));a.download='离线验收.md';a.click()})()");}
            qaTimer=new System.Windows.Forms.Timer{Interval=Program.Flag("qa-floating")!=""?600:20000};qaTimer.Tick+=async(ts,te)=>{qaTimer.Stop();await ExitNotebook(true);};qaTimer.Start();
        };
        web.CoreWebView2.Navigate(url+(Program.Flag("qa-page")=="writing"?"/?page=writing":Program.Flag("qa-page")=="appearance"?"/?page=settings&tab=appearance":Program.Flag("qa-page")=="floating"?"/?page=settings&tab=floating":Program.Flag("qa-page")=="templates"?"/?page=settings&tab=templates":Program.Flag("qa-page")=="projects"?"/?page=projects":Program.Flag("qa-page")=="notes"?"/?page=notes":"/"));
    }
    async Task<bool> CanExit() {
        if(web.CoreWebView2==null)return true;
        if(printingNote){MessageBox.Show(this,"PDF 正在导出，请等待完成。","Puppy Assistant");return false;}
        string dirty=await web.ExecuteScriptAsync("Boolean(window.PetCompanion&&PetCompanion.dirty()||state.homeLogDraft||scratchDirty()||window.Writing?.dirty()||notesDirty()||window.GitDesk?.dirty()||N.saving||taskReminderDirty()||state.reportDraft!==null&&state.reportEditing||typeof dossierDirty==='function'&&dossierDirty()||typeof V22!=='undefined'&&(v22TemplateDirty()||V22.reportBusy)||typeof V25!=='undefined'&&(v25SettingsDirty()||V25.busy)||taskComposerDirty()||document.querySelector('dialog[open]'))");
        if(dirty!="true"&&floatingHost!=null&&await floatingHost.HasUnsentChat())dirty="true";
        if(dirty=="true"&&MessageBox.Show(this,"有尚未保存的输入。请先保存，或选择继续退出并放弃这些输入。","Puppy Assistant",MessageBoxButtons.OKCancel,MessageBoxIcon.Information)!=DialogResult.OK)return false;
        try{if(Convert.ToBoolean(Get("/api/desktop/busy")["busy"])){MessageBox.Show(this,"项目资料正在处理，请等待完成后再退出或切换数据。","Puppy Assistant");return false;}}catch(WebException){if(backend!=null&&!backend.HasExited){MessageBox.Show(this,"本地服务暂时无法响应，请稍后再退出。","Puppy Assistant");return false;}}
        return true;
    }
    async Task StopBackend() {
        if(backend==null)return;
        if(!backend.HasExited&&token!=null){try{using(WebClient client=new WebClient()){client.Proxy=null;client.Headers["X-Workbench-Token"]=token;client.Headers["Content-Type"]="application/json";await client.UploadStringTaskAsync(url+"/api/shutdown","POST","{}");}}catch(WebException){}}
        if(!backend.HasExited&&!backend.WaitForExit(5000))backend.Kill();backend.Dispose();backend=null;
    }
    async Task ExitNotebook(bool force=false) {if(exiting)return;if(!force&&!await CanExit())return;exiting=true;wakeWait.Unregister(null);if(floatingHost!=null){floatingHost.Dispose();floatingHost=null;}await StopBackend();tray.Visible=false;tray.Dispose();web.Dispose();Close();}
    async Task SwitchData() {
        if(!await CanExit())return;
        using(SetupForm setup=new SetupForm()){if(setup.ShowDialog(this)!=DialogResult.OK)return;Program.SaveLocation(setup.DataPath);}
        string executable=Application.ExecutablePath;exiting=true;wakeWait.Unregister(null);if(floatingHost!=null){floatingHost.Dispose();floatingHost=null;}await StopBackend();tray.Dispose();web.Dispose();Close();
        // The new process waits briefly, so it can acquire the mutex after this one releases it.
        Process.Start(new ProcessStartInfo(executable,"--wait --config-dir="+Program.Quote(Program.ConfigRoot)){UseShellExecute=false,CreateNoWindow=true});
    }
}

internal sealed partial class FloatingWidgetHost:IDisposable {
    readonly NotebookForm owner;
    readonly CoreWebView2Environment env;
    readonly string url;
    readonly string posFile;
    FloatingPetWindow barForm;
    QuickCaptureWindow captureForm;
    ContextMenuStrip contextMenu;
    ToolStripMenuItem orientItem;
    readonly Dictionary<string,ToolStripMenuItem> captureItems=new Dictionary<string,ToolStripMenuItem>();
    bool disposed=false;
    string orientation="horizontal";
    string activeKind="";
    bool captureBusy=false;
    readonly bool isQaOffscreen;

    internal FloatingWidgetHost(NotebookForm ownerForm,CoreWebView2Environment environment,string baseUrl) {
        owner=ownerForm;env=environment;url=baseUrl;
        posFile=Path.Combine(Program.ConfigRoot,"floating-position.json");
        isQaOffscreen=Program.Flag("qa")!="";
        contextMenu=new ContextMenuStrip();
        for(int i=0;i<FloatingPetWindow.Kinds.Length;i++){
            string kind=FloatingPetWindow.Kinds[i];
            var item=new ToolStripMenuItem(FloatingPetWindow.Labels[i],null,(s,e)=>ToggleOrOpenCapture(kind));
            captureItems.Add(kind,item);
            contextMenu.Items.Add(item);
        }
        contextMenu.Items.Add(new ToolStripSeparator());
        contextMenu.Items.Add("关闭悬浮窗",null,(s,e)=>SetEnabledFromMenu(false));
        orientItem=new ToolStripMenuItem("切换为竖向排布");
        orientItem.Click+=(s,e)=>ToggleOrientation();
        contextMenu.Items.Add(orientItem);
        contextMenu.Items.Add("自定义显示按钮…",null,(s,e)=>{HideCapture();owner.OpenMainAt("floating-settings");});
        contextMenu.Items.Add(new ToolStripSeparator());
        contextMenu.Items.Add("打开 Puppy Assistant",null,(s,e)=>{HideCapture();owner.ShowNotebook();});
        contextMenu.Closed+=(s,e)=>{if(barForm!=null)barForm.SetMenuOpen(false);};
    }

    internal async Task InitializeAsync() {
        if(disposed)return;
        foreach(var sc in Screen.AllScreens){
            Program.LogFloating("screen "+sc.DeviceName+" primary="+sc.Primary+" work="+sc.WorkingArea);
        }
        barForm=new FloatingPetWindow(this,isQaOffscreen);
        SetupSpeech();
        captureForm=new QuickCaptureWindow(this,isQaOffscreen);
        Point startPos=LoadSavedPosition(barForm.Size);
        barForm.Location=startPos;
        // Create handles cleanly without activating or stealing foreground focus.
        var _h1=barForm.Handle;
        var _h2=captureForm.Handle;
        // Show the native desktop pet immediately without blocking on hidden WebView2 initialization.
        SyncFromBackend();
        try {
            await captureForm.InitWebAsync(env,url);
            Program.LogFloating("capture-web-ready");
        } catch(Exception cex) {
            Program.LogFloating("capture-web-error: "+cex.GetType().Name+" "+cex.Message);
        }
    }

    Rectangle ActiveWorkArea(bool preferCursor) {
        if(preferCursor){
            return Screen.FromPoint(Cursor.Position).WorkingArea;
        }
        if(owner!=null&&owner.IsHandleCreated&&owner.Visible&&owner.WindowState!=FormWindowState.Minimized){
            return Screen.FromControl(owner).WorkingArea;
        }
        return Screen.PrimaryScreen.WorkingArea;
    }

    Point DefaultPosition(Size size,bool preferCursor=false) {
        if(isQaOffscreen)return new Point(-18000,-18000);
        Rectangle area=ActiveWorkArea(preferCursor);
        return new Point(Math.Max(area.Left+12,area.Right-size.Width-24),Math.Max(area.Top+12,area.Bottom-size.Height-22));
    }

    bool IsRectReasonablyOnAnyScreen(Rectangle rect) {
        foreach(var sc in Screen.AllScreens){
            Rectangle inter=Rectangle.Intersect(rect,sc.WorkingArea);
            if(inter.Width>=120&&inter.Height>=90)return true;
        }
        return false;
    }

    Point ClampPosition(Point pt,Size size) {
        if(isQaOffscreen)return new Point(-18000,-18000);
        Rectangle candidate=new Rectangle(pt,size);
        Screen target=null;
        int bestArea=0;
        foreach(var sc in Screen.AllScreens){
            Rectangle inter=Rectangle.Intersect(candidate,sc.WorkingArea);
            int overlap=inter.Width*inter.Height;
            if(overlap>bestArea){bestArea=overlap;target=sc;}
        }
        Rectangle area=target!=null?target.WorkingArea:ActiveWorkArea(false);
        int x=Math.Max(area.Left+4,Math.Min(pt.X,area.Right-size.Width-4));
        int y=Math.Max(area.Top+4,Math.Min(pt.Y,area.Bottom-size.Height-4));
        return new Point(x,y);
    }

    Point LoadSavedPosition(Size size) {
        if(isQaOffscreen)return new Point(-18000,-18000);
        try{
            if(File.Exists(posFile)){
                var dict=Program.Json.Deserialize<Dictionary<string,int>>(File.ReadAllText(posFile,Encoding.UTF8));
                if(dict!=null&&dict.ContainsKey("x")&&dict.ContainsKey("y")){
                    Point raw=new Point(dict["x"],dict["y"]);
                    if(IsRectReasonablyOnAnyScreen(new Rectangle(raw,size))){
                        Point clamped=ClampPosition(raw,size);
                        Program.LogFloating("load-pos raw="+raw+" clamped="+clamped);
                        return clamped;
                    }
                    Program.LogFloating("load-pos-discarded-offscreen raw="+raw);
                }
            }
        }catch(Exception ex){
            Program.LogFloating("load-pos-error: "+ex.Message);
        }
        Point def=DefaultPosition(size,false);
        Program.LogFloating("load-pos-default "+def);
        return def;
    }

    internal void SaveCurrentPosition() {
        if(disposed||isQaOffscreen||barForm==null)return;
        try{
            Directory.CreateDirectory(Program.ConfigRoot);
            string json=Program.Json.Serialize(new Dictionary<string,int>{{"x",barForm.Left},{"y",barForm.Top}});
            File.WriteAllText(posFile,json,new UTF8Encoding(false));
        }catch{}
    }

    internal void ResetPosition() {
        RecallToActiveScreen(false);
    }

    internal void RecallToActiveScreen(bool preferCursor) {
        if(disposed||barForm==null)return;
        try{
            var updated=owner.PostJson("/api/floating-widget",new Dictionary<string,object>{{"enabled",true}});
            ApplySettings(updated);
            owner.NotifyMainWeb(new {type="floating-updated",settings=updated});
        }catch{}
        barForm.Location=DefaultPosition(barForm.Size,preferCursor);
        SaveCurrentPosition();
        barForm.TriggerHelloHop();
        Program.LogFloating("recalled loc="+barForm.Location+" preferCursor="+preferCursor+" visible="+barForm.Visible);
        if(captureForm!=null&&captureForm.Visible)PositionCaptureNextToBar();
    }

    internal void FinishPetMove(bool save) {
        if(disposed||barForm==null||isQaOffscreen)return;
        barForm.Location=ClampPosition(barForm.Location,barForm.Size);
        if(save)SaveCurrentPosition();
        if(captureForm!=null&&captureForm.Visible)PositionCaptureNextToBar();
    }

    internal void SyncFromBackend() {
        if(disposed)return;
        try{
            var info=owner.Get("/api/floating-widget");
            var profile=(Dictionary<string,object>)info["companion"];
            barForm.SetPortrait(owner.PortraitFolder,Convert.ToString(profile["partner"]),Convert.ToString(profile["kind"])=="human");
            orientItem.Visible=Convert.ToString(profile["kind"])!="human";
            ConfigureCompanion(profile);
            if(info.ContainsKey("partners"))PartnerChoices(info["partners"]);
            if(info.ContainsKey("appearance")&&info["appearance"] is Dictionary<string,object>&&barForm!=null){
                var app=(Dictionary<string,object>)info["appearance"];
                string theme=app.ContainsKey("theme")?Convert.ToString(app["theme"]):"";
                string liquid=app.ContainsKey("liquid_style")?Convert.ToString(app["liquid_style"]):"";
                barForm.SetAppearance(theme,liquid);
            }
            ApplySettings((Dictionary<string,object>)info["settings"]);
        }catch(Exception ex){
            Program.Trace("floating settings: "+ex.GetType().Name);
            Program.LogFloating("sync-error: "+ex.GetType().Name+" "+ex.Message);
        }
        if(captureForm!=null&&captureForm.Visible)captureForm.PostSync();
    }

    internal void SetEnabledFromMenu(bool enabled) {
        if(disposed)return;
        try{
            var updated=owner.PostJson("/api/floating-widget",new Dictionary<string,object>{{"enabled",enabled}});
            ApplySettings(updated);
            owner.NotifyMainWeb(new {type="floating-updated",settings=updated});
        }catch{}
    }

    void ToggleOrientation() {
        if(disposed)return;
        string next=orientation=="vertical"?"horizontal":"vertical";
        try{
            var updated=owner.PostJson("/api/floating-widget",new Dictionary<string,object>{{"orientation",next}});
            ApplySettings(updated);
            owner.NotifyMainWeb(new {type="floating-updated",settings=updated});
        }catch{}
    }

    void ApplySettings(Dictionary<string,object> settings) {
        if(disposed||barForm==null)return;
        bool enabled=Convert.ToBoolean(settings["enabled"]);
        orientation=Convert.ToString(settings["orientation"]);
        var chosen=new List<string>();
        foreach(object value in (System.Collections.IEnumerable)settings["buttons"]){
            string kind=Convert.ToString(value);
            if(captureItems.ContainsKey(kind))chosen.Add(kind);
        }
        foreach(var item in captureItems)item.Value.Visible=chosen.Contains(item.Key);
        if(orientItem!=null)orientItem.Text=orientation=="vertical"?"切换为横向排布":"切换为竖向排布";
        owner.SyncTrayFloatState(enabled);
        barForm.Configure(orientation,chosen.ToArray());
        FinishPetMove(false);
        bool wasVisible=barForm.Visible;
        if(enabled){
            if(!isQaOffscreen&&!IsRectReasonablyOnAnyScreen(new Rectangle(barForm.Location,barForm.Size))){
                barForm.Location=DefaultPosition(barForm.Size,false);
                SaveCurrentPosition();
            }
            barForm.EnsureVisibleTopMost();
            if(!wasVisible&&!isQaOffscreen)barForm.TriggerHelloHop();
        }else{
            StopTalking();HideCapture();
            barForm.Hide();
        }
        Program.LogFloating("apply enabled="+enabled+" orient="+orientation+" loc="+barForm.Location+" size="+barForm.Size+" visible="+barForm.Visible+" dpi="+barForm.DeviceDpi);
    }

    internal void ShowBarMenu() {
        if(disposed||isQaOffscreen)return;
        barForm.SetMenuOpen(true);
        contextMenu.Show(Cursor.Position);
    }

    internal void ToggleOrOpenCapture(string kind) {
        if(disposed||captureForm==null||captureBusy)return;
        if(captureForm.Visible&&activeKind==kind){
            HideCapture();
            return;
        }
        StopTalking();activeKind=kind;
        if(barForm!=null)barForm.SetActiveKind(kind);
        PositionCaptureNextToBar();
        if(!captureForm.Visible)captureForm.Show();
        if(!isQaOffscreen){
            Native.SetForegroundWindow(captureForm.Handle);
            captureForm.Activate();
        }
        captureForm.OpenKind(kind);
    }

    internal void PositionCaptureNextToBar() {
        if(disposed||barForm==null||captureForm==null)return;
        if(isQaOffscreen){captureForm.Location=new Point(-17500,-17500);return;}
        Rectangle work=Screen.FromControl(barForm).WorkingArea;
        Rectangle pet=barForm.ScreenPetBounds;
        int gap=8;
        int x,y;
        if(orientation=="vertical"&&orientItem.Visible){
            x=(pet.Right+gap+captureForm.Width<=work.Right)?pet.Right+gap:pet.Left-captureForm.Width-gap;
            y=pet.Top;
        }else{
            x=(pet.Left+captureForm.Width<=work.Right)?pet.Left:pet.Right-captureForm.Width;
            y=(pet.Bottom+gap+captureForm.Height<=work.Bottom)?pet.Bottom+gap:pet.Top-captureForm.Height-gap;
        }
        x=Math.Max(work.Left+6,Math.Min(x,work.Right-captureForm.Width-6));
        y=Math.Max(work.Top+6,Math.Min(y,work.Bottom-captureForm.Height-6));
        captureForm.Location=new Point(x,y);
    }

    internal void UpdateCaptureHeight(int logicalH) {
        if(disposed||captureForm==null)return;
        captureForm.UpdateLogicalSize(388,logicalH);
        if(captureForm.Visible)PositionCaptureNextToBar();
    }

    internal void ReplyReaction(){if(!disposed)barForm.React("happy");}
    internal void SetCaptureBusy(bool busy) { captureBusy=busy; }

    internal void OnCaptureDeactivated() {
        if(disposed||captureBusy||isQaOffscreen)return;
        HideCapture();
    }

    internal void HideCapture() {
        if(disposed||captureForm==null)return;
        activeKind="";
        captureBusy=false;
        if(barForm!=null)barForm.SetActiveKind("");
        if(captureForm.Visible)captureForm.Hide();
    }

    internal void OnCaptureSaved(string kind) {
        HideCapture();
        owner.NotifyMainWeb(new {type="floating-data-saved",kind=kind});
    }

    internal async Task<bool> HasUnsentChat(){
        if(bubble!=null&&bubble.Dirty)return true;
        return captureForm!=null && captureForm.IsWebReady &&
            await captureForm.Web.ExecuteScriptAsync("Boolean(window.PetCompanion&&PetCompanion.dirty())")=="true";
    }
    internal void OpenPrivate(){
        HideCapture();owner.ShowNotebook();owner.NotifyMainWeb(new {type="open-private"});
    }
    internal void OpenPuppy(string value) {
        HideCapture();
        owner.ShowNotebook();
        string tab=value.StartsWith("tab:")?value.Substring(4):"";
        if(tab!="" && tab!="brief" && tab!="follow" && tab!="results" && tab!="tasks")return;
        owner.NotifyMainWeb(new {type="puppy-open",tab=tab,text=value.StartsWith("text:")?value.Substring(5):""});
    }

    internal void OpenMainFromCapture(string page) {
        HideCapture();
        owner.OpenMainAt(page);
    }

    internal async Task RunQaCaptureAsync(string outDir) {
        Directory.CreateDirectory(outDir);
        for(int i=0;i<60;i++){if(captureForm.IsWebReady)break;await Task.Delay(100);}
        await Task.Delay(250);
        barForm.SaveQaScenario(Path.Combine(outDir,"floating-pet-lie.png"),"lie");
        barForm.SaveQaScenario(Path.Combine(outDir,"floating-pet-play.png"),"play");
        barForm.SaveQaScenario(Path.Combine(outDir,"floating-pet-walk.png"),"walk");
        barForm.SaveQaScenario(Path.Combine(outDir,"floating-pet-chase.png"),"chase");
        barForm.SaveQaScenario(Path.Combine(outDir,"floating-pet-gaze-left.png"),"gaze_left");
        barForm.SaveQaScenario(Path.Combine(outDir,"floating-pet-gaze-center.png"),"gaze_center");
        barForm.SaveQaScenario(Path.Combine(outDir,"floating-pet-gaze-right.png"),"gaze_right");
        barForm.SaveQaScenario(Path.Combine(outDir,"floating-pet-hover-dark.png"),"hover_dark");
        var captureIcons=new List<string>();
        foreach(string kind in FloatingPetWindow.Kinds){
            ToggleOrOpenCapture(kind);
            string icon=null;
            for(int i=0;i<40;i++){
                string json=await captureForm.Web.ExecuteScriptAsync("document.querySelector('.capture-lead-icon use')?.getAttribute('href') || ''");
                icon=Program.Json.Deserialize<string>(json);
                if(icon=="#i-ft-"+kind)break;
                await Task.Delay(50);
            }
            captureIcons.Add(icon);
            using(var image=File.Create(Path.Combine(outDir,"floating-capture-"+kind+".png")))
                await captureForm.Web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,image);
        }
        if(Program.Flag("qa-puppy")!=""){
            HideCapture();
            barForm.QaMotion(outDir);
            PetSpeech.TestDraft();
            string qaText="今天想聊什么呀？";
            if(Program.Flag("qa-companion")!="" && Program.Flag("qa")!="" && Program.Flag("data-dir")!=""){
                due=DateTime.MinValue;SpeechTick();
                for(int i=0;i<120&&speaking;i++)await Task.Delay(50);
                if(!bubble.Visible)throw new Exception("Companion did not present an eligible utterance");
            }else bubble.Present(qaText,barForm.HeadPoint,true);
            using(var shot=new Bitmap(bubble.Width,bubble.Height)){bubble.DrawToBitmap(shot,bubble.ClientRectangle);shot.Save(Path.Combine(outDir,"companion-bubble.png"),System.Drawing.Imaging.ImageFormat.Png);}
            bubble.Expand();
            using(var shot=new Bitmap(bubble.Width,bubble.Height)){bubble.DrawToBitmap(shot,bubble.ClientRectangle);shot.Save(Path.Combine(outDir,"companion-inline.png"),System.Drawing.Imaging.ImageFormat.Png);}
            if(Program.Flag("qa-companion")!="" && Program.Flag("qa")!="" && Program.Flag("data-dir")!=""){
                bubble.TestReply("你自己玩吧");
                for(int i=0;i<100&&replying;i++)await Task.Delay(50);
                if(bubble.Dirty||captureForm.Visible)throw new Exception("Inline reply failed");
                using(var shot=new Bitmap(bubble.Width,bubble.Height)){bubble.DrawToBitmap(shot,bubble.ClientRectangle);shot.Save(Path.Combine(outDir,"companion-answer.png"),System.Drawing.Imaging.ImageFormat.Png);}
            }
            bubble.Hide();
            ToggleOrOpenCapture("puppy");
            await Task.Delay(650);
            using(var image=File.Create(Path.Combine(outDir,"puppy-panel.png")))
                await captureForm.Web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,image);
        }
        File.WriteAllText(Path.Combine(outDir,"floating-qa.json"),
            Program.Json.Serialize(new {w=barForm.Width,h=barForm.Height,captureIcons=captureIcons,
                settings=owner.Get("/api/floating-widget")["settings"]}),Encoding.UTF8);
        HideCapture();
    }

    public void Dispose() {
        if(disposed)return;
        disposed=true;
        speechClock.Dispose();if(bubble!=null)bubble.Dispose();
        try{if(captureForm!=null){captureForm.AllowDisposeClose=true;captureForm.Close();captureForm.Dispose();captureForm=null;}}catch{}
        try{if(barForm!=null){barForm.Dispose();barForm=null;}}catch{}
        try{if(contextMenu!=null)contextMenu.Dispose();}catch{}
    }
}

internal sealed class QuickCaptureWindow:Form {
    readonly FloatingWidgetHost host;
    internal readonly WebView2 Web=new WebView2();
    internal bool IsWebReady=false;
    internal bool AllowDisposeClose=false;
    string pendingKind;

    internal QuickCaptureWindow(FloatingWidgetHost ownerHost,bool qaOffscreen) {
        host=ownerHost;
        Text="Puppy Assistant 速记";
        FormBorderStyle=FormBorderStyle.None;
        ShowInTaskbar=false;
        TopMost=true;
        StartPosition=FormStartPosition.Manual;
        BackColor=Color.Black;
        Size=ScaleSize(388,96);
        if(qaOffscreen)Location=new Point(-17500,-17500);
        Web.Dock=DockStyle.Fill;
        Web.DefaultBackgroundColor=Color.Transparent;
        Controls.Add(Web);
        Deactivate+=(s,e)=>host.OnCaptureDeactivated();
        FormClosing+=(s,e)=>{if(!AllowDisposeClose&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;host.HideCapture();}};
    }

    protected override CreateParams CreateParams {
        get {
            var cp=base.CreateParams;
            cp.ExStyle|=0x00000080 /* WS_EX_TOOLWINDOW */ | 0x00000008 /* WS_EX_TOPMOST */;
            return cp;
        }
    }
    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        Native.ApplyLiquidGlassWindow(Handle,Width,Height);
    }
    protected override void OnPaintBackground(PaintEventArgs e) {
        e.Graphics.Clear(Color.Black);
    }

    Size ScaleSize(int w,int h) {
        double factor=(DeviceDpi>0?DeviceDpi:96)/96.0;
        return new Size((int)Math.Ceiling(w*factor),(int)Math.Ceiling(h*factor));
    }

    internal void UpdateLogicalSize(int w,int h) {
        Size target=ScaleSize(w,h);
        if(Size!=target){
            Size=target;
            if(IsHandleCreated)Native.ApplyLiquidGlassWindow(Handle,Width,Height);
        }
    }

    internal async Task InitWebAsync(CoreWebView2Environment env,string baseUrl) {
        await Web.EnsureCoreWebView2Async(env);
        Web.CoreWebView2.Settings.AreDevToolsEnabled=false;
        Web.CoreWebView2.Settings.IsStatusBarEnabled=false;
        Web.CoreWebView2.Settings.IsZoomControlEnabled=false;
        Web.CoreWebView2.WebMessageReceived+=(s,e)=>{
            Uri src;if(!Uri.TryCreate(e.Source,UriKind.Absolute,out src)||src.GetLeftPart(UriPartial.Authority)!=baseUrl)return;
            string msg;try{msg=e.TryGetWebMessageAsString();}catch(ArgumentException){return;}
            if(msg!=null&&msg.StartsWith("float-puppy:",StringComparison.Ordinal)&&msg.Length<=1100)
                BeginInvoke((Action)(()=>host.OpenPuppy(msg.Substring("float-puppy:".Length))));
            else if(msg=="float-private-main")BeginInvoke((Action)(()=>host.OpenPrivate()));
            else if(msg=="float-pet-happy")host.ReplyReaction();
            else if(msg=="float-companion"||msg=="float-inbox")BeginInvoke((Action)(()=>{if(msg=="float-companion")host.StartChat();else host.ToggleOrOpenCapture("puppy");}));
            else if(msg=="float-quick:task"||msg=="float-quick:note")
                BeginInvoke((Action)(()=>host.ToggleOrOpenCapture(msg.Substring("float-quick:".Length))));
            else if(msg=="float-close-capture")BeginInvoke((Action)(()=>host.HideCapture()));
            else if(msg!=null&&msg.StartsWith("float-capture-height:",StringComparison.Ordinal)){
                int h;if(int.TryParse(msg.Substring("float-capture-height:".Length),out h))
                    BeginInvoke((Action)(()=>host.UpdateCaptureHeight(h)));
            }else if(msg!=null&&msg.StartsWith("float-busy:",StringComparison.Ordinal)){
                host.SetCaptureBusy(msg.EndsWith("1",StringComparison.Ordinal));
            }else if(msg!=null&&msg.StartsWith("float-saved:",StringComparison.Ordinal)){
                string kind=msg.Substring("float-saved:".Length);
                BeginInvoke((Action)(()=>host.OnCaptureSaved(kind)));
            }else if(msg!=null&&msg.StartsWith("float-show-main:",StringComparison.Ordinal)){
                string page=msg.Substring("float-show-main:".Length);
                BeginInvoke((Action)(()=>host.OpenMainFromCapture(page)));
            }
        };
        Web.NavigationCompleted+=(s,e)=>{
            if(!e.IsSuccess)return;
            IsWebReady=true;
            if(pendingKind!=null&&Visible)OpenKind(pendingKind);
        };
        Web.CoreWebView2.Navigate(baseUrl+"/floating?mode=capture");
    }

    internal void OpenKind(string kind) {
        pendingKind=kind;
        if(!IsWebReady)return;
        pendingKind=null;
        Web.Focus();
        if(Web.CoreWebView2!=null)Web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new {type="open-capture",kind=kind}));
    }
    internal void PostSync() {
        if(Web.CoreWebView2!=null)Web.CoreWebView2.PostWebMessageAsJson("{\"type\":\"sync\"}");
    }
}

internal static class Native {
    internal static IntPtr HWND_BROADCAST=new IntPtr(0xffff);
    internal static IntPtr HWND_TOPMOST=new IntPtr(-1);
    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    internal struct MARGINS { public int cxLeftWidth,cxRightWidth,cyTopHeight,cyBottomWidth; }
    [System.Runtime.InteropServices.DllImport("user32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode)] static extern uint RegisterWindowMessage(string message);
    internal static int ShowMessage=(int)RegisterWindowMessage("WorkNotes.Show.1");
    [System.Runtime.InteropServices.DllImport("user32.dll")] internal static extern bool PostMessage(IntPtr hwnd,int message,IntPtr wParam,IntPtr lParam);
    [System.Runtime.InteropServices.DllImport("user32.dll")] internal static extern bool ReleaseCapture();
    [System.Runtime.InteropServices.DllImport("user32.dll")] internal static extern IntPtr SendMessage(IntPtr hwnd,int message,IntPtr wParam,IntPtr lParam);
    [System.Runtime.InteropServices.DllImport("user32.dll")] internal static extern bool ShowWindow(IntPtr hwnd,int cmdShow);
    [System.Runtime.InteropServices.DllImport("user32.dll")] internal static extern bool IsIconic(IntPtr hwnd);
    [System.Runtime.InteropServices.DllImport("user32.dll")] internal static extern bool SetForegroundWindow(IntPtr hwnd);
    [System.Runtime.InteropServices.DllImport("user32.dll")] internal static extern bool SetWindowPos(IntPtr hwnd,IntPtr hwndInsertAfter,int x,int y,int cx,int cy,uint flags);
    [System.Runtime.InteropServices.DllImport("dwmapi.dll")] internal static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd,ref MARGINS margins);
    [System.Runtime.InteropServices.DllImport("dwmapi.dll")] internal static extern int DwmSetWindowAttribute(IntPtr hwnd,int attr,ref int attrValue,int attrSize);
    [System.Runtime.InteropServices.DllImport("gdi32.dll")] internal static extern IntPtr CreateRoundRectRgn(int x1,int y1,int x2,int y2,int cx,int cy);
    [System.Runtime.InteropServices.DllImport("user32.dll")] internal static extern int SetWindowRgn(IntPtr hwnd,IntPtr hRgn,bool bRedraw);
    internal static void ApplyLiquidGlassWindow(IntPtr hwnd,int width,int height) {
        try {
            if(Environment.OSVersion.Version.Major>=10&&Environment.OSVersion.Version.Build>=22000){
                var margins=new MARGINS{cxLeftWidth=-1,cxRightWidth=-1,cyTopHeight=-1,cyBottomWidth=-1};
                DwmExtendFrameIntoClientArea(hwnd,ref margins);
                int roundPref=2; // DWMWCP_ROUND
                DwmSetWindowAttribute(hwnd,33,ref roundPref,4);
                int backdrop=3; // DWMSBT_TRANSIENTWINDOW (Desktop Acrylic)
                DwmSetWindowAttribute(hwnd,38,ref backdrop,4);
            }else{
                IntPtr rgn=CreateRoundRectRgn(0,0,width+1,height+1,20,20);
                SetWindowRgn(hwnd,rgn,true);
            }
        }catch{}
    }
}
