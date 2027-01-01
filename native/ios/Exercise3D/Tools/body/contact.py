"""How far the body is from what it rests on, against the sculpt the lifts were posed with.

  contact.py <lifts packed without BODY> <lifts packed with BODY> [lift ...]

Both folders come from pack.mjs. Per lift and part of the body: the depth in millimetres of its lowest skin in the seat,
pad, bar or floor it touched, then and now. Below 0 is inside the pad, above 0 is air."""
import os;os.environ.setdefault('OPENBLAS_NUM_THREADS','1')
import sys,json,numpy as np;from pathlib import Path;from functools import lru_cache;from scipy.spatial import cKDTree
def load(f):
    b=Path(f).read_bytes();s=int.from_bytes(b[4:8],'little');h=json.loads(b[8:s]);return h,lambda k,t:np.frombuffer(b,t,h['layout'][k][1]//np.dtype(t).itemsize,s+h['layout'][k][0])
@lru_cache(None)
def gear(folder,name):
    h,g=load(Path(folder,'gear',name+'.bin'));P=g('positions','<f4').reshape(-1,3).astype(float);I=g('indices','<u2').reshape(-1,3);a,b,c=(P[I[:,k]] for k in range(3))
    n=np.cross(b-a,c-a);A=np.linalg.norm(n,axis=1);ok=A>1e-12;a,b,c,n,A=a[ok],b[ok],c[ok],n[ok]/A[ok,None],A[ok];r=np.random.default_rng(0);k=r.choice(len(A),30000,p=A/A.sum());u=r.random((30000,2));f=u.sum(1)>1;u[f]=1-u[f]
    X=a[k]+u[:,:1]*(b-a)[k]+u[:,1:]*(c-a)[k];return X,n[k],cKDTree(X)
@lru_cache(None)
def rig(folder,name):
    h,g=load(Path(folder,'rigs',name+'.bin'));J=h['joints'];n=g('spans','u1');v=np.repeat(np.arange(len(n)),n);B=g('bind','<f4').reshape(-1,4).astype(float);W=np.zeros((len(n),len(J)));np.add.at(W,(v,g('bones','u1')),B[:,3]);R=np.zeros((len(n),3));np.add.at(R,v,B[:,:3])
    of=lambda *n:W[:,[k for k,j in enumerate(J) if j.startswith(n)]].sum(1);tall=.94 if name.endswith('-female') else 1;y=R[:,1]/tall
    side=np.where(R[:,0]<0,'L','R');part=np.where(of('upper','fore')>.5,np.char.add('arm',side),np.select([of('head')>.5,of('foot')>.5,y>1.2,y>1.03,y>.8,y>.6],['head',np.char.add('foot',side),'back','waist','seat',np.char.add('thigh',side)],np.char.add('shin',side)))
    return J,R,W,of('grip')<.01,part
def turn(q,x):q=q/np.linalg.norm(q);t=2*np.cross(q[:3],x);return x+q[3]*t+np.cross(q[:3],t)
def surfaces(folder,h,g,f):
    """[name, place, moves] of all equipment at frame f, and the floor."""
    still=np.array([0,0,0,0,0,0,1.]);out=[('floor',None,0)]+[(x['name'],np.array(x['place'],float),0) for x in h['pieces']]
    if h.get('stationary'):out.append((h['stationary'],still,0))
    if h['rigid']:out+=[(n,p,1) for n,p in zip(h['rigid'],g('rigid','<f4').reshape(-1,len(h['rigid']),7)[f].astype(float))]
    if h.get('prop') and 'bar' in h['layout']:out.append((h['prop'],np.r_[g('bar','<f4').reshape(-1,3)[f],still[3:]],1))
    ends=iter(g('parts','<f4').reshape(-1,2*sum(len(p)==4 for p in h['parts']),3)[f].astype(float).reshape(-1,2,3)) if 'parts' in h['layout'] else iter(())
    for p in h['parts']:
        a,b=np.array(p[4:]).reshape(2,3) if len(p)>4 else next(ends)
        if isinstance(p[0],str) or min(p[1],p[2])<.03:continue
        l=np.linalg.norm(b-a);d=(b-a)/l;q=np.r_[d[2],0,-d[0],1+d[1]] if d[1]>-.9999 else np.array([1.,0,0,0]);out.append((('roller','box','ball')[min(2,int(p[0]))],np.r_[(a+b)/2,q/np.linalg.norm(q)],int(len(p)==4),np.array([p[1],l,p[2]])/2))
    return out
def body(folder,h,g,f):
    J,R,W,ok,main=rig(folder,h['rig']);M=g('pose','<f4').reshape(-1,len(J),3,4)[f].astype(float);A=np.einsum('vj,jab->vab',W,M);return np.einsum('vab,vb->va',A[...,:3],R)+A[...,3],ok,main
def depth(P,folder,s):
    """Signed distance of every point to a surface, and the way out of it."""
    if s[1] is None:return P[:,1],np.tile([0,1.,0],(len(P),1))
    if len(s)>3:
        q=s[1][3:];L=turn(q*[-1,-1,-1,1],P-s[1][:3]);k=s[3];u=np.abs(L)-k
        if s[0]!='box':r=np.linalg.norm(L[:,::2],axis=1);u=np.stack([r-k[0],u[:,1],np.full(len(L),-1.)],1)
        i=u.argmax(1);N=np.zeros_like(L);N[np.arange(len(L)),i]=np.sign(L[np.arange(len(L)),i])
        if s[0]!='box':m=i==0;N[m]=np.stack([L[m,0],0*r[m],L[m,2]],1)/np.maximum(r[m,None],1e-9)
        return np.where(u.max(1)>0,np.linalg.norm(np.maximum(u,0),axis=1),u.max(1)),turn(q,N)
    X,N,t=gear(folder,s[0]);q=s[1][3:];L=turn(q*[-1,-1,-1,1],P-s[1][:3]);d,i=t.query(L,distance_upper_bound=.09);far=~np.isfinite(d);i[far]=0;a=np.einsum('ij,ij->i',L-X[i],N[i])
    d[far]=1;far|=(a<0)&(d>.03);side=np.sqrt(np.maximum(0,d**2-a**2));e=np.where((side>.012)&(a>0),d,a);e[far]=1;return e,turn(q,N[i])
def lowest(e,m,k=16):
    i=np.nonzero(m)[0]
    if len(i)<k:return None
    i=i[np.argpartition(e[i],k-1)[:k]];return i,float(e[i].mean())
def touch(old,new,clip,moments=8,near=.006,hang=.03):
    """What the sculpt touched. Its hips hung up to `hang` over a flat bench: they count too.
    [(frame, part, thing, moves, depth then, depth now, where, way out)]"""
    (h,g),(H,G)=(load(Path(d,'clips',clip+'.bin')) for d in(old,new));n=g('depth','<f4').size;out=[]
    for f in np.unique(np.linspace(0,n,moments,endpoint=False).round().astype(int)):
        P,ok,main=body(old,h,g,f);Q,ok2,main2=body(new,H,G,f)
        for s,S in zip(surfaces(old,h,g,f),surfaces(new,H,G,f)):
            e,_=depth(P,old,s)
            if e[ok].min()>near:continue
            E,N=depth(Q,new,S)
            # The body's own corners come first and keep the sculpt's part. Those of the hand are extra.
            main2=np.r_[main,main2[len(main):]]
            for part in np.unique(main[ok]):
                if part.startswith('foot') and s[0]=='floor':continue
                a=lowest(e,ok&(main==part));b=lowest(E,ok2&(main2==part))
                if a is None or b is None or a[1]>(hang if part=='seat' and s[0]!='floor' else near):continue
                i=b[0];out.append((f,part,s[0],s[2],a[1],b[1],Q[i].mean(0),N[i].mean(0)))
        mats={r[1] for r in out if r[0]==f and r[2]!='floor'};out=[r for r in out if not(r[0]==f and r[2]=='floor' and r[1] in mats)]
    return out
if __name__=='__main__':
    from concurrent.futures import ProcessPoolExecutor
    old,new,*only=sys.argv[1:];p_=lambda n:not n.startswith('standing');names=[n for n in sorted(p.stem for p in Path(old,'clips').glob('*.bin')) if p_(n) and Path(new,'clips',n+'.bin').exists() and (not only or n.rsplit('-',1)[0] in only)];rows=[]
    with ProcessPoolExecutor(16) as pool:
        for n,t in zip(names,pool.map(touch,[old]*len(names),[new]*len(names),names)):
            by={}
            for f,part,thing,mv,a,b,*_ in t:by.setdefault((part,thing),[]).append((1e3*a,1e3*b))
            l=[(np.median([b-a for a,b in x]),k,len(x),np.median([a for a,_ in x]),np.median([b for _,b in x])) for k,x in by.items() if len(x)>1];rows.append((max([b-min(max(a,-6),0) for *_,a,b in l],default=0),n,l))
    for w,n,l in sorted(rows,key=lambda r:-r[0]):print(f'{w:5.0f} {n:46}'+'  '.join(f'{p}/{t[:22]} {a:.0f}>{b:.0f} x{c}' for _,(p,t),c,a,b in sorted(l,key=lambda x:-x[0])))
