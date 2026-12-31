"""How far each lift has to move Mike's body to rest on its seat, pad, bench or floor, as the sculpt did.

  settle.py <lifts packed without BODY> <lifts packed with BODY and settle.json> <settle.json> [male|female]

Mike's body is slimmer than the sculpt the lifts were posed with, so it would float a little. This adds what is still
missing to settle.json: per lift, metres up and forwards and degrees of tilt for the trunk, all through the rep,
metres up and forwards for a bar that lies on the shoulders, and degrees that the head tips back to rest on the bench or mat,
and metres that a bench press goes further down, as the bar has to come to his chest.
settle.mjs then moves the trunk and solves arms and legs again. Run pack.mjs and this in turn until nothing changes."""
import sys,json;from contact import *
CENTRES=dict(male=(.955,-.015),female=(.9,-.022));SHARE=dict(back=1,waist=1,seat=.9,thighL=.55,thighR=.55)
HELD=('bar','bar-heavy','bob-barbell','ez','goblet-dumbbell','bob-kettlebell','bob-dumbbell_long','bob-smith_bar','bob-landmine_bar','bob-ez_bar','trapbar')
def solve(t,sex,M):
    """Least squares over all touches: turning is dear, and small. Skin that was deep in a pad may stay so."""
    A=[];b=[];often={k:sum(x[1:3]==k for x in t) for k in {x[1:3] for x in t}}
    for f,part,thing,mv,then,now,at,n in t:
        s=SHARE.get(part)
        if s is None or then>.006 and often[part,thing]<6 or thing in HELD or now>.12 or n[1]<.9 and often[part,thing]<4:continue
        want=min(-.003,then);w=(1. if then>-.012 else .35)*(1 if s==1 else .6)
        if now<want and then<-.012:w*=.5
        r=at-M[f];A.append(w*s*np.array([n[1],n[2],(n[2]*-r[1]+n[1]*r[2])*-1]));b.append(w*(want-now))
    if not A:return None
    A=np.array(A);b=np.array(b);k=len(b);R=np.diag([.2,.2,.1])*np.sqrt((A**2).sum()/2)
    return np.linalg.lstsq(np.vstack([A,R]),np.r_[b,0,0,0],rcond=None)[0],A,b
LYING=('barbell-squat','barbell-box-squats','good-mornings','front-squat','smith-machine-squat')
def bar(old,new,clip):
    """The way, up and forwards, that brings a bar back onto the shoulders."""
    ways=[]
    for f in range(0,load(Path(old,'clips',clip+'.bin'))[1]('depth','<f4').size,12):
        gap=[]
        for d in(old,new):
            h,g=load(Path(d,'clips',clip+'.bin'));P,ok,main=body(d,h,g,f);e=None
            for s in surfaces(d,h,g,f):
                if not s[2]:continue
                x,n=depth(P,d,s);x[~(ok&(main=='back'))]=1
                if e is None or x.min()<e[0].min():e=x,n
            i=np.argsort(e[0])[:12];gap.append((e[0][i].mean(),e[1][i].mean(0)))
        (a,_),(b,n)=gap;ways.append((b-max(min(a,.001),-.003))*n[1:]/np.linalg.norm(n[1:]))
    return np.median(ways,0)
ON_BACK=('barbell-bench-press','barbell-close-grip-bench-press','smith-machine-bench-press','dumbbell-bench-press','dumbbell-chest-fly','ez-bar-skullcrusher','floor-press','dead-bug','glute-bridge','towel-slide-leg-curl','lying-straight-leg-raise','reverse-crunch')
BENCH=('barbell-bench-press','barbell-close-grip-bench-press','barbell-incline-bench-press','smith-machine-bench-press','smith-machine-incline-bench-press')
def reach(new,clip):
    """Metres that the bar still has to go down to touch the chest."""
    h,g=load(Path(new,'clips',clip+'.bin'));gap=1
    for f in range(0,g('depth','<f4').size,3):
        P,ok,main=body(new,h,g,f);m=ok&np.isin(main,['back','waist'])
        for s in surfaces(new,h,g,f):
            if s[2] and len(s)<4:gap=min(gap,depth(P,new,s)[0][m].min())
    return gap-.002 if gap<1 else 0
