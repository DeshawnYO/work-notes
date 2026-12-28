using System;
using System.Collections.Generic;
using System.IO;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed partial class FloatingPetWindow {
    // Each pose is rasterized from the same rig. Keep one facing, mirror only at draw time.
    sealed class MotionLibrary : IDisposable {
        readonly Dictionary<string,Bitmap[]> clips=new Dictionary<string,Bitmap[]>();
        public MotionLibrary(string dir) {
            try {
                foreach(string key in "sit lie sleep sad curious down turn walk run happy play yawn stretch lick".Split(' ')){
                    using(var sheet=new Bitmap(Path.Combine(dir,"real-"+key+".png"))){
                        var frames=new Bitmap[sheet.Width/256];clips.Add(key,frames);
                        for(int i=0;i<frames.Length;i++){
                            var b=new Bitmap(256,200,PixelFormat.Format32bppPArgb);
                            frames[i]=b;
                            using(var g=Graphics.FromImage(b)){
                                g.CompositingMode=CompositingMode.SourceCopy;
                                g.InterpolationMode=InterpolationMode.HighQualityBicubic;
                                g.PixelOffsetMode=PixelOffsetMode.Half;
                                g.DrawImage(sheet,new Rectangle(0,0,256,200),new Rectangle(256*i,0,256,200),GraphicsUnit.Pixel);
                            }
                        }
                    }
                }
            } catch {Dispose();throw;}
        }
        public Bitmap At(string key,double fraction){
            Bitmap[] frames=clips[key];
            return frames[Math.Max(0,Math.Min(frames.Length-1,(int)(fraction*frames.Length)))];
        }
        public void Dispose(){foreach(var strip in clips.Values)foreach(var b in strip)if(b!=null)b.Dispose();clips.Clear();}
    }
    MotionLibrary library;
    Bitmap portrait;
    string portraitId="";
    bool humanPortrait;
    long atlasStamp;
    double clipStart;
    int currentClip;
    string activeClips="";
    static readonly int[] clipOffsets={0,24,36,56,72,84,96};
    internal void SetPortrait(string folder,string id,bool human){
        humanPortrait=human;
        long stamp=0;
        if(System.Text.RegularExpressions.Regex.IsMatch(id??"", @"\A[a-f0-9]{32}\z"))
            stamp=File.GetLastWriteTimeUtc(Path.Combine(folder,id,"atlas.png")).Ticks;
        if(id==portraitId&&stamp==atlasStamp)return;
        Bitmap next=null;string mask="";
        if(System.Text.RegularExpressions.Regex.IsMatch(id??"", @"\A[a-f0-9]{32}\z")){
            try{
                string manifest=Path.Combine(folder,id,"clips.txt");
                if(human&&File.Exists(manifest)){
                    string candidate=File.ReadAllText(manifest);
                    if(System.Text.RegularExpressions.Regex.IsMatch(candidate,"^[01]{12}$"))mask=candidate;
                }
                // Decode once and release the file so the user can switch or delete it.
                using(var raw=new Bitmap(Path.Combine(folder,id,"atlas.png"))){
                    if((raw.Width==2304 && raw.Height==1536)||(raw.Width==3072 && raw.Height==2304)||(raw.Width==4608 && raw.Height==3456))
                        next=raw.Clone(new Rectangle(0,0,raw.Width,raw.Height),PixelFormat.Format32bppPArgb);
                }
            }catch(Exception ex){Program.LogFloating("portrait "+ex.GetType().Name);}
        }
        if(id!="" && next==null)return;
        if(portrait!=null)portrait.Dispose();
        if(next!=null){dogX=210;dogVx=0;currentClip=2;clipStart=clock.Elapsed.TotalSeconds;playUntil=clipStart+1.5;}
        portrait=next;activeClips=mask;
        atlasStamp=stamp;
        portraitId=next==null?"":id;
        needsFrame=true;
    }
    void DrawPortrait(Graphics g, double now){
        if(portrait.Width>=3072){
            int clip=disconnected?5:thinking?4:now<playUntil?2:now<cheerUntil?3:
                     now<listenUntil||now<holdUntil||host.ShowingSpeech||watching?1:0;
            if(style=="轻动" && clip==0)clip=5;
            if(activeClips!=""){
                // breath, blink, wave, listen, think, talk, notice, like, clap, stretch, yawn, rest
                int idle=style=="轻动"?0:now%90<1.2?9:now%67<1.2?10:now%7<1.2?1:0;
                clip=disconnected?11:thinking?4:now<playUntil?2:now<cheerUntil?(activeClips[8]=='1'&&(activeClips[7]=='0'||((int)cheerUntil)%2==0)?8:7):
                     now<listenUntil||watching?3:host.ShowingSpeech?(now<holdUntil&&activeClips[5]=='0'?6:5):now<holdUntil?6:idle;
                if(activeClips[clip]=='0')clip=0;
            }
            if(clip!=currentClip){currentClip=clip;clipStart=now;}
            int start=activeClips!=""?clip*8:clipOffsets[clip],count=activeClips!=""?8:clipOffsets[clip+1]-start;
            int tick=(int)(Math.Max(0,now-clipStart)*(clip==0?9:clip==2?13:11));
            int cell=reduceMotion||style=="照片"?0:start+(clip==0||clip==4?tick%count:Math.Min(tick,count-1));
            if(activeClips!=""&&!reduceMotion&&style!="照片"){
                tick=(int)(Math.Max(0,now-clipStart)*6.67);
                cell=start+(clip==0||clip==4||clip==5?tick%8:Math.Min(tick,7));
            }
            float width=humanPortrait?168:144;
            int tileW=portrait.Width/12,tileH=portrait.Height/8;
            var target=new RectangleF(dogX-width/2,(humanPortrait?198f:GroundY)-width*1.125f,width,width*1.125f);
            g.DrawImage(portrait,target,new RectangleF((cell%12)*tileW,(cell/12)*tileH,tileW,tileH),GraphicsUnit.Pixel);
            return;
        }
        int frame=reduceMotion?0:((int)((now%4)*24));
        if(!reduceMotion && now<cheerUntil)frame=75;
        if(disconnected)frame=0;
        var area=new RectangleF(dogX-62,GroundY-124,124,124);
        var before=g.Save();
        using(var circle=new GraphicsPath()){
            circle.AddEllipse(area);
            g.SetClip(circle,CombineMode.Intersect);
            using(var bg=new SolidBrush(Color.FromArgb(245,234,242,238)))g.FillEllipse(bg,area);
            g.DrawImage(portrait,area,new RectangleF((frame%12)*192,(frame/12)*192,192,192),GraphicsUnit.Pixel);
        }
        g.Restore(before);
        using(var ring=new Pen(Color.FromArgb(230,255,255,255),2f))g.DrawEllipse(ring,area);
    }
    string style="仿真";
    double posture=-1,lean,step,holdUntil,cheerUntil,listenUntil,playUntil;
    bool mirrored;
    internal async void SetPetStyle(string value){
        style=value;
        if(portrait==null && library==null && !loadingMotion){
            loadingMotion=true;
            try{
                var dir=Path.Combine(Program.Backend,"static","floating-pet");
                var m=qa?new MotionLibrary(dir):await Task.Run(()=>new MotionLibrary(dir));
                if(IsDisposed||Disposing){m.Dispose();return;}
                library=m;
            }catch(Exception ex){Program.LogFloating("pet-motion "+ex.GetType().Name);}
            finally{loadingMotion=false;}
        }
        needsFrame=true;
    }
    bool loadingMotion,disconnected,thinking;
    internal void Connection(bool lost){
        if(disconnected&&!lost)React("happy");
        disconnected=lost;needsFrame=true;
    }
    internal void Thinking(bool value){thinking=value;needsFrame=true;}
    internal void React(string mood){
        if(mood=="hold")holdUntil=clock.Elapsed.TotalSeconds+1.3;
        else if(mood=="happy")cheerUntil=clock.Elapsed.TotalSeconds+1.45;
        else if(mood=="play")playUntil=clock.Elapsed.TotalSeconds+1.5;
        else listenUntil=clock.Elapsed.TotalSeconds+2;
        needsFrame=true;
    }
    internal Point HeadPoint {
        get {return new Point(Left+(int)(dogX*DeviceScale),Top+(int)((humanPortrait?36:portrait!=null?80:posture<-.6?123:76)*DeviceScale));}
    }
    bool Modern {get{return library!=null && (disconnected || style!="照片");}}
    void AdvanceMotion(double now,double dt,float oldX) {
        bool talk=now<holdUntil||now<cheerUntil || now<listenUntil || now<playUntil || activeKind=="companion";
        bool move=!talk && (state==PetState.PatrolWalk || (state==PetState.ChaseMouse&&!chaseArrived&&focusedKind==null&&sitUpRemain<=0) || (state==PetState.PlayRing&&ringPhase==1));
        double goal=disconnected?-1:(reduceMotion||style=="轻动")?(watching||talk?0:-1):move?1:state==PetState.LieRest&&!talk&&!watching?-1:0;
        if(posture>.01 && mirrored==facingRight && goal>0)goal=0;
        if(posture<=.01)mirrored=!facingRight;
        posture=reduceMotion?goal:Approach(posture,goal,dt*(posture<0?2.65:4.1));
        lean=Approach(lean,goal==0 && (thinking || now<listenUntil || focusedKind!=null || state==PetState.CuriousPeek)?1:0,dt*3);
        // Keep a planted paw on the ground while the body rises, turns or reverses.
        if(move&&!dragging&&posture<1)dogX=oldX;
        step=(step+Math.Abs(dogX-oldX)/(fastChase||state==PetState.PlayRing?96.7:58.5))%1;
    }
    void DrawMotion(Graphics g,double now){
        bool quiet=reduceMotion||style=="轻动";
        double u=posture;
        bool play=state==PetState.PlayRing&&ringPhase==2;
        if(qa)u=state==PetState.LieRest?-1:state==PetState.PatrolWalk||state==PetState.ChaseMouse&&!chaseArrived?1:0;
        string key;
        double phase;
        if(disconnected&&u<=-1){key="sad";phase=reduceMotion ? .32:now/4.8%1;}
        else if(qa&&play){key="play";phase=.45;}
        else if(!qa && !quiet && u<=-1 && stateElapsed>3 && stateElapsed<4.5){
            key="stretch";phase=(stateElapsed-3)/1.5;
        }
        else if(u<=-1){key=stateElapsed>5&&!watching?"sleep":"lie";phase=reduceMotion ? .48:(stateElapsed/3.3)%1;}
        else if(u<-.001){key="down";phase=-u;}
        else if(u>=1){key=fastChase||state==PetState.PlayRing?"run":"walk";phase=qa ? .24:step;}
        else if(u>.001){key="turn";phase=u;}
        else if(!quiet&&now<cheerUntil){key="happy";phase=Math.Max(0,1-(cheerUntil-now)/1.0);}
        else if(!quiet&&(now<playUntil||play)){key="play";phase=play?Math.Min(.999,ringSubTimer/.65):Math.Max(0,1-(playUntil-now)/.95);}
        else if(lean>0||focusForQa()){key="curious";phase=qa?1:lean;}
        else if(!qa&&!quiet&&state==PetState.SitIdle&&stateElapsed>1.7&&stateElapsed<3.1){
            key=((int)(now-stateElapsed)%2==0)?"yawn":"lick";phase=(stateElapsed-1.7)/1.4;
        }
        else {key="sit";phase=reduceMotion?0:now/2.8%1;}
        DrawContactShadow(g,dogX,u>.5f?94f:74f,11f,.82f);
        if(!quiet&&!disconnected)DrawYellowRing(g);
        var saved=g.Save();
        g.TranslateTransform(dogX,0);
        if((u>0&&mirrored)||(key=="curious"&&focusedKind=="task")||(key=="play"&&!facingRight))g.ScaleTransform(-1,1);
        DrawSprite(g,library.At(key,phase),0,GroundY,1.22f,1.22f,1);
        g.Restore(saved);
        if(key=="sad"&&!host.ShowingSpeech)DrawRain(g,dogX+14,reduceMotion?0:now);
    }
    // A tiny grey cloud above the lowered head, also legible at low desktop scale.
    static void DrawRain(Graphics g,float x,double now){
        var old=g.Save();
        g.SmoothingMode=SmoothingMode.AntiAlias;
        g.TranslateTransform(x,100f+(float)Math.Sin(now*2)*1.4f);
        using(var cloud=new LinearGradientBrush(new Rectangle(-20,-11,40,24),Color.FromArgb(225,235,245),Color.FromArgb(140,162,188),90f)){
            g.FillEllipse(cloud,-16,-2,14,13);g.FillEllipse(cloud,-10,-9,19,20);
            g.FillEllipse(cloud,3,-3,14,14);g.FillRectangle(cloud,-10,2,20,9);
        }
        for(int i=0;i<3;i++){
            double u=(now*.9+i*.37)%1;
            using(var drop=new Pen(Color.FromArgb((int)(225*Math.Sin(Math.PI*u)),103,159,211),2f)){
                drop.StartCap=drop.EndCap=LineCap.Round;
                float a=i*8-7-(float)u*3,b=14+(float)u*11;
                g.DrawLine(drop,a,b,a-1,b+3);
            }
        }
        g.Restore(old);
    }
    bool focusForQa(){return qa&&watching;}
    internal void QaMotion(string folder){
        if(!qa||!Modern)return;
        using(var canvas=new Bitmap(420,236,PixelFormat.Format32bppPArgb))
        using(var g=Graphics.FromImage(canvas)){
            g.InterpolationMode=InterpolationMode.HighQualityBicubic;
            var elapsed=new List<double>();
            var timer=new System.Diagnostics.Stopwatch();
            for(int i=0;i<180;i++){
                timer.Restart();g.Clear(Color.Transparent);
                DrawContactShadow(g,210,94,11,.85f);
                DrawSprite(g,library.At("walk",(i/36.0)%1),210,GroundY,1.22f,1.22f,1);
                timer.Stop();elapsed.Add(timer.Elapsed.TotalMilliseconds);
            }
            foreach(string key in new[]{"sleep","sad","lie","sit","walk"}){
                g.Clear(Color.Transparent);
                DrawContactShadow(g,210,94,11,.85f);
                DrawSprite(g,library.At(key,.32),210,GroundY,1.22f,1.22f,1);
                if(key=="sad")DrawRain(g,224,.1);
                canvas.Save(Path.Combine(folder,"pose-"+key+".png"),ImageFormat.Png);
            }
            elapsed.Sort();
            File.WriteAllText(Path.Combine(folder,"motion.json"),Program.Json.Serialize(new {frames=180,width=420,height=236,median_ms=elapsed[90],p95_ms=elapsed[170],maximum_ms=elapsed[179]}));
        }
    }
}

