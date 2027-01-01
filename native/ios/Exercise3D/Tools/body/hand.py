"""The closed hand: hand.py <sex>

The sculpt's hand was one stiff piece: its fingers stopped short of the bar and its thumb was a sliver. This takes the hand of the
reference body, which has a bone in every finger, and closes it around the bar that every grip holds: a cylinder of 14 mm
along the hand's own X axis, through its origin. One finger bone after the other bends until its skin touches the bar. The thumb
comes round from the other side and lies over the fingers. Then the hand takes the place of the sculpted one at the wrist."""
from shape import *
from sew import loops,zipper
from scipy.optimize import minimize
BAR=.014;SIZE=dict(male=.92,female=.94);PALM=dict(male=.9,female=1.);PRESS=.004;LONG=1.15;CUT=.97
def turnx(t):c,s=np.cos(t),np.sin(t);return np.array([[1,0,0],[0,c,-s],[0,s,c]])
def about(a,t):
    a=a/np.linalg.norm(a);K=np.array([[0,-a[2],a[1]],[a[2],0,-a[0]],[-a[1],a[0],0]]);return np.eye(3)+np.sin(t)*K+(1-np.cos(t))*K@K
def frame(d,a):
    """Axes of a bone: across, along, and out of the palm."""
    d=d/np.linalg.norm(d);a=a-d*(a@d);a/=np.linalg.norm(a);return np.stack([a,d,np.cross(a,d)],1)
def quat(R):
    from scipy.spatial.transform import Rotation;return Rotation.from_matrix(R).as_quat()
def qmul(a,b):
    return np.concatenate([a[...,3:]*b[...,:3]+b[...,3:]*a[...,:3]+np.cross(a[...,:3],b[...,:3]),a[...,3:]*b[...,3:]-(a[...,:3]*b[...,:3]).sum(-1,keepdims=True)],-1)
def skin(P,W,M):
    """Blends turns, not matrices, so that bent fingers keep their thickness. M is a list of (R, t)."""
    q=np.array([quat(R) for R,_ in M]);q*=np.where(q@q[0]<0,-1,1)[:,None];d=np.array([.5*qmul(np.r_[t,0],k) for (_,t),k in zip(M,q)])
    r,e=W@q,W@d;n=np.linalg.norm(r,axis=1,keepdims=True);r,e=r/n,e/n;c=r*[-1,-1,-1,1];t=2*qmul(e,c)[:,:3]
    u=np.cross(r[:,:3],P)+r[:,3:]*P;return P+2*np.cross(r[:,:3],u)+t
