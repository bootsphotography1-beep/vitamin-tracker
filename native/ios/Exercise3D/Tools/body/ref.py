"""The reference: an average, trained adult from the CC0 MakeHuman body, stood on our skeleton."""
import json,re,numpy as np
from pathlib import Path
def load(sex,rig,cent,folder=Path("mh"),muscle=None,heavy=None,hand=False):
    """With `hand` it also returns the body as it was before it was stood on our skeleton, its joints and its hand weights."""
    muscle=muscle or(.86 if sex=="male" else .92);heavy=heavy or(.42 if sex=="male" else .12)
    V=[];F=[];g='';groups={}
    for l in open(folder/'base.obj'):
        if l.startswith('v '):V.append([float(x) for x in l.split()[1:4]])
        elif l.startswith('g '):g=l.split()[1]
        elif l.startswith('f '):
            f=[int(x.split('/')[0])-1 for x in l.split()[1:]];groups.setdefault(g,[]).append(f)
    V=np.array(V);body=groups['body']
    def add(name,k):
        for l in open(folder/f'{name}.target'):
            if l[0]=='#' or not l.strip():continue
            i,x,y,z=l.split();V[int(i)]+=k*np.array([float(x),float(y),float(z)])
    for e in('caucasian','asian','african'):add(f'{e}-{sex}-young',1/3)
    m=(muscle-.5)*2; u=f'universal-{sex}-young-'
    # Bilinear between average and full, for muscle and for weight.
    for a,ka in(('averagemuscle',1-m),('maxmuscle',m)):
        for b,kb in(('averageweight',1-abs(heavy)),('maxweight' if heavy>0 else 'minweight',abs(heavy))):add(f'{u}{a}-{b}',ka*kb)
    sk=json.load(open(folder/'default.mhskel'));W=json.load(open(folder/'default_weights.mhw'))['weights']
    J=lambda n:V[sk['joints'][n+'____head']].mean(0)
    used=np.unique([i for f in body for i in f]);h=np.ptp(V[used,1]);s=rig.h/h
    lowest=V[used,1].min();V=(V-[0,lowest,0])*s
    group={}
    for b in W:
        k=('R' if b.endswith('.L') else 'L')
        n=b.split('.')[0]
        t=('upper'+k if n.startswith('upperarm') else 'fore'+k if n.startswith('lowerarm') else 'hand'+k if re.match('wrist|finger|metacarp',n) else
           'thigh'+k if n.startswith('upperleg') else 'shin'+k if n.startswith('lowerleg') else 'foot'+k if re.match('foot|toe',n) else
           'clav'+k if re.match('clavicle|shoulder',n) else 'neck' if n.startswith('neck') else
           'torso' if re.match('spine|root|pelvis|breast',n) else 'head')
        group.setdefault(t,[]).append(b)
    names=list(group);w=np.zeros((len(V),len(names)))
    for i,t in enumerate(names):
        for b in group[t]:
            a=np.array(W[b]);w[a[:,0].astype(int),i]+=a[:,1]
    w/=np.maximum(w.sum(1,keepdims=True),1e-9)
    A=dict(rig.at)
    for sd,k in((-1,'L'),(1,'R')):
        for n in('hip','knee','ankle'):A[n+k]=np.array(cent[n])*[sd,1,1]
    A['neck']=np.array(cent['neck'])
    B={}
    for k,m_ in(('R','L'),('L','R')):
        for n,b in(('hip','upperleg01'),('knee','lowerleg01'),('ankle','foot'),('shoulder','upperarm01'),('elbow','lowerarm01'),('wrist','wrist')):B[n+k]=J(f'{b}.{m_}')
    B['neck']=J('neck01');B['head']=J('head')
    report={k:(np.round(B[k],3).tolist(),np.round(A[k],3).tolist()) for k in B if k in A}
    def seg(a,b):
        """Turns a bone onto ours and stretches it along its own length only."""
        p,q,P,Q=B[a],B[b],A[a],A[b];d,D=q-p,Q-P;l,L=np.linalg.norm(d),np.linalg.norm(D);d,D=d/l,D/L
        v=np.cross(d,D);c=d@D;K=np.array([[0,-v[2],v[1]],[v[2],0,-v[0]],[-v[1],v[0],0]]);R=np.eye(3)+K+K@K/(1+c)
        return lambda X:P+((X-p)+np.outer((X-p)@d,d)*(L/l-1))@R.T
    hb,ha=(B['hipL']+B['hipR'])/2,(A['hipL']+A['hipR'])/2
    ky=(A['neck'][1]-ha[1])/(B['neck'][1]-hb[1])
    def torso(X):
        t=(X[:,1]-hb[1])/(B['neck'][1]-hb[1]);tt=np.clip(t,0,1)[:,None]
        o=X.copy();o[:,1]=ha[1]+t*(A['neck'][1]-ha[1])
        dz=(ha[2]-hb[2])*(1-tt)+(A['neck'][2]-B['neck'][2])*tt;o[:,2]+=dz[:,0];return o
    T={'torso':torso}
    for k in'LR':
        T['upper'+k]=seg('shoulder'+k,'elbow'+k);T['fore'+k]=seg('elbow'+k,'wrist'+k);T['hand'+k]=T['fore'+k]
        T['thigh'+k]=seg('hip'+k,'knee'+k);T['shin'+k]=seg('knee'+k,'ankle'+k)
        T['foot'+k]=(lambda d:lambda X:X+d)(A['ankle'+k]-B['ankle'+k])
        d=A['shoulder'+k]-torso(B['shoulder'+k][None])[0];T['clav'+k]=(lambda d:lambda X:torso(X)+d*.8)(d)
    T['neck']=T['head']=lambda X:X+(A['neck']-B['neck'])
    O=sum(w[:,[i]]*T[t](V) for i,t in enumerate(names))
    # Mike carries his head further back than the reference, so its neck leans back to meet it.
    ease=lambda t:np.clip(t,0,1)**2*(3-2*np.clip(t,0,1))
    O[:,2]-=(.020 if sex=='male' else .027)*ease((O[:,1]/rig.h-.70)/.14)*(1-ease((np.abs(O[:,0])/rig.h-.02)/.13))
    tri=np.array([[f[0],f[j],f[j+1]] for f in body for j in range(1,len(f)-1)])
    ids,inv=np.unique(tri,return_inverse=True)
    # A plain mannequin chest, as in a chart.
    e=np.unique(np.sort(np.concatenate([tri[:,[0,1]],tri[:,[1,2]],tri[:,[2,0]]]),1),axis=0)
    for sd in(-1,1):
        m=(O[:,0]*sd>.03*rig.h)&(O[:,0]*sd<.09*rig.h)&(O[:,1]>.68*rig.h)&(O[:,1]<.78*rig.h);m&=np.isin(np.arange(len(O)),ids);tip=O[np.nonzero(m)[0][O[m,2].argmax()]]
        k=np.clip(1.6-np.linalg.norm(O-tip,axis=1)/.022,0,1)[:,None]
        for _ in range(25):
            S=np.zeros_like(O);c=np.zeros(len(O));np.add.at(S,e[:,0],O[e[:,1]]);np.add.at(S,e[:,1],O[e[:,0]]);np.add.at(c,e.ravel(),1);O=O+.5*k*(S/np.maximum(c,1)[:,None]-O)
    if hand:
        bones=[b for b in W if b.endswith('.L') and re.match('finger',b)];fw=np.zeros((len(V),len(bones)))
        for i,b in enumerate(bones):
            a=np.array(W[b]);fw[a[:,0].astype(int),i]=a[:,1]
        return O[ids],inv.reshape(-1,3),w[ids],names,V[ids],bones,fw[ids],{b:(J(b),V[sk['joints'][b+'____tail']].mean(0)) for b in bones+['wrist.L']}
    return O[ids],inv.reshape(-1,3),w[ids],names,report
