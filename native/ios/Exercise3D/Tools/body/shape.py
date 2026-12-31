"""Fits the skin of the sculpt to the reference body: same corners, same picture, same joints, new shape. shape.py <sex>"""
import sys,json,numpy as np,scipy.sparse as sp;from scipy.sparse.linalg import splu;from scipy.spatial import cKDTree;from pathlib import Path
import os
UP=os.environ['MIKE_UPSTREAM'];MH=Path(os.environ['MAKEHUMAN']);sys.path[:0]=[UP+'/motions',str(Path(__file__).parent)]
from rig import Rig;from body import CENTRES;import ref
def sm(t):t=np.clip(t,0,1);return t*t*(3-2*t)
def normals(P,T):
    n=np.cross(P[T[:,1]]-P[T[:,0]],P[T[:,2]]-P[T[:,0]]);N=np.zeros_like(P)
    for k in range(3):np.add.at(N,T[:,k],n)
    return N/np.maximum(np.linalg.norm(N,axis=1,keepdims=True),1e-12)
def edges(T):return np.unique(np.sort(np.concatenate([T[:,[0,1]],T[:,[1,2]],T[:,[2,0]]]),1),axis=0)
def lap(P,T,n):
    """Cotangent weights, floored: even on slivers."""
    I=[];J=[];C=[]
    for a,b,c in((0,1,2),(1,2,0),(2,0,1)):
        u=P[T[:,a]]-P[T[:,c]];v=P[T[:,b]]-P[T[:,c]];cot=(u*v).sum(1)/np.maximum(np.linalg.norm(np.cross(u,v),axis=1),1e-12)
        cot=np.clip(cot,.05,5)/2;I+=[T[:,a],T[:,b]];J+=[T[:,b],T[:,a]];C+=[cot,cot]
    A=sp.csr_matrix((np.concatenate(C),(np.concatenate(I),np.concatenate(J))),(n,n));return sp.diags(np.asarray(A.sum(1)).ravel())-A
def areas(P,T,n):
    a=np.linalg.norm(np.cross(P[T[:,1]]-P[T[:,0]],P[T[:,2]]-P[T[:,0]]),axis=1)/6;return np.bincount(T.ravel(),np.repeat(a,3),minlength=n)+1e-9
def smoothed(X,L,M,k):
    """Implicit smoothing; k is a length squared."""
    return splu((sp.diags(M)+k*L).tocsc()).solve(M[:,None]*X)
def live(r):
    """The skin that is drawn: without the patch that lies over the female hips, and with every opening sewn."""
    from sew import sew,cc
    n=len(r.rest);e=edges(r.tri);_,l=cc(sp.coo_matrix((np.ones(len(e)),(e[:,0],e[:,1])),(n,n)),False);on=l==np.bincount(l).argmax()
    keep=on[r.tri[:,0]];T=r.tri[keep];return on,keep,sew(r.rest,T,lambda *a:None)
def chest(P,N,h,arm):
    """How much a point belongs to the chest, from 0 to 1: collarbones to lower ribs, and below the armpits also round the sides. `arm` is its share of the arm.
    Under the armpit that share is of no use: there ribs face outwards and the arm faces inwards."""
    x,y=np.abs(P[:,0])/h,P[:,1]/h;back=-.005-.105*sm((.752-y)/.03)
    return sm((x-.004)/.012)*sm((y-.664)/.014)*sm((.800-y)/.014)*sm((P[:,2]-back)/.02)*np.maximum(sm((.3-arm)/.2),sm((.748-y)/.012)*sm((.102-x)/.006)*sm((N[:,0]*np.sign(P[:,0])+.05)/.25))
def neutral(V,F,h,arm):
    """A mannequin chest: the smoothest surface between breastbone, collarbones, ribs and back takes the place of the bust."""
    n=len(V);free=chest(V,normals(V,F),h,arm)>.5;L=lap(V,F,n);A=(L@sp.diags(1/areas(V,F,n))@L).tocsr();X=V.copy()
    X[free]=splu(A[free][:,free].tocsc()).solve(-(A[free][:,~free]@V[~free]));return X
