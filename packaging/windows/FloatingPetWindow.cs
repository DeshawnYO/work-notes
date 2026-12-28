using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed partial class FloatingPetWindow : Form {
    internal static readonly string[] Kinds = {"task", "note", "requirement"};
    internal static readonly string[] Labels = {"录入待办事项", "录入随手记录", "录入需求"};

    const int StageWidth = 420;
    const int StageHeight = 236;
    const int SpriteFrameW = 256;
    const int SpriteFrameH = 200;
    const float SpriteDrawW = 164f;
    const float SpriteDrawH = 128f;
    const float SpriteGroundRatio = 186f / 200f;
    const float GroundY = 206f;
    const int ButtonSize = 38;
    const int ButtonStep = 46;

    enum PetState {
        LieRest,
        SitIdle,
        PatrolWalk,
        PlayRing,
        CuriousPeek,
        ChaseMouse
    }

    sealed class SpriteStrip : IDisposable {
        internal readonly Bitmap[] Right;
        internal readonly Bitmap[] Left;
        internal int Count { get { return Right.Length; } }

        internal SpriteStrip(string file, int frameWidth, int frameHeight) {
            using (var sheet = new Bitmap(file)) {
                int count = Math.Max(1, sheet.Width / frameWidth);
                Right = new Bitmap[count];
                Left = new Bitmap[count];
                for (int i = 0; i < count; i++) {
                    var r = new Bitmap(frameWidth, frameHeight, PixelFormat.Format32bppPArgb);
                    using (var g = Graphics.FromImage(r)) {
                        g.CompositingMode = CompositingMode.SourceCopy;
                        g.DrawImage(sheet, new Rectangle(0, 0, frameWidth, frameHeight),
                            new Rectangle(i * frameWidth, 0, frameWidth, frameHeight), GraphicsUnit.Pixel);
                    }
                    var l = new Bitmap(r);
                    l.RotateFlip(RotateFlipType.RotateNoneFlipX);
                    Right[i] = r;
                    Left[i] = l;
                }
            }
        }

        internal Bitmap Frame(int index, bool facingRight) {
            int safe = index % Right.Length;
            if (safe < 0) safe += Right.Length;
            return facingRight ? Right[safe] : Left[safe];
        }

        public void Dispose() {
            for (int i = 0; i < Right.Length; i++) {
                if (Right[i] != null) Right[i].Dispose();
                if (Left[i] != null) Left[i].Dispose();
            }
        }
    }

    readonly FloatingWidgetHost host;
    readonly SpriteStrip lieStrip;
    readonly SpriteStrip sitStrip;
    readonly SpriteStrip thinkStrip;
    readonly SpriteStrip walkStrip;
    readonly SpriteStrip runStrip;
    readonly SpriteStrip playStrip;
    readonly Bitmap ringSprite;
    readonly Bitmap iconBone;
    readonly Bitmap iconBall;
    readonly Bitmap iconTreat;
    readonly Timer animation = new Timer {Interval = 16};
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly Random rng = new Random();
    readonly Font labelFont = new Font("Microsoft YaHei UI", 11.5f, FontStyle.Regular, GraphicsUnit.Pixel);
    readonly bool qa;

    bool vertical;
    bool darkGlass;
    bool celadonGlass;
    bool watching;
    bool dragging;
    bool menuOpen;
    bool reduceMotion;
    bool needsFrame = true;

    string[] buttons = Kinds;
    string pressedKind;
    string focusedKind;
    string activeKind;
    Point? press;
    Point pressOrigin;
    PetSurface surface;

    // Timing & dock animation
    double lastTick;
    double lastNear;
    double lastTopMostCheck;
    double revealStart;
    double helloFlashUntil;
    double dockAlpha;
    float dockAnchorX = 210f;

    // Dog kinematic & behavior state
    PetState state = PetState.LieRest;
    double stateElapsed;
    double stateDuration = 8.4;
    float dogX = 210f;
    float dogVx;
    bool facingRight = true;
    float walkTargetX = 280f;
    double animPhase;
    double sitMoodTimer;
    int sitExprIndex;
    bool chaseArrived;
    bool fastChase;
    bool prevChaseRunVisual;
    bool hasPrevCursor;
    float prevCursorX;
    float mouseSpeedX;
    double sitUpRemain;
    double focusHoldTimer;
    float squashX = 1f;
    float squashY = 1f;

    // Cross-fade buffer for buttery transitions between actions
    Bitmap prevSprite;
    float prevDrawX;
    float prevDrawY;
    float prevScaleX = 1f;
    float prevScaleY = 1f;
    double fadeRemain;
    double fadeTotal = FadeDuration;
    const double FadeDuration = 0.11;

    // Realistic yellow foam ring physics prop (used in PlayRing autonomous mode)
    bool ringVisible;
    float ringAlpha;
    float ringX;
    float ringY;
    float ringVx;
    float ringVy;
    float ringAngle;
    float ringSpin;
    int ringRalliesLeft;
    int ringPhase; // 0=crouch eye, 1=chase, 2=bat/pounce, 3=proud grin
    double ringSubTimer;
    bool ringBatImpulseDone;

    internal FloatingPetWindow(FloatingWidgetHost host, bool qa) {
        this.host = host;
        this.qa = qa;
        try {
            string dir = Path.Combine(Program.Backend, "static", "floating-pet");
            lieStrip = new SpriteStrip(Path.Combine(dir, "lie.png"), SpriteFrameW, SpriteFrameH);
            sitStrip = new SpriteStrip(Path.Combine(dir, "sit.png"), SpriteFrameW, SpriteFrameH);
            thinkStrip = new SpriteStrip(Path.Combine(dir, "think.png"), SpriteFrameW, SpriteFrameH);
            walkStrip = new SpriteStrip(Path.Combine(dir, "walk.png"), SpriteFrameW, SpriteFrameH);
            runStrip = new SpriteStrip(Path.Combine(dir, "run.png"), SpriteFrameW, SpriteFrameH);
            playStrip = new SpriteStrip(Path.Combine(dir, "play.png"), SpriteFrameW, SpriteFrameH);
            using (var rawRing = new Bitmap(Path.Combine(dir, "ring.png"))) {
                ringSprite = new Bitmap(rawRing);
            }
            using (var rawBone = new Bitmap(Path.Combine(dir, "icon-bone.png"))) {
                iconBone = new Bitmap(rawBone);
            }
            using (var rawBall = new Bitmap(Path.Combine(dir, "icon-ball.png"))) {
                iconBall = new Bitmap(rawBall);
            }
            using (var rawTreat = new Bitmap(Path.Combine(dir, "icon-treat.png"))) {
                iconTreat = new Bitmap(rawTreat);
            }
        } catch {
            Dispose();
            throw;
        }

        Text = "Puppy Assistant 桌面宠物";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        AutoScaleMode = AutoScaleMode.None;
        RefreshSize();
        clickDelay.Interval=SystemInformation.DoubleClickTime;
        clickDelay.Tick+=(s,e)=>{clickDelay.Stop();if(!host.SwitchToTools())host.ToggleOrOpenCapture("puppy");else BeginWatch(clock.Elapsed.TotalSeconds);};
        animation.Tick += (s, e) => Tick();
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override CreateParams CreateParams {
        get {
            var p = base.CreateParams;
            p.ExStyle |= 0x00080000 /* WS_EX_LAYERED */ | 0x80 /* WS_EX_TOOLWINDOW */ |
                0x08000000 /* WS_EX_NOACTIVATE */ | 0x8 /* WS_EX_TOPMOST */;
            return p;
        }
    }

    protected override void WndProc(ref Message m) {
        if (m.Msg == 0x0021 /* WM_MOUSEACTIVATE */) {
            m.Result = new IntPtr(3 /* MA_NOACTIVATE */);
            return;
        }
        base.WndProc(ref m);
    }

    float DpiScale { get { return Math.Max(96, DeviceDpi) / 96f; } }
    float DeviceScale { get { return Width / (float)StageWidth; } }
    float TrackMinX { get { return 92f; } }
    float TrackMaxX { get { return vertical ? 296f : 328f; } }

    void RefreshSize() {
        Size = new Size((int)Math.Ceiling(StageWidth * DpiScale), (int)Math.Ceiling(StageHeight * DpiScale));
        needsFrame = true;
    }

    protected override void OnDpiChanged(DpiChangedEventArgs e) {
        base.OnDpiChanged(e);
        RefreshSize();
        host.FinishPetMove(false);
    }

    internal void Configure(string orientation, string[] kinds) {
        vertical = orientation == "vertical";
        buttons = kinds ?? Kinds;
        dogX = ClampRange(dogX, TrackMinX, TrackMaxX);
        focusedKind = null;
        needsFrame = true;
    }

    internal void SetAppearance(string theme, string liquidStyle) {
        string t = (theme ?? "").ToLowerInvariant();
        string s = (liquidStyle ?? "").ToLowerInvariant();
        darkGlass = (t == "dark") || (t == "prism") || (t == "obsidian") || (s == "obsidian") || (s == "prism");
        celadonGlass = !darkGlass && (t == "celadon" || s == "celadon");
        needsFrame = true;
        if (Visible && IsHandleCreated) Present(clock.Elapsed.TotalSeconds);
    }

    internal void EnsureVisibleTopMost() {
        var _ = Handle;
        if (qa) {
            if (!Visible) Show();
            Present(clock.Elapsed.TotalSeconds);
            return;
        }
        bool wasVisible = Visible;
        if (!wasVisible) {
            // Paint layered DIB before showing so DWM has valid alpha pixels on frame 0.
            EnsureSurfaceAndRender(clock.Elapsed.TotalSeconds);
            Show();
        }
        // Changing Form.TopMost here can activate the pet while another window is typing.
        Native.SetWindowPos(Handle, Native.HWND_TOPMOST, Left, Top, Width, Height,
            0x0010 /* SWP_NOACTIVATE */ | 0x0040 /* SWP_SHOWWINDOW */);
        Present(clock.Elapsed.TotalSeconds);
    }

    internal void TriggerHelloHop() {
        double now = clock.Elapsed.TotalSeconds;
        helloFlashUntil = now + 1.8;
        revealStart = now;
        dockAnchorX = ClampRange(dogX, 114f, StageWidth - 114f);
        if (!reduceMotion) {
            EnterState(PetState.CuriousPeek, 2.4);
        }
        needsFrame = true;
        EnsureVisibleTopMost();
    }

    protected override void OnLocationChanged(EventArgs e) {
        base.OnLocationChanged(e);
        if (Visible && IsHandleCreated && !qa) {
            needsFrame = true;
            Present(clock.Elapsed.TotalSeconds);
        }
    }

    internal void SetActiveKind(string kind) {
        activeKind = kind;
        needsFrame = true;
    }

    internal void SetMenuOpen(bool value) {
        menuOpen = value;
        lastNear = clock.Elapsed.TotalSeconds;
    }

    protected override void OnVisibleChanged(EventArgs e) {
        base.OnVisibleChanged(e);
        if (Visible) {
            bool animationsEnabled;
            reduceMotion = SystemParametersInfo(0x1042 /* SPI_GETCLIENTAREAANIMATION */, 0, out animationsEnabled, 0)
                ? !animationsEnabled : !SystemInformation.IsMenuAnimationEnabled;
            lastTick = clock.Elapsed.TotalSeconds;
            needsFrame = true;
            if (!qa) animation.Start();
            Present(lastTick);
        } else {
            animation.Stop();clickDelay.Stop();
            watching = false;
            dockAlpha = 0;
            press = null;
            pressedKind = null;
            focusedKind = null;
            dragging = false;
            menuOpen = false;
            if (Capture) Capture = false;
        }
    }

    PointF LogicalPoint(Point client) {
        return new PointF(client.X / DeviceScale, client.Y / DeviceScale);
    }

    RectangleF DockPillBounds() {
        int count = Math.Max(1, buttons.Length);
        if(humanPortrait){
            float total=count*66f+10f;
            return new RectangleF(dogX-total/2,197,total,36);
        }
        if (vertical) {
            float h = count * ButtonStep + 34f;
            float w = ButtonSize + 24f;
            float cy = 104f;
            return new RectangleF(StageWidth - w - 16f, cy - h * 0.5f, w, h);
        } else {
            float w = count * ButtonStep + 44f;
            float h = 58f;
            float cx = ClampRange(dockAnchorX, w * 0.5f + 20f, StageWidth - w * 0.5f - 20f);
            return new RectangleF(cx - w * 0.5f, 10f, w, h);
        }
    }

    RectangleF ButtonTarget(int index) {
        RectangleF dock = DockPillBounds();
        float offset = (index - (buttons.Length - 1) / 2f) * ButtonStep;
        if(humanPortrait)return new RectangleF(dock.X+5+index*66,dock.Y+3,66,30);
        if (vertical) {
            float cx = dock.X + dock.Width * 0.5f;
            float cy = dock.Y + dock.Height * 0.5f + offset;
            return new RectangleF(cx - ButtonSize * 0.5f, cy - ButtonSize * 0.5f, ButtonSize, ButtonSize);
        } else {
            float cx = dock.X + dock.Width * 0.5f + offset;
            float cy = dock.Y + dock.Height * 0.5f + 1f;
            return new RectangleF(cx - ButtonSize * 0.5f, cy - ButtonSize * 0.5f, ButtonSize, ButtonSize);
        }
    }

    RectangleF ButtonVisual(int index, double now, out float opacity) {
        RectangleF box = ButtonTarget(index);
        bool showDock = watching || now < helloFlashUntil;
        float delay = reduceMotion ? 0f : 0.12f + index * 0.055f;
        float entry = Clamp01((float)(now - revealStart - delay) / 0.22f);
        opacity = reduceMotion ? (showDock ? 1f : 0f) : Math.Min((float)dockAlpha, SmoothStep(entry));
        if (!reduceMotion) {
            float slide = (1f - opacity) * 9f;
            box.Offset(vertical ? slide : 0f, vertical ? 0f : slide);
        }
        return box;
    }

    string ButtonAt(PointF point, double now) {
        if(host.ShowingSpeech)return null;
        if (!watching && dockAlpha < 0.2) return null;
        for (int i = 0; i < buttons.Length; i++) {
            float opacity;
            RectangleF b = ButtonVisual(i, now, out opacity);
            if(!humanPortrait)b.Inflate(5f, 5f);
            if (b.Contains(point) && opacity > 0.25f) return buttons[i];
        }
        if(humanPortrait)return null;
        // Seamless horizontal/vertical tracking inside thought cloud with zero gap flicker
        RectangleF cloud = DockPillBounds();
        cloud.Inflate(6f, 6f);
        if (cloud.Contains(point) && dockAlpha > 0.35 && buttons.Length > 0) {
            int bestIdx = -1;
            float bestDist = float.MaxValue;
            for (int i = 0; i < buttons.Length; i++) {
                float opacity;
                RectangleF b = ButtonVisual(i, now, out opacity);
                if (opacity <= 0.25f) continue;
                float cx = b.X + b.Width * 0.5f;
                float cy = b.Y + b.Height * 0.5f;
                float dist = vertical ? Math.Abs(point.Y - cy) : Math.Abs(point.X - cx);
                if (dist < bestDist) {
                    bestDist = dist;
                    bestIdx = i;
                }
            }
            if (bestIdx >= 0 && bestDist <= ButtonStep * 0.62f) {
                return buttons[bestIdx];
            }
        }
        return null;
    }

    RectangleF DogHitBounds() {
        if(portrait!=null && portrait.Width>=3072)
            return humanPortrait?new RectangleF(dogX-84f,9f,168f,189f):new RectangleF(dogX-72f,GroundY-162f,144f,162f);
        return new RectangleF(dogX - 72f, GroundY - 122f, 144f, 128f);
    }

    bool InsideDog(PointF p) {
        return DogHitBounds().Contains(p);
    }

    bool InsideStage(PointF p) {
        return p.X >= 4f && p.X <= StageWidth - 4f && p.Y >= 2f && p.Y <= StageHeight - 2f;
    }

    internal Rectangle ScreenPetBounds {
        get {
            float scale = DeviceScale;
            RectangleF dock = DockPillBounds();
            float left = Math.Min(dock.Left, DogHitBounds().Left);
            float right = Math.Max(dock.Right, DogHitBounds().Right);
            float top = Math.Min(dock.Top, DogHitBounds().Top);
            float bottom = Math.Max(GroundY + 10f,dock.Bottom);
            return new Rectangle(
                Left + (int)Math.Floor(left * scale),
                Top + (int)Math.Floor(top * scale),
                (int)Math.Ceiling((right - left) * scale),
                (int)Math.Ceiling((bottom - top) * scale));
        }
    }

    void BeginWatch(double now) {
        lastNear = now;
        if (watching) return;
        bool wasLying = (state == PetState.LieRest);
        watching = true;
        revealStart = now;
        dockAnchorX = ClampRange(dogX, 114f, StageWidth - 114f);
        if (!reduceMotion && state != PetState.ChaseMouse) {
            EnterState(PetState.ChaseMouse, 999.0);
            chaseArrived = true;
            fastChase = false;
            prevChaseRunVisual = false;
            sitMoodTimer = 0;
            focusHoldTimer = 0;
            if (wasLying) {
                // Smooth realistic sit-up from lying down!
                sitUpRemain = 0.26;
                squashX = 0.94f;
                squashY = 1.07f;
            } else {
                sitUpRemain = 0;
            }
        }
        needsFrame = true;
    }

    void CaptureCrossFade() {
        CaptureCrossFade(FadeDuration);
    }

    void CaptureCrossFade(double duration) {
        if (Modern || reduceMotion) return;
        float dummyLift;
        Bitmap cur = ResolveCurrentSprite(out dummyLift);
        if (cur == null) return;
        prevSprite = cur;
        prevDrawX = dogX;
        prevDrawY = GroundY - dummyLift;
        prevScaleX = squashX;
        prevScaleY = squashY;
        fadeTotal = Math.Max(0.03, duration);
        fadeRemain = fadeTotal;
    }

    void EnterState(PetState next, double duration) {
        if (state != next) CaptureCrossFade();
        state = next;
        stateElapsed = 0;
        stateDuration = duration;
        animPhase = 0;
        chaseArrived = false;
        fastChase = false;
        prevChaseRunVisual = false;
        sitUpRemain = 0;

        if (next == PetState.LieRest) {
            sitMoodTimer = 0;
            dogVx = 0f;
        } else if (next == PetState.SitIdle) {
            sitMoodTimer = 0;
            sitExprIndex = 0;
        } else if (next == PetState.PatrolWalk) {
            float candidate = dogX < (TrackMinX + TrackMaxX) * 0.5f
                ? (float)(dogX + 90 + rng.NextDouble() * Math.Max(40, TrackMaxX - dogX - 90))
                : (float)(TrackMinX + rng.NextDouble() * Math.Max(40, dogX - TrackMinX - 90));
            walkTargetX = ClampRange(candidate, TrackMinX + 6f, TrackMaxX - 6f);
            facingRight = walkTargetX >= dogX;
        } else if (next == PetState.PlayRing) {
            // Spawn realistic yellow foam ring ahead of the dog!
            bool launchRight = dogX < (TrackMinX + TrackMaxX) * 0.52f;
            facingRight = launchRight;
            ringVisible = true;
            ringAlpha = 0.05f;
            ringX = ClampRange(dogX + (launchRight ? 68f : -68f), 42f, TrackMaxX - 18f);
            ringY = GroundY - 56f;
            ringVx = launchRight ? 72f : -72f;
            ringVy = -45f;
            ringAngle = 0f;
            ringSpin = launchRight ? 260f : -260f;
            ringRalliesLeft = 2 + rng.Next(2); // 2 or 3 playful rallies
            ringPhase = 0;
            ringSubTimer = 0;
            ringBatImpulseDone = false;
        } else if (next == PetState.CuriousPeek) {
            sitMoodTimer = 0;
        }
    }

    void PickNextIdleState() {
        double roll = rng.NextDouble();
        PetState next;
        if (state == PetState.LieRest) {
            // Lying down gazing at user is the highest-frequency posture;
            // occasionally gets up to stroll, play with the yellow ring, or sit briefly.
            if (roll < 0.44) next = PetState.LieRest;
            else if (roll < 0.72) next = PetState.PatrolWalk;
            else if (roll < 0.90) next = PetState.PlayRing;
            else next = PetState.SitIdle;
        } else if (state == PetState.PlayRing) {
            // After playing, almost always settles back down lying flat watching you!
            if (roll < 0.84) next = PetState.LieRest;
            else next = PetState.PatrolWalk;
        } else if (state == PetState.PatrolWalk) {
            if (roll < 0.68) next = PetState.LieRest;
            else if (roll < 0.90) next = PetState.PlayRing;
            else next = PetState.SitIdle;
        } else if (state == PetState.SitIdle) {
            if (roll < 0.72) next = PetState.LieRest;
            else if (roll < 0.88) next = PetState.PatrolWalk;
            else next = PetState.PlayRing;
        } else {
            next = roll < 0.78 ? PetState.LieRest : PetState.PlayRing;
        }

        double dur;
        switch (next) {
            case PetState.LieRest: dur = 7.5 + rng.NextDouble() * 5.0; break;
            case PetState.SitIdle: dur = 2.4 + rng.NextDouble() * 1.6; break;
            case PetState.PatrolWalk: dur = 2.5 + rng.NextDouble() * 1.5; break;
            case PetState.PlayRing: dur = 7.2; break;
            case PetState.CuriousPeek: dur = 2.6; break;
            default: dur = 8.0; break;
        }
        EnterState(next, dur);
    }

    void StepRingPhysics(double dt) {
        if (!ringVisible) return;
        float targetA = (state == PetState.PlayRing && ringPhase < 3) ? 1f : 0f;
        ringAlpha = (float)Approach(ringAlpha, targetA, dt * (targetA > 0 ? 4.5 : 2.6));
        if (ringAlpha <= 0.01f && targetA <= 0f) {
            ringVisible = false;
            return;
        }

        float gravity = 620f;
        float floorY = GroundY - 14f;
        ringVy += (float)(gravity * dt);
        ringX += (float)(ringVx * dt);
        ringY += (float)(ringVy * dt);
        ringAngle += (float)(ringSpin * dt);

        if (ringY >= floorY) {
            ringY = floorY;
            if (Math.Abs(ringVy) > 38f) {
                ringVy = -ringVy * 0.56f;
                ringVx *= 0.88f;
                ringSpin = ringVx * 3.4f;
            } else {
                ringVy = 0f;
                ringVx *= (float)Math.Exp(-2.8 * dt);
                ringSpin = ringVx * 3.4f;
            }
        }

        float minWall = 26f;
        float maxWall = TrackMaxX + 26f;
        if (ringX < minWall) {
            ringX = minWall;
            ringVx = Math.Abs(ringVx) * 0.74f + 40f;
            ringSpin = ringVx * 3.4f;
        } else if (ringX > maxWall) {
            ringX = maxWall;
            ringVx = -Math.Abs(ringVx) * 0.74f - 40f;
            ringSpin = ringVx * 3.4f;
        }
    }

    void Tick() {
        double now = clock.Elapsed.TotalSeconds;
        double dt = Math.Min(0.05, Math.Max(0.001, now - lastTick));
        lastTick = now;

        Point screen = Cursor.Position;
        PointF p = LogicalPoint(PointToClient(screen));
        bool windowHit = WindowFromPoint(screen) == Handle;
        bool overDog = InsideDog(p) && windowHit;
        bool overBtn = ButtonAt(p, now) != null && windowHit;

        if (overDog || overBtn || dragging || menuOpen) {
            BeginWatch(now);
        }
        if (watching && (InsideStage(p) || dragging || menuOpen)) {
            lastNear = now;
        }
        if (watching && !dragging && !menuOpen && (now - lastNear > 0.36)) {
            watching = false;
            hasPrevCursor = false;
            mouseSpeedX = 0f;
            if (!reduceMotion && state == PetState.ChaseMouse) {
                // Moving the mouse away triggers a playful ring animation before settling back to lying down!
                EnterState(PetState.PlayRing, 6.8);
            }
        }

        if(host.ShowingSpeech&&dockAlpha!=0){dockAlpha=0;needsFrame=true;}
        double targetDock = !host.ShowingSpeech && (watching || now < helloFlashUntil) ? 1.0 : 0.0;
        double nextDock = reduceMotion ? targetDock : Approach(dockAlpha, targetDock, dt * ((watching || now < helloFlashUntil) ? 7.5 : 4.2));
        if (nextDock != dockAlpha) needsFrame = true;
        dockAlpha = nextDock;

        if (!qa && !menuOpen && Visible && IsHandleCreated && (now - lastTopMostCheck > 2.5)) {
            lastTopMostCheck = now;
            if ((GetWindowLong(Handle, -20 /* GWL_EXSTYLE */) & 0x8 /* WS_EX_TOPMOST */) == 0) {
                Native.SetWindowPos(Handle, Native.HWND_TOPMOST, 0, 0, 0, 0,
                    0x0001 /* SWP_NOSIZE */ | 0x0002 /* SWP_NOMOVE */ | 0x0010 /* SWP_NOACTIVATE */);
            }
        }

        string hover = ButtonAt(p, now);
        if (focusedKind != hover) {
            if (!reduceMotion && state == PetState.ChaseMouse) {
                CaptureCrossFade(0.065);
                if (hover != null) {
                    // Instantly sit and snap head toward the newly hovered snack/toy icon!
                    chaseArrived = true;
                    dogVx = 0f;
                    fastChase = false;
                    sitUpRemain = 0;
                    squashX = 0.97f;
                    squashY = 1.04f;
                }
            }
            focusedKind = hover;
            focusHoldTimer = 0;
            needsFrame = true;
        }

        float oldX=dogX;
        if (portrait==null && !reduceMotion && (!Modern || (style!="轻动" && !disconnected && !host.ShowingSpeech && now>=holdUntil && now>=cheerUntil && now>=listenUntil && now>=playUntil && activeKind!="companion"))) {
            StepSimulation(dt,p);
        }
        if(portrait==null && Modern)AdvanceMotion(now,dt,oldX);
        if(!reduceMotion)needsFrame=true;
        int interval=Modern && !watching && !dragging && !menuOpen && now>=cheerUntil && now>=listenUntil && now>=playUntil && dockAlpha==0 && (posture==-1||posture==0) && Math.Abs(dogVx)<1 ? 40 : 16;
        if(portrait!=null && !watching && !dragging)interval=40;
        if(animation.Interval!=interval)animation.Interval=interval;

        if (needsFrame) Present(now);
        host.FollowSpeech();
    }

    void StepSimulation(double dt, PointF cursorLogical) {
        stateElapsed += dt;
        if (fadeRemain > 0) fadeRemain = Math.Max(0, fadeRemain - dt);
        if (sitUpRemain > 0) sitUpRemain = Math.Max(0, sitUpRemain - dt);
        squashX = (float)Approach(squashX, 1f, dt * 6.8);
        squashY = (float)Approach(squashY, 1f, dt * 6.8);

        StepRingPhysics(dt);

        if (dragging) {
            dogVx *= (float)Math.Exp(-14.0 * dt);
            animPhase += dt * 7.5;
            hasPrevCursor = false;
            mouseSpeedX = 0f;
            return;
        }

        if (state == PetState.ChaseMouse) {
            // Measure smoothed horizontal pointer velocity to distinguish slow walk vs fast run!
            if (hasPrevCursor) {
                float instSpeed = (float)(Math.Abs(cursorLogical.X - prevCursorX) / dt);
                if (instSpeed > 1800f) instSpeed = 1800f;
                if (instSpeed >= mouseSpeedX) {
                    mouseSpeedX += (instSpeed - mouseSpeedX) * (float)Math.Min(1.0, dt * 16.0);
                } else {
                    mouseSpeedX += (instSpeed - mouseSpeedX) * (float)Math.Min(1.0, dt * 6.5);
                }
            } else {
                mouseSpeedX = 0f;
                hasPrevCursor = true;
            }
            prevCursorX = cursorLogical.X;

            RectangleF cloudZone = DockPillBounds();
            cloudZone.Inflate(16f, 16f);
            bool aimingInCloud = focusedKind != null || cloudZone.Contains(cursorLogical);
            float targetX = ClampRange(cursorLogical.X, TrackMinX, TrackMaxX);
            if (menuOpen || aimingInCloud) targetX = dogX;
            float dx = targetX - dogX;
            float absDx = Math.Abs(dx);

            if (absDx > 24f) {
                bool wantRight = dx > 0f;
                if (wantRight != facingRight && Math.Abs(dogVx) > 70f) {
                    squashX = 0.90f;
                    squashY = 1.07f;
                }
                if (chaseArrived) {
                    CaptureCrossFade(0.08);
                    chaseArrived = false;
                    sitUpRemain = 0;
                }
                facingRight = wantRight;

                // Hysteresis: fast mouse sweep -> sprint (runStrip); gentle slow mouse move -> calm walk (walkStrip)!
                if (!fastChase) {
                    if (mouseSpeedX > 240f || (mouseSpeedX > 175f && absDx > 118f) || absDx > 175f) {
                        fastChase = true;
                    }
                } else {
                    if (mouseSpeedX < 145f && absDx < 105f) {
                        fastChase = false;
                    }
                }

                float desiredV;
                if (fastChase) {
                    desiredV = Limit(dx * 5.0f, 335f);
                    dogVx += (desiredV - dogVx) * (float)Math.Min(1.0, dt * 12.5);
                } else {
                    float slowCap = ClampRange(Math.Max(64f, mouseSpeedX * 0.92f), 64f, 102f);
                    desiredV = Limit(dx * 2.2f, slowCap);
                    dogVx += (desiredV - dogVx) * (float)Math.Min(1.0, dt * 8.0);
                }
                dogX = ClampRange(dogX + (float)(dogVx * dt), TrackMinX, TrackMaxX);

                float speed = Math.Abs(dogVx);
                bool runVisual = fastChase && speed > 88f;
                if (runVisual != prevChaseRunVisual) {
                    CaptureCrossFade(0.075);
                    prevChaseRunVisual = runVisual;
                }
                double fps = runVisual
                    ? (12.2 + Math.Max(0f, speed - 88f) * 0.032)
                    : (6.6 + speed * 0.038);
                animPhase += dt * fps;
            } else {
                dogVx *= (float)Math.Exp(-16.0 * dt);
                if (Math.Abs(dogVx) < 8f) dogVx = 0f;
                dogX = ClampRange(dogX + (float)(dogVx * dt), TrackMinX, TrackMaxX);
                if (!chaseArrived && Math.Abs(dogVx) < 28f) {
                    CaptureCrossFade(0.085);
                    chaseArrived = true;
                    fastChase = false;
                    prevChaseRunVisual = false;
                    sitMoodTimer = 0;
                    focusHoldTimer = 0;
                }
                sitMoodTimer += dt;
                if (focusedKind != null) focusHoldTimer += dt;
            }
            return;
        }

        if (state == PetState.LieRest) {
            dogVx *= (float)Math.Exp(-14.0 * dt);
            sitMoodTimer += dt;
            if (stateElapsed >= stateDuration) PickNextIdleState();
        } else if (state == PetState.SitIdle) {
            dogVx *= (float)Math.Exp(-14.0 * dt);
            sitMoodTimer += dt;
            UpdateSitExpression(sitMoodTimer);
            if (stateElapsed >= stateDuration) PickNextIdleState();
        } else if (state == PetState.PatrolWalk) {
            float dx = walkTargetX - dogX;
            if (Math.Abs(dx) <= 10f || stateElapsed >= stateDuration) {
                dogVx = 0f;
                PickNextIdleState();
            } else {
                facingRight = dx > 0f;
                float desired = facingRight ? 78f : -78f;
                dogVx += (desired - dogVx) * (float)Math.Min(1.0, dt * 7.0);
                dogX = ClampRange(dogX + (float)(dogVx * dt), TrackMinX, TrackMaxX);
                animPhase += dt * (7.6 + Math.Abs(dogVx) * 0.032);
            }
        } else if (state == PetState.PlayRing) {
            ringSubTimer += dt;
            if (ringPhase == 0) {
                // Play-bow crouch eyeing the bouncing yellow ring
                facingRight = ringX >= dogX;
                dogVx *= (float)Math.Exp(-14.0 * dt);
                animPhase = Math.Min(1.4, ringSubTimer * 2.4);
                if (ringSubTimer >= 0.55) {
                    CaptureCrossFade();
                    ringPhase = 1;
                    ringSubTimer = 0;
                    animPhase = 0;
                }
            } else if (ringPhase == 1) {
                // Sprint enthusiastically toward the yellow ring!
                float dx = ringX - dogX;
                facingRight = dx >= 0f;
                if (Math.Abs(dx) <= 44f || ringSubTimer > 1.8) {
                    CaptureCrossFade();
                    ringPhase = 2;
                    ringSubTimer = 0;
                    animPhase = 0;
                    ringBatImpulseDone = false;
                } else {
                    float desired = Limit(dx * 3.8f, 250f);
                    dogVx += (desired - dogVx) * (float)Math.Min(1.0, dt * 10.0);
                    dogX = ClampRange(dogX + (float)(dogVx * dt), TrackMinX, TrackMaxX);
                    animPhase += dt * (11.0 + Math.Abs(dogVx) * 0.025);
                }
            } else if (ringPhase == 2) {
                // Playful paws-up pounce & bat the ring across the desktop!
                dogVx *= (float)Math.Exp(-10.0 * dt);
                dogX = ClampRange(dogX + (float)(dogVx * dt), TrackMinX, TrackMaxX);
                animPhase = ringSubTimer * 9.5;
                if (!ringBatImpulseDone && ringSubTimer >= 0.19) {
                    ringBatImpulseDone = true;
                    float kickDir = dogX < (TrackMinX + TrackMaxX) * 0.5f ? 1f : -1f;
                    if (rng.NextDouble() < 0.25) kickDir = facingRight ? 1f : -1f;
                    facingRight = kickDir > 0f;
                    ringVx = kickDir * (145f + (float)rng.NextDouble() * 75f);
                    ringVy = -(145f + (float)rng.NextDouble() * 55f);
                    ringSpin = kickDir * 440f;
                    squashX = 1.07f;
                    squashY = 0.94f;
                }
                if (ringSubTimer >= 0.64) {
                    ringRalliesLeft--;
                    CaptureCrossFade();
                    if (ringRalliesLeft > 0) {
                        ringPhase = 1;
                        ringSubTimer = 0;
                        animPhase = 0;
                    } else {
                        ringPhase = 3;
                        ringSubTimer = 0;
                        sitMoodTimer = 0;
                    }
                }
            } else {
                // Proud pink-tongue smile & tail wag while ring fades softly
                dogVx *= (float)Math.Exp(-14.0 * dt);
                sitMoodTimer += dt;
                if (ringSubTimer >= 1.35) {
                    PickNextIdleState();
                }
            }
        } else if (state == PetState.CuriousPeek) {
            dogVx *= (float)Math.Exp(-14.0 * dt);
            sitMoodTimer += dt;
            if (stateElapsed >= stateDuration) PickNextIdleState();
        }
    }

    void UpdateSitExpression(double t) {
        // Organic seated expression script: attentive, tail wag, natural blink, head tilt, wink, tongue smile
        double cycle = t % 6.4;
        if (cycle < 1.15) sitExprIndex = ((int)(t * 5.2) % 2 == 0) ? 0 : 1; // attentive + tail wag
        else if (cycle < 1.33) sitExprIndex = 2;                            // natural blink
        else if (cycle < 2.45) sitExprIndex = 3;                            // curious head tilt right
        else if (cycle < 3.10) sitExprIndex = 4;                            // signature ONE-EYE WINK!
        else if (cycle < 4.30) sitExprIndex = ((int)(t * 6.0) % 2 == 0) ? 6 : 7; // happy pink tongue smile + wag
        else if (cycle < 5.35) sitExprIndex = 8;                            // curious head tilt left
        else if (cycle < 5.52) sitExprIndex = 2;                            // blink
        else sitExprIndex = 0;
    }

    float FocusedButtonOffsetX() {
        if (focusedKind == null) return 0f;
        int idx = Array.IndexOf(buttons, focusedKind);
        if (idx < 0) return 0f;
        RectangleF target = ButtonTarget(idx);
        return (target.X + target.Width * 0.5f) - dogX;
    }

    Bitmap ResolveCurrentSprite(out float extraLift) {
        extraLift = 0f;
        if (reduceMotion) return watching ? thinkStrip.Frame(0, true) : lieStrip.Frame(0, true);

        if (dragging) {
            // Adorable excited ears-perked / playful wiggle while being moved!
            return sitStrip.Frame(5, true);
        }

        if (state == PetState.LieRest) {
            // High-frequency cozy lying pose: chin resting flat / on paws, gazing warmly right at the user!
            if (stateElapsed < 0.24) return lieStrip.Frame(7, true); // gentle sphinx settle down
            double c = (sitMoodTimer % 9.6);
            if (c < 2.40) return lieStrip.Frame(0, true); // flat belly-down, big dark eyes staring at you
            if (c < 2.58) return lieStrip.Frame(1, true); // natural soft blink
            if (c < 4.55) return lieStrip.Frame(2, true); // adorable flat head tilt still staring at you
            if (c < 6.40) return lieStrip.Frame(3, true); // chin nestled by white paws staring warmly at you
            if (c < 6.60) return lieStrip.Frame(4, true); // cozy paw blink
            if (c < 7.35) return lieStrip.Frame(5, true); // real one-eye wink while lying down!
            return lieStrip.Frame(0, true);               // calm affectionate flat gaze
        }

        if (state == PetState.ChaseMouse) {
            if (sitUpRemain > 0.13) {
                return lieStrip.Frame(6, true); // lifting chest & perking ear as mouse arrives!
            }
            if (sitUpRemain > 0.0) {
                return lieStrip.Frame(9, true); // alert sphinx looking up right into seated thinking!
            }
            if (!chaseArrived) {
                float speed = Math.Abs(dogVx);
                if (fastChase && speed > 88f) {
                    int idx = ((int)Math.Floor(animPhase)) % runStrip.Count;
                    return runStrip.Frame(idx, facingRight);
                } else {
                    int idx = ((int)Math.Floor(animPhase)) % walkStrip.Count;
                    return walkStrip.Frame(idx, facingRight);
                }
            } else {
                // Locked directional head gaze directly onto whichever bubble icon the pointer hovers!
                if (focusedKind != null) {
                    float dxBtn = FocusedButtonOffsetX();
                    bool wag = ((int)(focusHoldTimer * 5.8) % 2) == 1;
                    if (vertical || dxBtn > 14f) {
                        // Head LOCKED UP-RIGHT directly at the right/vertical icon with joyful wag!
                        return thinkStrip.Frame(wag ? 10 : 1, true);
                    }
                    if (dxBtn < -14f) {
                        // Head LOCKED UP-LEFT directly at the left icon with joyful wag!
                        return thinkStrip.Frame(wag ? 11 : 2, true);
                    }
                    // Directly overhead center icon: ears flare wide excitedly looking straight UP, then happy upward grin/lick!
                    if (focusHoldTimer < 0.55) {
                        return thinkStrip.Frame(wag ? 13 : 5, true);
                    }
                    if (focusedKind == "note") {
                        return thinkStrip.Frame(wag ? 7 : 6, true); // happy straight-UP grin at the tennis ball!
                    }
                    double mc = focusHoldTimer % 2.2;
                    if (mc < 1.15) return thinkStrip.Frame(wag ? 4 : 3, true); // cravingly licking nose looking straight UP!
                    return thinkStrip.Frame(wag ? 12 : 0, true);                // intense straight-UP stare!
                }
                // Spaced out daydreaming: eyes scan UP across the thought cloud, licking nose & blissfully dreaming!
                if (vertical) {
                    double vc = sitMoodTimer % 5.2;
                    if (vc < 1.55) return thinkStrip.Frame(((int)(sitMoodTimer * 5.0) % 2 == 0) ? 1 : 10, true);
                    if (vc < 2.55) return thinkStrip.Frame(((int)(sitMoodTimer * 5.5) % 2 == 0) ? 3 : 4, true);
                    if (vc < 3.45) return thinkStrip.Frame(8, true);
                    if (vc < 4.35) return thinkStrip.Frame(1, true);
                    return thinkStrip.Frame(6, true);
                }
                double c = sitMoodTimer % 6.2;
                if (c < 1.10) return thinkStrip.Frame(0, true);                                      // gazing straight UP in wonder
                if (c < 2.25) return thinkStrip.Frame(2, true);                                      // glancing UP-LEFT at golden bone
                if (c < 3.25) return thinkStrip.Frame(((int)(sitMoodTimer * 5.6) % 2 == 0) ? 3 : 4, true); // licking nose cravingly!
                if (c < 4.35) return thinkStrip.Frame(1, true);                                      // glancing UP-RIGHT at roasted drumstick
                if (c < 5.20) return thinkStrip.Frame(8, true);                                      // blissful half-closed daydream
                return thinkStrip.Frame(9, true);                                                    // sparkling dreamy upward gaze
            }
        }

        if (state == PetState.PatrolWalk) {
            int idx = ((int)Math.Floor(animPhase)) % walkStrip.Count;
            return walkStrip.Frame(idx, facingRight);
        }

        if (state == PetState.PlayRing) {
            if (ringPhase == 0) {
                int idx = Math.Min(1, (int)Math.Floor(animPhase));
                return playStrip.Frame(idx, facingRight);
            }
            if (ringPhase == 1) {
                int idx = ((int)Math.Floor(animPhase)) % runStrip.Count;
                return runStrip.Frame(idx, facingRight);
            }
            if (ringPhase == 2) {
                int idx = Math.Min(playStrip.Count - 1, 1 + (int)Math.Floor(animPhase));
                if (idx == 2) extraLift = 4f;
                return playStrip.Frame(idx, facingRight);
            }
            return sitStrip.Frame(((int)(sitMoodTimer * 6.5) % 2 == 0) ? 6 : 7, true);
        }

        if (state == PetState.CuriousPeek) {
            // Recreates the user's video charm: calm sit -> sudden wide ear-perk -> eager hop -> head tilt!
            if (sitMoodTimer < 0.45) return sitStrip.Frame(0, true);
            if (sitMoodTimer < 1.05) {
                extraLift = (float)(Math.Sin((sitMoodTimer - 0.45) / 0.60 * Math.PI) * 3.5);
                return sitStrip.Frame(5, true);
            }
            if (sitMoodTimer < 1.48) {
                extraLift = (float)(Math.Sin((sitMoodTimer - 1.05) / 0.43 * Math.PI) * 8.0);
                return playStrip.Frame(2, facingRight);
            }
            if (sitMoodTimer < 2.15) return sitStrip.Frame(3, true);
            return sitStrip.Frame(((int)(sitMoodTimer * 6.0) % 2 == 0) ? 6 : 7, true);
        }

        return sitStrip.Frame(sitExprIndex, true);
    }

    protected override void OnMouseMove(MouseEventArgs e) {
        base.OnMouseMove(e);
        if (press.HasValue && pressedKind == null) {
            Point now = Cursor.Position;
            int dx = now.X - press.Value.X, dy = now.Y - press.Value.Y;
            if (dragging || Math.Abs(dx) >= SystemInformation.DragSize.Width ||
                Math.Abs(dy) >= SystemInformation.DragSize.Height) {
                dragging = true;
                Location = new Point(pressOrigin.X + dx, pressOrigin.Y + dy);
                host.FollowSpeech();
            }
        }
        if (InsideDog(LogicalPoint(e.Location))) BeginWatch(clock.Elapsed.TotalSeconds);
    }

    readonly Timer clickDelay=new Timer();
    bool doubleTap;
    protected override void OnMouseDown(MouseEventArgs e) {
        base.OnMouseDown(e);
        if (e.Button != MouseButtons.Left) return;
        double now = clock.Elapsed.TotalSeconds;
        PointF point = LogicalPoint(e.Location);
        doubleTap=clickDelay.Enabled && InsideDog(point);
        clickDelay.Stop();
        pressedKind = ButtonAt(point, now);
        if (pressedKind == null && !InsideDog(point)) return;
        BeginWatch(now);
        press = Cursor.Position;
        pressOrigin = Location;
        Capture = true;
    }

    protected override void OnMouseUp(MouseEventArgs e) {
        base.OnMouseUp(e);
        if (e.Button == MouseButtons.Right) {
            host.ShowBarMenu();
            return;
        }
        if (e.Button != MouseButtons.Left || !press.HasValue) return;
        string releasedKind = ButtonAt(LogicalPoint(e.Location), clock.Elapsed.TotalSeconds);
        bool moveFinished = dragging;
        bool open = !dragging && pressedKind != null && pressedKind == releasedKind;
        press = null;
        pressedKind = null;
        dragging = false;
        Capture = false;
        if (moveFinished) {
            squashX = 1.08f;
            squashY = 0.92f;
            host.FinishPetMove(true);
        }
        if (open) host.ToggleOrOpenCapture(releasedKind);
        else if (!moveFinished && releasedKind == null && InsideDog(LogicalPoint(e.Location)))
        {
            if(doubleTap){React("happy");host.StartChat();}
            else {React("listen");clickDelay.Start();}
        }
    }

    protected override void OnMouseCaptureChanged(EventArgs e) {
        base.OnMouseCaptureChanged(e);
        if (Capture || !press.HasValue) return;
        press = null;
        pressedKind = null;
        if (!dragging) return;
        dragging = false;
        host.FinishPetMove(true);
    }

    static double Approach(double value, double target, double step) {
        return value < target ? Math.Min(value + step, target) : Math.Max(value - step, target);
    }
    static float Clamp01(float n) { return Math.Max(0f, Math.Min(1f, n)); }
    static float ClampRange(float n, float lo, float hi) { return Math.Max(lo, Math.Min(hi, n)); }
    static float Limit(float n, float abs) { return Math.Max(-abs, Math.Min(abs, n)); }
    static float SmoothStep(float n) { return n * n * (3f - 2f * n); }

    static GraphicsPath RoundedRectPath(RectangleF r, float radius) {
        float d = Math.Min(radius * 2f, Math.Min(r.Width, r.Height));
        var path = new GraphicsPath();
        path.AddArc(r.X, r.Y, d, d, 180, 90);
        path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    void DrawContactShadow(Graphics g, float cx, float width, float height, float alphaFactor) {
        if (alphaFactor <= 0.02f) return;
        RectangleF rect = new RectangleF(cx - width * 0.58f, GroundY - height * 0.46f, width * 1.16f, height * 1.24f);
        using (var path = new GraphicsPath()) {
            path.AddEllipse(rect);
            using (var brush = new PathGradientBrush(path)) {
                brush.CenterPoint = new PointF(cx, GroundY + height * 0.10f);
                brush.CenterColor = Color.FromArgb((int)(66 * alphaFactor), 16, 20, 30);
                brush.SurroundColors = new[] { Color.FromArgb(0, 16, 20, 30) };
                brush.FocusScales = new PointF(0.32f, 0.28f);
                g.FillPath(brush, path);
            }
        }
    }

    void DrawSprite(Graphics g, Bitmap bmp, float cx, float groundY, float sx, float sy, float opacity) {
        if (bmp == null || opacity <= 0.01f) return;
        for (int i=0; i<6; ++i) {
            if (Object.ReferenceEquals(bmp, lieStrip.Frame(i, true))) {
                sx *= 1.13f; sy *= 1.13f; break;
            }
        }
        float w = SpriteDrawW * sx;
        float h = SpriteDrawH * sy;
        float left = cx - w * 0.5f;
        float top = groundY - h * SpriteGroundRatio;
        if (opacity >= 0.995f) {
            g.DrawImage(bmp, left, top, w, h);
        } else {
            using (var attrs = new ImageAttributes()) {
                attrs.SetColorMatrix(new ColorMatrix {Matrix33 = opacity});
                var pts = new[] {
                    new PointF(left, top),
                    new PointF(left + w, top),
                    new PointF(left, top + h)
                };
                g.DrawImage(bmp, pts, new RectangleF(0, 0, bmp.Width, bmp.Height), GraphicsUnit.Pixel, attrs);
            }
        }
    }

    void DrawYellowRing(Graphics g) {
        if (!ringVisible || ringAlpha <= 0.01f) return;
        float heightAboveFloor = Math.Max(0f, (GroundY - 14f) - ringY);
        float shadowFactor = ringAlpha * Clamp01(1f - heightAboveFloor / 120f);
        DrawContactShadow(g, ringX, 26f + heightAboveFloor * 0.14f, 8f, shadowFactor * 0.85f);

        float drawSize = 31f;
        var saved = g.Save();
        g.TranslateTransform(ringX, ringY);
        g.RotateTransform(ringAngle);
        if (ringAlpha >= 0.99f) {
            g.DrawImage(ringSprite, -drawSize * 0.5f, -drawSize * 0.5f, drawSize, drawSize);
        } else {
            using (var attrs = new ImageAttributes()) {
                attrs.SetColorMatrix(new ColorMatrix {Matrix33 = ringAlpha});
                var pts = new[] {
                    new PointF(-drawSize * 0.5f, -drawSize * 0.5f),
                    new PointF(drawSize * 0.5f, -drawSize * 0.5f),
                    new PointF(-drawSize * 0.5f, drawSize * 0.5f)
                };
                g.DrawImage(ringSprite, pts, new RectangleF(0, 0, ringSprite.Width, ringSprite.Height), GraphicsUnit.Pixel, attrs);
            }
        }
        g.Restore(saved);
    }

    void DrawPet(Graphics g, double now) {
        if(portrait!=null){DrawPortrait(g,now);return;}
        if(Modern){DrawMotion(g,now);return;}
        if(loadingMotion && style!="照片")return;
        float extraLift;
        Bitmap cur = ResolveCurrentSprite(out extraLift);

        // Subtle organic chest breathing when lying/seated
        float breathY = 1f;
        float breathX = 1f;
        bool isLyingPose = (state == PetState.LieRest);
        bool isSittingPose = (state == PetState.SitIdle ||
            (state == PetState.ChaseMouse && chaseArrived) ||
            (state == PetState.PlayRing && ringPhase == 3));
        if (!reduceMotion && (isLyingPose || isSittingPose)) {
            double freq = isLyingPose ? 1.75 : 2.8;
            float wave = (float)Math.Sin(now * freq);
            breathY = 1f + wave * 0.011f;
            breathX = 1f - wave * 0.005f;
        }

        // Dynamic contact shadow responding to posture & airborne stride
        float shadowW = isLyingPose ? 116f : (isSittingPose ? 74f : 110f);
        float shadowAlpha = 1f;
        if (!isLyingPose && !isSittingPose && ((state == PetState.ChaseMouse && fastChase) || (state == PetState.PlayRing && ringPhase == 1))) {
            int runIdx = ((int)Math.Floor(animPhase)) % runStrip.Count;
            if (runIdx == 3 || runIdx == 4) {
                shadowW = 94f;
                shadowAlpha = 0.58f;
            }
        }
        if (extraLift > 0.5f) {
            shadowAlpha *= Clamp01(1f - extraLift / 22f);
        }
        DrawContactShadow(g, dogX, shadowW, 13f, shadowAlpha);

        // Draw yellow ring behind or in front depending on ring height
        DrawYellowRing(g);

        // Cross-fade outgoing frame smoothly
        if (fadeRemain > 0 && prevSprite != null && prevSprite != cur) {
            float tFade = Clamp01((float)(fadeRemain / Math.Max(0.03, fadeTotal)));
            DrawSprite(g, prevSprite, prevDrawX, prevDrawY, prevScaleX, prevScaleY, tFade * 0.85f);
            DrawSprite(g, cur, dogX, GroundY - extraLift, squashX * breathX, squashY * breathY, 1f - tFade * 0.35f);
        } else {
            DrawSprite(g, cur, dogX, GroundY - extraLift, squashX * breathX, squashY * breathY, 1f);
        }
    }

    Color AccentForKind(string kind) {
        if (kind == "task") return darkGlass ? Color.FromArgb(251, 191, 36) : Color.FromArgb(217, 119, 6);
        if (kind == "note") return darkGlass ? Color.FromArgb(163, 230, 53) : Color.FromArgb(101, 163, 13);
        return darkGlass ? Color.FromArgb(251, 146, 60) : Color.FromArgb(220, 88, 36);
    }

    Bitmap IconForKind(string kind) {
        if (kind == "task") return iconBone;
        if (kind == "note") return iconBall;
        return iconTreat;
    }

    static GraphicsPath BuildThoughtCloudPath(RectangleF bounds, bool isVertical) {
        float cx = bounds.X + bounds.Width * 0.5f;
        float cy = bounds.Y + bounds.Height * 0.5f;
        float rx = bounds.Width * 0.5f;
        float ry = bounds.Height * 0.5f;
        Func<float, float, PointF> pt = (u, v) => isVertical
            ? new PointF(cx + v * rx, cy + u * ry)
            : new PointF(cx + u * rx, cy + v * ry);

        var path = new GraphicsPath();
        // 8 smooth plump cloud lobes forming an iconic puffy daydream thought bubble
        path.AddBezier(pt(-0.78f, -0.46f), pt(-0.74f, -0.98f), pt(-0.46f, -1.04f), pt(-0.34f, -0.78f));
        path.AddBezier(pt(-0.34f, -0.78f), pt(-0.22f, -1.16f), pt(0.22f, -1.16f), pt(0.34f, -0.78f));
        path.AddBezier(pt(0.34f, -0.78f), pt(0.46f, -1.04f), pt(0.74f, -0.98f), pt(0.78f, -0.46f));
        path.AddBezier(pt(0.78f, -0.46f), pt(1.06f, -0.34f), pt(1.06f, 0.36f), pt(0.78f, 0.50f));
        path.AddBezier(pt(0.78f, 0.50f), pt(0.70f, 0.98f), pt(0.44f, 0.98f), pt(0.32f, 0.74f));
        path.AddBezier(pt(0.32f, 0.74f), pt(0.20f, 1.02f), pt(-0.20f, 1.02f), pt(-0.32f, 0.74f));
        path.AddBezier(pt(-0.32f, 0.74f), pt(-0.44f, 0.98f), pt(-0.70f, 0.98f), pt(-0.78f, 0.50f));
        path.AddBezier(pt(-0.78f, 0.50f), pt(-1.06f, 0.36f), pt(-1.06f, -0.34f), pt(-0.78f, -0.46f));
        path.CloseFigure();
        return path;
    }

    void DrawGlassThoughtOrb(Graphics g, float cx, float cy, float diameter, float opacity) {
        if (opacity <= 0.02f || diameter <= 1f) return;
        RectangleF r = new RectangleF(cx - diameter * 0.5f, cy - diameter * 0.5f, diameter, diameter);
        using (var sh = new SolidBrush(Color.FromArgb((int)((darkGlass ? 78 : 34) * opacity), 12, 20, 36))) {
            g.FillEllipse(sh, r.X, r.Y + 2.2f, r.Width, r.Height);
        }
        Color topCol = darkGlass
            ? Color.FromArgb((int)(228 * opacity), 44, 56, 78)
            : (celadonGlass ? Color.FromArgb((int)(236 * opacity), 244, 252, 250) : Color.FromArgb((int)(242 * opacity), 255, 255, 255));
        Color botCol = darkGlass
            ? Color.FromArgb((int)(202 * opacity), 22, 30, 46)
            : (celadonGlass ? Color.FromArgb((int)(210 * opacity), 218, 238, 234) : Color.FromArgb((int)(214 * opacity), 232, 242, 255));
        using (var grad = new LinearGradientBrush(r, topCol, botCol, LinearGradientMode.Vertical)) {
            g.FillEllipse(grad, r);
        }
        RectangleF gloss = new RectangleF(r.X + diameter * 0.18f, r.Y + diameter * 0.12f, diameter * 0.54f, diameter * 0.38f);
        using (var gBrush = new SolidBrush(Color.FromArgb((int)((darkGlass ? 92 : 215) * opacity), 255, 255, 255))) {
            g.FillEllipse(gBrush, gloss);
        }
        using (var rim = new Pen(Color.FromArgb((int)((darkGlass ? 102 : 240) * opacity), 255, 255, 255), 1.0f)) {
            g.DrawEllipse(rim, r);
        }
    }

    void DrawTreatIcon(Graphics g, string kind, RectangleF box, float scale, float opacity) {
        Bitmap icon = IconForKind(kind);
        if (icon == null || opacity <= 0.01f) return;
        float size = 27.5f * scale;
        float left = box.X + (box.Width - size) * 0.5f;
        float top = box.Y + (box.Height - size) * 0.5f;
        if (opacity >= 0.995f) {
            g.DrawImage(icon, left, top, size, size);
        } else {
            using (var attrs = new ImageAttributes()) {
                attrs.SetColorMatrix(new ColorMatrix {Matrix33 = opacity});
                var pts = new[] {
                    new PointF(left, top),
                    new PointF(left + size, top),
                    new PointF(left, top + size)
                };
                g.DrawImage(icon, pts, new RectangleF(0, 0, icon.Width, icon.Height), GraphicsUnit.Pixel, attrs);
            }
        }
    }

    void DrawWorkTools(Graphics g,double now,string focus){
        var dock=DockPillBounds();
        int alpha=(int)(Math.Min(1,dockAlpha)*244);
        var shadow=dock;shadow.Offset(0,2);
        using(var shape=RoundedRectPath(dock,18))
        using(var shade=RoundedRectPath(shadow,18))
        using(var dim=new SolidBrush(Color.FromArgb(alpha/8,27,57,50)))
        using(var fill=new SolidBrush(darkGlass?Color.FromArgb(alpha,33,47,49):Color.FromArgb(alpha,251,253,252)))
        using(var rim=new Pen(Color.FromArgb(alpha/6,131,159,147),1)){
            g.FillPath(dim,shade);
            g.FillPath(fill,shape);
            g.DrawPath(rim,shape);
        }
        g.TextRenderingHint=TextRenderingHint.AntiAliasGridFit;
        for(int i=0;i<buttons.Length;i++){
            float opacity;
            var box=ButtonVisual(i,now,out opacity);
            if(opacity<=.05f)continue;
            bool hot=focus==buttons[i];
            int a=(int)(255*opacity);
            var color=darkGlass?Color.FromArgb(a,222,241,235):hot?Color.FromArgb(a,9,102,77):Color.FromArgb(a,40,67,60);
            if(hot){
                using(var mark=RoundedRectPath(box,15))
                using(var tint=new SolidBrush(Color.FromArgb(a/6,25,176,134)))g.FillPath(tint,mark);
            }
            using(var ink=new SolidBrush(color))
            using(var line=new Pen(color,1.4f))
            using(var fmt=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center}){
                float x=box.Left+16,y=box.Top+15;
                string label;
                if(buttons[i]=="task"){
                    label="待办";
                    using(var border=RoundedRectPath(new RectangleF(x-6,y-6,12,12),3))g.DrawPath(line,border);
                    g.DrawLines(line,new[]{new PointF(x-3,y),new PointF(x-1,y+2),new PointF(x+3,y-2)});
                }else if(buttons[i]=="note"){
                    label="随记";
                    using(var border=RoundedRectPath(new RectangleF(x-5,y-6,10,12),2))g.DrawPath(line,border);
                    g.DrawLine(line,x-2,y-2,x+2,y-2);g.DrawLine(line,x-2,y+2,x+1,y+2);
                }else{
                    label="需求";
                    g.DrawEllipse(line,x-5,y-7,10,10);
                    g.DrawLine(line,x-3,y+5,x+3,y+5);g.DrawLine(line,x-1,y+7,x+1,y+7);
                }
                g.DrawString(label,labelFont,ink,new RectangleF(box.Left+24,box.Top,36,box.Height),fmt);
            }
        }
    }

    void DrawLiquidGlassMenu(Graphics g, double now, string focus) {
        if (host.ShowingSpeech || dockAlpha <= 0.01) return;
        bool showDock = watching || now < helloFlashUntil;
        float baseAlpha = SmoothStep(Clamp01((float)dockAlpha));

        if(humanPortrait){DrawWorkTools(g,now,focus);return;}
        // Staggered daydream pop-in: small orb -> medium orb -> puffy thought cloud -> treats/toys!
        float orb1Pop = reduceMotion ? (showDock ? 1f : 0f) : Math.Min(baseAlpha, SmoothStep(Clamp01((float)(now - revealStart) / 0.14f)));
        float orb2Pop = reduceMotion ? (showDock ? 1f : 0f) : Math.Min(baseAlpha, SmoothStep(Clamp01((float)(now - revealStart - 0.055) / 0.16f)));
        float cloudOp = reduceMotion ? (showDock ? 1f : 0f) : Math.Min(baseAlpha, SmoothStep(Clamp01((float)(now - revealStart - 0.095) / 0.20f)));

        RectangleF dock = DockPillBounds();
        if (!reduceMotion) {
            float floatY = (float)Math.Sin(now * 2.1) * 1.4f;
            float rise = (1f - cloudOp) * 9f;
            dock.Offset(vertical ? rise : 0f, (vertical ? 0f : rise) + floatY);
        }

        // 1. Trailing Liquid Glass thought orbs rising organically from the puppy's tilted head
        float p0x, p0y, p1x, p1y, p2x, p2y;
        if (vertical) {
            p0x = dogX + 42f;
            p0y = GroundY - 94f;
            p2x = dock.Left - 5f;
            p2y = dock.Y + dock.Height * 0.54f;
            p1x = (p0x + p2x) * 0.5f;
            p1y = Math.Min(p0y, p2y) - 10f;
        } else {
            float cloudCx = dock.X + dock.Width * 0.5f;
            p0x = dogX + 16f;
            p0y = GroundY - 107f;
            p2x = cloudCx + ClampRange((dogX - cloudCx) * 0.35f, -dock.Width * 0.26f, dock.Width * 0.26f);
            p2y = dock.Bottom + 4f;
            p1x = (p0x + p2x) * 0.5f + 7f;
            p1y = (p0y + p2y) * 0.5f;
        }
        float t1 = 0.20f;
        float o1x = (1 - t1) * (1 - t1) * p0x + 2 * (1 - t1) * t1 * p1x + t1 * t1 * p2x;
        float o1y = (1 - t1) * (1 - t1) * p0y + 2 * (1 - t1) * t1 * p1y + t1 * t1 * p2y + (reduceMotion ? 0f : (float)Math.Sin(now * 3.0) * 1.0f);
        float t2 = 0.64f;
        float o2x = (1 - t2) * (1 - t2) * p0x + 2 * (1 - t2) * t2 * p1x + t2 * t2 * p2x;
        float o2y = (1 - t2) * (1 - t2) * p0y + 2 * (1 - t2) * t2 * p1y + t2 * t2 * p2y + (reduceMotion ? 0f : (float)Math.Sin(now * 2.7 + 0.9) * 1.3f);

        DrawGlassThoughtOrb(g, o1x, o1y, 7.8f * (0.5f + 0.5f * orb1Pop), orb1Pop);
        DrawGlassThoughtOrb(g, o2x, o2y, 13.0f * (0.5f + 0.5f * orb2Pop), orb2Pop);

        if (cloudOp <= 0.01f) return;

        // 2. Puffy Scalloped Liquid Glass Thought Cloud
        RectangleF shRect = new RectangleF(dock.X, dock.Y + 4.5f, dock.Width, dock.Height);
        using (var shPath = BuildThoughtCloudPath(shRect, vertical))
        using (var shBrush = new SolidBrush(Color.FromArgb((int)((darkGlass ? 88 : 34) * cloudOp), 10, 18, 34))) {
            g.FillPath(shBrush, shPath);
        }

        using (var cloudPath = BuildThoughtCloudPath(dock, vertical)) {
            Color topCol = darkGlass
                ? Color.FromArgb((int)(224 * cloudOp), 38, 48, 68)
                : (celadonGlass ? Color.FromArgb((int)(236 * cloudOp), 243, 251, 249) : Color.FromArgb((int)(240 * cloudOp), 255, 255, 255));
            Color botCol = darkGlass
                ? Color.FromArgb((int)(204 * cloudOp), 20, 27, 40)
                : (celadonGlass ? Color.FromArgb((int)(214 * cloudOp), 220, 239, 235) : Color.FromArgb((int)(218 * cloudOp), 236, 244, 255));
            RectangleF gradBox = dock;
            gradBox.Inflate(8f, 10f);
            using (var grad = new LinearGradientBrush(gradBox, topCol, botCol, LinearGradientMode.Vertical)) {
                g.FillPath(grad, cloudPath);
            }

            // Clipped glossy top specular liquid sheen inside the cloud puffs
            var savedClip = g.Save();
            g.SetClip(cloudPath, CombineMode.Intersect);
            RectangleF glossRect = new RectangleF(dock.X - 6f, dock.Y - 8f, dock.Width + 12f, dock.Height * 0.56f);
            using (var glossBrush = new LinearGradientBrush(glossRect,
                Color.FromArgb((int)((darkGlass ? 74 : 200) * cloudOp), 255, 255, 255),
                Color.FromArgb(0, 255, 255, 255), LinearGradientMode.Vertical)) {
                g.FillRectangle(glossBrush, glossRect);
            }
            g.Restore(savedClip);

            // Outer luminous refractive rim + subtle inner shadow edge
            using (var outerRim = new Pen(Color.FromArgb((int)((darkGlass ? 90 : 244) * cloudOp), 255, 255, 255), 1.4f)) {
                outerRim.LineJoin = LineJoin.Round;
                g.DrawPath(outerRim, cloudPath);
            }
            using (var hairline = new Pen(Color.FromArgb((int)((darkGlass ? 66 : 36) * cloudOp), 15, 28, 52), 0.75f)) {
                hairline.LineJoin = LineJoin.Round;
                g.DrawPath(hairline, cloudPath);
            }
        }

        // 3. Dog Treats & Toys Floating Inside the Thought Cloud!
        RectangleF hoveredBox = RectangleF.Empty;
        float dockFloatOffset = reduceMotion ? 0f : (float)Math.Sin(now * 2.1) * 1.4f;
        for (int i = 0; i < buttons.Length; i++) {
            float opacity;
            RectangleF box = ButtonVisual(i, now, out opacity);
            if (opacity <= 0.01f) continue;
            string kind = buttons[i];
            bool selected = focus == kind || activeKind == kind;
            if (focus == kind) hoveredBox = box;
            Color accent = AccentForKind(kind);

            float bob = reduceMotion ? 0f : (float)Math.Sin(now * 2.6 + i * 1.55) * 1.5f;
            box.Offset(0f, dockFloatOffset + bob + (selected ? -2.2f : 0f));

            if (selected) {
                RectangleF glow = box;
                glow.Inflate(3.0f, 3.0f);
                using (var glowBrush = new SolidBrush(Color.FromArgb((int)((darkGlass ? 72 : 48) * opacity), accent))) {
                    g.FillEllipse(glowBrush, glow);
                }
            }

            // Subtle translucent glass halo disc behind each treat/toy
            Color bTop = selected
                ? (darkGlass ? Color.FromArgb((int)(215 * opacity), 58, 70, 96) : Color.FromArgb((int)(242 * opacity), 255, 255, 255))
                : (darkGlass ? Color.FromArgb((int)(120 * opacity), 46, 58, 82) : Color.FromArgb((int)(155 * opacity), 255, 255, 255));
            Color bBot = selected
                ? Color.FromArgb((int)((darkGlass ? 190 : 215) * opacity),
                    darkGlass ? 36 : Math.Min(255, accent.R / 7 + 220),
                    darkGlass ? 46 : Math.Min(255, accent.G / 7 + 220),
                    darkGlass ? 66 : Math.Min(255, accent.B / 7 + 216))
                : (darkGlass ? Color.FromArgb((int)(90 * opacity), 28, 36, 52) : Color.FromArgb((int)(110 * opacity), 226, 238, 252));
            using (var bGrad = new LinearGradientBrush(box, bTop, bBot, LinearGradientMode.Vertical)) {
                g.FillEllipse(bGrad, box);
            }
            using (var rim = new Pen(selected
                ? Color.FromArgb((int)(220 * opacity), accent)
                : Color.FromArgb((int)((darkGlass ? 72 : 195) * opacity), 255, 255, 255), selected ? 1.5f : 0.9f)) {
                g.DrawEllipse(rim, box);
            }

            DrawTreatIcon(g, kind, box, selected ? 1.15f : 1.0f, opacity);
        }

        // 4. Sleek Frosted Tooltip Pill for the Hovered Treat/Toy (never blocks thought trail or dog's face!)
        int idx = Array.IndexOf(Kinds, focus);
        if (idx < 0 || hoveredBox.IsEmpty) return;
        float tipW = 92f;
        float tipH = 22f;
        RectangleF tip;
        if (vertical) {
            tip = new RectangleF(dock.Left - tipW - 10f, hoveredBox.Y + (hoveredBox.Height - tipH) * 0.5f, tipW, tipH);
        } else {
            float tx = ClampRange(dogX - tipW * 0.5f, 10f, StageWidth - tipW - 10f);
            tip = new RectangleF(tx, GroundY + 6f, tipW, tipH);
        }

        DrawToolLabel(g,idx,tip);
    }

    void DrawToolLabel(Graphics g,int idx,RectangleF tip) {
        using (var tipPath = RoundedRectPath(tip, tip.Height * 0.5f))
        using (var tipBg = new SolidBrush(darkGlass
            ? Color.FromArgb(236, 22, 29, 44)
            : Color.FromArgb(234, 28, 36, 52)))
        using (var tipRim = new Pen(Color.FromArgb(darkGlass ? 100 : 145, 255, 255, 255), 0.9f))
        using (var fmt = new StringFormat(StringFormat.GenericTypographic) {Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center}) {
            g.FillPath(tipBg, tipPath);
            g.DrawPath(tipRim, tipPath);
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            g.DrawString(Labels[idx], labelFont, Brushes.White, tip, fmt);
        }
    }

    void Render(Graphics g, float scale, double now, string focus) {
        g.Clear(Color.Transparent);
        g.ScaleTransform(scale, scale);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        DrawPet(g, now);
        DrawLiquidGlassMenu(g, now, focus);
    }

    void EnsureSurfaceAndRender(double now) {
        if (Size.Width <= 0 || Size.Height <= 0) return;
        if (surface == null || surface.Size != Size) {
            if (surface != null) surface.Dispose();
            surface = new PetSurface(Size);
        }
        using (var frame = Graphics.FromImage(surface.Bitmap)) {
            Render(frame, DeviceScale, now, focusedKind);
        }
    }

    void Present(double now) {
        if (!Visible || !IsHandleCreated) return;
        EnsureSurfaceAndRender(now);
        surface.Present(Handle, Location);
        needsFrame = false;
    }

    internal void SaveQaFrame(string file, double time, bool attentive) {
        // Legacy overload preserved for compatibility
        SaveQaScenario(file, attentive ? "hover" : (time < 5.0 ? "play" : "sit"));
    }

    internal void SaveQaScenario(string file, string scenario) {
        PetState oldState = state;
        bool oldWatching = watching;
        double oldDock = dockAlpha;
        float oldDogX = dogX;
        float oldVx = dogVx;
        bool oldFacing = facingRight;
        double oldAnim = animPhase;
        int oldSit = sitExprIndex;
        bool oldArrived = chaseArrived;
        bool oldFastChase = fastChase;
        double oldSitUp = sitUpRemain;
        double oldFocusHold = focusHoldTimer;
        double oldStateElapsed = stateElapsed;
        bool oldRingVis = ringVisible;
        float oldRingA = ringAlpha;
        float oldRingX = ringX;
        float oldRingY = ringY;
        float oldRingAng = ringAngle;
        int oldRingPhase = ringPhase;
        double oldFade = fadeRemain;
        float oldAnchor = dockAnchorX;
        bool oldDark = darkGlass;
        string oldFocus = focusedKind;
        string focus = null;

        try {
            fadeRemain = 0;
            sitUpRemain = 0;
            focusHoldTimer = 0.22;
            stateElapsed = 2.0;
            dockAnchorX = 210f;
            darkGlass = false;
            focusedKind = null;
            if (scenario == "lie") {
                watching = false;
                dockAlpha = 0;
                state = PetState.LieRest;
                stateElapsed = 2.0;
                sitMoodTimer = 0.8; // flat belly-down chin resting, staring warmly right at you!
                dogX = 210f;
                dogVx = 0f;
                facingRight = true;
                ringVisible = false;
            } else if (scenario == "play") {
                watching = false;
                dockAlpha = 0;
                state = PetState.PlayRing;
                ringPhase = 2;
                animPhase = 1.1; // playful paws-up pounce!
                dogX = 166f;
                facingRight = true;
                ringVisible = true;
                ringAlpha = 1f;
                ringX = 248f;
                ringY = GroundY - 46f;
                ringAngle = 38f;
            } else if (scenario == "walk") {
                watching = true;
                dockAlpha = 1;
                revealStart = -5;
                state = PetState.ChaseMouse;
                chaseArrived = false;
                fastChase = false;
                dogX = 186f;
                dogVx = 76f;
                facingRight = true;
                animPhase = 1.2; // calm slow walk following gentle cursor move!
                ringVisible = false;
            } else if (scenario == "chase") {
                watching = true;
                dockAlpha = 1;
                revealStart = -5;
                state = PetState.ChaseMouse;
                chaseArrived = false;
                fastChase = true;
                dogX = 186f;
                dogVx = 285f;
                facingRight = true;
                animPhase = 2.2; // joyful full gallop with flying ears on fast mouse move!
                ringVisible = false;
            } else if (scenario == "gaze_left" || scenario == "hover") {
                watching = true;
                dockAlpha = 1;
                revealStart = -5;
                state = PetState.ChaseMouse;
                chaseArrived = true;
                dogX = 210f;
                dogVx = 0f;
                facingRight = true;
                ringVisible = false;
                focus = "task"; // left golden bone -> head LOCKED UP-LEFT!
                focusedKind = focus;
                focusHoldTimer = 0.25;
            } else if (scenario == "gaze_center" || scenario == "think_ball") {
                watching = true;
                dockAlpha = 1;
                revealStart = -5;
                state = PetState.ChaseMouse;
                chaseArrived = true;
                dogX = 210f;
                dogVx = 0f;
                facingRight = true;
                ringVisible = false;
                focus = "note"; // center tennis ball -> ears flared gazing STRAIGHT UP!
                focusedKind = focus;
                focusHoldTimer = 0.20;
            } else if (scenario == "gaze_right") {
                watching = true;
                dockAlpha = 1;
                revealStart = -5;
                state = PetState.ChaseMouse;
                chaseArrived = true;
                dogX = 210f;
                dogVx = 0f;
                facingRight = true;
                ringVisible = false;
                focus = "requirement"; // right drumstick -> head LOCKED UP-RIGHT!
                focusedKind = focus;
                focusHoldTimer = 0.25;
            } else if (scenario == "hover_dark") {
                watching = true;
                dockAlpha = 1;
                revealStart = -5;
                darkGlass = true;
                state = PetState.ChaseMouse;
                chaseArrived = true;
                dogX = 210f;
                dogVx = 0f;
                facingRight = true;
                ringVisible = false;
                focus = "requirement";
                focusedKind = focus;
                focusHoldTimer = 0.25;
            } else {
                // "sit": photorealistic seated puppy doing cute one-eye wink
                watching = false;
                dockAlpha = 0;
                state = PetState.SitIdle;
                sitExprIndex = 4; // one-eye wink!
                dogX = 210f;
                dogVx = 0f;
                facingRight = true;
                ringVisible = false;
            }

            using (var frame = new Bitmap(StageWidth, StageHeight, PixelFormat.Format32bppPArgb)) {
                using (var g = Graphics.FromImage(frame)) {
                    Render(g, 1f, 0.4, focus);
                }
                frame.Save(file, ImageFormat.Png);
            }
        } finally {
            state = oldState;
            watching = oldWatching;
            dockAlpha = oldDock;
            dogX = oldDogX;
            dogVx = oldVx;
            facingRight = oldFacing;
            animPhase = oldAnim;
            sitExprIndex = oldSit;
            chaseArrived = oldArrived;
            fastChase = oldFastChase;
            sitUpRemain = oldSitUp;
            focusHoldTimer = oldFocusHold;
            stateElapsed = oldStateElapsed;
            ringVisible = oldRingVis;
            ringAlpha = oldRingA;
            ringX = oldRingX;
            ringY = oldRingY;
            ringAngle = oldRingAng;
            ringPhase = oldRingPhase;
            fadeRemain = oldFade;
            dockAnchorX = oldAnchor;
            darkGlass = oldDark;
            focusedKind = oldFocus;
        }
    }

    protected override void Dispose(bool disposing) {
        if (disposing) {
            animation.Dispose();
            clickDelay.Dispose();if(library!=null)library.Dispose();
            if(portrait!=null)portrait.Dispose();
            labelFont.Dispose();
            if (surface != null) surface.Dispose();
            if (lieStrip != null) lieStrip.Dispose();
            if (sitStrip != null) sitStrip.Dispose();
            if (thinkStrip != null) thinkStrip.Dispose();
            if (walkStrip != null) walkStrip.Dispose();
            if (runStrip != null) runStrip.Dispose();
            if (playStrip != null) playStrip.Dispose();
            if (ringSprite != null) ringSprite.Dispose();
            if (iconBone != null) iconBone.Dispose();
            if (iconBall != null) iconBall.Dispose();
            if (iconTreat != null) iconTreat.Dispose();
        }
        base.Dispose(disposing);
    }

    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")]
    static extern bool SystemParametersInfo(uint action, uint parameter, [MarshalAs(UnmanagedType.Bool)] out bool value, uint flags);
}

// GDI+ paints directly into a premultiplied BGRA bitmap. Windows composites it
// over other applications and handles click-through wherever the alpha is zero.
internal sealed class PetSurface : IDisposable {
    [StructLayout(LayoutKind.Sequential)]
    struct BitmapHeader {
        public int HeaderSize, Width, Height;
        public short Planes, BitCount;
        public int Compression, SizeImage, XPelsPerMeter, YPelsPerMeter, ColorUsed, ColorImportant;
    }
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    struct Blend {
        public byte Operation, Flags, Alpha, Format;
    }
    internal readonly Bitmap Bitmap;
    internal readonly Size Size;
    IntPtr dc, dib, old;

    internal PetSurface(Size size) {
        Size = size;
        dc = CreateCompatibleDC(IntPtr.Zero);
        if (dc == IntPtr.Zero) throw new InvalidOperationException("桌面宠物无法创建绘图表面");
        var info = new BitmapHeader {
            HeaderSize = Marshal.SizeOf(typeof(BitmapHeader)), Width = size.Width, Height = -size.Height,
            Planes = 1, BitCount = 32
        };
        try {
            IntPtr pixels;
            dib = CreateDIBSection(dc, ref info, 0, out pixels, IntPtr.Zero, 0);
            if (dib == IntPtr.Zero) throw new InvalidOperationException("桌面宠物无法分配位图");
            old = SelectObject(dc, dib);
            Bitmap = new Bitmap(size.Width, size.Height, size.Width * 4, PixelFormat.Format32bppPArgb, pixels);
        } catch {
            Dispose();
            throw;
        }
    }

    internal void Present(IntPtr hwnd, Point location) {
        var size = Size;
        var source = Point.Empty;
        var blend = new Blend {Alpha = 255, Format = 1 /* AC_SRC_ALPHA */};
        if (!UpdateLayeredWindow(hwnd, IntPtr.Zero, ref location, ref size, dc, ref source, 0, ref blend, 2)) {
            int error = Marshal.GetLastWin32Error();
            if (error != lastError) {
                Program.Trace("floating pet composition failed, Win32 error=" + error);
                Program.LogFloating("UpdateLayeredWindow failed err=" + error + " loc=" + location + " size=" + size);
            }
            lastError = error;
        } else {
            lastError = 0;
        }
    }

    public void Dispose() {
        if (Bitmap != null) Bitmap.Dispose();
        if (old != IntPtr.Zero) SelectObject(dc, old);
        if (dib != IntPtr.Zero) DeleteObject(dib);
        if (dc != IntPtr.Zero) DeleteDC(dc);
    }

    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BitmapHeader info, uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    int lastError;
    [DllImport("user32.dll", SetLastError = true)] static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr desktop, ref Point destination,
        ref Size size, IntPtr source, ref Point offset, uint colorKey, ref Blend blend, uint flags);
}
