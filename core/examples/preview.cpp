// Minimal Windows host. Link only the public SDK, User32 and GDI.
#include "awaken.h"
#include <windows.h>
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cwchar>
#include <cstring>
#include <memory>
#include <string>

namespace {
constexpr int W=1160,H=760, X=24,Y=82, SW=766,SH=654;
constexpr int panel=814, left=838;
constexpr COLORREF ink=RGB(235,244,252), muted=RGB(151,171,195), mint=RGB(87,236,203),
    lilac=RGB(180,155,255), amber=RGB(255,199,108), bg=RGB(13,18,28),
    pane=RGB(23,32,47), edge=RGB(42,56,75), stage=RGB(17,26,40);

struct Pt { float x=0,y=0; };
Pt operator+(Pt a,Pt b) {return {a.x+b.x,a.y+b.y};}
Pt operator-(Pt a,Pt b) {return {a.x-b.x,a.y-b.y};}
Pt operator*(Pt a,float k) {return {a.x*k,a.y*k};}
bool inside(Pt p,int x,int y,int w,int h) {
    return p.x>=x && p.x<x+w && p.y>=y && p.y<y+h;
}
constexpr const wchar_t* parts[AC_PARTS]={
    L"左手腕",L"右手腕",L"左肩",L"右肩",L"腰部",L"头部",L"左肘",L"右肘",
    L"左膝",L"右膝",L"左脚踝",L"右脚踝",L"胸部"};
const wchar_t* label(int i) {return i>=0 && i<AC_PARTS ? parts[i] : L"—";}
COLORREF tint(int i) {
    if(i==AC_HEAD || i==AC_CHEST || i==AC_HIPS) return ink;
    return i%2 ? lilac : mint;
}

// One stage pixel grid for both the camera and the mouse. Display scale and
// window margins never enter the solver. +X is the actor's left (viewer right).
struct Session {
    std::unique_ptr<AC_Actor,decltype(&ac_destroy)> actor{nullptr,ac_destroy};
    AC_Frame frame{};
    AC_Pose pose{};
    AC_Vision mouse{};
    Pt cursor{},offset{},inviteAt{},gripShift{};
    bool simulated=true, pressed=false, focused=false;
    uint64_t last=0, downAt=0;
    int rc=AC_OK, waiting=-1, invited=-1;

