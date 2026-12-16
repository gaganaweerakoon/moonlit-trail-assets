"""Offline illustration assembly, not game or generation runtime."""
from pathlib import Path
from PIL import Image,ImageDraw,ImageOps
import numpy as np,json
R=Path(__file__).resolve().parents[1]; P=R/'previews'; M=R/'metadata'; T=R/'textures'
doc=json.loads((M/'environment_manifest.json').read_text()); D={a['id']:a for a in doc['assets']}
I={n:Image.open(R/a['file']).convert('RGBA') for n,a in D.items()}
roadY=1040; high=1200; playScale=.88
def scale(im,w,h):return im.resize((max(1,round(w)),max(1,round(h))),Image.Resampling.LANCZOS)
def recolor(im,f):
    a=np.array(im).astype(float);a[:,:,:3]*=f;return Image.fromarray(np.clip(a,0,255).astype('uint8'))
plans=[
dict(name='lantern_market',blocks=[(70,'wide',1),(1230,'small',1)],route='market lane'),
dict(name='stacked_houses',blocks=[(120,'small',2),(1260,'small',1)],route='two-floor exterior'),
dict(name='bridge_edge',blocks=[(60,'small',1),(850,'wide',1)],route='village to forest'),
]
def compose(assign):
    width=2048*len(assign); out=Image.new('RGBA',(width,high)); diag=[]
    def put(n,x,y,w=None,h=None,tint=None,flip=False):
        if n not in I:return
        a=I[n]
        if w or h:a=scale(a,w or a.width,h or a.height)
        if tint:a=recolor(a,tint)
        if flip:a=ImageOps.mirror(a)
        out.alpha_composite(a,(round(x),round(y)))
    def band(n,y,w=None,h=None,tint=None):
        if n not in I:return
        w=w or I[n].width
        for x in range(0,width,w):put(n,x,y,w,h,tint)
    band('sky_night_base',0,1920,high);band('stars_overlay',6)
    put('moon_full',1000,6,182,182)
    band('mountains_far',219,1920,559);band('mountains_mid',397,1920,536);band('forest_far',606,1920,465);band('village_silhouette_far',683,1480,265,tint=(.51,.67,.85))
    for idx,p in enumerate(assign):
        off=idx*2048
        for bj,(local,sz,floors) in enumerate(p['blocks']):
            x=off+local; bn='wall_'+sz; rn='roof_'+sz; wa=D[bn]['size'][0]*playScale; wh=450*playScale; rh=215*playScale
            bodyTint=(.75,.79,.92) if bj%2 else (.86,.86,.99)
            for f in range(floors):
                base=roadY-f*wh
                put(bn,x,base-wh,wa,wh,bodyTint)
                slots=[.12,.52,.76] if sz=='wide' else [.07,.64]
                if f==0:
                    dx=x+wa*(.35 if sz=='wide' else .36)
                    if bj==1: ImageDraw.Draw(out).rectangle([round(dx+19),round(base-309),round(dx+173),round(base-17)],fill='#111823')
                    put('door_open' if bj==1 else 'door_closed',dx,base-329,194,329,tint=(.69,.73,.82))
                    if bj==1:
                        # A dark recess is its own plane behind the open doorway, not a baked wall detail.
                        # The isolated open frame remains viewable separately in the kit.
                        pass
                    diag.append(dict(kind='door interaction',p=[round(dx+97),round(base)]))
                    for sl in slots[:(-1 if sz=='wide' else 2)]:
                        xx=x+wa*sl
                        put('window_shoji',xx,base-251,189,140,tint=(.90,.74,.50))
                        if 'warm_window_glow' in I:put('warm_window_glow',xx+23,base-242,142,119)
                else:
                    for sl in slots:
                        put('window_shoji',x+wa*sl,base-275,184,132,tint=(.87,.74,.50))
                    put('balcony',x+wa*.20,base-110,403,127,tint=(.78,.80,.90))
                    if 'ladder' in I:
                        lx=x+wa-61;put('ladder',lx,base-14,93,wh+16,tint=(.84,.84,.92));diag.append(dict(kind='ladder',segment=[[round(lx+46),round(base-12)],[round(lx+46),roadY]]))
            roofLeft=x-53; roofTop=roadY-floors*wh-rh+12
            sw=wa+106; put(rn,roofLeft,roofTop,sw,rh,tint=(.76,.83,1))
            seg=D[rn]['suggested_collision']['one_way_segment']; ow,oh=D[rn]['size']
            ridge=[[round(roofLeft+px*sw/ow),round(roofTop+py*rh/oh)] for px,py in seg]
            diag.append(dict(kind='roof ridge / ledges',segment=ridge))
            for lx in [x+35,x+wa-100]:
                put('lantern_glow',lx-53,roadY-364,168,168)
                put('lantern_unlit',lx,roadY-313,54,80,tint=(1.19,1.07,.95))
            if 'crate' in I:put('crate',x+24,roadY-100,106,100,tint=(.78,.8,.91))
        # Street times: these modules repeat with stable joins, independent of the building placement.
        for t in range(8):
            n='stone_road'
            if p['name']=='bridge_edge' and (len(assign)==1 or idx==len(assign)-1):
                if t==6:n='transition_village_forest'
                if t==7:n='forest_ground'
            put(n,off+t*256,roadY,256,256,tint=(.83,.87,.96))
        # Front props are composited separately from both play surfaces and distance vegetation.
        if 'fence' in I:put('fence',off+890,roadY-109,290,109,tint=(.74,.79,.87))
        if p['name']=='bridge_edge' and 'bridge' in I:put('bridge',off+548,roadY-118,402,117,tint=(.82,.83,.95))
        if 'cedar_foreground' in I:put('cedar_foreground',off+1884,roadY-510,178,510,tint=(.60,.69,.78))
        if 'bamboo_cluster' in I and p['name']=='bridge_edge':put('bamboo_cluster',off+1792,roadY-560,192,560,tint=(.64,.76,.86),flip=True)
        if 'maple_foreground' in I:put('maple_foreground',off,0,233,125,tint=(.74,.81,.91))
        diag.append(dict(kind='ground',segment=[[off,roadY],[off+2048,roadY]]))
    band('ground_mist',825)
    return out,diag
def save(i,f,maxw=None):
    if maxw and i.width>maxw:i=scale(i,maxw,maxw*i.height/i.width)
    i.convert('RGB').save(P/f,quality=91,subsampling=0)
for p in plans:
 a,b=compose([p]); save(a,p['name']+'.jpg',1920)
a,diag=compose([plans[0],plans[1],plans[0],plans[2]])
save(a,'continuous_four_sections.jpg',6000)
d=a.copy(); q=ImageDraw.Draw(d)
for g in diag:
 if 'segment' in g:
    s=g['segment'];q.line([tuple(s[0]),tuple(s[1])],fill='#70fa9c' if g['kind']!='ladder' else '#82d6ff',width=6)
    for x,y in s:q.ellipse((x-8,y-8,x+8,y+8),fill='#ffdd78')
 else:
    x,y=g['p'];q.rectangle((x-9,y-21,x+9,y),outline='#fbd876',width=4)
for x in range(2048,d.width,2048):q.line([(x,0),(x,high)],fill='#ed9d55',width=4)
save(d,'continuous_four_sections_collision_overlay.jpg',6000)
(M/'qa_layouts.json').write_text(json.dumps(dict(note='Offline scene samples only, not fixed-level or engine data. Collision and join positions are suggestions.',widths=[2048]*4,section_count=4,layouts=plans,annotations=diag),indent=2))
