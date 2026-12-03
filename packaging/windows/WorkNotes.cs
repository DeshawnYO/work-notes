using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly:System.Reflection.AssemblyTitle("工作笔记")]
[assembly:System.Reflection.AssemblyProduct("工作笔记")]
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
                    catch(Exception) { MessageBox.Show("保存的数据位置无法读取，请重新选择已有数据目录。","工作笔记"); }
                }
                if(!string.IsNullOrEmpty(data)) {
                    try { Storage("inspect",data).GetAwaiter().GetResult(); }
                    catch(Exception ex) { if(Flag("qa")!=""||Flag("startup")!="")throw;MessageBox.Show(ex.Message+"\n请重新选择已有数据，原记录不会被清空。","工作笔记");data=null; }
                }
                if(string.IsNullOrEmpty(data)||Flag("setup")!="") {
                    if(Flag("startup")!="")return;
                    using(SetupForm setup=new SetupForm()) { if(setup.ShowDialog()!=DialogResult.OK)return;data=setup.DataPath; }
                }
                SaveLocation(data);
                Application.Run(new NotebookForm(data));
            } catch(Exception ex) {
                Directory.CreateDirectory(ConfigRoot);File.AppendAllText(Path.Combine(ConfigRoot,"startup-error.log"),DateTime.Now+" "+ex+Environment.NewLine);
                if(Flag("qa")!=""||Flag("startup")!=""){Environment.ExitCode=1;return;}
                MessageBox.Show("工作笔记未能打开："+ex.Message+"\n可查看："+Path.Combine(ConfigRoot,"startup-error.log"),"工作笔记",MessageBoxButtons.OK,MessageBoxIcon.Error);
            }
        }
        if(!string.IsNullOrEmpty(PendingUpdateInstaller)&&File.Exists(PendingUpdateInstaller)) {
            try {
                Process.Start(new ProcessStartInfo(PendingUpdateInstaller,"/SILENT /CLOSEAPPLICATIONS /NORESTART"){UseShellExecute=true});
            } catch(Exception ex) {
                MessageBox.Show("无法启动更新安装包："+ex.Message+"\n请手动运行："+PendingUpdateInstaller,"工作笔记",MessageBoxButtons.OK,MessageBoxIcon.Error);
            }
        }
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
        Text="欢迎使用工作笔记";Icon=Program.AppIcon;ClientSize=new Size(610,465);FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;MinimizeBox=false;StartPosition=FormStartPosition.CenterScreen;
        Font=new Font("Microsoft YaHei UI",10);BackColor=Color.FromArgb(245,247,250);
        Label title=new Label{Text="把工作留在自己的笔记里",Font=new Font(Font.FontFamily,20),Location=new Point(30,24),AutoSize=true};Controls.Add(title);
        Controls.Add(new Label{Text="先选择数据位置。升级和卸载程序后，历史记录仍会保留。",Location=new Point(32,75),Size=new Size(550,25)});
        create=new RadioButton{Text="创建新工作笔记",Location=new Point(32,123),AutoSize=true,Checked=true};
        reuse=new RadioButton{Text="打开已有数据",Location=new Point(224,123),AutoSize=true};
        migrate=new RadioButton{Text="迁移旧工作台数据",Location=new Point(394,123),AutoSize=true};Controls.AddRange(new Control[]{create,reuse,migrate});
        Controls.Add(new Label{Text="数据存储文件夹",Location=new Point(32,179),AutoSize=true});
        target=new TextBox{Location=new Point(32,207),Size=new Size(443,29),Text=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),"工作笔记数据")};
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
    void Browse(TextBox input){using(FolderBrowserDialog picker=new FolderBrowserDialog()){picker.Description="选择工作笔记数据文件夹";if(Directory.Exists(input.Text))picker.SelectedPath=input.Text;if(picker.ShowDialog(this)==DialogResult.OK)input.Text=picker.SelectedPath;}}
}

