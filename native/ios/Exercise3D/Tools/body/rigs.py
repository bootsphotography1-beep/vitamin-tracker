"""Writes the rigs with a new skin: rigs.py <sex> <out folder>"""
import json
from shape import *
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
if __name__=='__main__':
    sex,out=sys.argv[1:3];Path(out).mkdir(parents=True,exist_ok=True)
    z=np.load(f'fit-{sex}.npz');W=np.load(f'weights-{sex}.npy')
    for f in Path(UP,'data/rigs').glob('*.bin'):
        if f.stem.endswith('-'+sex):write(f.stem,z['P'],z['Y'],W,Path(out,f.name),corners(Rig(f.stem,Path(UP+'/data/rigs')),z['kept'],z['new']))