    Session() {
        frame.width=SW; frame.height=SH;
        frame.basis[1]=1; // 180 degrees about Y, then the solver reflects Z
        constexpr float d=5.2f, tilt=.14f, center=.92f;
        const float cs=std::cos(tilt),sn=std::sin(tilt);
        auto* v=frame.view;
        v[0]=-1; v[5]=cs; v[6]=sn; v[9]=-sn; v[10]=cs;
        v[13]=-center*cs; v[14]=-d-center*sn; v[15]=1;
        auto* p=frame.projection;
        p[0]=2*d*259/SW; p[5]=2*d*259/SH;
        p[10]=-1.002f; p[11]=-1; p[14]=-.2002f;
        mouse.bytes=sizeof mouse; mouse.version=1; mouse.producer=1;
        mouse.flags=AC_LEFT;
    }
    Pt project(const float* w) const {
        const auto* v=frame.view;
        auto row=[&](int i){return v[i]*w[0]+v[i+4]*w[1]+v[i+8]*w[2]+v[i+12];};
        const float depth=-row(2);
        return {X+SW*.5f*(1+frame.projection[0]*row(0)/depth),
                Y+SH*.5f*(1-frame.projection[5]*row(1)/depth)};
    }
    Pt point(int i) const {return project(frame.joints[i]);}
    Pt ground(float x,float z) const {
        float xyz[]={-x,0,z};
        return project(xyz);
    }
    bool sample(uint64_t now,Pt at,bool down,bool disconnect=false) {
        if(!actor || rc!=AC_OK) return false;
        if(now<=last) now=last+1;
        last=now;
        frame.time_s=now*.001;
        frame.now_ms=now;
        if(disconnect || !focused) rc=ac_step(actor.get(),&frame,nullptr,&pose);
        else if(!simulated) rc=ac_step_camera(actor.get(),&frame,nullptr,&pose);
        else if(!down && !inside(at,X,Y,SW,SH))
            rc=ac_step(actor.get(),&frame,nullptr,&pose);
        else {
            auto& hand=mouse.palms[0];
            hand.x=std::clamp((at.x-X)/SW,0.f,.9999f);
            hand.y=std::clamp((at.y-Y)/SH,0.f,.9999f);
            if(!down && hand.curl==1) ++hand.opened;
            hand.curl=down?1.f:0.f;
            mouse.captured_ms=now;
            ++mouse.sequence;
            rc=ac_step(actor.get(),&frame,&mouse,&pose);
        }
        if(rc!=AC_OK) return false;
        // The next hit test consumes exactly the pose drawn on this tick.
        frame.joint_mask=(1u<<AC_PARTS)-1;
        for(int i=0;i<AC_PARTS;++i) {
            const auto* p=pose.points[i];
            const auto* r=pose.root_position;
            auto* w=frame.joints[i];
            w[0]=-(r[0]+p[0]); w[1]=.94f+r[1]+p[1]; w[2]=r[2]+p[2];
        }
        return true;
    }
    // The wrist can move away from a stationary pointer when she offers
    // her hand. Retain that hit only within the original small hover area.
    bool onInvite() const {
        const auto d=cursor-inviteAt;
        return invited>=0 && pose.offer_part==invited && pose.hands[0].near_part<0 &&
               std::hypot(d.x,d.y)<=18;
    }
    bool tick(uint64_t now,bool disconnect=false) {
        if(disconnect || !focused || !simulated || !pressed) {
            waiting=-1;
            gripShift={};
            if(!sample(now,cursor,false,disconnect)) return false;
            const auto& h=pose.hands[0];
            if(disconnect || !focused || !simulated || !h.visible) invited=-1;
            else if(h.near_part>=0 && h.near_part==pose.offer_part) {
                invited=h.near_part;
                inviteAt=cursor;
            } else if(!onInvite()) invited=-1;
            return true;
        }
        if(waiting>=0) {
            // A press during landing would consume the only rising edge.
            // Defer that edge only while still pointing at the SAME joint.
            if(!sample(now,cursor,false)) return false;
            if(pose.hands[0].near_part!=waiting || now>downAt+2000) {
                waiting=-1;
                pressed=false;
                return true;
            }
            if(pose.floor_mode!=1) return true;
            waiting=-1;
        }
        const Pt pointer=cursor+gripShift;
        if(pose.held_part<0) {
            const int part=pose.hands[0].near_part;
            offset=part>=0?point(part)-pointer:Pt{};
            const bool ok=sample(now,pointer,true);
            downAt=last;
            return ok;
        }
        // The grab plane preserves the click offset. Both the pointer and
        // the offset joint must stay inside it, even outside the window.
        const auto bound=[](float value,float start,float size,float bias) {
            return std::clamp(value,start+std::max(0.f,-bias)+.1f,
                              start+size-std::max(0.f,bias)-.1f);
        };
        const Pt to={bound(pointer.x,X,SW,offset.x),bound(pointer.y,Y,SH,offset.y)};
        const Pt from={X+pose.hands[0].x,Y+pose.hands[0].y};
        // Captured mouse motion can be coalesced into one big jump. Split
        // it on this fixed projection, keeping camera loss checks intact.
        const auto delta=to-from;
        const auto elapsed=now>last?now-last:0;
        // The OS keeps the mouse captured between paints. A slow redraw
        // is not a missing webcam frame. Never bridge a full disconnect.
        const int timeSteps=elapsed<=1000 ? int((elapsed+99)/100) : 1;
        const int steps=elapsed>1000 ? 1 :
            std::max({1,timeSteps,int(std::ceil(std::hypot(delta.x,delta.y)/80.f))});
        const auto start=last;
        for(int i=1;i<steps;++i) {
            if(!sample(start+elapsed*i/steps,from+delta*(float(i)/steps),true)) return false;
            if(pose.held_part<0) return true;
        }
        return sample(now,to,true);
    }
    void press(uint64_t now) {
        if(pressed || !focused || !simulated) return;
        // Keep the offer's offset fixed throughout this one press. Tracking
        // a moving wrist during dwell would itself look like a drag.
        gripShift=onInvite()?point(invited)-cursor:Pt{};
        invited=-1;
        // Prime an open palm even if down arrived between timer ticks.
        if(!sample(now>1?now-1:now,cursor+gripShift,false)) return;
        pressed=true;
        downAt=last;
        if(pose.floor_mode!=1 && pose.hands[0].near_part>=0) {
            waiting=pose.hands[0].near_part;
            return;
        }
        tick(now);
    }
    void move(Pt next,uint64_t now) {
        // A move just after the deadline can arrive before the next timer.
        // Credit the already completed hold at the old pointer first.
        if(pressed && pose.held_part>=0 && !pose.rigid && now<=last+1000 &&
           last<downAt+600 && now>=downAt+600) tick(downAt+600);
        cursor=next;
        if(invited>=0 && std::hypot(cursor.x-inviteAt.x,cursor.y-inviteAt.y)>18) invited=-1;
    }
    bool reset(uint64_t now) {
        pressed=false;
        actor.reset(ac_create(AC_ABI,nullptr));
        frame.joint_mask=0;
        rc=actor?AC_OK:AC_RUNTIME;
        return tick(now,true);
    }
};

// Fixed-size double buffer with 2x supersampling, including text. The window
// is painted in a single blit and no per-frame bitmap is allocated.
class Canvas {
    static constexpr int S=2;
    HDC dc=CreateCompatibleDC(nullptr);
    HBITMAP bitmap=nullptr;
    HGDIOBJ old=nullptr;
    HFONT fonts[2][36]{};
    void* pixels=nullptr;
    BITMAPINFO info{};
    static int u(float x) {return int(std::lround(S*x));}
public:
    Canvas(const Canvas&)=delete;
    Canvas& operator=(const Canvas&)=delete;
    Canvas() {
        info.bmiHeader={sizeof(BITMAPINFOHEADER),S*W,-S*H,1,32,BI_RGB};
        if(dc) bitmap=CreateDIBSection(dc,&info,DIB_RGB_COLORS,&pixels,nullptr,0);
        if(bitmap) {
            old=SelectObject(dc,bitmap);
            SetBkMode(dc,TRANSPARENT);
            SelectObject(dc,GetStockObject(NULL_PEN));
            SelectObject(dc,GetStockObject(DC_BRUSH));
        }
    }
    ~Canvas() {
        if(old) SelectObject(dc,old);
        if(bitmap) DeleteObject(bitmap);
        if(dc) DeleteDC(dc);
        for(auto& list:fonts) for(auto font:list) if(font) DeleteObject(font);
    }
    bool valid() const {return bitmap && old;}
    void clip() {SaveDC(dc); IntersectClipRect(dc,S*X,S*Y,S*(X+SW),S*(Y+SH));}
    void unclip() {RestoreDC(dc,-1);}
    void box(int x,int y,int w,int h,COLORREF color,int r=0) {
        SetDCBrushColor(dc,color);
        if(r) RoundRect(dc,x*S,y*S,(x+w)*S,(y+h)*S,2*r*S,2*r*S);
        else Rectangle(dc,x*S,y*S,(x+w)*S,(y+h)*S);
    }
    void oval(Pt p,float rx,float ry,COLORREF c) {
        SetDCBrushColor(dc,c);
        Ellipse(dc,u(p.x-rx),u(p.y-ry),u(p.x+rx),u(p.y+ry));
    }
    void dot(Pt p,float r,COLORREF c) {oval(p,r,r,c);}
    void line(Pt a,Pt b,float width,COLORREF c) {
        HPEN pen=CreatePen(PS_SOLID,u(width),c);
        auto prev=SelectObject(dc,pen);
        MoveToEx(dc,u(a.x),u(a.y),nullptr);
        LineTo(dc,u(b.x),u(b.y));
        SelectObject(dc,prev);
        DeleteObject(pen);
    }
    void text(int x,int y,int size,const std::wstring& s,COLORREF c=ink,bool bold=false,
              int width=0) {
        auto& font=fonts[bold][size];
        if(!font) font=CreateFontW(-size*S,0,0,0,bold?FW_BOLD:FW_NORMAL,FALSE,FALSE,FALSE,
           DEFAULT_CHARSET,OUT_DEFAULT_PRECIS,CLIP_DEFAULT_PRECIS,ANTIALIASED_QUALITY,
           DEFAULT_PITCH,L"Microsoft YaHei UI");
        SelectObject(dc,font);
        SetTextColor(dc,c);
        RECT r{x*S,y*S,(width?x+width:W)*S,H*S};
        DrawTextW(dc,s.c_str(),-1,&r,DT_SINGLELINE|DT_NOPREFIX|(width?DT_CENTER:DT_LEFT));
    }
    void blit(HDC dst,RECT r) {
        SetStretchBltMode(dst,HALFTONE);
        SetBrushOrgEx(dst,0,0,nullptr);
        StretchBlt(dst,r.left,r.top,r.right-r.left,r.bottom-r.top,dc,0,0,W*S,H*S,SRCCOPY);
    }
    bool snapshot(const wchar_t* path) {
        GdiFlush();
        const DWORD bytes=DWORD(W*H*S*S*4);
        BITMAPFILEHEADER hdr{};
        hdr.bfType=0x4d42;
        hdr.bfOffBits=sizeof(hdr)+sizeof(BITMAPINFOHEADER);
        hdr.bfSize=hdr.bfOffBits+bytes;
        HANDLE f=CreateFileW(path,GENERIC_WRITE,0,nullptr,CREATE_ALWAYS,FILE_ATTRIBUTE_NORMAL,nullptr);
        if(f==INVALID_HANDLE_VALUE) return false;
        auto write=[&](const void* p,DWORD n) {
            DWORD done=0;
            return WriteFile(f,p,n,&done,nullptr) && done==n;
        };
        const bool ok=write(&hdr,sizeof hdr) && write(&info.bmiHeader,sizeof(BITMAPINFOHEADER))
                   && write(pixels,bytes);
        CloseHandle(f);
        return ok;
    }
};

int nearby(const AC_Pose& p) {
    if(p.held_part>=0) return p.held_part;
    for(auto& c:p.hands) if(c.visible && !c.missing && c.near_part>=0) return c.near_part;
    return p.offer_part;
}
bool missing(const AC_Pose& p) {return p.held_hand>=0 && p.hands[p.held_hand].missing;}
bool softOnly(int part) {return part==AC_HEAD || part==AC_CHEST;}

void drawBody(Canvas& g,const Session& s) {
    const auto& p=s.pose;
    const Pt base=s.ground(p.root_position[0],p.root_position[2]);
    g.oval(base,93,15,RGB(14,22,35));
    g.oval(base,62,10,RGB(10,17,29));
    const Pt hip=s.point(AC_HIPS),head=s.point(AC_HEAD),chest=s.point(AC_CHEST);
    auto limb=[&](Pt a,Pt b,float w,COLORREF core) {
        g.line(a,b,w+5,RGB(24,35,53));
        g.line(a,b,w,core);
        g.line(a+Pt{-2,-2},b+Pt{-2,-2},w*.42f,RGB(202,221,237));
    };
    constexpr COLORREF armor=RGB(151,177,201),socket=RGB(58,85,111);
    const Pt across=(s.point(AC_LEFT_SHOULDER)-s.point(AC_RIGHT_SHOULDER))*.22f;
    for(int i=0;i<2;++i) {
        const Pt knee=s.point(AC_LEFT_KNEE+i),ankle=s.point(AC_LEFT_ANKLE+i);
        const Pt seat=hip+across*(i?-1.f:1.f);
        limb(seat,knee,29,armor);
        limb(knee,ankle,22,armor);
        g.dot(knee,13,socket);
        g.line(ankle,ankle+Pt{i?-7.f:7.f,12},19,armor);
        g.oval(ankle+Pt{i?-7.f:7.f,14},15,6,socket);
        if(p.floor_mode==1 && (p.planted_mask&(1u<<i)))
            g.oval(ankle+Pt{i?-7.f:7.f,21},13,2,tint(AC_LEFT_ANKLE+i));
    }
    g.line(hip,chest,50,socket);
    g.oval(hip,38,22,armor);
    g.line(chest,(hip+chest*2)*.33333f,61,armor);
    g.line(chest,head,19,socket);
    for(int i=0;i<2;++i) {
        const Pt shoulder=s.point(AC_LEFT_SHOULDER+i),elbow=s.point(AC_LEFT_ELBOW+i);
        const Pt wrist=s.point(i);
        g.line(chest,shoulder,28,armor);
        limb(shoulder,elbow,20,armor);
        limb(elbow,wrist,18,armor);
        g.dot(shoulder,14,socket); g.dot(elbow,11,socket);
        g.oval(wrist+(wrist-elbow)*.16f,11,15,RGB(185,209,230));
    }
    // A small visor shows gaze and blinks without loading an external model.
    g.oval(head,31,35,armor);
    g.oval(head+Pt{0,-3},29,31,RGB(217,233,246));
    const Pt visor=head+Pt{0,10};
    g.oval(visor,26,14,bg);
    const Pt look{std::clamp(p.gaze[0]*7,-5.f,5.f),std::clamp(-p.gaze[1]*5,-3.f,3.f)};
    for(float x:{-10.f,10.f})
        g.oval(visor+look+Pt{x,0},3.5f,1.f+6*(1-p.expressions[AC_BLINK]),mint);
    const int selectedPart=nearby(p);
    for(int i=0;i<AC_PARTS;++i) {
        const Pt q=s.point(i);
        const COLORREF c=(i==selectedPart && (p.rigid||missing(p)))?amber:tint(i);
        if(i==selectedPart) {g.dot(q,16,c);g.dot(q,14,stage);}
        g.dot(q,i==AC_HEAD?5.5f:8.f,bg);
        g.dot(q,i==AC_HEAD?3.5f:5.5f,c);
        if(i!=selectedPart && i!=AC_HEAD) g.dot(q,3,stage);
    }
    // Static callouts are hidden during motion to avoid criss-crossing limbs.
    if(selectedPart<0 && p.floor_mode==1 && std::abs(p.root_position[0])<.39f &&
       std::abs(p.root_position[1])<.17f && !std::strcmp(p.state,"idle")) {
        for(int i:{AC_LEFT_HAND,AC_RIGHT_KNEE}) {
            const Pt q=s.point(i);
            const int sign=i==AC_LEFT_HAND?1:-1;
            const int x=int(q.x)+sign*85;
            g.line(q+Pt{12.f*sign,0},q+Pt{78.f*sign,0},1,tint(i));
            g.text(x-(sign<0?55:0),int(q.y)-11,14,label(i),tint(i));
        }
    }
    for(int i=0;i<2;++i) {
        const auto& h=p.hands[i];
        if(!h.visible) continue;
        const Pt q{X+h.x,Y+h.y};
        const auto c=h.missing||(p.rigid&&p.held_hand==i) ? amber : tint(i);
        if(i==0 && s.onInvite()) g.line(q,s.point(s.invited),2,c);
        if(p.held_hand==i && s.simulated && (s.gripShift.x || s.gripShift.y))
            g.line(s.cursor,q,2,c);
        if(p.held_hand==i) g.line(q,s.point(p.held_part),2,c);
        // Hollow crosshair leaves the joint centre visible.
        for(int k=0;k<4;++k) {
            const Pt a{float((k==0)-(k==2)),float((k==1)-(k==3))};
            g.line(q+a*12,q+a*20,3,c);
        }
        const bool held=p.held_hand==i;
        const bool charging=held && !p.rigid && p.lift_progress>0;
        const bool locked=held && p.rigid && !h.missing;
        const int width=held || s.waiting>=0 ? 134 : 78;
        const int x=std::clamp(int(q.x)+(q.x+width+30<X+SW?24:-width-24),X+10,X+SW-width-10);
        const int y=std::clamp(int(q.y)-40,Y+12,Y+SH-42);
        std::wstring badge;
        if(h.missing) badge=L"暂失信号";
        else if(s.waiting>=0) badge=L"等站稳后抓取";
        else if(held) {
            badge=label(p.held_part);
            badge+=locked?L"  ·  已锁定":charging?L"  ·  "+std::to_wstring(int(100*p.lift_progress))+L"%":
                softOnly(p.held_part)?L"  ·  仅牵引":L"  ·  牵引";
        } else badge=s.onInvite()?L"可牵手":s.simulated?L"鼠标":i?L"右手":L"左手";
        g.box(x,y,width,28,locked?amber:bg,8);
        g.text(x,y+4,14,badge,locked?bg:c,true,width);
        if(charging && !h.missing) {
            g.box(x+6,y+25,width-12,3,edge,1);
            g.box(x+6,y+25,int((width-12)*p.lift_progress),3,amber,1);
        }
    }
}

void render(Canvas& g,const Session& s) {
    const auto& p=s.pose;
    const bool visible=p.hands[0].visible||p.hands[1].visible;
    const bool held=p.held_part>=0,lost=missing(p);
    const bool live=s.focused && s.rc==AC_OK;
    const int selectedPart=nearby(p);
    g.box(0,0,W,H,bg);
    g.line({29,52},{44,23},5,mint); g.line({44,23},{59,52},5,mint);
    g.line({42,44},{53,44},4,lilac);
    g.text(75,19,25,L"Awaken Core",ink,true);
    g.box(263,28,1,22,edge);
    g.text(284,26,17,L"动作预览",muted);
    g.dot({1003,39},4,live?mint:amber);
    g.text(1018,27,16,live?L"本地求解中":s.rc?L"求解异常":L"已暂停",live?mint:amber);

    g.box(X,Y,SW,SH,stage,20);
    g.clip();
    for(int i=0;i<18;++i)
        g.oval({405,367},370.f-i*16,278.f-i*11,RGB(17+i/2,26+i,40+i));
    for(int i=-17;i<=17;++i) {
        const float x=i*.4f;
        g.line(s.ground(x,-3),s.ground(x,1.25f),1,RGB(32,48,67));
    }
    for(int i=-7;i<=3;++i)
        g.line(s.ground(-4,i*.4f),s.ground(4,i*.4f),1,RGB(32,48,67));
    g.text(50,106,16,L"交互骨架",ink,true);
    g.text(139,108,14,L"13 个抓点",muted);
    g.dot({615,119},4,mint); g.text(628,107,14,L"角色左侧",muted);
    g.dot({700,119},4,lilac); g.text(713,107,14,L"角色右侧",muted);
    if(s.rc==AC_OK) drawBody(g,s);
    const wchar_t* support=p.floor_mode==0?L"离地":p.floor_mode==2?L"恢复平衡":
        p.planted_mask==3?L"双脚支撑":p.planted_mask==1?L"左脚支撑":p.planted_mask==2?L"右脚支撑":L"换步";
    g.text(50,690,15,live?support:L"等待恢复",muted);
    const bool missed=s.simulated && s.pressed && !held && s.waiting<0;
    const wchar_t* tip=!live?L"":lost?L"位置已冻结，最多等 1 秒":
        s.waiting>=0?L"保持按住，等她站稳":missed?L"松开左键，对准圆点再按":
        p.rigid?L"已锁定，可以向上提起":held && p.lift_progress>0?L"先别动，等抓点变金色":
        held?L"松开即可交还动作":
        p.offer_part>=0?L"她伸手了，试试牵住她":s.simulated?L"对准手腕，原地按住左键 0.6 秒":
        visible?L"移到圆点上，握拳开始牵引":L"没开手势助手？按 M 用鼠标体验";
    g.text(233,688,16,tip,lost?amber:ink,false,348);
    g.unclip();

    g.box(panel,Y,322,145,pane,18);
    g.text(left,101,18,L"输入方式",ink,true);
    g.box(left,140,274,44,bg,10);
    for(int i=0;i<2;++i) {
        const int x=left+4+i*133;
        const bool selected=s.simulated==bool(i);
        if(selected) g.box(x,144,133,36,mint,8);
        g.text(x,150,16,i?L"鼠标模拟":L"摄像头",selected?bg:muted,true,133);
    }
    g.text(left,193,14,!live?L"窗口失焦时自动松手":s.simulated?L"只使用鼠标，不读取手势助手":
           lost?L"手部信号暂时中断":
           visible?L"正在接收手势助手的手部数据":L"等待手势助手送入可见手掌",muted);

    g.box(panel,243,322,191,pane,18);
    g.text(left,263,16,L"当前交互",muted);
    const auto accent=lost||p.rigid?amber:mint;
    const wchar_t* state=s.rc?L"求解异常 · 按 R 重试":!live?L"已暂停":lost?L"暂失信号":
        s.waiting>=0?L"等待站稳":missed?L"未抓住":p.rigid?L"提拉锁定":
        held && p.lift_progress>0?L"正在锁定":held?L"牵引中":p.pet>0?L"抚摸中":p.offer_part>=0?L"邀请牵手":
        selectedPart>=0?L"已对准":visible?L"寻找抓点":L"等待输入";
    g.text(left,292,24,state,accent,true);
    if(selectedPart>=0) g.text(1032,295,19,label(selectedPart),ink,true,76);
    g.box(left,349,274,7,edge,4);
    const int progress=int(274*std::clamp(p.lift_progress,0.f,1.f));
    if(progress) g.box(left,349,progress,7,accent,4);
    const wchar_t* help=lost?L"保持握拳，重新让手回到画面":
        s.waiting>=0?L"继续按住同一抓点，站稳后开始计时":
        missed?L"松开后，等圆点亮起再按住":
        p.rigid?L"现在可以向上提起，松开后落地":
        softOnly(selectedPart)?L"此处支持拖动，不支持提起":
        held && !progress?L"直接拖动会牵引，松开再长按可锁定":L"原地按住 0.6 秒，变金色后再拖";
    g.text(left,373,15,help,muted);
    g.text(left,399,14,L"可提拉 11 处，头和胸仅可拖动",muted);

    g.box(panel,450,322,286,pane,18);
    g.text(left,469,18,L"试一试",ink,true);
    const wchar_t* hints[2][3]={
        {L"张开手掌，靠近手腕",L"握拳不动，等抓点变金色",L"向上提起，张开手放下"},
        {L"鼠标对准手腕或腰部",L"按住左键不动，等点变金色",L"往上拖动，松开左键放下"}};
    for(int i=0;i<3;++i) {
        const int y=514+i*39;
        g.dot({851.f,float(y+12)},12,RGB(32,60,65));
        g.text(left,y+1,14,std::to_wstring(i+1),mint,true,26);
        g.text(left+39,y,16,hints[s.simulated][i],ink);
    }
    g.box(left,641,274,1,edge);
    g.text(left,659,14,L"M   切换输入                 R   重新站立",muted);
    g.text(left,694,14,L"Esc   取消当前抓取",muted);
}

// Exercise the preview's real mouse transitions, with deterministic clocks.
int checkMouseHold() {
    Session s;
    s.focused=true;
    auto begin=[&](int part) {
        if(!s.reset(s.last+10) || !s.tick(s.last+32)) return false;
        s.cursor=s.point(part);
        s.press(s.last+16);
        return s.pose.held_part==part;
    };
    for(int part=0;part<AC_PARTS;++part) {
        if(!begin(part)) return 20;
        const auto down=s.last;
        if(!s.tick(down+300) || s.pose.rigid) return 21;
        if(!s.tick(down+599) || s.pose.rigid) return 22;
        if(!s.tick(down+600) || bool(s.pose.rigid)==softOnly(part)) return 23;
    }
    if(!begin(AC_LEFT_HAND)) return 24;
    const auto down=s.last;
    const auto wrist=s.cursor;
    if(!s.tick(down+585)) return 25;
    s.move(wrist-Pt{0,300},down+605);
    if(!s.tick(down+616) || !s.pose.rigid) return 26;
    for(int i=0;i<22;++i) if(!s.tick(s.last+16)) return 27;
    if(s.pose.held_part!=AC_LEFT_HAND || s.pose.floor_mode!=0 ||
       std::abs(wrist.y-300-s.point(AC_LEFT_HAND).y)>12) return 28;
    s.move({wrist.x,-100},s.last+10);
    if(!s.tick(s.last+16) || !s.pose.rigid) return 29;
    // Moving immediately remains a soft pull, even if the mouse then rests.
    if(!begin(AC_RIGHT_HAND)) return 30;
    s.move(s.cursor+Pt{36,0},s.last+10);
    if(!s.tick(s.last+16) || !s.tick(s.last+700) || s.pose.rigid ||
       s.pose.held_part!=AC_RIGHT_HAND) return 31;
    for(bool moveAway:{false,true}) {
        if(!begin(AC_LEFT_HAND) || !s.tick(s.last+600) || !s.pose.rigid) return 32;
        s.pressed=false;
        if(!s.tick(s.last+16) || s.pose.held_part>=0) return 33;
        s.press(s.last+50);
        if(s.waiting!=AC_LEFT_HAND) return 34;
        if(moveAway) s.move(s.point(AC_HIPS),s.last+1);
        for(int i=0;i<110;++i) if(!s.tick(s.last+16)) return 35;
        if(moveAway ? s.pose.held_part>=0 : !s.pose.rigid || s.pose.held_part!=AC_LEFT_HAND) return 36;
    }
    // Invitation animation moves a wrist well beyond the hit radius.
    // A stationary pointer must still accept that hand, never another one.
    for(int wrist:{AC_LEFT_HAND,AC_RIGHT_HAND}) {
        s.cursor={};
        if(!s.reset(s.last+10)) return 37;
        for(int i=0;i<75;++i) if(!s.tick(s.last+17)) return 38;
        s.cursor=s.point(wrist);
        for(int i=0;i<127;++i) if(!s.tick(s.last+17)) return 39;
        if(!s.onInvite() || s.invited!=wrist) return 40;
        s.press(s.last+15);
        if(!s.tick(s.last+600) || s.pose.held_part!=wrist || !s.pose.rigid) return 41;
        if(!s.tick(s.last+1001) || s.pose.held_part>=0 || s.pose.rigid) return 42;
    }
    return 0;
}

int offline(const wchar_t* path) {
    Session s;
    s.simulated=s.focused=true;
    uint64_t t=1000;
    if(!s.reset(t)) return 1;
    auto tick=[&]{return s.tick(t+=16);};
    for(int i=0;i<20;++i) if(!tick()) return 2;
    constexpr int part=AC_LEFT_HAND;
    s.cursor=s.point(part);
    if(s.cursor.x<s.point(AC_RIGHT_HAND).x || !tick() || s.pose.hands[0].near_part!=part) return 3;
    s.press(t+=16);
    if(s.pose.held_part!=part) return 4;
    for(int i=0;i<38;++i) if(!tick()) return 5;
    if(!s.pose.rigid) return 6;
    const Pt before=s.point(part);
    for(int i=0;i<32;++i) {
        s.cursor=s.cursor+Pt{3.f,-3.f};
        if(!tick()) return 7;
    }
    const Pt after=s.point(part);
    if(after.x<=before.x || after.y>=before.y || s.pose.held_part!=part || !s.pose.rigid) return 8;
    if(path) {
        Canvas canvas;
        if(!canvas.valid()) return 9;
        render(canvas,s);
        if(!canvas.snapshot(path)) return 10;
    }
    s.pressed=false;
    if(!tick() || s.pose.held_part>=0) return 11;
    if(!s.reset(t+=16)) return 15;
    s.cursor=s.point(AC_HIPS);
    if(!tick()) return 15;
    s.press(t+=16);
    if(s.pose.held_part!=AC_HIPS) return 16;
    s.focused=false;
    if(!tick() || s.pose.held_part!=-1 || s.pose.hands[0].visible) return 17;
    return path ? 0 : checkMouseHold();
}

struct Host {
    Session s;
    Canvas canvas;
    RECT area{0,0,W,H};
    void resize(int w,int h) {
        const float k=std::min(float(w)/W,float(h)/H);
        const int dx=(w-int(W*k))/2,dy=(h-int(H*k))/2;
        area={dx,dy,w-dx,h-dy};
    }
    Pt pointer(LPARAM l) const {
        return {float(short(LOWORD(l))-area.left)*W/std::max(1L,area.right-area.left),
                float(short(HIWORD(l))-area.top)*H/std::max(1L,area.bottom-area.top)};
    }
    void cancel(HWND hwnd) {
        s.pressed=false;
        s.tick(GetTickCount64(),true);
        if(GetCapture()==hwnd) ReleaseCapture();
        InvalidateRect(hwnd,nullptr,FALSE);
    }
    void mode(HWND hwnd,bool useMouse) {
        cancel(hwnd);
        s.simulated=useMouse;
    }
    LRESULT handle(HWND hwnd,UINT msg,WPARAM w,LPARAM l) {
        const auto now=GetTickCount64();
        switch(msg) {
        case WM_CREATE:
            return canvas.valid() && s.reset(now) && SetTimer(hwnd,1,16,nullptr)?0:-1;
        case WM_SIZE:
            resize(LOWORD(l),HIWORD(l));
            InvalidateRect(hwnd,nullptr,FALSE);
            return 0;
        case WM_GETMINMAXINFO:
            reinterpret_cast<MINMAXINFO*>(l)->ptMinTrackSize={850,570};
            return 0;
        case WM_ERASEBKGND: return 1;
        case WM_PAINT: {
            PAINTSTRUCT ps{};
            HDC dc=BeginPaint(hwnd,&ps);
            // Only clear the letterbox. Painting over the visible viewport
            // before the blit would expose a black frame on slower GPUs.
            int saved=SaveDC(dc);
            ExcludeClipRect(dc,area.left,area.top,area.right,area.bottom);
            FillRect(dc,&ps.rcPaint,HBRUSH(GetStockObject(BLACK_BRUSH)));
            RestoreDC(dc,saved);
            render(canvas,s);
            canvas.blit(dc,area);
            EndPaint(hwnd,&ps);
            return 0;
        }
        case WM_SETFOCUS: s.focused=true;return 0;
        case WM_KILLFOCUS: s.focused=false;cancel(hwnd);return 0;
        case WM_CANCELMODE: cancel(hwnd);return 0;
        case WM_CAPTURECHANGED:
            if(s.pressed) cancel(hwnd);
            return 0;
        case WM_KEYDOWN:
            if(l&(1L<<30)) return 0;
            if(w=='M') mode(hwnd,!s.simulated);
            if(w=='R') {cancel(hwnd);s.reset(now);}
            if(w==VK_ESCAPE) cancel(hwnd);
            return 0;
        case WM_LBUTTONDOWN: {
            s.cursor=pointer(l);
            if(inside(s.cursor,left,140,274,44)) mode(hwnd,s.cursor.x>=left+137);
            else if(s.focused && s.simulated && inside(s.cursor,X,Y,SW,SH)) {
                s.press(now);
                if(s.pressed) SetCapture(hwnd);
            }
            return 0;
        }
        case WM_LBUTTONUP:
            if(GetCapture()==hwnd) {
                s.cursor=pointer(l);
                s.cursor.x=std::clamp(s.cursor.x,float(X),float(X+SW-1));
                s.cursor.y=std::clamp(s.cursor.y,float(Y),float(Y+SH-1));
                s.pressed=false; s.tick(now); ReleaseCapture();
            }
            return 0;
        case WM_MOUSEMOVE:
            s.move(pointer(l),now);
            if(!s.pressed) {
                TRACKMOUSEEVENT e{sizeof e,TME_LEAVE,hwnd,0};
                TrackMouseEvent(&e);
            }
            return 0;
        case WM_MOUSELEAVE: if(!s.pressed) s.move({},now);return 0;
        case WM_TIMER:
            if(s.focused && !IsIconic(hwnd)) {
                s.tick(now);
                if(!s.pressed && GetCapture()==hwnd) ReleaseCapture();
                InvalidateRect(hwnd,nullptr,FALSE);
            }
            return 0;
        case WM_DESTROY:
            KillTimer(hwnd,1); PostQuitMessage(0);return 0;
        default: return DefWindowProcW(hwnd,msg,w,l);
        }
    }
};

LRESULT CALLBACK dispatch(HWND hwnd,UINT msg,WPARAM w,LPARAM l) {
    if(msg==WM_NCCREATE)
        SetWindowLongPtrW(hwnd,GWLP_USERDATA,LONG_PTR(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));
    auto* host=reinterpret_cast<Host*>(GetWindowLongPtrW(hwnd,GWLP_USERDATA));
    return host?host->handle(hwnd,msg,w,l):DefWindowProcW(hwnd,msg,w,l);
}
} // namespace