def closed(sex,r,log=print,BAR=.014):
    """Skin, triangles and share of the hand (against the forearm), for the R side, in rest: the hand in the axes of the grip, and the wrist where the forearm ends."""
    O,F,w,names,V,bones,fw,at=ref.load(sex,r,CENTRES[sex],MH,hand=True)
    hw=w[:,names.index('handR')];fore=w[:,names.index('foreR')];near=(hw+fore>.5)&(V[:,0]>0)
    T=F[near[F].all(1)];ids,T=np.unique(T,return_inverse=True);T=T.reshape(-1,3);X=np.hstack([V[ids],O[ids]]);plain=T,len(X);X,T,ww=ref.refine(X,T,np.hstack([fw[ids],hw[ids,None]]),1)
    V,O,fw,hw=X[:,:3],X[:,3:],ww[:,:-1],np.clip(ww[:,-1],0,1)
    h=lambda n:at[n+'.L'][0]
    wrist=h('wrist');y=h('finger3-1')-wrist;across=h('finger5-1')-h('finger2-1');R0=frame(y,across)
    # The knuckles stand in a slant to the palm. The hand leans over by most of it, as it does on a bar, so that the little finger reaches round too.
    k=(across@R0);slant=.7*np.arctan2(k[1],k[0]);R0=R0@about(np.array([0,0,1.]),slant)
    if ((at['finger3-3.L'][1]-h('finger3-1'))@R0)[2]<0:raise SystemExit('the palm looks the wrong way')
    V=(V-wrist)@R0*SIZE[sex];at={k:tuple((x-wrist)@R0*SIZE[sex] for x in v) for k,v in at.items()};col=lambda n:bones.index(n+'.L')
    rest=lambda n:at[n+'.L'];stiff=np.clip(1-fw.sum(1),0,1)
    # Its palm is long for ours: a tenth shorter up to the knuckles, and the fingers move along.
    k0=rest('finger3-1')[0][1];short=lambda P:P-np.outer(np.clip(P[:,1],0,k0)*(1-PALM[sex]),[0,1.,0]);V=short(V);at={k:tuple(short(x[None])[0] for x in v) for k,v in at.items()}
    # Its fingers are short for a hand that closes: LONG times as long.
    for k in(2,3,4,5):
        a,b=rest(f'finger{k}-1')[0],rest(f'finger{k}-2')[0];d=(b-a)/np.linalg.norm(b-a);far=lambda P:np.outer(np.maximum(0,(P-a)@d)*(LONG-1),d)
        V=V+far(V)*fw[:,[col(f'finger{k}-{j}') for j in(1,2,3)]].sum(1)[:,None]
        for j in(1,2,3):at[f'finger{k}-{j}.L']=tuple(x+far(x[None])[0] for x in rest(f'finger{k}-{j}'))
    log('finger bones mm',{k:[round(1e3*np.linalg.norm(rest(f'finger{k}-{j}')[1]-rest(f'finger{k}-{j}')[0])) for j in(1,2,3)] for k in(1,2,3,4,5)})
    knuckle=np.array([rest(f'finger{k}-1')[0] for k in(2,3,4,5)]);log('hand mm: breadth',round(1e3*np.ptp(V[(V[:,1]>.055)&(V[:,1]<.085)&(stiff>.5)][:,0]),1),'to the middle knuckle',round(1e3*knuckle[1][1],1))
    # The bar lies across the palm just below the knuckles, PRESS deep in its flesh.
    by=knuckle[1][1]-.016;N=normals(V,T);p=V[(stiff>.6)&(N[:,2]>.2)&(np.abs(V[:,1]-by)<BAR)&(V[:,0]>knuckle[0][0]-.008)]
    bz=np.percentile(p[:,2]+np.sqrt(BAR**2-(p[:,1]-by)**2),97)-PRESS;C=np.array([0,by,bz]);V=V-C;at={k:tuple(x-C for x in v) for k,v in at.items()}
    axis=lambda P:np.hypot(P[:,1],P[:,2]);M={}
    bone=[None]*len(bones);angles={}
    for k in(2,3,4,5):
        lean={2:.03,3:0,4:-.04,5:-.10}[k];J=[rest(f'finger{k}-{j}') for j in(1,2,3)];own=[frame(b-a,np.array([1.,0,0])) for a,b in J];Q=[]
        for j,(a,b) in enumerate(J):
            m=fw[:,col(f'finger{k}-{j+1}')]>.6;u=(V[m]-a)@(b-a)/((b-a)@(b-a));q=V[m][(u>.15)&(u<.9)];Q.append(q[::1+len(q)//160])
        def bent(s):
            p=J[0][0];out=[]
            for j in range(3):
                R=frame(turnx(s[:j+1].sum())@np.array([lean,1,0]),np.array([1.,0,0]))@own[j].T;out.append((R,p-R@J[j][0]));p=R@J[j][1]+out[-1][1]
            return out
        gaps=lambda s:np.array([axis(q@R.T+t).min()-BAR for q,(R,t) in zip(Q,bent(s))])
        # Every bone as near to the bar as it goes, hardly into it, and bent like a fist.
        # Flesh gives way, most at the root. The thin little finger only lies on, or it would vanish in a thicker handle.
        soft=np.array([3,1,.8] if k<5 else [1.5,0,-.6])
        def cost(s):
            pose=bent(s);g=1e3*np.array([axis(q@R.T+t).min()-BAR for q,(R,t) in zip(Q,pose)])+soft;c=(g**2*np.where(g<-.4,6,1)).sum()+40*((s-np.radians([64,92,50]))**2).sum()
            for (a,b),(R,t) in zip(J,pose):
                # The bar stays on the palm's side of the bone, never on or behind it.
                p,d=(R@a+t)[1:],(R@(b-a))[1:];n=np.array([-d[1],d[0]])/np.hypot(*d);c+=30*max(0,1e3*(BAR+.004+p@n))**2
            return c
        s=min((minimize(cost,np.radians(x),method='Nelder-Mead',options=dict(maxiter=600,xatol=1e-4,fatol=1e-4)) for x in([60,80,50],[45,90,60],[75,70,55])),key=lambda o:o.fun).x
        for j,x in enumerate(bent(s)):bone[col(f'finger{k}-{j+1}')]=x
        angles[k]=np.degrees(s).round().tolist();log('finger',k,'bends',angles[k],'gaps mm',(1e3*gaps(s)).round(1))
    here=lambda n,i:bone[col(n)][0]@rest(n)[i]+bone[col(n)][1]
    # The thumb: a turn at its root, a bend at the knuckle and one at the tip.
    thick=lambda n:np.median(np.linalg.norm(np.cross(V[fw[:,col(n)]>.8]-rest(n)[0],(rest(n)[1]-rest(n)[0])/np.linalg.norm(rest(n)[1]-rest(n)[0])),axis=1))
    a1,a2,a3,tip=rest('finger1-1')[0],rest('finger1-2')[0],rest('finger1-3')[0],rest('finger1-3')[1]
    rt=[.013 if sex=='male' else .011]+[thick(f'finger1-{j}') for j in(2,3)]
    # Its hinge, on the side that closes it over the palm.
    h_=np.cross(a3-a2,tip-a3);h_/=np.linalg.norm(h_);h_*=np.sign(np.cross(h_,tip-a2)@np.array([1,0,1.]))
    fingers=[(here(f'finger{k}-{j}',0),here(f'finger{k}-{j}',1),thick(f'finger{k}-{j}')) for k in(2,3,4) for j in(1,2,3)]
    def thumb(x):
        A=about(np.array([1.,0,0]),x[0])@about(np.array([0,1.,0]),x[1])@about(np.array([0,0,1.]),x[2]);B=A@about(h_,x[3]);D=B@about(h_,x[4])
        p1=a1;p2=p1+A@(a2-a1);p3=p2+B@(a3-a2);p4=p3+D@(tip-a3);return (A,B,D),(p1,p2,p3,p4)
    FP=np.array([a+(b-a)*np.linspace(0,1,9)[:,None] for a,b,_ in fingers]);FR=np.array([t for *_,t in fingers])
    over=(here('finger2-3',0)+here('finger2-3',1))/2;over3=(here('finger3-3',0)+here('finger3-3',1))/2
    def cost(x,full=False):
        _,(p1,p2,p3,p4)=thumb(x);c=0
        out=lambda p:np.array([0,p[1],p[2]])/np.hypot(p[1],p[2])
        goal=over3+out(over3)*(fingers[5][2]+rt[2]);mid=over+out(over)*(fingers[2][2]+rt[2]*1.05)-np.array([.008,0,0])
        c+=((p4-goal)**2).sum()*4e3+((p3-mid)**2).sum()*3e3
        for a,b,t in((p2,p3,rt[1]),(p3,p4,rt[2])):
            p=a+(b-a)*np.linspace(0,1,9)[:,None];d=np.linalg.norm(p[:,None,None]-FP[None],axis=3).min((0,2));c+=6e4*(np.maximum(0,t+FR-.0012-d)**2).sum()
            s=np.linspace(0,1,9)[:,None];c+=6e4*max(0,BAR+t-np.hypot(*(a+(b-a)*s)[:,1:].T).min())**2
        c+=.02*(x[0]**2+x[1]**2+x[2]**2)*.15+.15*(x[3]-.5)**2+.15*(x[4]-.6)**2
        for v,lo,hi in((x[3],0,1.0),(x[4],0,1.15),(x[0],-1.2,1.2),(x[1],-1.3,1.3),(x[2],-.9,.9)):c+=5*(max(0,lo-v)**2+max(0,v-hi)**2)
        return c
    best=min((minimize(cost,x0,method='Powell',options=dict(maxiter=4000,xtol=1e-4,ftol=1e-7)) for x0 in([0,0,0,.4,.5],[.5,.5,0,.4,.4],[.5,-.5,0,.4,.4],[.3,.9,.2,.5,.5],[.3,-.9,.2,.5,.5])),key=lambda o:o.fun)
    (A,B,D),pts=thumb(best.x);log('thumb cost',round(best.fun,4),'turns',np.degrees(best.x).round(),'ends mm',(np.array(pts)*1e3).round().tolist(),'thick mm',(np.array(rt)*2e3).round(1))
    for n,Q,a,p in(('finger1-1',A,a1,pts[0]),('finger1-2',B,a2,pts[1]),('finger1-3',D,a3,pts[2])):bone[col(n)]=(Q,p-Q@a)
    # Pose, then tip the whole hand about the bar until its wrist meets the end of the forearm.
    S=skin(V,np.hstack([stiff[:,None],fw])/np.maximum(stiff+fw.sum(1),1e-9)[:,None],[(np.eye(3),np.zeros(3))]+bone)
    w0=-C;goal=(r.at['wristR']-r.at['gripR'])@r.at['gripRR'];tipx=np.arctan2(goal[2],goal[1])-np.arctan2(w0[2],w0[1]);K=turnx(tipx)
    S=S@K.T;log('hand tipped',round(np.degrees(tipx),1),'deg; wrist off by mm',(1e3*(K@w0-goal)).round(1))
    # Solved on a fine skin, drawn with the plain one: its corners come first.
    T,n=plain;return S[:n],T,hw[:n],O[:n]
def polish(S,log=print,BAR=.014):
    """Presses what still cuts the bar flat against it."""
    d=np.hypot(S[:,1],S[:,2]);m=d<BAR+.0002;log('pressed flat',int(m.sum()),'points, deepest mm',round(1e3*float((BAR-d).max()),1));S=S.copy();S[m,1:]*=((BAR+.0002)/np.maximum(d[m],1e-6))[:,None];return S
def mount(sex,r,rest,W,kept,new,hand,log=print):
    """Puts the hand on both arms of one rig: all corners (the old ones first), their shares, and the triangles that stay and come.
    `rest` is where the sculpt's corners are in the new body."""
    S,F,hw,O=hand['S'],hand['T'],hand['hw'],hand['O'];J=r.joints.index;G=len(rest);P=[rest];U=[W.copy()];T=r.tri[kept];gone=np.zeros(G,bool);add=[];n=G
    for s,k in((-1,'L'),(1,'R')):
        p,q=r.at['elbow'+k],r.at['wrist'+k];l=np.linalg.norm(q-p);d=(q-p)/l;past=lambda X:(X-p)@d/l;arm=[J(f'fore{i}{k}') for i in(0,1,2)];g=J('grip'+k)
        mine=(W[:,arm].sum(1)+W[:,g]>.5);f=past(rest);ramp=lambda f:sm((f-.90)/.17)
        # The hand, from its own axes to the body at rest. Where the skin belongs to the forearm it stands on ours.
        mir=np.array([s,1,1]);H=(S*[s,1,1])@r.at['gripR'+k].T+r.at['grip'+k];A=O*mir;hf=past(H);af=past(A)
        b=np.clip(hw,0,1)[:,None];X=A*(1-b)+H*b;xf=past(X);take=xf>CUT+.035
        out=mine&(f>CUT);gone|=out
        t=F[take[F].all(1)];t=t if s>0 else t[:,::-1]
        ids,t=np.unique(t,return_inverse=True);t=t.reshape(-1,3);X=X[ids];lp=max(loops(t),key=len)
        keep=~out[T].any(1)&mine[T].any(1);own=new[~out[new].any(1)&mine[new].any(1)]
        rim=max((x for x in loops(np.concatenate([T[keep],own])) if f[x].mean()>CUT-.1),key=len);log('arm',k,'rim',len(rim),'hand rim',len(lp),'from',f[rim].min().round(2))
        Z=np.concatenate([rest,X]);strip,_=zipper(Z,rim,[v+G for v in lp]);strip=np.array([x for x in strip if len(set(x))==3])
        # One smooth wrist: what is near the seam settles between arm and hand.
        ring=np.unique(np.concatenate([T[keep],own,t+G,strip]));to=np.full(len(Z),-1);to[ring]=np.arange(len(ring));L=np.concatenate([T[keep],own,t+G,strip]);L=to[L];Q=Z[ring]
        e=edges(L);N=len(ring);B=sp.csr_matrix((np.ones(2*len(e)),(np.r_[e[:,0],e[:,1]],np.r_[e[:,1],e[:,0]])),(N,N));B=sp.diags(1/np.maximum(np.asarray(B.sum(1)).ravel(),1))@B
        reach=.13 if sex=='male' else .24;free=sm(1-np.abs(past(Q)-CUT-.02)/reach)[:,None]
        for i in range(60 if sex=='male' else 300):Q=Q+(-.53 if i%2 else .5)*free*(B@Q-Q)
        Z[ring]=Q;X=Z[G:];P[0]=np.where((mine&~out)[:,None],Z[:G],P[0])
        # The turn of the hand fades into the forearm over the wrist.
        w=np.zeros((len(X),W.shape[1]));e_=ramp(past(X));w[:,g]=e_;w[:,J('fore2'+k)]=1-e_
        m=mine&~out&(f>.8);e0=ramp(past(P[0]));a_=W[:,arm];a_=a_/np.maximum(a_.sum(1,keepdims=True),1e-9);U[0][m]=0;U[0][np.ix_(m,arm)]=(a_*(1-e0)[:,None])[m];U[0][m,g]=e0[m]
        i=cKDTree(X).query(P[0][out])[1];P[0][out]=X[i];U[0][out]=w[i]
        P.append(X);U.append(w);sh=lambda x:np.where(x>=G,x-G+n,x);add+=[t+n,sh(strip)];n+=len(X)
    ok=kept.copy();ok[gone[r.tri].any(1)]=False
    return np.concatenate(P),np.concatenate(U),ok,np.concatenate([new[~gone[new].any(1)],*add])
if __name__=='__main__':
    sex=sys.argv[1];r=Rig('body-grip-'+sex,Path(UP+'/data/rigs'));S,T,hw,O=closed(sex,r);S=polish(S);np.savez(f'hand-{sex}.npz',S=S,T=T,hw=hw,O=O);print(sex,len(S),len(T))
