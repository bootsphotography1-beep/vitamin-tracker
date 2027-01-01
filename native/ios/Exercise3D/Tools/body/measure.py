"""Tape measure for both bodies, before and after. A girth is the convex hull of a slice."""
import numpy as np;from scipy.spatial import ConvexHull
def cut(P,T,o,n,keep):
    d=(P-o)@n;out=[]
    for a,b in((0,1),(1,2),(2,0)):
        i,j=T[:,a],T[:,b];m=(d[i]*d[j]<0)&keep[i]&keep[j];t=d[i][m]/(d[i][m]-d[j][m]);out.append(P[i][m]+(P[j][m]-P[i][m])*t[:,None])
    return np.concatenate(out)
def tape(P,T,o,n,keep):
    n=n/np.linalg.norm(n);X=cut(P,T,o,n,keep);u=np.cross(n,[0,0,1.]);u/=np.linalg.norm(u);v=np.cross(n,u);q=np.stack([X@u,X@v],1);return 100*ConvexHull(q).area
def all(P,T,W,joints,at,c,h):
    J=joints.index;arm=sum(W[:,J(j)] for j in joints if j.startswith(('upper','fore','grip')));Y=np.array([0,1.,0])
    leg=P[:,0]>0;o={}
    trunk=arm<.35
    g=lambda y:tape(P,T,np.array([0,y,0]),Y,trunk)
    o['chest']=max(g(h*x) for x in np.arange(.70,.76,.005));o['waist']=min(g(h*x) for x in np.arange(.60,.67,.005));o['hips']=max(g(h*x) for x in np.arange(.47,.55,.005))
    hip,kn,an=np.array(c['hip']),np.array(c['knee']),np.array(c['ankle']);d=kn-hip
    lg=leg&(arm<.35);o['thigh']=max(tape(P,T,hip+d*t,d,lg) for t in np.arange(.22,.5,.03));o['knee']=tape(P,T,kn,Y,lg);o['calf']=max(tape(P,T,kn+(an-kn)*t,an-kn,lg) for t in np.arange(.15,.5,.03));o['ankle']=min(tape(P,T,kn+(an-kn)*t,an-kn,lg) for t in np.arange(.7,.95,.03))
    s,e,w=at['shoulderR'],at['elbowR'],at['wristR'];ar=leg&(arm>.5)
    o['upper arm']=max(tape(P,T,s+(e-s)*t,e-s,ar) for t in np.arange(.5,.75,.05));o['forearm']=max(tape(P,T,e+(w-e)*t,w-e,ar) for t in np.arange(.12,.45,.05))
    o['neck']=min(tape(P,T,np.array([0,h*x,0]),Y,np.abs(P[:,0])<.1*h) for x in np.arange(.835,.865,.005))
    big=np.abs(P[:,0])[(P[:,1]>.74*h)&(P[:,1]<.82*h)].max();o['shoulder breadth']=200*big
    b=(arm<.35)&(P[:,1]>.46*h)&(P[:,1]<.56*h);o['hip depth']=100*np.ptp(P[b,2])
    return o
if __name__=='__main__':
    import sys;from shape import *
    for sex in('male','female'):
        r=Rig('body-grip-'+sex,Path(UP+'/data/rigs'));z=np.load(f'fit-{sex}.npz');a,b=(all(P,r.tri,r.weight,r.joints,r.at,CENTRES[sex],r.h) for P in(r.rest,z['Y']))
        for P,T,o in((r.rest,r.tri,a),(z['Y'],z['ids'][z['T']],b)):
            v=np.einsum('ij,ij->i',P[T[:,0]],np.cross(P[T[:,1]],P[T[:,2]])).sum()/6;o['litres']=1e3*v;o['kg per m2']=1010*v/r.h**2
        print(f'{sex:18}{"sculpt":>8}{"now":>8}   cm, unless named');[print(f'  {k:16}{a[k]:8.1f}{b[k]:8.1f}') for k in a]
