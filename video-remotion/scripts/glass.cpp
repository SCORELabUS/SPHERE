// A sliced glass sphere. Exact sphere/slab intersections, dispersive-looking
// absorption, Fresnel and internal reflection under a moving studio light rig.
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <thread>
#include <vector>
#include <png.h>
using std::max;
using std::min;
struct Vec {
    double x, y, z;
    Vec operator+(Vec a) const {return {x+a.x,y+a.y,z+a.z};}
    Vec operator-(Vec a) const {return {x-a.x,y-a.y,z-a.z};}
    Vec operator*(double a) const {return {x*a,y*a,z*a};}
    Vec operator*(Vec a) const {return {x*a.x,y*a.y,z*a.z};}
};
const Vec white{1,1,1},up{0,1,0};
double dot(Vec a,Vec b){return a.x*b.x+a.y*b.y+a.z*b.z;}
Vec norm(Vec a){return a*(1/sqrt(dot(a,a)));}
double sat(double x){return max(0.,min(1.,x));}
double scurve(double x){x=sat(x);return x*x*(3-2*x);}
double band(double x,double width,double feather){return scurve((width-abs(x))/feather+0.5);}
struct Hit{double t; Vec n; int i;};
struct Rig {
    static constexpr int N=7;
    double gap,rot,ca,sa;
    double mid[N],yMin[N],yMax[N];
    bool night;
    Rig(double time,bool dark):night(dark) {
        gap=dark? .038+.137*scurve((time-.12)*1.6):.019+.133*scurve(time*2.9)-.13*scurve((time-.72)*3.6);
        rot=dark? time*1.9-1.:time*1.45-.9;
        ca=cos(rot); sa=sin(rot);
        for (int i=0;i<N;i++) {
            mid[i]=(i-3)*gap;
            yMin[i]=mid[i]+(i-3.5)*2/N;
            yMax[i]=mid[i]+(i-2.5)*2/N;
        }
    }
    Hit intersect(Vec o,Vec v,int inside=-1) const {
        Hit best{100,{0,0,0},-1};
        double inv=1./v.y;
        for(int i=inside<0?0:inside;i<(inside<0?N:inside+1);i++) {
            double a=(yMin[i]-o.y)*inv,b=(yMax[i]-o.y)*inv;
            if (a>b) std::swap(a,b);
            if (b<.00001||a>best.t) continue;
            auto p=o-up*mid[i];
            double l=-dot(p,v),k=l*l+1-dot(p,p);
            if(k<=0)continue;
            double s=sqrt(k),lo=max(a,l-s),hi=min(b,l+s);
            if (lo>hi)continue;
            double t=inside>=0?hi:lo;
            if(t<.00001||t>=best.t)continue;
            auto q=p+v*t;
            double d1=q.y+mid[i]-yMin[i],d2=yMax[i]-q.y-mid[i];
            Vec plane=d1<d2? up*(-1.):up;
            double dist=min(d1,d2);
            double bevel=.009;
            if ((i==6&&q.y>.98)||(i==0&&q.y<-.98))dist=1;
            double w=dist<1e-5? .5*scurve((dot(q,q)-1+bevel*2)/(2*bevel)):.5+.5*scurve(dist/bevel);
            Vec n=w==1.?q:(w==0.?plane:norm(plane*(1-w)+q*w));
            best={t,inside>=0?n*(-1.):n,i};
        }
        return best;
    }
    Vec env(Vec d) const {
        double x=d.x*ca+d.z*sa,z=d.z*ca-d.x*sa,y=d.y;
        double soft=band(x-.67,.23,.13)*band(y-.22,.4,.12)*(z>0);
        double edge=band(y+.11,.02,.015)+.6*band(y+.173,.009,.009);
        double top=band(y-.76,.096,.06);
        double strip=band(x+.72,.036,.013)*band(y,.81,.09)+band(x+.55,.018,.02);
        double window=band(x+.22,.43,.065)*band(y-.31,.29,.08)*(z<0);
        double hot=band(x-.23,.012,.012)*band(y,.76,.08);
        Vec amber{1,.31,.049};
        if(night) return Vec{.009,.006,.006}+Vec{.09,.042,.018}*(.5+.5*y)+
          Vec{1,.41,.12}*(12.*strip+2.5*top+edge*4.7+window*.38)+
          white*(hot*7.+soft*1.6)+amber*(2*band(y+.56,.18,.28)+.9*band(y,.24,.15)*(z<0));
        return Vec{.29,.25,.23}*(.55-.46*y+.21*z)+white*(soft*7.8+strip*17.+top*1.7+hot*12.+window*1.1+edge*4.6)
                +Vec{1,.86,.75}*(.62*scurve((-.45-y)*7.)) + amber*(2.3*band(y+.34,.1,.13)*(z<0));
    }
    Vec trace(Vec o,Vec d,Hit h) const {
        Vec sum{},through=white;
        int inside=-1;
        for(int depth=0;depth<13;depth++) {
            if(h.i<0) {sum=sum+through*env(d); break;}
            if(inside>=0) {
                double amount=inside==0?.028:inside==1?.06:inside==2?.55:inside==3?1.6:inside==4?2.8:inside==5?3.7:4.4;
                double density=amount*h.t;
                Vec loss{exp(-(night?.58:.26)*density-.024*h.t),exp(-(night?3.7:2.04)*density),exp(-6.1*density)};
                double spot=band(o.x+.32,.13,.52)+.25*band(o.x-.5,.4,.4);
                Vec radiance=Vec{1,.116,.002}*((night?.018:.14)*(1-loss.y))+
                    Vec{1,.20,.003}*((night?.052:.19)*spot*(1-loss.z));
                sum=sum+through*radiance;
                through=through*loss;
            }
            double eta=inside>=0?1.48:1/1.48;
            double cosI=sat(-dot(d,h.n)),cosT2=1-eta*eta*(1-cosI*cosI);
            Vec refl=d+h.n*(2*cosI);
            o=o+d*h.t;
            if(cosT2<0) { d=refl; }
            else{
                double cosT=sqrt(cosT2);
                double a=1-(inside<0?cosI:cosT);
                double F=.038+.962*a*a*a*a*a;
                auto reflected=env(refl);
                if(inside>=0)reflected=reflected*Vec{1,.58,.26};
                sum=sum+through*reflected*F;
                through=through*(1-F);
                d=d*eta+h.n*(eta*cosI-cosT);
                inside=inside<0?h.i:-1;
            }
            o=o+d*.00004;
            h=intersect(o,d,inside);
        }
        return sum+through*Vec{.11,.018,.001}*(h.i<0?0:1);
    }
};
unsigned char srgb(double v){
    return (unsigned char)(255*sat(1.08*pow((max(0.,v)*1.10)/(max(0.,v)+.47),.65))+.5);
}
void render(int frame,int size,int samples){
    bool dark=frame>=150;
    const double time=dark?(frame-150)/269.:frame/149.;
    Rig rig(time,dark);
    double pitch=dark?.58-.75*time:.22+.25*sin(3.14*time)-.11*time;
    double roll=dark? .55-.93*time :-.39+.54*scurve(time*1.6)-.17*time;
    Vec f{0,-sin(pitch),-cos(pitch)},u{0,cos(pitch),-sin(pitch)},r{1,0,0};
    Vec right=r*cos(roll)+u*sin(roll),vertical=u*cos(roll)-r*sin(roll);
    double dist=6.9,span=(dark?1.52:1.53);
    std::vector<unsigned char> data(size*size*4);
    for (int y=0;y<size;y++) for (int x=0;x<size;x++) {
        Vec pixel{};
        int n=0;
        for (int s=0;s<samples;s++) {
            double sx=(s+.5)/samples,sy=((s*3)%samples+.5)/samples;
            Vec pos=right*((2*(x+sx)/size-1)*span)+vertical*((1-2*(y+sy)/size)*span);
            Vec d=norm(f*dist+pos),o=f*(-dist);
            Hit h=rig.intersect(o,d);
            if(h.i<0)continue;
            pixel=pixel+rig.trace(o,d,h);
            n++;
        }
        if(n) {
            Vec c=pixel*(1./n);
            int j=(y*size+x)*4;
            data[j]=srgb(c.x*1.35);data[j+1]=srgb(c.y*.98);data[j+2]=srgb(c.z*.96);data[j+3]=255*n/samples;
        }
    }
    png_image img{};img.version=PNG_IMAGE_VERSION;img.width=img.height=size;
    img.format=PNG_FORMAT_RGBA;img.flags=PNG_IMAGE_FLAG_FAST;
    char path[96];snprintf(path,sizeof(path),"public/glass/%03d.png",frame);
    if(!png_image_write_to_file(&img,path,0,data.data(),0,nullptr)){perror("PNG");exit(1);}
}
int main(int argc, char **argv) {
    if(argc<5)return 2;
    std::atomic<int> next{atoi(argv[1])};
    int end=atoi(argv[2]);
    std::vector<std::thread> pool;
    for(int k=0;k<min(12,end-next+1);k++) pool.emplace_back([&]{
        while(true) {
            int i=next++; if(i>end) break;
            render(i,atoi(argv[3]),atoi(argv[4]));
            if(i%30==0)fprintf(stderr,"%d\n",i);
        }
    });
    for(auto& t:pool)t.join();
}