# The way back from the ordinary build to the sculpt: how much of its muscle, and how much of its fine relief.
MUSCLE=dict(male=.49,female=.55);RELIEF=dict(male=.60,female=.66)
def trained(P,h,sex):
    """Where muscle may come back. Not on the glutes, less on his thighs, and hardly at her waist, which the sculpt had far too narrow."""
    x,y,z=np.abs(P[:,0])/h,P[:,1]/h,P[:,2]
    glutes=sm((y-.43)/.03)*sm((.585-y)/.03)*sm((.0-z)/.04)*sm((.125-x)/.01);m=1-glutes
    if sex=="male":return m*(1-.45*sm((y-.30)/.05)*sm((.56-y)/.04)*sm((.125-x)/.01))
    return m*(1-.8*sm((y-.555)/.03)*sm((.70-y)/.03)*sm((.10-x)/.01))
def seat(P,h):
    """The glutes and the fold under and beside them, from 0 to 1."""
    x,y,z=np.abs(P[:,0])/h,P[:,1]/h,P[:,2]
    return sm((y-.425)/.045)*sm((.625-y)/.045)*sm((.03-z)/.06)*sm((.135-x)/.01)
def fit(sex,keep=None,log=print):
    keep=RELIEF[sex] if keep is None else keep
    r=Rig('body-grip-'+sex,Path(UP+'/data/rigs'));on,kept,new=live(r);full=r.rest;ids=np.nonzero(on)[0];to=np.cumsum(on)-1
    P=full[ids];T=to[np.concatenate([r.tri[kept],new])];Y,stay=fit_(r,P,T,r.weight[ids],sex,keep,log,len(new))
    # Corners that are not drawn any more follow the skin beside them.
    _,i=cKDTree(P).query(full);d=Y-P;return r,full,np.where(on[:,None],full+d[i],Y[i]),stay[i],ids,T,new,kept