def nod(new,clip):
    """Degrees that the head has to tip back to lie down."""
    h,g=load(Path(new,'clips',clip+'.bin'));P,ok,main=body(new,h,g,0)
    gap=min(b[1] for s in surfaces(new,h,g,0) if not s[2] and s[1] is not None and (b:=lowest(depth(P,new,s)[0],ok&(main=='head'))))
    return np.degrees((gap+.002)/.17) if gap<.09 else 0
def hips(folder,clip,sex):
    h,g=load(Path(folder,'clips',clip+'.bin'));J=rig(folder,h['rig'])[0];M=g('pose','<f4').reshape(-1,len(J),3,4)[:,0].astype(float);y,z=CENTRES[sex];return np.einsum('fab,b->fa',M[...,:3],[0,y,z])+M[...,3]
def one(a):
    old,new,clip=a;return clip,touch(old,new,clip,8)
if __name__=='__main__':
    from concurrent.futures import ProcessPoolExecutor
    old,new,file=sys.argv[1:4];known=json.loads(Path(file).read_text()) if Path(file).exists() else {};names=[p.stem for p in sorted(Path(old,'clips').glob('*.bin')) if Path(new,'clips',p.name).exists() and not p.stem.startswith('standing')]
    if len(sys.argv)>4:names=[n for n in names if n.endswith('-'+sys.argv[4])]
    with ProcessPoolExecutor(16) as pool:
        for clip,t in pool.map(one,[(old,new,n) for n in names]):
            sex=clip.rsplit('-',1)[1];M=hips(new,clip,sex);x=solve(t,sex,M)
            if x is None:continue
            (y,z,a),A,b=x
            if max(abs(y),abs(z))<.002 and abs(a)<.006 and clip not in known:continue
            if clip in known and max(-b)<.002:continue
            was=known.get(clip,[0,0,0]);known[clip]=[round(float(x),4) for x in(was[0]+y,was[1]+z,was[2]+np.degrees(a))]+was[3:]
            print(f'{clip:48} up {1e3*y:6.1f} fwd {1e3*z:6.1f} tilt {np.degrees(a):6.2f}   worst gap {1e3*max(-b):5.1f} left {1e3*max(A@[y,z,a]-b):5.1f}   now {known[clip]}')
    for clip in names:
        if clip.rsplit('-',1)[0] in BENCH and abs(a:=reach(new,clip))>.002:
            was=known.get(clip,[0,0,0]);was+=[0]*(7-len(was));known[clip]=was[:6]+[round(float(was[6]+a),4)];print(f'{clip:48} bar down {1e3*a:5.1f}   now {known[clip]}')
        if clip.rsplit('-',1)[0] in ON_BACK and abs(a:=nod(new,clip))>.7:
            was=known.get(clip,[0,0,0]);was+=[0,0,0][len(was)-3:];known[clip]=was[:5]+[round(float(min(18,was[5]+a)),2)]+was[6:];print(f'{clip:48} head back {a:5.1f}   now {known[clip]}')
        if clip.rsplit('-',1)[0] in LYING:
            w=bar(old,new,clip);was=known.get(clip,[0,0,0]);was+=[0,0][len(was)-3:]
            if np.abs(w).max()<.002:continue
            if clip.startswith('smith'):known[clip]=[round(float(was[k]-w[k]),4) for k in(0,1)]+[0]  # on rails, so he goes to the bar
            else:known[clip]=was[:3]+[round(float(was[3+k]+w[k]),4) for k in(0,1)]
            print(f'{clip:48} bar up {1e3*w[0]:6.1f} fwd {1e3*w[1]:6.1f}   now {known[clip]}')
    Path(file).write_text(json.dumps(known,indent=1).replace('[\n  ','[').replace(',\n  ',', ').replace('\n ]',']')+'\n')
