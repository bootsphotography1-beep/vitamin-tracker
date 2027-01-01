"""Writes the rigs with a new skin: rigs.py <sex> <out folder>"""
import json
from shape import *
from hand import mount,closed,polish
def mk3d(file,joints,parts):
    layout,o={},b''
    for k,v in parts.items():layout[k]=[len(o),len(v)];o+=v+b'\0'*(-len(v)%4)
    j=json.dumps(dict(joints=joints,layout=layout),separators=(',',':')).encode();st=-(-(8+len(j))//16)*16
    Path(file).write_bytes(b'MK3D'+int(st).to_bytes(4,'little')+j+b' '*(st-8-len(j))+o)
def write(name,P0,Y,W,out,holes):
    """P0 is the old rest of the shared skin. Hand corners keep their own places and only take the change."""
    r=Rig(name,Path(UP+'/data/rigs'));D=Y-P0;grips={r.joints.index('grip'+k):r.at['gripR'+k] for k in'LR'};W=r.weight if W is None else W
    joints=r.joints+['hipL','kneeL','hipR','kneeR'] if W.shape[1]==23 else r.joints
    start=np.concatenate([[0],np.cumsum(r.spans)]);sp_,bo,bi=[],[],[];new=r.rest+D
    for v in range(len(r.spans)):
        rows=[]
        for c in range(start[v],start[v+1]):
            b=r.bones[c]
            if b in grips:x=r.bind[c].copy();x[:3]+=x[3]*(grips[b].T@D[v]);rows.append((b,x))
        rows+=[(j,np.append(new[v]*W[v,j],W[v,j])) for j in np.nonzero(W[v]>1e-3)[0] if j not in grips]
        t=sum(x[3] for _,x in rows);rows=sorted([(b,x/t) for b,x in rows],key=lambda q:-q[1][3]);sp_.append(len(rows));bo+=[b for b,_ in rows];bi+=[x for _,x in rows]
    mk3d(out,joints,dict(**holes,spans=np.array(sp_,np.uint8).tobytes(),bones=np.array(bo,np.uint8).tobytes(),bind=np.array(bi,'<f4').tobytes()))
def write_new(r,rest,W,out,holes):
    """`rest` is the whole new skin. Hand corners are kept in the axes of their hand."""
    grips={r.joints.index('grip'+k):(r.at['gripR'+k],r.at['grip'+k]) for k in'LR'}
    joints=r.joints+['hipL','kneeL','hipR','kneeR'] if W.shape[1]==23 else r.joints;sp_,bo,bi=[],[],[]
    for v in range(len(rest)):
        rows=[]
        for j in np.nonzero(W[v]>1e-3)[0]:
            w=W[v,j];rows.append((j,np.append(((rest[v]-grips[j][1])@grips[j][0] if j in grips else rest[v])*w,w)))
        t=sum(x[3] for _,x in rows);rows=sorted([(b,x/t) for b,x in rows],key=lambda q:-q[1][3]);sp_.append(len(rows));bo+=[b for b,_ in rows];bi+=[x for _,x in rows]
    mk3d(out,joints,dict(**holes,spans=np.array(sp_,np.uint8).tobytes(),bones=np.array(bo,np.uint8).tobytes(),bind=np.array(bi,'<f4').tobytes()))
def old_indices(file):
    b=Path(file).read_bytes();st=int.from_bytes(b[4:8],'little');h=json.loads(b[8:st]);a,l=h['layout']['indices'];return b[st+a:st+a+l]
def corners(r,kept,new):
    """The same triangles in the same places, so that the muscles of every clip still fit. Dropped ones shrink to a point.
    Sewn ones come last, with corners of their own on a plain spot of the picture."""
    from PIL import Image
    g=lambda k,t:np.frombuffer(r.raw[(o:=r.header['layout'][k])[0]:o[0]+o[1]],t)
    I=g('indices',np.uint16).reshape(-1,3).copy();I[~kept]=I[~kept][:,:1];weld,uv=g('weld',np.uint16),g('uv',np.uint16).reshape(-1,2)
    im=np.asarray(Image.open(UP+f'/data/skins/{r.sex}.jpg').convert('L')).astype(float)/255;k=24;h=im.shape[0]//k;B=im[:h*k,:h*k].reshape(h,k,h,k);sd=B.std((1,3));m=B.mean((1,3));sd[np.abs(m-.93)>.03]=9
    y,x=np.unravel_index(sd.argmin(),sd.shape);spot=np.array([(x+.5)*k/im.shape[1],(y+.5)*k/im.shape[0]])
    ids,inv=np.unique(new,return_inverse=True);N=np.concatenate([I,inv.reshape(-1,3).astype(np.uint16)+len(weld)]).astype(np.uint16)
    return dict(weld=np.concatenate([weld,ids.astype(np.uint16)]).tobytes(),uv=np.concatenate([uv,np.tile((spot*65535).astype(np.uint16),(len(ids),1))]).tobytes(),indices=N.tobytes())
def plain_chest(r,Y,W,out):
    """Fades the fibre lines out of her chest in the picture: around a flat chest they still drew the shape of a bust."""
    from PIL import Image
    g=lambda k,t:np.frombuffer(r.raw[(o:=r.header['layout'][k])[0]:o[0]+o[1]],t)
    I,weld,uv=g('indices',np.uint16).reshape(-1,3),g('weld',np.uint16),g('uv',np.uint16).reshape(-1,2)/65535
    y=Y[:,1]/r.h;arm=W[:,[r.joints.index(x+s) for s in'LR' for x in('upper','fore0')]].sum(1)
    m=sm((y-.664)/.016)*sm((.790-y)/.045)*sm((Y[:,2]+.045)/.05)*sm((.55-arm)/.4)*sm((np.abs(Y[:,0])/r.h-.002)/.012);m=m[weld]
    im=Image.open(UP+f'/data/skins/{r.sex}.jpg').convert('RGB');A=np.asarray(im).astype(float);H,Wd=A.shape[:2];fade=np.zeros((H,Wd));light=np.full(3,.93*255)
    for t in I[m[I].max(1)>.01]:
        q=uv[t]*[Wd,H]-.5;lo=np.maximum(np.floor(q.min(0)).astype(int)-2,0);hi=np.minimum(np.ceil(q.max(0)).astype(int)+3,[Wd,H]);x,v=np.meshgrid(np.arange(lo[0],hi[0]),np.arange(lo[1],hi[1]))
        d=(q[1]-q[0])[0]*(q[2]-q[0])[1]-(q[1]-q[0])[1]*(q[2]-q[0])[0]
        if abs(d)<1e-9:continue
        b=((x-q[0,0])*(q[2]-q[0])[1]-(v-q[0,1])*(q[2]-q[0])[0])/d;c=((q[1]-q[0])[0]*(v-q[0,1])-(q[1]-q[0])[1]*(x-q[0,0]))/d;a=1-b-c
        # A little over the edge, so that no line stays along a seam.
        e=1.5*max(np.linalg.norm(q[1]-q[0]),np.linalg.norm(q[2]-q[1]),np.linalg.norm(q[0]-q[2]))/abs(d);inside=np.minimum(np.minimum(a,b),c)>-e
        f=np.clip(a*m[t[0]]+b*m[t[1]]+c*m[t[2]],0,1)*inside;k=fade[lo[1]:hi[1],lo[0]:hi[0]];np.maximum(k,f,out=k)
    Image.fromarray((A*(1-fade[...,None])+light*fade[...,None]).round().astype(np.uint8)).save(Path(out,f'{r.sex}.jpg'),quality=92,subsampling=0)
if __name__=='__main__':
    sex,out=sys.argv[1:3];Path(out).mkdir(parents=True,exist_ok=True)
    z=np.load(f'fit-{sex}.npz');W=np.load(f'weights-{sex}.npy')
    hands={'':np.load(f'hand-{sex}.npz')}
    # Solve finger bones around larger handles, keeping the original barbell hand.
    reference=Rig('body-grip-'+sex,Path(UP+'/data/rigs'))
    for size,radius in [('medium',.0162),('wide',.0192)]:
        S,T,hw,O=closed(sex,reference,BAR=radius)
        hands[size+'-']=dict(S=polish(S,BAR=radius),T=T,hw=hw,O=O)
    for f in Path(UP,'data/rigs').glob('*.bin'):
        if not f.stem.endswith('-'+sex):continue
        r=Rig(f.stem,Path(UP+'/data/rigs'))
        # Flat hands stay as they are. Hands that hold something close around it.
        if '-palm-' in f.stem:write(f.stem,z['P'],z['Y'],W,Path(out,f.name),corners(r,z['kept'],z['new']));continue
        for suffix,hand in hands.items():
            rest,w,kept,new=mount(sex,r,r.rest+z['Y']-z['P'],W,z['kept'],z['new'],hand)
            name=f.name.replace('-'+sex+'.bin','-'+suffix+sex+'.bin')
            write_new(r,rest,w,Path(out,name),corners(r,kept,new))
    if sex=='female':plain_chest(Rig('body-grip-'+sex,Path(UP+'/data/rigs')),z['Y'],W,out)
