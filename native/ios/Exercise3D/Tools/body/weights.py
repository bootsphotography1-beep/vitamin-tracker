"""Shares every corner of the new skin between the joints. weights.py <sex>"""
from shape import *
def spread(sex,Y,r,W,T):
    """Lets each joint take over gently, and the same on both sides of a fold."""
    J=r.joints.index;n=len(Y);h=r.h;c=CENTRES[sex];W=W.copy()
    reach=dict(shoulder=.05,hip=.05,waist=.06,neck=.03,knee=.028,elbow=.022,ankle=.016);size=dict(shoulder=.26,hip=.24,waist=.2,neck=.13,knee=.15,elbow=.12,ankle=.1)
    C={**{x:np.array(c[x]) for x in('hip','knee','ankle','waist','neck')},'shoulder':r.at['shoulderR'],'elbow':r.at['elbowR']}
    k=np.full(n,.012);k[W[:,[J(x+s) for s in'LR' for x in('fore0','fore1','fore2')]].sum(1)>.5]=.022;X=Y.copy();X[:,0]=np.abs(X[:,0]);y=Y[:,1]/h
    for name,v in C.items():
        d=np.linalg.norm(X-v,axis=1) if name!='waist' else np.abs(Y[:,1]-v[1]);R=size[name];k=np.maximum(k,.012+(reach[name]-.012)*sm(1-(d-.45*R)/(.55*R)))
    crotch=sm(1-X[:,0]/(.055*h))*sm(1-np.abs(Y[:,1]-(c['hip'][1]-.05*h))/(.06*h));k=np.maximum(k,.075*crotch)
    g=W[:,J('gripL')]+W[:,J('gripR')];hand=np.linalg.norm(X-r.at['wristR'],axis=1);k=np.where((g>0)|(hand<.07),.002,k)
    A=lap(Y,T,n).tocoo();off=A.row!=A.col;A=sp.csr_matrix((-A.data[off]*k[A.row[off]]*k[A.col[off]],(A.row[off],A.col[off])),(n,n));LK=sp.diags(np.asarray(A.sum(1)).ravel())-A
    M=areas(Y,T,n);lu=splu((sp.diags(M)+.5*LK).tocsc());B=W
    for _ in range(2):B=lu.solve(M[:,None]*B)
    B=np.maximum(B,0)
    # The player blends arms one way and the trunk another. Where both meet, only one joint may be at work.
    up=[J(x+s) for s in'LR' for x in('upper','fore0','fore1','fore2','grip')];arm=sm((B[:,up].sum(1)/np.maximum(B.sum(1),1e-9)-.3)/.4);on=lambda m:(m*(1-arm)+arm)[:,None]
    low=[J(x) for x in('pelvis','thighL','thighR')];B[:,up]*=on(sm((y-.672)/.115));B[:,low]*=(sm((.66-y)/.075)*(1-arm))[:,None]
    a,b=r.at['shoulderR'],r.at['elbowR'];t=(X-a)@(b-a)/((b-a)@(b-a));B[:,J('chest')]*=1-arm*sm((t-.25)/.5);B[:,J('head')]*=sm((y-.81)/.025)
    # The forearm twists in three steps. Only its first joint may meet the upper arm.
    p,q=r.at['elbowR'],r.at['wristR'];f=(X-p)@(q-p)/((q-p)@(q-p));low_=[J(x+s) for s in'LR' for x in('fore1','fore2')]
    move=B[:,low_]*(1-sm((f-.18)/.2))[:,None];B[:,low_]-=move
    for a,b in(('fore1L','fore0L'),('fore2L','fore0L'),('fore1R','fore0R'),('fore2R','fore0R')):B[:,J(b)]+=move[:,low_.index(J(a))]
    for s in'LR':
        m=B[:,J('upper'+s)]*sm((f-.02)/.16)*(X[:,0]>.12*h);B[:,J('upper'+s)]-=m;B[:,J('fore0'+s)]+=m
    B[g>0]=W[g>0];B/=np.maximum(B.sum(1,keepdims=True),1e-9);B[B<.004]=0;B/=B.sum(1,keepdims=True)
    # Half-way joints: between pelvis and thigh, and between thigh and shin.
    out=np.hstack([B,np.zeros((n,4))])
    for s,at in(('L',19),('R',21)):
        for a,b,c in((J('pelvis'),J('thigh'+s),at),(J('thigh'+s),J('shin'+s),at+1)):
            p,q=out[:,a].copy(),out[:,b].copy()
            m=np.minimum(p,q);out[:,a]-=m;out[:,b]-=m;out[:,c]+=2*m
    return out
def ribs(sex,Y,r,out,T):
    """Ribs and lats stay on the trunk when an arm goes up. The spread above gave that skin up to half of the arm, and there is no
    shoulder blade to hold it back, so his lats swung out by a third. Here everything on the trunk below the armpit belongs to
    the chest, everything on the arm to the arm, and only the fold between them shares, like the real one that stretches."""
    J=r.joints.index;h=r.h;n=len(Y);V,F,w,names,_=ref.load(sex,r,CENTRES[sex],MH);g=lambda *k:w[:,[names.index(x) for x in k]].sum(1)
    use=g('handL','handR','footL','footR','head')<.3;tree=cKDTree(np.hstack([V,normals(V,F)*.06])[use]);d,i=tree.query(np.hstack([Y,normals(Y,T)*.06]),k=4);q=1/(d+1e-3);q/=q.sum(1,keepdims=True)
    L=lap(Y,T,n).tocsr();y=Y[:,1]/h;out=out.copy()
    for s,k in((-1,'L'),(1,'R')):
        arm=(g('upper'+k,'fore'+k)[use][i]*q).sum(1);a,b=r.at['shoulder'+k],r.at['elbow'+k];t=(Y-a)@(b-a)/((b-a)@(b-a));side=Y[:,0]*s>0
        trunk=~side|((arm<.5)&(y<ARMPIT[sex]))|(np.abs(Y[:,0])<.045*h);limb=side&~trunk&(((arm>.5)&(t>.42))|(y<.60))
        free=~(trunk|limb);u=limb.astype(float);u[free]=splu(L[free][:,free].tocsc()).solve(-(L[free][:,limb]@np.ones(limb.sum())))
        u=np.clip(u,0,1)**1.8
        up=[J('upper'+k),J('fore0'+k)];now=out[:,up].sum(1);low=side*sm((.768-y)/.05);new=now*(1-low)+np.minimum(now,u)*low
        less=np.where(now>1e-9,new/np.maximum(now,1e-9),1);take=(out[:,up]*(1-less)[:,None]).sum(1);out[:,up]*=less[:,None];out[:,J('chest')]+=take
    out[out<.004]=0;return out/out.sum(1,keepdims=True)
# Where the arm leaves the trunk, as a share of the height.
ARMPIT=dict(male=.722,female=.715)
if __name__=='__main__':
    sex=sys.argv[1];r=Rig('body-grip-'+sex,Path(UP+'/data/rigs'));z=np.load(f'fit-{sex}.npz');ids=z['ids'];B=ribs(sex,z['Y'][ids],r,spread(sex,z['Y'][ids],r,r.weight[ids],z['T']),z['T'])
    _,i=cKDTree(z['P'][ids]).query(z['P']);W=B[i];np.save(f'weights-{sex}.npy',W);print(sex,'joints per point',(W>1e-3).sum(1).mean(),'was',(r.weight>1e-3).sum(1).mean())