internal class NotebookForm:Form {
    WebView2 web=new WebView2();NotifyIcon tray;ToolStripMenuItem trayFloatItem;Process backend;string data,url,token;bool exiting=false;System.Windows.Forms.Timer qaTimer;
    CoreWebView2Environment webEnv;FloatingWidgetHost floatingHost;
    RegisteredWaitHandle wakeWait;
    internal NotebookForm(string dataPath) {
        data=dataPath;Text="工作笔记 V"+Application.ProductVersion;Icon=Program.AppIcon;Size=new Size(1420,950);MinimumSize=new Size(820,620);StartPosition=FormStartPosition.CenterScreen;
        FormBorderStyle=FormBorderStyle.None;BackColor=Color.FromArgb(246,248,247);
        if(Program.Flag("startup")!=""){Opacity=0;ShowInTaskbar=false;}
        if(Program.Flag("qa")!=""){StartPosition=FormStartPosition.Manual;Location=new Point(-20000,-20000);}
        wakeWait=ThreadPool.RegisterWaitForSingleObject(Program.WakeSignal,(s,t)=>{Program.Trace("wake received");if(!IsDisposed&&IsHandleCreated)BeginInvoke((Action)ShowNotebook);},null,-1,false);
        web.Dock=DockStyle.Fill;Controls.Add(web);
        ContextMenuStrip trayMenu=new ContextMenuStrip();
        trayMenu.Items.Add("打开工作笔记",null,(s,e)=>ShowNotebook());
        trayFloatItem=new ToolStripMenuItem("显示桌面悬浮窗"){Checked=true};
        trayFloatItem.Click+=(s,e)=>{if(floatingHost!=null)floatingHost.SetEnabledFromMenu(!trayFloatItem.Checked);};
        trayMenu.Items.Add(trayFloatItem);
        trayMenu.Items.Add("打开数据文件夹",null,(s,e)=>Process.Start(new ProcessStartInfo(data){UseShellExecute=true}));
        trayMenu.Items.Add("切换数据位置…",null,async(s,e)=>await SwitchData());
        trayMenu.Items.Add("退出工作笔记",null,async(s,e)=>await ExitNotebook());
        tray=new NotifyIcon{Icon=Icon,Text="工作笔记",ContextMenuStrip=trayMenu,Visible=Program.Flag("qa")==""};tray.DoubleClick+=(s,e)=>ShowNotebook();
        Shown+=async(s,e)=>{
            bool startup=Program.Flag("startup")!="";
            if(startup){Hide();Opacity=1;ShowInTaskbar=true;}
            bool failed=false;
            try { await StartNotebook(); }
            catch(Exception ex){
                Directory.CreateDirectory(Program.ConfigRoot);
                File.AppendAllText(Path.Combine(Program.ConfigRoot,"startup-error.log"),ex+Environment.NewLine);
                if(Program.Flag("qa")==""&&!startup)MessageBox.Show(this,ex.Message,"打开工作笔记失败",MessageBoxButtons.OK,MessageBoxIcon.Error);
                Environment.ExitCode=1;failed=true;
            }
            if(failed)await ExitNotebook(true);
        };
        FormClosing+=(s,e)=>{Program.Trace("closing reason="+e.CloseReason+" exiting="+exiting);if(!exiting&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;Hide();if(Program.Flag("qa")==""){tray.ShowBalloonTip(2200,"工作笔记在后台运行","双击托盘图标可重新打开，右键可完整退出。",ToolTipIcon.Info);}}};
        FormClosed+=(s,e)=>{if(exiting)return;wakeWait.Unregister(null);if(floatingHost!=null){floatingHost.Dispose();floatingHost=null;}tray.Visible=false;tray.Dispose();web.Dispose();if(backend!=null){try{if(!backend.HasExited)backend.Kill();}catch(InvalidOperationException){}finally{backend.Dispose();backend=null;}}};
    }
    protected override void WndProc(ref Message message){if(message.Msg==Native.ShowMessage)ShowNotebook();base.WndProc(ref message);}
    void PublishWindowState(){if(web.CoreWebView2!=null)web.CoreWebView2.PostWebMessageAsJson("{\"type\":\"window-state\",\"maximized\":"+(WindowState==FormWindowState.Maximized?"true":"false")+"}");}
    void ToggleMaximize(){MaximizedBounds=Screen.FromControl(this).WorkingArea;WindowState=WindowState==FormWindowState.Maximized?FormWindowState.Normal:FormWindowState.Maximized;PublishWindowState();}
    internal void NotifyMainWeb(object payload){if(!IsDisposed&&web.CoreWebView2!=null)web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(payload));}
    internal void SyncTrayFloatState(bool enabled){if(trayFloatItem!=null)trayFloatItem.Checked=enabled;}
    internal void OpenMainAt(string targetPage){
        ShowNotebook();
        if(web.CoreWebView2==null)return;
        if(targetPage=="floating-settings")NotifyMainWeb(new {type="open-floating-settings"});
        else if(!string.IsNullOrEmpty(targetPage))web.ExecuteScriptAsync("if(typeof page==='function')page('"+targetPage.Replace("'","")+"');");
    }
    bool printingNote;
    bool applyingUpdate;
    void WindowCommand(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        // Only the exact local application origin may operate this native window.
        Uri source;if(!Uri.TryCreate(e.Source,UriKind.Absolute,out source)||source.GetLeftPart(UriPartial.Authority)!=url)return;
        string command;try{command=e.TryGetWebMessageAsString();}catch(ArgumentException){return;}
        if(command=="minimize")WindowState=FormWindowState.Minimized;
        else if(command=="maximize")ToggleMaximize();
        else if(command=="close")Close(); // Existing close-to-tray behavior preserves live drafts.
        else if(command=="floating-sync"){if(floatingHost!=null)BeginInvoke((Action)(()=>floatingHost.SyncFromBackend()));}
        else if(command=="floating-reset-position"){if(floatingHost!=null)BeginInvoke((Action)(()=>floatingHost.ResetPosition()));}
        else if(command=="apply-update"){BeginInvoke((Action)(()=>ApplyDownloadedUpdate()));}
        else if(command!=null&&command.StartsWith("notes-pdf:",StringComparison.Ordinal)){
            string title=command.Substring("notes-pdf:".Length);
            BeginInvoke((Action)(()=>PrintNotePdf(title)));
        }
        else if(command=="drag"){Native.ReleaseCapture();Native.SendMessage(Handle,0xA1,new IntPtr(2),IntPtr.Zero);}
        else if(command!=null&&command.StartsWith("resize-")&&WindowState!=FormWindowState.Maximized){
            var edges=new Dictionary<string,int>{{"w",10},{"e",11},{"n",12},{"nw",13},{"ne",14},{"s",15},{"sw",16},{"se",17}};
            int hit;if(edges.TryGetValue(command.Substring(7),out hit)){Native.ReleaseCapture();Native.SendMessage(Handle,0xA1,new IntPtr(hit),IntPtr.Zero);}
        }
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
    internal void ShowNotebook(){Program.Trace("show notebook");Show();if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;Activate();}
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
        web.CoreWebView2.NavigationStarting+=(s,e)=>{if(!e.Uri.StartsWith(url+"/",StringComparison.OrdinalIgnoreCase)&&e.Uri!="about:blank"){e.Cancel=true;if(e.Uri.StartsWith("https://")||e.Uri.StartsWith("http://"))Process.Start(new ProcessStartInfo(e.Uri){UseShellExecute=true});}};
        web.CoreWebView2.NewWindowRequested+=(s,e)=>{e.Handled=true;if(e.Uri.StartsWith("https://")||e.Uri.StartsWith("http://"))Process.Start(new ProcessStartInfo(e.Uri){UseShellExecute=true});};
        web.CoreWebView2.DownloadStarting+=(s,e)=>{string folder=Path.Combine(data,"exports");Directory.CreateDirectory(folder);string name=Path.GetFileName(e.ResultFilePath);string path=Path.Combine(folder,name);if(File.Exists(path))path=Path.Combine(folder,Path.GetFileNameWithoutExtension(name)+"-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")+Path.GetExtension(name));e.ResultFilePath=path;};
        web.NavigationCompleted+=async(s,e)=>{
            if(!e.IsSuccess)return;
            token=await web.ExecuteScriptAsync("document.querySelector('meta[name=workbench-token]').content");token=Program.Json.Deserialize<string>(token);
            PublishWindowState();
            if(floatingHost==null&&(Program.Flag("qa")==""||Program.Flag("qa-floating")!="")){
                floatingHost=new FloatingWidgetHost(this,webEnv,url);
                await floatingHost.InitializeAsync();
            }
            if(Program.Flag("qa")=="")return;
            string qaPage=Program.Flag("qa-page");
            string qaReadyScript=qaPage=="appearance"?"Boolean(document.querySelector('.pearl-theme-grid'))":qaPage=="floating"?"Boolean(document.querySelector('.float-preview-pill'))":qaPage=="templates"?"Boolean(document.querySelector('#v22-template-body'))":qaPage=="projects"?"Boolean(document.querySelector('.project-detail'))":qaPage=="notes"?"Boolean(document.querySelector('[data-drop-folder]'))":"Boolean(document.querySelector('.day-strip') && document.querySelector('.matrix-head h2')?.textContent==='今日事项')";
            for(int i=0;i<100;i++){if(await web.ExecuteScriptAsync(qaReadyScript)=="true")break;await Task.Delay(100);}
            for(int i=0;i<30;i++){if(await web.ExecuteScriptAsync("document.getAnimations().some(a=>a.playState==='running') || (typeof gsap!=='undefined' && gsap.globalTimeline.getChildren(false,true,true).some(t=>t.isActive()))")=="false")break;await Task.Delay(100);}
            if(Program.Flag("qa-floating")!=""&&floatingHost!=null)await floatingHost.RunQaCaptureAsync(Program.Flag("qa-floating"));
            string proof=await web.ExecuteScriptAsync("JSON.stringify({title:document.title,page:state.page,version:state.data.product_version,days:document.querySelectorAll('.day-btn').length,datePicker:!!document.querySelector('#home-date'),heading:document.querySelector('.matrix-head h2')?.textContent,quadrants:document.querySelectorAll('.quadrant').length,data:state.data.tasks.length,notePanes:document.querySelectorAll('.notes-pane').length,overflow:document.documentElement.scrollWidth>innerWidth})");
            if(Program.Flag("qa-report")!=""){var qaEvidence=Program.Json.Deserialize<Dictionary<string,object>>(Program.Json.Deserialize<string>(proof));int menuCount=0;foreach(Control c in Controls)if(c is MenuStrip)menuCount++;qaEvidence["native_menu_count"]=menuCount;qaEvidence["native_title"]=Text;File.WriteAllText(Program.Flag("qa-report"),Program.Json.Serialize(qaEvidence),Encoding.UTF8);}
            if(Program.Flag("qa-screenshot")!="")using(var stream=File.Create(Program.Flag("qa-screenshot")))await web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
            if(Program.Flag("qa-download")!=""){web.CoreWebView2.DownloadStarting+=(ds,de)=>{de.DownloadOperation.StateChanged+=(os,oe)=>{if(de.DownloadOperation.State==CoreWebView2DownloadState.Completed)File.WriteAllText(Program.Flag("qa-download"),de.ResultFilePath,Encoding.UTF8);};};await web.ExecuteScriptAsync("(()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['# 离线导出验收'],{type:'text/markdown'}));a.download='离线验收.md';a.click()})()");}
            qaTimer=new System.Windows.Forms.Timer{Interval=Program.Flag("qa-floating")!=""?600:20000};qaTimer.Tick+=async(ts,te)=>{qaTimer.Stop();await ExitNotebook(true);};qaTimer.Start();
        };
        web.CoreWebView2.Navigate(url+(Program.Flag("qa-page")=="appearance"?"/?page=settings&tab=appearance":Program.Flag("qa-page")=="floating"?"/?page=settings&tab=floating":Program.Flag("qa-page")=="templates"?"/?page=settings&tab=templates":Program.Flag("qa-page")=="projects"?"/?page=projects":Program.Flag("qa-page")=="notes"?"/?page=notes":"/"));
    }
    async Task<bool> CanExit() {
        if(web.CoreWebView2==null)return true;
        if(printingNote){MessageBox.Show(this,"PDF 正在导出，请等待完成。","工作笔记");return false;}
        string dirty=await web.ExecuteScriptAsync("Boolean(state.quickDraft||state.homeLogDraft||scratchDirty()||notesDirty()||N.saving||taskReminderDirty()||state.reportDraft!==null&&state.reportEditing||typeof dossierDirty==='function'&&dossierDirty()||typeof V22!=='undefined'&&(v22TemplateDirty()||V22.reportBusy)||typeof V25!=='undefined'&&(v25SettingsDirty()||V25.busy)||document.querySelector('.daily-task-edit')||document.querySelector('dialog[open]'))");
        if(dirty=="true"&&MessageBox.Show(this,"有尚未保存的输入。请先保存，或选择继续退出并放弃这些输入。","工作笔记",MessageBoxButtons.OKCancel,MessageBoxIcon.Information)!=DialogResult.OK)return false;
        try{if(Convert.ToBoolean(Get("/api/desktop/busy")["busy"])){MessageBox.Show(this,"项目资料正在处理，请等待完成后再退出或切换数据。","工作笔记");return false;}}catch(WebException){if(backend!=null&&!backend.HasExited){MessageBox.Show(this,"本地服务暂时无法响应，请稍后再退出。","工作笔记");return false;}}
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

internal sealed class FloatingWidgetHost:IDisposable {
    readonly NotebookForm owner;
    readonly CoreWebView2Environment env;
    readonly string url;
    readonly string posFile;
    FloatingBarWindow barForm;
    QuickCaptureWindow captureForm;
    ContextMenuStrip contextMenu;
    ToolStripMenuItem orientItem;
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
        contextMenu.Items.Add("关闭悬浮窗",null,(s,e)=>SetEnabledFromMenu(false));
        orientItem=new ToolStripMenuItem("切换为竖向排布");
        orientItem.Click+=(s,e)=>ToggleOrientation();
        contextMenu.Items.Add(orientItem);
        contextMenu.Items.Add("自定义显示按钮…",null,(s,e)=>{HideCapture();owner.OpenMainAt("floating-settings");});
        contextMenu.Items.Add(new ToolStripSeparator());
        contextMenu.Items.Add("打开工作笔记",null,(s,e)=>{HideCapture();owner.ShowNotebook();});
    }

    internal async Task InitializeAsync() {
        if(disposed)return;
        barForm=new FloatingBarWindow(this,isQaOffscreen);
        captureForm=new QuickCaptureWindow(this,isQaOffscreen);
        Point startPos=LoadSavedPosition(barForm.Size);
        barForm.Location=startPos;
        // Create handles cleanly without activating or stealing foreground focus.
        var _h1=barForm.Handle;
        var _h2=captureForm.Handle;
        await barForm.InitWebAsync(env,url);
        await captureForm.InitWebAsync(env,url);
    }

    Point DefaultPosition(Size size) {
        if(isQaOffscreen)return new Point(-18000,-18000);
        Rectangle area=Screen.PrimaryScreen.WorkingArea;
        return new Point(Math.Max(area.Left+12,area.Right-size.Width-24),Math.Max(area.Top+24,area.Top+140));
    }

    Point ClampPosition(Point pt,Size size) {
        if(isQaOffscreen)return new Point(-18000,-18000);
        Rectangle area=Screen.FromPoint(new Point(pt.X+size.Width/2,pt.Y+size.Height/2)).WorkingArea;
        int x=Math.Max(area.Left+4,Math.Min(pt.X,area.Right-size.Width-4));
        int y=Math.Max(area.Top+4,Math.Min(pt.Y,area.Bottom-size.Height-4));
        return new Point(x,y);
    }

    Point LoadSavedPosition(Size size) {
        if(isQaOffscreen)return new Point(-18000,-18000);
        try{
            if(File.Exists(posFile)){
                var dict=Program.Json.Deserialize<Dictionary<string,int>>(File.ReadAllText(posFile,Encoding.UTF8));
                if(dict!=null&&dict.ContainsKey("x")&&dict.ContainsKey("y"))
                    return ClampPosition(new Point(dict["x"],dict["y"]),size);
            }
        }catch{}
        return DefaultPosition(size);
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
        if(disposed||barForm==null)return;
        barForm.Location=DefaultPosition(barForm.Size);
        SaveCurrentPosition();
        if(captureForm!=null&&captureForm.Visible)PositionCaptureNextToBar();
    }

    internal void SyncFromBackend() {
        if(disposed)return;
        if(barForm!=null)barForm.PostSync();
        if(captureForm!=null&&captureForm.Visible)captureForm.PostSync();
    }

    internal void SetEnabledFromMenu(bool enabled) {
        if(disposed)return;
        try{
            var updated=owner.PostJson("/api/floating-widget",new Dictionary<string,object>{{"enabled",enabled}});
            ApplyBarState(enabled,barForm.LogicalWidth,barForm.LogicalHeight,orientation);
            owner.NotifyMainWeb(new {type="floating-updated",settings=updated});
        }catch{}
    }

    void ToggleOrientation() {
        if(disposed)return;
        string next=orientation=="vertical"?"horizontal":"vertical";
        try{
            var updated=owner.PostJson("/api/floating-widget",new Dictionary<string,object>{{"orientation",next}});
            SyncFromBackend();
            owner.NotifyMainWeb(new {type="floating-updated",settings=updated});
        }catch{}
    }

    internal void ApplyBarState(bool enabled,int logicalW,int logicalH,string orient) {
        if(disposed||barForm==null)return;
        orientation=orient??"horizontal";
        if(orientItem!=null)orientItem.Text=orientation=="vertical"?"切换为横向排布":"切换为竖向排布";
        owner.SyncTrayFloatState(enabled);
        barForm.UpdateLogicalSize(logicalW,logicalH);
        if(!isQaOffscreen)barForm.Location=ClampPosition(barForm.Location,barForm.Size);
        if(enabled){
            if(!barForm.Visible)Native.ShowWindow(barForm.Handle,4 /* SW_SHOWNOACTIVATE */);
            barForm.Visible=true;
            Native.SetWindowPos(barForm.Handle,Native.HWND_TOPMOST,0,0,0,0,0x0001|0x0002|0x0010|0x0040);
        }else{
            HideCapture();
            barForm.Hide();
        }
    }

    internal void ShowBarMenu() {
        if(disposed||isQaOffscreen)return;
        contextMenu.Show(Cursor.Position);
    }

    internal void ToggleOrOpenCapture(string kind) {
        if(disposed||captureForm==null)return;
        if(captureForm.Visible&&activeKind==kind){
            HideCapture();
            return;
        }
        activeKind=kind;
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
        int gap=8;
        int x,y;
        if(orientation=="vertical"){
            x=(barForm.Right+gap+captureForm.Width<=work.Right)?barForm.Right+gap:barForm.Left-captureForm.Width-gap;
            y=barForm.Top;
        }else{
            x=(barForm.Left+captureForm.Width<=work.Right)?barForm.Left:barForm.Right-captureForm.Width;
            y=(barForm.Bottom+gap+captureForm.Height<=work.Bottom)?barForm.Bottom+gap:barForm.Top-captureForm.Height-gap;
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

    internal void OpenMainFromCapture(string page) {
        HideCapture();
        owner.OpenMainAt(page);
    }

    internal async Task RunQaCaptureAsync(string outDir) {
        Directory.CreateDirectory(outDir);
        for(int i=0;i<60;i++){if(barForm.IsWebReady&&captureForm.IsWebReady)break;await Task.Delay(100);}
        await Task.Delay(250);
        using(var s1=File.Create(Path.Combine(outDir,"floating-bar-3btn.png")))
            await barForm.Web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,s1);
        ToggleOrOpenCapture("task");
        await Task.Delay(250);
        using(var s2=File.Create(Path.Combine(outDir,"floating-capture-task.png")))
            await captureForm.Web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,s2);
        ToggleOrOpenCapture("requirement");
        await Task.Delay(250);
        using(var s3=File.Create(Path.Combine(outDir,"floating-capture-req.png")))
            await captureForm.Web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,s3);
        string barInfo=await barForm.Web.ExecuteScriptAsync("JSON.stringify({buttons:document.querySelectorAll('.float-btn').length,w:innerWidth,h:innerHeight})");
        File.WriteAllText(Path.Combine(outDir,"floating-qa.json"),Program.Json.Deserialize<string>(barInfo),Encoding.UTF8);
        HideCapture();
    }

    public void Dispose() {
        if(disposed)return;
        disposed=true;
        try{if(captureForm!=null){captureForm.AllowDisposeClose=true;captureForm.Close();captureForm.Dispose();captureForm=null;}}catch{}
        try{if(barForm!=null){barForm.AllowDisposeClose=true;barForm.Close();barForm.Dispose();barForm=null;}}catch{}
        try{if(contextMenu!=null)contextMenu.Dispose();}catch{}
    }
}