// The passive bubble and the reply are the same HWND. Hover never steals focus.
internal sealed class PetSpeech:Form {
    sealed class ReplyBox:TextBox {
        internal bool Composing;
        internal void TestEnter(){OnKeyDown(new KeyEventArgs(Keys.Enter));}
        protected override void WndProc(ref Message m){
            if(m.Msg==0x10D)Composing=true;
            base.WndProc(ref m);
            if(m.Msg==0x10E)Composing=false;
        }
    }
    readonly ReplyBox input=new ReplyBox {BorderStyle=BorderStyle.None,Visible=false,MaxLength=1000};
    readonly Timer dots=new Timer{Interval=250};
    readonly LinkLabel retry=new LinkLabel{Text="重发上一句",Visible=false,AutoSize=true};
    readonly LinkLabel repair=new LinkLabel{Text="检查连接",Visible=false,AutoSize=true};
    internal Action Repair;
    Action undoMemory,openMemory;
    bool consent;
    bool ShowLinks {get{return failed!=""||consent||openMemory!=null;}}
    void ClearLinks(){
        undoMemory=openMemory=null;consent=false;
        retry.Text="重发上一句";repair.Text="检查连接";
    }
    internal void Options(Action open,Action undo){
        consent=open==null;openMemory=open;undoMemory=undo;
        retry.Text=consent?"暂时不用":"撤销";repair.Text=consent?"开启 AI 对话":"查看记忆";
        ResizeBubble(true);
    }
    internal bool Human;
    readonly Dictionary<string,string[]> drafts=new Dictionary<string,string[]>();
    string pending="",failed="",recipient="";
    int phase,tail;
    GraphicsPath outline;
    internal void Switch(string id,bool person){
        Human=person;
        if(id==recipient)return;
        drafts[recipient]=new[]{input.Text,failed};
        string[] saved;
        input.Text=drafts.TryGetValue(id,out saved)?saved[0]:"";
        failed=saved==null?"":saved[1];
        recipient=id;
        sending=false;pending="";dots.Stop();
    }
    readonly Action<string> submit;
    string line="";
    int pad,baseline;
    Rectangle area;
    bool sending,offscreen,entered;
    DateTime leftAt;
    Point lastAnchor;
    int lastDpi;
    internal bool ReadAndLeft(){return ShouldDismiss(Bounds.Contains(Cursor.Position),DateTime.UtcNow);}
    bool ShouldDismiss(bool over,DateTime now){
        if(over){entered=true;leftAt=DateTime.MinValue;return false;}
        if(!entered||Dirty)return false;
        if(leftAt==DateTime.MinValue)leftAt=now;
        return (now-leftAt).TotalMilliseconds>=500;
    }
    protected override bool ProcessCmdKey(ref Message msg,Keys key){
        if(key==Keys.Escape&&!input.Composing){Hide();return true;}
        return base.ProcessCmdKey(ref msg,key);
    }
    internal bool Dirty {get{return sending||(Visible&&failed!="")||input.TextLength>0;}}
    internal bool Holding {get{return Dirty||entered||Bounds.Contains(Cursor.Position);}}
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,string text);
    public PetSpeech(Action<string> onReply){
        submit=onReply;ShowInTaskbar=false;FormBorderStyle=FormBorderStyle.None;
        StartPosition=FormStartPosition.Manual;DoubleBuffered=true;
        BackColor=Color.FromArgb(249,253,250);
        Font=new Font("Microsoft YaHei UI",10f);
        input.BackColor=Color.White;input.ForeColor=Color.FromArgb(31,90,62);
        Controls.Add(input);
        foreach(var link in new[]{retry,repair}){
            link.LinkColor=Color.FromArgb(27,102,78);link.BackColor=BackColor;Controls.Add(link);
        }
        retry.Click+=(s,e)=>{if(sending)return;
            if(consent){ClearLinks();ResizeBubble(true);}
            else if(undoMemory!=null){Action undo=undoMemory;ClearLinks();ResizeBubble(true);undo();}
            else if(failed!="")Dispatch(failed);};
        repair.Click+=(s,e)=>{if(openMemory!=null)openMemory();else if(Repair!=null)Repair();};
        dots.Tick+=(s,e)=>{phase++;Invalidate();};
        input.HandleCreated+=(s,e)=>SendMessage(input.Handle,0x1501,new IntPtr(1),"跟我说说吧，回车发送");
        EventHandler enter=(s,e)=>{entered=true;leftAt=DateTime.MinValue;Expand();};
        MouseEnter+=enter;input.MouseEnter+=enter;
        // Passive speech must never take keyboard focus, even on the first Show().
        MouseDown+=(s,e)=>{Expand();Activate();input.Focus();};
        input.MouseDown+=(s,e)=>{Activate();input.Focus();};
        input.KeyDown+=(s,e)=>{
            if(e.KeyCode==Keys.Enter&&!input.Composing){e.SuppressKeyPress=true;Send();}
        };
        Deactivate+=(s,e)=>{ActiveControl=null;};
    }
    internal void Send(){
        string value=input.Text.Trim();
        if(value==""||sending)return;
        input.Clear();
        Dispatch(value);
    }
    void Dispatch(string value){
        ClearLinks();pending=value;sending=true;failed="";phase=0;
        ResizeBubble(true);dots.Start();submit(value);
    }
    internal void Finish(bool ok){
        dots.Stop();sending=false;failed=ok?"":pending;pending="";
        if(Visible)ResizeBubble(true);
    }
    internal void TestReply(string value){
        OnMouseEnter(EventArgs.Empty);
        if(!input.Visible)throw new Exception("Inline reply is missing");
        DateTime now=DateTime.UtcNow;
        if(ShouldDismiss(true,now)||ShouldDismiss(false,now)||ShouldDismiss(false,now.AddMilliseconds(450))
           ||!ShouldDismiss(false,now.AddMilliseconds(501)))throw new Exception("Invalid hover delay");
        input.Text="草稿";
        if(ShouldDismiss(false,now.AddSeconds(2)))throw new Exception("Draft would be lost");
        var monitor=new Rectangle(-1920,0,1920,1080);
        var a=Near(new Point(-850,520),Size,monitor);
        var b=Near(new Point(-710,585),Size,monitor);
        if(b.X-a.X!=140||b.Y-a.Y!=65||!monitor.Contains(new Rectangle(Near(new Point(-2,12),Size,monitor),Size)))
            throw new Exception("Invalid anchor or monitor edge");
        input.Text=value;input.TestEnter();
        if(input.TextLength!=0)throw new Exception("Sent text stayed in reply box");
    }
    internal static void TestDraft(){
        int count=0;
        using(var b=new PetSpeech(x=>count++)){
            b.Present("嗨",new Point(640,480),true);
            int small=b.Width;
            b.Present("一起去散散步吧，今天你已经完成好多事情了。",new Point(640,480),true);
            if(b.Width<=small)throw new Exception("Bubble width is fixed");
            b.Expand();b.input.Text="第一句";b.input.Composing=true;b.input.TestEnter();
            if(count!=0||b.input.TextLength==0)throw new Exception("IME committed early");
            b.input.Composing=false;b.input.TestEnter();
            if(count!=1||b.input.TextLength!=0)throw new Exception("Enter did not clear");
            b.input.Text="下一句";b.input.TestEnter();b.Finish(false);
            if(b.input.Text!="下一句"||b.failed!="第一句"||count!=1)throw new Exception("Failure lost draft");
            b.Dispatch(b.failed);b.Finish(true);
            if(b.input.Text!="下一句"||count!=2||b.failed!="")throw new Exception("Retry lost draft");
            b.Options(null,null);
            if(!b.ShowLinks||b.repair.Text!="开启 AI 对话")throw new Exception("Missing AI action");
            b.Options(()=>{},()=>{});
            if(b.retry.Text!="撤销"||b.repair.Text!="查看记忆")throw new Exception("Missing memory actions");
            b.Present("下一句",new Point(640,480),true);
            if(b.ShowLinks||b.input.Text!="下一句")throw new Exception("Stale memory actions");
        }
    }
    protected override bool ShowWithoutActivation {get{return true;}}
    protected override CreateParams CreateParams {get{
        var p=base.CreateParams;
        p.ExStyle|=0x80 /* WS_EX_TOOLWINDOW */ | 0x08000000 /* WS_EX_NOACTIVATE */;
        return p;
    }}
    protected override void OnHandleCreated(EventArgs e){
        base.OnHandleCreated(e);
        // Form.TopMost internally calls SetWindowPos without SWP_NOACTIVATE during CreateHandle.
        Native.SetWindowPos(Handle,Native.HWND_TOPMOST,0,0,0,0,
            0x0001 /* NOSIZE */ | 0x0002 /* NOMOVE */ | 0x0010 /* NOACTIVATE */);
    }
    internal void Present(string words,Point anchor,bool qa){
        bool edit=Visible&&input.Visible&&(input.Focused||Dirty||Bounds.Contains(Cursor.Position));
        ClearLinks();line=words;offscreen=qa;entered=false;leftAt=DateTime.MinValue;
        lastAnchor=anchor;area=Screen.FromPoint(anchor).WorkingArea;
        ResizeBubble(edit||Dirty);
        if(!Visible)Show();
        if(failed!=""||Bounds.Contains(Cursor.Position))Expand();
    }
    internal static Point Near(Point head,Size size,Rectangle screen){
        int left=Math.Max(screen.Left+4,Math.Min(head.X-size.Width/2,screen.Right-size.Width-4));
        int top=head.Y-size.Height-8;
        if(top<screen.Top+4)top=head.Y+132;
        return new Point(left,Math.Max(screen.Top+4,Math.Min(top,screen.Bottom-size.Height-4)));
    }
    internal void Follow(Point anchor){
        if(!Visible||offscreen||(anchor==lastAnchor&&DeviceDpi==lastDpi))return;
        lastAnchor=anchor;area=Screen.FromPoint(anchor).WorkingArea;
        Point next=Near(anchor,Size,area);
        if(lastDpi!=DeviceDpi||below!=(next.Y>=anchor.Y)||next.X+Width/2!=anchor.X||tip!=Width/2)
            ResizeBubble(input.Visible);
        else Location=next;
    }
    int tip;
    bool below;
    static GraphicsPath Round(Rectangle r,int d){
        var path=new GraphicsPath();
        path.AddArc(r.Left,r.Top,d,d,180,90);path.AddArc(r.Right-d,r.Top,d,d,270,90);
        path.AddArc(r.Right-d,r.Bottom-d,d,d,0,90);path.AddArc(r.Left,r.Bottom-d,d,d,90,90);
        path.CloseFigure();return path;
    }
    int Y {get{return below?tail:0;}}
    void ResizeBubble(bool edit){
        lastDpi=DeviceDpi;
        float scale=Math.Max(1,lastDpi/96f);
        pad=(int)((Human?16:21)*scale);tail=(int)((Human?10:25)*scale);
        var flags=TextFormatFlags.WordBreak|TextFormatFlags.NoPrefix|TextFormatFlags.TextBoxControl;
        string words=sending?"想一想…":line;
        int natural=TextRenderer.MeasureText(words,Font,new Size(10000,10000),TextFormatFlags.NoPrefix).Width;
        int min=(int)((edit?232:120)*scale),max=Math.Min(area.Width-8,(int)(338*scale));
        int w=Math.Min(max,Math.Max(min,natural+pad*2+4));
        int extra=edit?input.PreferredHeight+pad:0;
        if(ShowLinks)extra+=retry.PreferredHeight+pad/3;
        int textH=TextRenderer.MeasureText(words,Font,new Size(w-pad*2,10000),flags).Height;
        baseline=Math.Min(area.Height-tail-extra-10,textH+2*pad);
        int h=baseline+extra;
        Size size=new Size(w,h+tail);
        Point loc=offscreen?new Point(-19000,-19000):Near(lastAnchor,size,area);
        below=!offscreen&&loc.Y>=lastAnchor.Y;
        tip=offscreen?w/2:Math.Max(pad*2,Math.Min(w-2*pad,lastAnchor.X-loc.X));
        Bounds=new Rectangle(loc,size);
        input.SetBounds(pad+3,Y+baseline,w-2*pad-6,input.PreferredHeight);
        input.Visible=edit;
        retry.Visible=repair.Visible=ShowLinks;
        retry.Location=new Point(pad,Y+h-pad-retry.PreferredHeight+pad/3);
        repair.Location=new Point(w-pad-repair.PreferredWidth,retry.Top);
        if(outline!=null)outline.Dispose();
        int y=Y,b=y+h-1;
        if(Human)outline=Round(new Rectangle(1,y+1,w-2,h-2),pad*2);
        else{
            outline=new GraphicsPath();
            int m=w/2;
            outline.AddBezier(1,y+pad+6,1,y+pad/2,pad,y+1,m/2,y+pad/2);
            outline.AddBezier(m/2,y+pad/2,m*2/3,y-pad/8,m*4/3,y-pad/8,w-m/2,y+pad/2);
            outline.AddBezier(w-m/2,y+pad/2,w-pad,y+2,w-1,y+pad/2,w-1,y+pad+6);
            outline.AddBezier(w-1,y+pad+6,w-1,y+h/2,w-1,b-2,w-pad,b-pad/3);
            outline.AddBezier(w-pad,b-pad/3,w-pad*2,b+pad/6,m+pad,b+pad/6,m,b-pad/4);
            outline.AddBezier(m,b-pad/4,m-pad,b+pad/6,pad*2,b+pad/6,pad,b-pad/3);
            outline.AddBezier(pad,b-pad/3,1,b-2,1,y+h/2,1,y+pad+6);
            outline.CloseFigure();
        }
        if(Human){
            int start=below?y+2:b-2;
            outline.AddPolygon(new[]{new Point(tip+(below?-9:9),start),new Point(tip,below?0:b+tail),new Point(tip+(below?9:-9),start)});
        }else{
            int d=tail/2;
            outline.AddEllipse(tip-d,below?tail-d-2:b+2,d,d);
            outline.AddEllipse(tip+2,below?1:b+tail-d/2-1,d/2,d/2);
        }
        outline.FillMode=FillMode.Winding;
        var old=Region;Region=new Region(outline);if(old!=null)old.Dispose();
        Invalidate();
    }
    internal void Expand(){if(!input.Visible&&baseline>0)ResizeBubble(true);}
    protected override void Dispose(bool disposing){
        if(disposing){dots.Dispose();if(outline!=null)outline.Dispose();}
        base.Dispose(disposing);
    }
    protected override void OnPaint(PaintEventArgs e){
        if(outline==null)return;
        var g=e.Graphics;
        g.SmoothingMode=SmoothingMode.AntiAlias;
        using(var fill=new LinearGradientBrush(ClientRectangle,Color.White,Color.FromArgb(226,244,236),90f))
        using(var edge=new Pen(Color.FromArgb(164,202,185),2)){
            g.FillPath(fill,outline);g.DrawPath(edge,outline);
        }
        if(sending){
            for(int i=0;i<3;i++){
                int radius=phase%3==i?5:3;
                using(var brush=new SolidBrush(phase%3==i?Color.SeaGreen:Color.DarkSeaGreen))
                    g.FillEllipse(brush,Width/2+(i-1)*16-radius,Y+baseline/2-radius,2*radius,2*radius);
            }
        }else TextRenderer.DrawText(g,line,Font,new Rectangle(pad,Y+pad,Width-2*pad,baseline-pad*2),
            Color.FromArgb(25,65,54),TextFormatFlags.NoPrefix|TextFormatFlags.WordBreak|TextFormatFlags.TextBoxControl|TextFormatFlags.EndEllipsis|TextFormatFlags.HorizontalCenter);
        if(input.Visible){
            int h=input.Height+pad/2;
            using(var pill=Round(new Rectangle(pad-7,input.Top-pad/4,Width-2*pad+14,h),h)){
                g.FillPath(Brushes.White,pill);
                using(var pen=new Pen(Color.FromArgb(195,221,207)))g.DrawPath(pen,pill);
            }
        }
    }
}