def refine(V,F,W=None,n=1):
    """Loop subdivision, so that the reference is smooth."""
    for _ in range(n):
        E=np.sort(np.concatenate([F[:,[0,1]],F[:,[1,2]],F[:,[2,0]]]),1);O=np.concatenate([F[:,2],F[:,0],F[:,1]])
        U,inv,cnt=np.unique(E,axis=0,return_inverse=True,return_counts=True);inv=inv.ravel();N=len(V)
        def go(X):
            mid=(X[U[:,0]]+X[U[:,1]])*.5;opp=np.zeros((len(U),X.shape[1]));np.add.at(opp,inv,X[O])
            in_=cnt==2;m=mid.copy();m[in_]=mid[in_]*.75+opp[in_]*.125
            d=np.bincount(U.ravel(),minlength=N);S=np.zeros_like(X);np.add.at(S,U[:,0],X[U[:,1]]);np.add.at(S,U[:,1],X[U[:,0]])
            b=(5/8-(3/8+np.cos(2*np.pi/np.maximum(d,3))/4)**2)/np.maximum(d,1);edge=np.zeros(N,bool);edge[U[~in_].ravel()]=True
            X2=X*(1-d*b)[:,None]+S*b[:,None];X2[edge]=X[edge];return np.concatenate([X2,m])
        nf=len(F);a,b,c=(inv[:nf]+N,inv[nf:2*nf]+N,inv[2*nf:]+N)
        V=go(V);W=go(W) if W is not None else None
        F=np.concatenate([np.stack(x,1) for x in((F[:,0],a,c),(F[:,1],b,a),(F[:,2],c,b),(a,b,c))])
    return (V,F,W) if W is not None else (V,F)