internal sealed class FloatingBarWindow:Form {
    readonly FloatingWidgetHost host;
    internal readonly WebView2 Web=new WebView2();
    internal bool IsWebReady=false;
    internal bool AllowDisposeClose=false;
    internal int LogicalWidth=128,LogicalHeight=40;

    internal FloatingBarWindow(FloatingWidgetHost ownerHost,bool qaOffscreen) {
        host=ownerHost;
        Text="工作笔记悬浮栏";
        FormBorderStyle=FormBorderStyle.None;
        ShowInTaskbar=false;
        TopMost=true;
        StartPosition=FormStartPosition.Manual;
        BackColor=Color.Black;
        Size=ScaleSize(LogicalWidth,LogicalHeight);
        if(qaOffscreen)Location=new Point(-18000,-18000);
        Web.Dock=DockStyle.Fill;
        Web.DefaultBackgroundColor=Color.Transparent;
        Controls.Add(Web);
        FormClosing+=(s,e)=>{if(!AllowDisposeClose&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;host.SetEnabledFromMenu(false);}};
    }

    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get {
            var cp=base.CreateParams;
            cp.ExStyle|=0x00000080 /* WS_EX_TOOLWINDOW */ | 0x08000000 /* WS_EX_NOACTIVATE */ | 0x00000008 /* WS_EX_TOPMOST */;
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
    protected override void WndProc(ref Message m) {
        if(m.Msg==0x0021 /* WM_MOUSEACTIVATE */){m.Result=new IntPtr(3 /* MA_NOACTIVATE */);return;}
        if(m.Msg==0x0232 /* WM_EXITSIZEMOVE */){host.SaveCurrentPosition();host.PositionCaptureNextToBar();}
        base.WndProc(ref m);
    }

    Size ScaleSize(int w,int h) {
        double factor=(DeviceDpi>0?DeviceDpi:96)/96.0;
        return new Size((int)Math.Ceiling(w*factor),(int)Math.Ceiling(h*factor));
    }

    internal void UpdateLogicalSize(int w,int h) {
        LogicalWidth=w;LogicalHeight=h;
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
        Web.CoreWebView2.Settings.AreDefaultContextMenusEnabled=false;
        Web.CoreWebView2.WebMessageReceived+=(s,e)=>{
            Uri src;if(!Uri.TryCreate(e.Source,UriKind.Absolute,out src)||src.GetLeftPart(UriPartial.Authority)!=baseUrl)return;
            string msg;try{msg=e.TryGetWebMessageAsString();}catch(ArgumentException){return;}
            if(msg=="float-drag"){
                BeginInvoke((Action)(()=>{Native.ReleaseCapture();Native.SendMessage(Handle,0xA1,new IntPtr(2),IntPtr.Zero);host.SaveCurrentPosition();host.PositionCaptureNextToBar();}));
            }else if(msg=="float-menu"){
                BeginInvoke((Action)(()=>host.ShowBarMenu()));
            }else if(msg!=null&&msg.StartsWith("float-open:",StringComparison.Ordinal)){
                string kind=msg.Substring("float-open:".Length);
                BeginInvoke((Action)(()=>host.ToggleOrOpenCapture(kind)));
            }else if(msg!=null&&msg.StartsWith("float-bar-state:",StringComparison.Ordinal)){
                string[] parts=msg.Substring("float-bar-state:".Length).Split(':');
                if(parts.Length>=4){
                    bool en=parts[0]=="1";int w,h;
                    if(int.TryParse(parts[1],out w)&&int.TryParse(parts[2],out h)){
                        string orient=parts[3];
                        BeginInvoke((Action)(()=>host.ApplyBarState(en,w,h,orient)));
                    }
                }
            }
        };
        Web.NavigationCompleted+=(s,e)=>{if(e.IsSuccess)IsWebReady=true;};
        Web.CoreWebView2.Navigate(baseUrl+"/floating?mode=bar");
    }

    internal void PostSync() {
        if(Web.CoreWebView2!=null)Web.CoreWebView2.PostWebMessageAsJson("{\"type\":\"sync\"}");
    }
    internal void SetActiveKind(string kind) {
        if(Web.CoreWebView2!=null)Web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new {type="active-kind",kind=kind}));
    }
}

internal sealed class QuickCaptureWindow:Form {
    readonly FloatingWidgetHost host;
    internal readonly WebView2 Web=new WebView2();
    internal bool IsWebReady=false;
    internal bool AllowDisposeClose=false;

    internal QuickCaptureWindow(FloatingWidgetHost ownerHost,bool qaOffscreen) {
        host=ownerHost;
        Text="工作笔记速记";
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
            if(msg=="float-close-capture")BeginInvoke((Action)(()=>host.HideCapture()));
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
        Web.NavigationCompleted+=(s,e)=>{if(e.IsSuccess)IsWebReady=true;};
        Web.CoreWebView2.Navigate(baseUrl+"/floating?mode=capture");
    }

    internal void OpenKind(string kind) {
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
