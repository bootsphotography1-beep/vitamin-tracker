"""Closes what is open in the skin: sews two edges that face each other, and fills the holes that are left. Adds triangles only."""
from shape import *;from scipy.sparse.csgraph import connected_components as cc
def loops(T):
    E=np.concatenate([T[:,[0,1]],T[:,[1,2]],T[:,[2,0]]]);S=set(map(tuple,E.tolist()));nx={}
    for a,b in E.tolist():
        if (b,a) not in S:nx.setdefault(b,[]).append(a)      # walks the hole so that new triangles face outwards
    out=[]
    while nx:
        path=[next(iter(nx))];at={path[0]:0}
        while True:
            v=path[-1]
            if v not in nx:nxt=None
            else:
                nxt=nx[v].pop()
                if not nx[v]:del nx[v]
            if nxt is None:break
            if nxt in at:
                i=at[nxt];L=path[i:];out.append(L)
                for u in L[1:]:at.pop(u)
                path=path[:i+1]
                if len(path)==1 and nxt not in nx:break
                continue
            at[nxt]=len(path);path.append(nxt)
    return [L for L in out if len(L)>2]
def zipper(P,A,B):
    """A strip between two loops that run opposite ways."""
    B=B[::-1];a,b=P[A],P[B];j0=np.linalg.norm(b-a[0],axis=1).argmin();B=B[j0:]+B[:j0];n,m=len(A),len(B);out=[]
    a,b=P[A+A[:1]],P[B+B[:1]];C=np.full((n+1,m+1),np.inf);C[0,0]=0;W=np.zeros((n+1,m+1),int);d=np.linalg.norm(a[:,None]-b[None],axis=2)
    for i in range(n+1):
        for j in range(m+1):
            if i and C[i-1,j]+d[i,j]<C[i,j]:C[i,j]=C[i-1,j]+d[i,j];W[i,j]=0
            if j and C[i,j-1]+d[i,j]<C[i,j]:C[i,j]=C[i,j-1]+d[i,j];W[i,j]=1
    i,j=n,m;A2,B2=A+A[:1],B+B[:1]
    while i or j:
        if W[i,j]==0:out.append((A2[i-1],A2[i],B2[j]));i-=1
        else:out.append((A2[i],B2[j],B2[j-1]));j-=1
    return out,d.min(1).mean()
def fill(P,L):
    """The triangulation of a hole with the least area."""
    n=len(L);p=P[L];C=np.zeros((n,n));K=np.zeros((n,n),int)
    for g in range(2,n):
        for i in range(n-g):
            j=i+g;k=np.arange(i+1,j);ar=np.linalg.norm(np.cross(p[k]-p[i],p[j]-p[i]),axis=1)+1e-4*(np.linalg.norm(p[k]-p[i],axis=1)+np.linalg.norm(p[k]-p[j],axis=1));c=C[i,k]+C[k,j]+ar;b=c.argmin();C[i,j]=c[b];K[i,j]=k[b]
    out=[];st=[(0,n-1)]
    while st:
        i,j=st.pop()
        if j-i<2:continue
        k=K[i,j];out.append((L[i],L[k],L[j]));st+=[(i,k),(k,j)]
    return out
def sew(P,T,log=print):
    LL=loops(T);add=[];used=set()
    for i,A in enumerate(LL):
        if i in used or len(A)<12:continue
        best=None
        for j,B in enumerate(LL):
            if j==i or j in used or not .6<len(A)/len(B)<1.7 or np.linalg.norm(P[A].mean(0)-P[B].mean(0))>.02 or set(A)&set(B):continue
            t,d=zipper(P,A,B)
            if d<.012 and (best is None or d<best[1]):best=(j,d,t)
        if best:used|={i,best[0]};add+=best[2];log('sewn',len(A),len(LL[best[0]]),'gap mm',round(1e3*best[1],2),np.round(P[A].mean(0),3))
    for i,A in enumerate(LL):
        if i in used:continue
        size=np.ptp(P[A],axis=0).max()
        add+=fill(P,A)
        if len(A)>6:log('filled',len(A),'size mm',round(1e3*size,1),np.round(P[A].mean(0),3))
    add=[t for t in add if len(set(t))==3];return np.array(add).reshape(-1,3)
if __name__=='__main__':
    for s in('male','female'):
        r=Rig('body-grip-'+s,Path(UP+'/data/rigs'));print(s);a=sew(r.rest,r.tri);T=np.concatenate([r.tri,a]);print(len(a),'added; open loops left',[len(x) for x in loops(T)])
        e=edges(T);print('shells',cc(sp.coo_matrix((np.ones(len(e)),(e[:,0],e[:,1])),(len(r.rest),)*2),False)[0])
