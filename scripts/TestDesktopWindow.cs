using System;
using System.Drawing;
using System.Windows.Forms;
using System.Reflection;
using System.Threading;
using System.IO;
using System.Collections.Generic;
using System.Runtime.InteropServices;

// Drive the actual WinForms maximize handler without starting a WebView or backend.
class TestDesktopWindow {
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr handle,int msg,IntPtr wp,IntPtr lp);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr handle,int index);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr handle);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr handle,int command);
    [STAThread] static int Main(string[] args){
        Application.EnableVisualStyles();
        var app=Assembly.LoadFrom(Path.GetFullPath(args[0]));
        var program=app.GetType("Program");
        const BindingFlags stat=BindingFlags.Static|BindingFlags.NonPublic;
        var dir=Path.GetFullPath(args[1]);
        program.GetField("Root",stat).SetValue(null,Path.GetDirectoryName(Path.GetFullPath(args[0])));
        program.GetField("ConfigRoot",stat).SetValue(null,dir);
        program.GetField("WakeSignal",stat).SetValue(null,new EventWaitHandle(false,EventResetMode.AutoReset));
        ((Dictionary<string,string>)program.GetField("Flags",stat).GetValue(null))["qa"]="1";
        const BindingFlags inst=BindingFlags.Instance|BindingFlags.NonPublic;
        var type=app.GetType("NotebookForm");
        var toggle=type.GetMethod("ToggleMaximize",inst);
        int errors=0;
        var inset=type.GetMethod("LocalWorkArea",stat);
        if(inset!=null){
            foreach(Point origin in new[]{new Point(-2560,0),new Point(1920,-88),new Point(0,-1080),new Point(-120,1080)}){
                Rectangle monitor=new Rectangle(origin,new Size(1920,1080));
                Rectangle work=new Rectangle(origin.X+40,origin.Y+48,1880,1032);
                if((Rectangle)inset.Invoke(null,new object[]{monitor,work})!=new Rectangle(40,48,1880,1032))errors++;
            }
            Console.WriteLine("Synthetic monitor offsets: "+(errors==0?"PASS":"FAIL"));
        }
        using(var f=(Form)Activator.CreateInstance(type,inst,null,new object[]{dir},null)){
            f.Opacity=0;
            // Shown is posted. Do not pump it or start the application.
            f.Show();
            int style=GetWindowLong(f.Handle,-16);
            if((style&0xa0000)!=0xa0000)errors++;
            Console.WriteLine("Window style {0:X8}, native minimize box {1}, system menu {2}",style,(style&0x20000)!=0,(style&0x80000)!=0);
            foreach(var screen in Screen.AllScreens){
                f.WindowState=FormWindowState.Normal;
                var work=screen.WorkingArea;
                foreach(var sz in new[]{new Size(960,640),new Size(1280,800),new Size(820,620),new Size(820,600)}){
                    f.Bounds=new Rectangle(work.Left+18,work.Top+12,Math.Min(sz.Width,work.Width-36),Math.Min(sz.Height,work.Height-24));
                    var normal=f.Bounds;
                    var pad=(f.Width-f.ClientSize.Width)/2;
                    var w=f.Width;var h=f.Height;
                    if(pad<5 || (style&0x40000)==0 )errors++;
                    var spots=new[]{new Point(1,h/2),new Point(w-2,h/2),new Point(w/2,1),
                        new Point(1,1),new Point(w-2,1),new Point(w/2,h-2),new Point(1,h-2),new Point(w-2,h-2)};
                    for(int i=0;i<spots.Length;i++){
                        var pt=new Point(f.Left+spots[i].X,f.Top+spots[i].Y);
                        var result=SendMessage(f.Handle,0x84,IntPtr.Zero,new IntPtr((pt.X&65535)|(pt.Y<<16))).ToInt32();
                        if(result!=10+i){Console.WriteLine("Edge {0} returned {1}",i,result);errors++;}
                    }
                    toggle.Invoke(f,null);
                    if(f.Padding.Left!=0)errors++;
                    var max=f.Bounds;
                    var delta=Rectangle.Intersect(max,work);
                    bool ok=f.WindowState==FormWindowState.Maximized && Math.Abs(delta.Width-work.Width)<=2 && Math.Abs(delta.Height-work.Height)<=2
                        && Math.Abs(max.Width-work.Width)<=2 && Math.Abs(max.Height-work.Height)<=2;
                    toggle.Invoke(f,null);
                    ok=ok && f.WindowState==FormWindowState.Normal && f.Bounds==normal;
                    Console.WriteLine("{0} work={1} max={2} restore={3} {4}",screen.DeviceName,work,max,f.Bounds,ok?"PASS":"FAIL");
                    if(!ok)errors++;
                }
                foreach(var entry in new[]{"Taskbar","ShowNotebook","WakeNotebook"}){
                    foreach(bool maximized in new[]{false,true}){
                        f.WindowState=FormWindowState.Normal;
                        f.Bounds=new Rectangle(work.Left+16,work.Top+10,960,640);
                        if(maximized)toggle.Invoke(f,null);
                        var before=f.Bounds;
                        ShowWindow(f.Handle,6);
                        bool wasMinimized=IsIconic(f.Handle);
                        if(entry=="Taskbar")SendMessage(f.Handle,0x0112,new IntPtr(0xF120),IntPtr.Zero);
                        else type.GetMethod(entry,inst).Invoke(f,null);
                        bool restored=wasMinimized && !IsIconic(f.Handle) && f.Visible && f.Bounds==before && work.Contains(f.Bounds)
                            && (f.WindowState==FormWindowState.Maximized)==maximized;
                        Console.WriteLine("{0} {1} maximized={2} restored={3} {4}",screen.DeviceName,entry,maximized,f.Bounds,restored?"PASS":"FAIL");
                        if(!restored)errors++;
                    }
                }
            }
        }
        return errors;
    }
}