int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,PWSTR,int show) {
    if(__argc==2 && !std::wcscmp(__wargv[1],L"--self-test")) return offline(nullptr);
    if(__argc==3 && !std::wcscmp(__wargv[1],L"--snapshot")) return offline(__wargv[2]);
    if(__argc!=1) return 12;
    SetProcessDPIAware();
    Host host;
    WNDCLASSW cls{};
    cls.hInstance=instance;
    cls.hCursor=LoadCursorW(nullptr,IDC_ARROW);
    cls.lpfnWndProc=dispatch;
    cls.lpszClassName=L"AwakenCorePreview";
    if(!RegisterClassW(&cls)) return 13;
    RECT work{0,0,W+80,H+100};
    SystemParametersInfoW(SPI_GETWORKAREA,0,&work,0);
    HDC desktop=GetDC(nullptr);
    const float dpi=desktop ? float(GetDeviceCaps(desktop,LOGPIXELSX))/96 : 1.f;
    if(desktop) ReleaseDC(nullptr,desktop);
    const float scale=std::clamp(std::min({dpi,float(work.right-work.left-80)/W,
                                         float(work.bottom-work.top-100)/H}),.72f,2.f);
    RECT bounds{0,0,int(W*scale),int(H*scale)};
    AdjustWindowRect(&bounds,WS_OVERLAPPEDWINDOW,FALSE);
    HWND window=CreateWindowW(cls.lpszClassName,L"Awaken Core " AC_SDK_VERSION L"  ·  动作预览",WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT,CW_USEDEFAULT,bounds.right-bounds.left,bounds.bottom-bounds.top,
        nullptr,nullptr,instance,&host);
    if(!window) {
        MessageBoxW(nullptr,L"无法初始化预览，请检查 SDK 和运行环境。",L"Awaken Core",MB_ICONERROR);
        return 14;
    }
    ShowWindow(window,show);
    MSG msg{};
    while(GetMessageW(&msg,nullptr,0,0)>0) {TranslateMessage(&msg);DispatchMessageW(&msg);}
    return int(msg.wParam);
}