internal sealed partial class FloatingWidgetHost {
    readonly Timer speechClock=new Timer{Interval=1000};
    readonly Random sentenceGap=new Random();
    internal bool ShowingSpeech {get{return bubble!=null&&bubble.Visible;}}
    internal void FollowSpeech(){
        if(!ShowingSpeech||isQaOffscreen||disposed)return;
        bubble.Follow(barForm.HeadPoint);
        if(bubble.ReadAndLeft())DismissSpeech();
    }
    void DismissSpeech(){
        bubble.Hide();
        if(more=="")due=DateTime.Now.AddSeconds(1);
    }
    void ConnectionState(Dictionary<string,object> result){
        if(result!=null&&result.ContainsKey("connection")){
            string status=Convert.ToString(result["connection"]);
            if(status=="已断开")barForm.Connection(true);
            if(status=="已连接"||status=="本机话术"||status=="外发未授权")barForm.Connection(false);
        }
    }
    void WaitForNext(){
        due=DateTime.Now.AddSeconds(linger);
        nextLine=DateTime.Now.AddSeconds(sentenceGap.Next(15,46));
    }
    DateTime nextLine;
    internal bool SwitchToTools(){
        if(!ShowingSpeech||bubble.Dirty)return false;
        StopTalking();return true;
    }
    PetSpeech bubble;
    bool speaking,proactive,muteFull;
    int epoch,linger=12;
    DateTime due=DateTime.MinValue;
    string more="";
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetDesktopWindow();
    [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
    [StructLayout(LayoutKind.Sequential)] struct FrameRect {public int l,t,r,b;}
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w,out FrameRect r);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,System.Text.StringBuilder buffer,int count);
    bool BusyScreen(){
        IntPtr h=GetForegroundWindow();
        if(h==IntPtr.Zero)return true;
        if(muteFull && h!=GetDesktopWindow() && h!=GetShellWindow()){
            var name=new System.Text.StringBuilder(80);GetClassName(h,name,80);
            if(name.ToString()=="WorkerW"||name.ToString()=="Progman")return false;
            FrameRect r;var a=Screen.FromHandle(h).Bounds;
            if(GetWindowRect(h,out r)&&r.l<=a.Left&&r.r>=a.Right&&r.t<=a.Top&&r.b>=a.Bottom)return true;
        }
        return false;
    }
    string synced;
    bool replying;
    internal void StartChat(){
        if(replying)return;
        if(captureForm.Visible)HideCapture();
        epoch++;more="";
        if(!bubble.Visible)bubble.Present("在呢，想跟我说什么？",barForm.HeadPoint,isQaOffscreen);
        bubble.Expand();barForm.React("listen");due=DateTime.Now.AddSeconds(linger);
    }
    async void ReplyInline(string value){
        if(replying){bubble.Finish(false);return;}
        replying=true;epoch++;more="";
        barForm.Thinking(true);barForm.React("happy");
        Dictionary<string,object> result=null;
        string recipient=partnerId;
        try{result=await Task.Run(()=>owner.PostJson("/api/companion",new{op="chat",text=value,inline=true,partner=recipient}));}
        catch(Exception){Program.LogFloating("companion reply failed");}
        replying=false;
        if(disposed)return;
        barForm.Thinking(false);if(recipient!=partnerId)return;ConnectionState(result);
        bool ok=result!=null&&result.ContainsKey("text")&&!(result.ContainsKey("failed")&&Convert.ToBoolean(result["failed"]));
        bubble.Finish(ok);
        if(!bubble.Visible)return;
        if(ok&&result.ContainsKey("next"))more=Convert.ToString(result["next"]);
        if(ok)barForm.React(Convert.ToBoolean(result["play"])?"play":"happy");
        bubble.Present(ok?Convert.ToString(result["text"]):"刚才没连上，你的话还在。可以检查连接后重发。",barForm.HeadPoint,isQaOffscreen);
        if(ok&&result.ContainsKey("memoryRef")&&result["memoryRef"]!=null){
            bubble.Options(()=>owner.OpenMainAt("companion-memory"),async ()=>{
                int ticket=epoch;
                string info="已撤销这条记忆。";
                try{await Task.Run(()=>owner.PostJson("/api/companion",new{op="memory-remove",partner=recipient,targets=new[]{result["memoryRef"]}}));}
                catch(Exception){info="撤销未完成，请打开记忆查看。";}
                if(!disposed&&recipient==partnerId&&ticket==epoch&&bubble.Visible)
                    bubble.Present(info,barForm.HeadPoint,isQaOffscreen);
            });
        }else if(ok&&result.ContainsKey("needsConsent")&&Convert.ToBoolean(result["needsConsent"]))bubble.Options(null,null);
        WaitForNext();
    }
    string partnerId="";
    readonly ToolStripMenuItem partnerMenu=new ToolStripMenuItem("切换伙伴");
    void PartnerChoices(object items){
        partnerMenu.DropDownItems.Clear();
        foreach(var entry in (System.Collections.IEnumerable)items){
            var item=(Dictionary<string,object>)entry;
            string choice=Convert.ToString(item["id"]);
            string label=Convert.ToString(item["name"]).Replace("&","&&");
            var row=new ToolStripMenuItem(label,null,(s,e)=>owner.NotifyMainWeb(new {type="partner-select",id=choice}));
            row.Checked=choice==partnerId;
            partnerMenu.DropDownItems.Add(row);
        }
        partnerMenu.DropDownItems.Add("管理伙伴…",null,(s,e)=>owner.OpenMainAt("floating-settings"));
    }
    void SetupSpeech(){
        bubble=new PetSpeech(ReplyInline);bubble.Repair=()=>owner.OpenMainAt("companion-models");
        speechClock.Tick+=(s,e)=>SpeechTick();
        contextMenu.Items.Insert(0,new ToolStripMenuItem("和小狗聊聊",null,(s,e)=>StartChat()));
        contextMenu.Items.Insert(1,new ToolStripMenuItem("摸摸头",null,(s,e)=>barForm.React("happy")));
        contextMenu.Items.Insert(2,new ToolStripMenuItem("一起玩",null,(s,e)=>barForm.React("play")));
        contextMenu.Items.Insert(3,new ToolStripMenuItem("安静一小时",null,(s,e)=>PausePet()));
        contextMenu.Items.Insert(4,partnerMenu);
        contextMenu.Items.Insert(5,new ToolStripMenuItem("桌面陪伴设置",null,(s,e)=>owner.OpenMainAt("floating-settings")));
        contextMenu.Items.Insert(6,new ToolStripMenuItem("关于我的记忆",null,(s,e)=>owner.OpenMainAt("companion-memory")));
    }
    void StopTalking(){
        epoch++;more="";if(bubble!=null)bubble.Hide();
        due=DateTime.Now.AddSeconds(2);
    }
    async void PausePet(){
        StopTalking();
        string recipient=partnerId;
        try{await Task.Run(()=>owner.PostJson("/api/companion",new {op="pause",partner=recipient}));}
        catch(Exception){Program.LogFloating("pause unavailable");}
    }
    void ConfigureCompanion(Dictionary<string,object> cfg){
        string signature=Program.Json.Serialize(cfg);
        if(signature==synced)return;
        synced=signature;
        string nextId=Convert.ToString(cfg["partner"]);
        bool human=Convert.ToString(cfg["kind"])=="human";
        contextMenu.Items[0].Text="和"+Convert.ToString(cfg["name"]).Replace("&","&&")+"聊聊";
        contextMenu.Items[1].Text=human?"微笑回应":"摸摸头";
        contextMenu.Items[2].Text=human?"打个招呼":"一起玩";
        if(nextId!=partnerId){StopTalking();partnerId=nextId;}
        bubble.Switch(nextId,human);
        barForm.Connection(cfg.ContainsKey("offline")&&Convert.ToBoolean(cfg["offline"]));
        barForm.SetPetStyle(Convert.ToString(cfg["style"]));
        proactive=Convert.ToBoolean(cfg["enabled"]);muteFull=Convert.ToBoolean(cfg["fullscreen"]);
        linger=Convert.ToInt32(cfg["seconds"]);
        if(!bubble.Dirty)StopTalking();
        speechClock.Enabled=!isQaOffscreen;
    }
    async void SpeechTick(){
        if(disposed||replying)return;
        if(!isQaOffscreen&&(!barForm.Visible||captureForm.Visible||contextMenu.Visible||BusyScreen())){
            if(bubble.Visible&&!bubble.Dirty)StopTalking();
            return;
        }
        if(bubble.Visible){
            barForm.React("hold");
            if(bubble.Holding)return;
            if(DateTime.Now<due)return;
            DismissSpeech();return;
        }
        if(!proactive||speaking||bubble.Dirty||DateTime.Now<due||(more!=""&&DateTime.Now<nextLine))return;
        speaking=true;
        int turn=epoch;
        string recipient=partnerId;
        string id=more;
        try{
            var result=await Task.Run(()=>owner.PostJson("/api/companion",new{op=id==""?"pulse":"next",id=id,reserve=true,partner=recipient}));
            if(disposed||turn!=epoch)return;
            if(result.ContainsKey("reserved")){
                // Focus or presentation mode can change during a slow model call.
                for(int i=0;i<110&&!isQaOffscreen&&(BusyScreen()||contextMenu.Visible);i++){
                    await Task.Delay(1000);if(disposed||turn!=epoch)return;
                }
                if(!isQaOffscreen&&(captureForm.Visible||!barForm.Visible||BusyScreen()||contextMenu.Visible))return;
                string token=Convert.ToString(result["reserved"]);
                result=await Task.Run(()=>owner.PostJson("/api/companion",new{op="deliver",id=token,partner=recipient}));
            }
            if(!disposed&&turn==epoch)ConnectionState(result);
            if(disposed||turn!=epoch||(!isQaOffscreen&&(captureForm.Visible||!barForm.Visible||BusyScreen()))||!result.ContainsKey("text"))return;
            more=Convert.ToString(result["next"]);
            barForm.React("listen");
            bubble.Present(Convert.ToString(result["text"]),barForm.HeadPoint,isQaOffscreen);
            WaitForNext();
        }catch(Exception){Program.LogFloating("companion busy");}
        finally{
            speaking=false;
            if(!disposed&&!bubble.Visible){more="";due=DateTime.Now.AddSeconds(3);}
        }
    }
}