def fit_(r,Q,T,WG,sex,keep,log,extra):
    G=len(Q)
    V,F,w,names,_=ref.load(sex,r,CENTRES[sex],MH);V=neutral(V,F,r.h,w[:,[names.index(x) for x in('upperL','upperR','foreL','foreR')]].sum(1)) if sex=='female' else V;V,F,w=ref.refine(V,F,w,n=1);skull=w[:,[names.index(x) for x in('head','footL','footR','handL','handR')]].sum(1);RN=normals(V,F)
    use=skull<.35;V,RN=V[use],RN[use]
    J=r.joints.index;W=r.weight
    L=lap(Q,T,G);M=areas(Q,T,G);h=r.h
    # What stays: head and hands (Mike's look, and the grip on the bar).
    y=Q[:,1]/h;grip=WG[:,J('gripL')]+WG[:,J('gripR')];wrist=WG[:,J('fore2L')]+WG[:,J('fore2R')]
    # Her neck was right already, his was too thick.
    low,high=(.844,.886) if sex=='male' else (.836,.876)
    # His heel of the hand follows the slimmer wrist. Her hand is a piece of its own, so there the forearm keeps its width towards it.
    p,q=r.at['elbowR'],r.at['wristR'];past=(np.abs(Q)*[1,0,0]+Q*[0,1,1]-p)@(q-p)/((q-p)@(q-p));hold=np.clip(grip*1.6,0,1)
    hold=hold*sm((past-1)/.2) if sex=='male' else np.maximum(hold,np.clip(wrist*2,0,1)*sm((past-.62)/.36))
    stay=np.maximum(sm((y-low)/(high-low))*(np.abs(Q[:,0])<.12*h),hold)
    foot=WG[:,J('footL')]+WG[:,J('footR')];stay=np.maximum(stay,sm((foot-.2)/.5)*sm((.072-y)/.035))
    base=smoothed(smoothed(Q,L,M,.013**2),L,M,.013**2);X=base.copy();X=Q*stay[:,None]+X*(1-stay[:,None])
    tree=lambda lam:cKDTree(np.hstack([V,RN*lam]))
    lam=.10;tr=tree(lam)
    for it,(al,k) in enumerate([(30,8),(10,8),(4,8),(1.5,6),(.6,4),(.25,4),(.1,4),(.05,4)]):
        N=normals(X,T);d,i=tr.query(np.hstack([X,N*lam]),k=k)
        ww=1/(d+1e-3)**2;ww/=ww.sum(1,keepdims=True);t=(V[i]*ww[...,None]).sum(1)
        gap=np.linalg.norm(t-X,axis=1);ok=np.clip((N*RN[i[:,0]]).sum(1),0,1)*np.exp(-(gap/.09)**2)
        c=(1-stay)*ok*M+1e-12;s=stay*M*50
        # Smooth the displacement, not the shape: thin-plate + membrane.
        D=X*0;Lm=L@sp.diags(1/M)@L
        A=sp.diags(c+s)+al*(1e-3*L*.3+1e-5*Lm*.3)
        D=splu(A.tocsc()).solve(c[:,None]*(t-base)+s[:,None]*(Q-base));X=base+D
        log(it,'mean gap mm',round(1e3*float((gap*(1-stay)*M).sum()/((1-stay)*M).sum()),2))
    # Then settle on the reference: slide out folds along the skin, and close the last millimetres.
    e=edges(T);A=sp.csr_matrix((np.ones(2*len(e)),(np.r_[e[:,0],e[:,1]],np.r_[e[:,1],e[:,0]])),(G,G));A=sp.diags(1/np.maximum(np.asarray(A.sum(1)).ravel(),1))@A
    go=1-stay
    # A fold is where the sculpt's skin turns away from its own smooth form. Only there it may slide, elsewhere the fibres would smear.
    fold=((normals(Q,T)*normals(smoothed(Q,L,M,.02**2),T)).sum(1)<.3).astype(float)
    from sew import loops
    n0=len(T)-extra
    for l in loops(T[:n0]):
        if len(l)>7:fold[l]=1
    for _ in range(3):fold=np.maximum(fold,.85*(A@(fold>.3).astype(float)>0)*(fold<=.3)+fold*(fold>.3))
    for _ in range(3):fold=A@fold
    for it in range(24):
        Z=X
        for _ in range(3):Z=A@Z
        N=normals(Z,T);X=X+(.6*go*np.clip(1.3*fold,0,1))[:,None]*(A@X-X)
        if it%3:continue
        d,i=tr.query(np.hstack([X,N*lam]),k=6);ww=1/(d+2e-3)**2;ww/=ww.sum(1,keepdims=True);t=(V[i]*ww[...,None]).sum(1);RNi=RN[i[:,0]]
        gap=((t-X)*RNi).sum(1);ok=sm(((N*RNi).sum(1)-.2)/.5)*np.exp(-(gap/.03)**2);mv=N*(ok*gap)[:,None]
        for _ in range(14):mv=.5*mv+.5*(A@mv)
        X=X+mv*go[:,None]
    # Anything still inside out is a fold that did not open.
    def flipped(X):
        Z=X
        for _ in range(4):Z=A@Z
        N=normals(Z,T);f=np.cross(X[T[:,1]]-X[T[:,0]],X[T[:,2]]-X[T[:,0]]);f/=np.maximum(np.linalg.norm(f,axis=1,keepdims=True),1e-12);return ((f*N[T].mean(1)).sum(1)<.15)&(go[T].min(1)>.5),N
    bad,_=flipped(X);log('inside out before',int(bad.sum()))
    for it in range(60):
        bad,N=flipped(X)
        if not bad.any():break
        m=np.zeros(G);m[T[bad]]=1
        for _ in range(3):m=np.maximum(m,.9*np.minimum(1,8*(A@m)))
        m*=go;n0_=N
        for _ in range(4):X=X+(.7*m)[:,None]*(A@X-X)
        d,i=tr.query(np.hstack([X,N*lam]),k=6);ww=1/(d+2e-3)**2;ww/=ww.sum(1,keepdims=True);t=(V[i]*ww[...,None]).sum(1);g=((t-X)*RN[i[:,0]]).sum(1);g=np.where(np.abs(g)<.02,g,0);X=X+N*(m*g*.6)[:,None]
        fold=np.maximum(fold,m)
    log('inside out',int(flipped(X)[0].sum()),'after',it)
    log('last gap mm',round(1e3*float((np.abs(gap)*go*M).sum()/(go*M).sum()),2))
    # Bring back a little of the sculpted relief, along the new skin.
    fine=Q-base;N0=normals(base,T);N1=normals(X,T);relief=(fine*N0).sum(1);relief=np.clip(relief,-.004,.004)*sm(((N0*N1).sum(1)-.6)/.3)*(1-np.clip(fold,0,1))
    # Part of the way back to the sculpt, as a soft swelling along the new skin. Folds and joints stay as they are.
    more=((base-X)*N1).sum(1)*sm(((N0*N1).sum(1)-.5)/.3)*(1-np.clip(1.5*fold,0,1))*trained(X,h,sex)
    more=smoothed(np.clip(more,-.003,.03)[:,None],lap(X,T,G),areas(X,T,G),.007**2)[:,0]
    # The hips bend most: hardly any carved lines there, or they turn into creases. Her glutes come in a little.
    hips=seat(X,h);relief=relief*(1-.85*hips);more=more*(1-.6*hips)
    trim=smoothed((hips*sm((-.05-X[:,2])/.05)*sm((-N1[:,2]-.25)/.4))[:,None],lap(X,T,G),areas(X,T,G),.02**2)[:,0]*(.008 if sex=='female' else 0)
    # Between the legs both bodies stay plain and closed.
    x,y=np.abs(X[:,0])/h,X[:,1]/h;inner=sm((.036-x)/.016)*sm((y-.40)/.03)*sm((.57-y)/.02)*sm(np.abs(N1[:,0])*2-.4)
    inner=np.maximum(inner,sm((.03-x)/.012)*sm((y-.435)/.02)*sm((.495-y)/.015))
    Y=X+N1*(((more*MUSCLE[sex]+relief*keep-trim)*(1-inner)+.003*inner*sm((.50-y)/.02))*(1-stay))[:,None]
    if sex=='female':
        # Nothing of the sculpted bust may come back on her chest: no relief, and one smooth sheet up to its edges.
        c=chest(X,normals(X,T),h,WG[:,[J(x+s) for s in'LR' for x in('upper','fore0')]].sum(1))
        for _ in range(3):c=np.maximum(c,.8*(A@c))
        Z=X
        for _ in range(3):Z=smoothed(Z,lap(Z,T,G),areas(Z,T,G),.02**2)
        # Smoothing alone would sink the chest a little; take the slow part of that back.
        d=smoothed(X-Z,lap(Z,T,G),areas(Z,T,G),.06**2);Y=Y*(1-c[:,None])+(Z+d)*c[:,None]
    Y=Q*stay[:,None]+Y*(1-stay[:,None])
    # The last few slivers that still face inwards lie down between their neighbours.
    for it in range(80):
        bad,_=flipped(Y)
        if not bad.any():break
        m=np.zeros(G,bool);m[T[bad]]=True
        if it>25:m|=(A@m.astype(float))>0
        Y=np.where(m[:,None],.2*Y+.8*(A@Y),Y)
    log('inside out at the end',int(flipped(Y)[0].sum()))
    return Y,stay
if __name__=='__main__':
    for sex in sys.argv[1:] or ['male','female']:
        r,P,Y,stay,ids,T,new,kept=fit(sex);np.savez(f'fit-{sex}.npz',P=P,Y=Y,stay=stay,ids=ids,T=T,new=new,kept=kept)
        print('moved mm: mean',1e3*np.linalg.norm(Y-P,axis=1).mean(),'max',1e3*np.linalg.norm(Y-P,axis=1).max())
