// Offline orthographic renderer for the desktop companion.
// csc /optimize+ /r:System.Drawing.dll /out:... scripts/Spaniel.cs
// Run from the repository root. All distances in rest-pose texels, +y down.
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.IO;
class Spaniel {
    const int W=256,H=200,Size=W*H;
    const double Tau=Math.PI*2;
    const string Dir="static/floating-pet/";
    static double S(double u){return Math.Sin(u*Tau);}
    static double C(double u){return Math.Cos(u*Tau);}
    static double smooth(double x){return x<=0?0:x>=1?1:x*x*(3-2*x);}
    static double ramp(double x,double a,double b){return smooth((x-a)/(b-a));}
    static double bump(double t,double mid,double radius){return smooth(1-Math.Abs(t-mid)/radius);}
    // Linear interpolation in associated alpha, including subpixel fur coverage.
    struct Pixel {
        public double a,r,g,b;
        public Pixel(double A,double R,double G,double B){a=A;r=R;g=G;b=B;}
        public Pixel Times(double w){return new Pixel(a*w,r*w,g*w,b*w);}
        public Pixel Add(Pixel p){return new Pixel(a+p.a,r+p.r,g+p.g,b+p.b);}
        public Pixel Mix(Pixel p,double w){return Times(1-w).Add(p.Times(w));}
        public int Pack(){
            if(a<.055)return 0;
            return (int)(smooth((a-.055)/.94)*255)<<24|(int)Math.Min(255,r/a)<<16|(int)Math.Min(255,g/a)<<8|(int)Math.Min(255,b/a);
        }
    }
    sealed class Texture {
        Pixel[] p=new Pixel[Size];
        public Texture(string file,int frame){
            using(var b=new Bitmap(Dir+file+".png"))
            for(int y=0;y<H;y++)for(int x=0;x<W;x++){
                Color col=b.GetPixel(x+frame*W,y);
                double a=col.A/255.0,r=col.R,g=col.G,k=col.B;
                // Clamp green key spill and pink highlights around translucent fur.
                if(g>r-3)g=Math.Min(g,(r+k)*.5+3);
                if(a<.99&&k>g&&r>g){double v=(r+g+k)/3;r=v+4;g=v;k=v-4;}
                if(r>g&&g>k){g=g*.85+(r+k)*.075;}
                p[y*W+x]=new Pixel(a,r*a,g*a,k*a);
            }
        }
        public Pixel Read(double x,double y){
            if(x<0||x>=255||y<0||y>=199)return new Pixel();
            int ix=(int)x,iy=(int)y,i=iy*W+ix;
            return p[i].Mix(p[i+1],x-ix).Mix(p[i+W].Mix(p[i+W+1],x-ix),y-iy);
        }
    }
    static Texture sit=new Texture("sit",0),sleep=new Texture("lie",1),lie=new Texture("lie",0),
        blink=new Texture("sit",2),grin=new Texture("sit",6),side=new Texture("walk",0);
    static Pixel rest(double x,double y,bool low,double breath,double tilt,double wag,double eyelid,double smile,double rise,double bow){
        double hx=low?151:130,hy=low?161:78;
        double tail=ramp(x,84,75)*ramp(y,130,153);
        double neck=low?ramp(x,85,125)*ramp(x,202,186)*ramp(y,103,140):ramp(y,114,76);
        double body=ramp(y,182,123);
        // Grounded paws, rib cage expansion, cervical roll, pendular pinnae.
        double dx=x-hx,dy=y-hy;
        double depth=Math.Sqrt(Math.Max(0,1-dx*dx/1700-dy*dy/1900));
        double roll=tilt*neck;
        double ax=dx*Math.Cos(roll)+dy*Math.Sin(roll);
        double ay=dy*Math.Cos(roll)-dx*Math.Sin(roll);
        double ear=ramp(Math.Abs(ax),18,31)*ramp(ay,-29,10)*neck;
        double u=hx+ax-(low?0:dx*.029*breath*body)-tilt*depth*8-ear*wag*2.2;
        double v=hy+ay+breath*(body*1.65+neck)+rise*(body+neck*.3)+bow*neck+ear*Math.Abs(wag)*2.4;
        if(tail>0){
            double local=wag*.53*tail;
            u=x+(x-82)*(Math.Cos(local)-1)+(y-161)*Math.Sin(local);
            v=y-(x-82)*Math.Sin(local)+(y-161)*(Math.Cos(local)-1);
        }
        Pixel p=(low?lie:sit).Read(u,v);
        // Matched full poses share the same muzzle. Do not splice a differently
        // registered bridge of the nose across the two eye sockets.
        if(eyelid>0)p=p.Mix((low?sleep:blink).Read(u,v),eyelid);
        if(smile>0&&v>62&&v<100){
            double lip=ramp(Math.Abs(u-131),18,11)*ramp(v,62,71)*ramp(v,98,86);
            p=p.Mix(grin.Read(u,v),smile*lip);
        }
        return p;
    }
    // Four independent limb chains. During stance paw velocity cancels world travel.
    // Swing has zero vertical velocity on touchdown. Far limbs are foreshortened and shaded.
    static Pixel leg(double x,double y,double phase,bool front,bool far,bool run,double bob){
        double f=(phase+(front?0:run?.49:.61)+(far?(run?.14:.5):0))%1;
        double stance=run?.31:.62, stride=run?124:75;
        double swing=Math.Max(0,(f-stance)/(1-stance));
        double lift=Math.Pow(S(.5*swing),2);
        double travel=(stance*.5-f+smooth(swing))*stride;
        double ground=far?182:186;
        double paw=ground-lift*(run?24:16);
        double y0=front?125:121;
        
        double dist=(y-y0+bob)/(paw-y0+bob);
        double v=y>paw-7?186+y-paw:y0+dist*(186-y0);
        if(y<=paw-7)v=y0+(y-y0+bob)*(179-y0)/(paw-y0+bob-7);
        double knee=(front?-1:1)*lift*12*S(.5*Math.Max(0,Math.Min(1,dist)));
        double u=x-(travel*Math.Max(0,Math.Min(1,dist))+knee+(far?3:0));
        if(v<y0)return new Pixel();
        double edge=116+Math.Max(0,v-148)*.125;
        if(front?u<edge:u>=edge)return new Pixel();
        if(!front&&u<74+10*ramp(v,144,160))return new Pixel();
        if(front&&u>146+Math.Max(0,v-172)*1.2+33*ramp(v,162,122))return new Pixel();
        Pixel p=side.Read(u,v);
        if(front&&v<175)p=p.Times(ramp(u,157+21*ramp(v,165,126),145+20*ramp(v,165,126)));
        if(!front)p=p.Times(ramp(u,74,86));
        if(far){p.r*=.74;p.g*=.74;p.b*=.74;}
        return p;
    }
    static Pixel gait(double x,double y,double t,bool run){
        double bob=run?5*S(t-.12):1.8*S(2*t);
        double hip=ramp(x,105,74);
        double wag=hip*ramp(x,75,40)*(.43+.27*S(t-.08));
        double dy=y-132,dx=x-67;
        double u=x+dx*(Math.Cos(wag)-1)+dy*Math.Sin(wag);
        double v=y-dx*Math.Sin(wag)+dy*(Math.Cos(wag)-1)+bob;
        double neck=ramp(x,154,197);
        v+=neck*(run?5:2.8)*S((run?1:2)*t-.2);
        u+=ramp(x,209,182)*ramp(x,150,167)*ramp(y,95,128)*(run?8:3)*S(t-.13);
        Pixel p=side.Read(u,v);
        if(x<65||y+bob<122)return p;
        if(x<84)p=p.Times(ramp(x,82,66)+ramp(x,66,82)*ramp(v,155,132));
        double blend=ramp(y+bob,123,145);
        if(blend==0)return p;
        Pixel hind=leg(x,y,t,false,false,run,bob),fore=leg(x,y,t,true,false,run,bob);
        Pixel near=fore.Add(hind.Times(1-fore.a));
        Pixel back=leg(x,y,t,true,true,run,bob),rear=leg(x,y,t,false,true,run,bob);
        back=back.Add(rear.Times(1-back.a));
        Pixel trunk=p.Times(ramp(v,151-9*ramp(x,145,182),132-6*ramp(x,145,182)));
        if(x<82)trunk=p;
        Pixel lower=near.Add(trunk.Times(1-near.a));
        lower=lower.Add(back.Times(1-lower.a));
        return p.Mix(lower,blend*ramp(x,65,82));
    }
    static Pixel pose(string key,double t,double x,double y){
        if(key=="walk"||key=="run")return gait(x,y,t,key=="run");
        bool low=key=="sleep"||key=="lie"||key=="stretch";
        double breath=.5-.5*C(t),tilt=.036*S(t),wag=.55*S(2*t),smile=0,rise=0,bow=0;
        double eyes=bump(t,.71,.045);
        if(key=="sad"){
            double sigh=bump(t,.55,.36);
            return rest(x,y,true,breath*.32,-.095+.018*S(t),0,bump(t,.65,.04),0,-1.7*sigh,-1.1);
        }
        if(key=="sleep")eyes=1;
        if(key=="lie")eyes=ramp(t,.79,.95);
        if(key=="curious"){tilt=-.26*smooth(t);eyes=0;wag=S(t);breath=t;}
        if(key=="happy"||key=="play"){
            double e=ramp(t,0,.12)*ramp(t,1,.8);
            rise=e*(key=="play"?11:6)*Math.Pow(S(t*1.5),2);
            smile=e;wag=e*S(5*t);tilt=.11*S(2*t);eyes=0;
        }
        if(key=="yawn"||key=="lick"){smile=bump(t,.45,key=="lick"?.2:.44);eyes=smile*smile;bow=smile*5;}
        if(key=="stretch"){eyes=breath;rise=breath*7;wag=breath*S(t*2);}
        if(key=="down"||key=="turn"){
            bool down=key=="down";
            double k=smooth(t);
            // Register the muzzle and shoulder before changing camera view.
            double dx=down?21:65,dy=down?100:49;
            double a=ramp(k,.34,.66);
            double neck=ramp(y,178,86+dy*k);
            double sx=x-dx*k*neck;
            double sy=y-dy*k*neck;
            Pixel start=rest(sx,sy,false,0,-k*.13,0,0,0,0,0);
            double ex=x+dx*(1-k)*ramp(x,82,161),ey=y+dy*(1-k)*ramp(y,183,126);
            Pixel end=down?rest(ex,ey,true,0,0,0,0,0,0,0):gait(ex,ey,0,false);
            return start.Mix(end,a);
        }
        return rest(x,y,low,breath,tilt,wag,eyes,smile,rise,bow);
    }
    static void Main(){
        foreach(string key in "sit lie sleep sad curious down turn walk run happy play yawn stretch lick".Split(' ')){
            int n=key=="sit"||key=="lie"?60:key=="sleep"?36:key=="turn"||key=="down"?16:32;
            int[] result=new int[n*Size];
            System.Threading.Tasks.Parallel.For(0,n,new System.Threading.Tasks.ParallelOptions{MaxDegreeOfParallelism=4},i=>{
                double phase=(double)i/((key=="curious"||key=="turn"||key=="down")?n-1:n);
                for(int y=0;y<H;y++)for(int x=0;x<W;x++)
                    result[(y*n+i)*W+x]=pose(key,phase,x,y).Pack();
            });
            using(var sheet=new Bitmap(n*W,H,PixelFormat.Format32bppArgb)){
                var data=sheet.LockBits(new Rectangle(0,0,n*W,H),ImageLockMode.WriteOnly,sheet.PixelFormat);
                Marshal.Copy(result,0,data.Scan0,result.Length);sheet.UnlockBits(data);
                sheet.Save(Dir+"real-"+key+".png",ImageFormat.Png);
            }
        }
    }
}