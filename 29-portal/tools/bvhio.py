import numpy as np, re
from scipy.spatial.transform import Rotation as R
def load(path):
    L=open(path).read().split('\n'); i=0
    names=[];par=[];off=[];chan=[];stack=[]
    while not L[i].strip().startswith('MOTION'):
        t=L[i].split()
        if t and t[0] in('ROOT','JOINT'):
            names.append(t[1]);par.append(stack[-1] if stack else -1);cur=len(names)-1
        elif t and t[0]=='End':
            names.append(None);par.append(stack[-1]);cur=len(names)-1
        elif t and t[0]=='{': stack.append(cur)
        elif t and t[0]=='}': stack.pop()
        elif t and t[0]=='OFFSET':
            off.append([float(x) for x in t[1:4]])
        elif t and t[0]=='CHANNELS':
            chan.append((cur,t[2:]))
        i+=1
    nf=int(L[i+1].split()[1]); dt=float(L[i+2].split()[2])
    data=np.array([[float(x) for x in l.split()] for l in L[i+3:i+3+nf]])
    return dict(names=names,par=np.array(par),off=np.array(off),chan=chan,data=data,dt=dt)
def fk(b):
    n=len(b['names']);F=len(b['data'])
    rot=[R.identity(F)]*n; pos=np.zeros((F,n,3)); gr=[None]*n
    c=0; loc={}
    for j,ch in b['chan']:
        d=b['data'][:,c:c+len(ch)];c+=len(ch)
        p=np.tile(b['off'][j],(F,1)); order=''; ang=[]
        for k,name in enumerate(ch):
            if name.endswith('position'): p[:,'XYZ'.index(name[0])]=d[:,k]
            else: order+=name[0]; ang.append(d[:,k])
        loc[j]=(p,R.from_euler(order,np.stack(ang,1),degrees=True))
    for j in range(n):
        p,r=loc.get(j,(np.tile(b['off'][j],(F,1)),R.identity(F)))
        if b['par'][j]<0: gr[j]=r;pos[:,j]=p
        else:
            q=b['par'][j];gr[j]=gr[q]*r;pos[:,j]=pos[:,q]+gr[q].apply(p)
    return pos,gr
