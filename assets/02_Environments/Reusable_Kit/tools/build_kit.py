from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageOps
import numpy as np
import json, math
R=Path(__file__).resolve().parents[1]; S=R/'sources'; O=R/'textures'; P=R/'previews'; M=R/'metadata'
for p in [O,P,M]:p.mkdir(exist_ok=True)
A={}; D={}; V={}
def load(s): return Image.open(S/(s+'_source.webp')).convert('RGB')
def key(im):
    a=np.array(im).astype(float); r,g,b=a.transpose(2,0,1)
    strength=np.minimum(r,b)-g
    alpha=np.clip((115-strength)/80,0,1)
    pix=alpha<.995
    # Suppress residual pink at partially-transparent keyed edges.
    cap=g+35
    a[:,:,0]=np.where(pix,np.minimum(r,cap),r)
    a[:,:,2]=np.where(pix,np.minimum(b,cap),b)
    out=Image.fromarray(np.dstack([a,alpha*255]).astype('uint8'))
    box=out.getchannel('A').point(lambda p: 255 if p>100 else 0).getbbox()
    if not box: raise RuntimeError('No foreground in keyed image')
    return out.crop(box)
def add(name,im,category,source,*,pivot=None,mirror=False,collision=None,sockets=None,tiling=None,parallax=1,blend='normal'):
    w,h=im.size; A[name]=im
    im.save(O/(name+'.png'),optimize=True)
    d=dict(id=name,file='textures/'+name+'.png',size=[w,h],pivot=pivot if pivot is not None else [w//2,h],category=category,source=source,mirror_x=mirror, suggested_collision=collision,sockets=sockets or {},repeat_x=tiling,parallax=parallax,blend=blend,alpha=('translucent' if im.convert('RGBA').getchannel('A').getextrema()[0]<255 else 'opaque'))
    if w*h*4: d['decoded_rgba_bytes']=w*h*4
    D[name]=d
    return im
def size(im,w,h): return im.resize((w,h),Image.Resampling.LANCZOS)
def native(im,h,maxw=2048): return size(im,min(maxw,round(im.width*h/im.height)),h)
def atlas(src,nx,ny):
    a=load(src);w,h=a.size
    return [a.crop((round(i*w/nx),round(j*h/ny),round((i+1)*w/nx),round((j+1)*h/ny))) for j in range(ny) for i in range(nx)]
def gain(im,levels):
    a=np.array(im.convert('RGBA')); a[:,:,:3]=np.clip(a[:,:,:3]*np.asarray(levels),0,255);return Image.fromarray(a)
def cyclic(im,band=46):
    # Move the raw outer discontinuity to the interior and blend a border patch there.
    a=np.array(im.convert('RGBA')).astype(float); h,w,_=a.shape; n=w//2
    v=np.roll(a,n,axis=1);band=min(band,n//2)
    for k in range(-band,band):
        pos=n+k; t=(k+band)/(2*band-1)
        left=a[:,-band+round((k+band)*.48)]; right=a[:,round((k+band)*.48)]
        s=t*t*(3-2*t); v[:,pos]=(1-s)*left+s*right
    # Equalize the outermost pair for exact adjacent-repeat joins with a short taper.
    e=(v[:,0].copy()+v[:,-1].copy())*.5
    for k in range(4):
        t=1-k/4
        v[:,k]=v[:,k]*(1-t)+e*t;v[:,-1-k]=v[:,-1-k]*(1-t)+e*t
    out=Image.fromarray(v.astype('uint8'))
    assert np.array_equal(np.array(out)[:,0],np.array(out)[:,-1])
    return out
wall=key(load('wall')); roof=key(load('roof'))
for n,w,bays in [('small',850,3),('wide',1370,5)]:
    fac=wall if bays==5 else wall.crop((round(wall.width*.20),0,round(wall.width*.80),wall.height))
    add('wall_'+n,size(fac,w,450),'architecture','wall_source.webp',sockets={'roof_seat':[w//2,6],'stack_next_floor':[w//2,0],'door_plane_y':450},mirror=True)
    r=size(roof,w+114,215)
    alpha=np.array(r.getchannel('A'))
    xx=np.array([int((w+114)*.19),int((w+114)*.81)])
    yy=[int(np.flatnonzero(alpha[:,x]>175).min()) for x in xx]
    add('roof_'+n,r,'architecture','roof_source.webp',mirror=True,collision={'one_way_segment':[[int(xx[0]),yy[0]],[int(xx[1]),yy[1]]]},sockets={'ledge_left':[int(xx[0]),yy[0]],'ledge_right':[int(xx[1]),yy[1]],'wall_seat':[(w+114)//2,204]})
if (S/'props_source.webp').exists():
    names=['door_closed','window_shoji','door_open','balcony','ladder','lantern_unlit']
    dims=[(221,374),(305,191),(221,374),(455,145),(106,448),(67,102)]
    for n,px,cell in zip(names,dims,atlas('props',3,2)):
        im=key(cell); add(n,size(im,*px),'attachment','props_source.webp',mirror=n!='lantern_unlit',sockets=({'climb_top':[px[0]//2,8],'climb_bottom':[px[0]//2,px[1]-8]} if n=='ladder' else {'interaction':[px[0]//2,px[1]-8]} if n.startswith('door') else {'hang':[px[0]//2,0]} if n=='lantern_unlit' else {}),collision={'one_way_segment':[[0,px[1]-18],[px[0],px[1]-18]]} if n=='balcony' else None)
if (S/'nature_source.webp').exists():
    specs=[('cedar_foreground',None,660),('bamboo_cluster',None,575),('maple_foreground',None,233),('crate',None,110),('fence',320,115),('bridge',512,118)]
    for (n,w,h),cell in zip(specs,atlas('nature',3,2)):
        im=key(cell); cut=size(im,w,h) if w else native(im,h)
        bw,bh=cut.size
        body=dict()
        if n=='bridge':
            alpha=np.asarray(cut.getchannel('A'));ends=[]
            for bx in (int(bw*.20),int(bw*.80)):
                yy=np.flatnonzero(alpha[:,bx]>175);ends.append([bx,int(yy.min())])
            body={'collision':{'one_way_segment':ends},'sockets':{'left':ends[0],'right':ends[1]}}
        add(n,cut,'traversal' if n=='bridge' else 'foreground' if n in ('cedar_foreground','bamboo_cluster','maple_foreground') else 'prop','nature_source.webp',mirror=True,**body)
if (S/'terrain_source.webp').exists():
    for n,cell in zip(['stone_road','forest_ground','cliff_rock','timber'],atlas('terrain',2,2)):
        im=cell.crop((12,12,cell.width-12,cell.height-12))
        tile=cyclic(size(im,256,256),32)
        add(n,tile,'terrain','terrain_source.webp',tiling=256,mirror=True,collision={'surface_y':0} if n in ('stone_road','forest_ground') else None,sockets={'left':[0,0],'right':[256,0]})
    stone=np.array(A['stone_road']).astype(float); dirt=np.array(A['forest_ground']).astype(float)
    u=np.linspace(0,1,256)[None,:,None];u=u*u*(3-2*u); x=Image.fromarray((stone*(1-u)+dirt*u).astype('uint8'))
    assert np.array_equal(np.array(x)[:,0],np.array(A['stone_road'])[:,-1]) and np.array_equal(np.array(x)[:,-1],np.array(A['forest_ground'])[:,0])
    add('transition_village_forest',x,'transition','terrain_source.webp',mirror=False,collision={'surface_y':0},sockets={'left':'stone_road','right':'forest_ground'})
    add('transition_forest_village',ImageOps.mirror(x),'transition','terrain_source.webp',mirror=False,collision={'surface_y':0},sockets={'left':'forest_ground','right':'stone_road'})
    for n,w in [('short',256),('medium',512),('long',768)]:
        beam=Image.new('RGBA',(w,68)); t=size(A['timber'],256,68)
        for bx in range(0,w,256):beam.alpha_composite(t,(bx,0))
        d=ImageDraw.Draw(beam);d.line([(0,0),(w,0)],fill='#b19771',width=4);d.line([(0,63),(w,63)],fill='#302c2a',width=5)
        add('platform_'+n,beam,'traversal','terrain_source.webp',mirror=True,tiling=w,collision={'one_way_segment':[[0,0],[w,0]]},sockets={'ledge_left':[0,4],'ledge_right':[w-1,4]})
    add('cliff_section',size(A['cliff_rock'],256,512),'terrain','terrain_source.webp',tiling=256,mirror=True,collision={'solid_rect':[0,0,256,512]})
if (S/'biome_source.webp').exists() and 'forest_ground' in A:
    for n,cell in zip(['cave_floor','river_bank','bamboo_ground','shrine_stone_floor'],atlas('biome',2,2)):
        x=cell.crop((12,12,cell.width-12,cell.height-12))
        add(n,cyclic(size(x,256,256),32),'terrain','biome_source.webp',tiling=256,mirror=True,collision={'surface_y':0},sockets={'left':[0,0],'right':[256,0]})
    edges=[('forest','mountain','forest_ground','cliff_rock'),('mountain','cave','cliff_rock','cave_floor'),('forest','bamboo','forest_ground','bamboo_ground'),('village','river','stone_road','river_bank'),('river','mountain','river_bank','cliff_rock'),('mountain','shrine','cliff_rock','shrine_stone_floor')]
    for l,r,ln,rn in edges:
        # These level joins are independent ground material transitions, not prebuilt gates or maps.
        left,right=np.asarray(A[ln]),np.asarray(A[rn]); t=np.linspace(0,1,256)[None,:,None];t=t*t*(3-2*t)
        join=Image.fromarray((left*(1-t)+right*t).astype('uint8'))
        assert np.array_equal(np.asarray(join)[:,0],left[:,-1]) and np.array_equal(np.asarray(join)[:,-1],right[:,0])
        n='transition_'+l+'_'+r;add(n,join,'transition','biome_source.webp + terrain_source.webp',collision={'surface_y':0},sockets={'left':ln,'right':rn})
        n='transition_'+r+'_'+l;add(n,ImageOps.mirror(join),'transition','biome_source.webp + terrain_source.webp',collision={'surface_y':0},sockets={'left':rn,'right':ln})
if (S/'landmarks_source.webp').exists():
    specs=[('cave_entrance',706,520),('shrine_torii',680,550),('wooden_stairs',450,285),('rock_ledge',480,137),('village_silhouette_far',1030,235),('river_surface',1024,180)]
    for (n,w,h),cell in zip(specs,atlas('landmarks',3,2)):
        img=size(key(cell),w,h); r={}
        if n in ('rock_ledge','wooden_stairs'):
            alpha=np.asarray(img.getchannel('A')); xs=range(round(w*.12),round(w*.89),max(1,w//14))
            track=[[x,int(np.flatnonzero(alpha[:,x]>160).min())] for x in xs if (alpha[:,x]>160).any()]
            if n=='wooden_stairs': track=[[15,252],[91,250],[209,151],[270,144],[367,59],[426,53]] # visible treads, not handrail
            if track:r=dict(collision={'suggested_surface_profile':track},sockets={'left':track[0],'right':track[-1]})
        if n in ('river_surface','village_silhouette_far'):
            img=cyclic(img,50); r=dict(tiling=w,parallax=1 if n=='river_surface' else .4)
        if n=='cave_entrance':r=dict(sockets={'portal_center':[w//2,round(h*.88)]})
        add(n,img,'traversal' if n in ('rock_ledge','wooden_stairs','cave_entrance') else 'scenery','landmarks_source.webp',mirror=n in ('rock_ledge','wooden_stairs','river_surface'),**r)
if (S/'parallax_source.webp').exists():
    for n,c,y,par in zip(['mountains_far','mountains_mid','forest_far'],atlas('parallax',1,3),[480,460,370],[.08,.15,.25]):
        a=cyclic(size(key(c),1920,y),84)
        add(n,a,'parallax','parallax_source.webp',tiling=1920,parallax=par,mirror=True)
# Independent authored effects. Shapes intentionally have no hard outline and no collision.
def gradient(colors,w,h):
    a=np.empty((h,w,4),np.uint8)
    for yi in range(h):
        t=yi/(h-1); rgb=[int(np.interp(t,[0,.56,1],[colors[0][k],colors[1][k],colors[2][k]])) for k in range(3)]
        a[yi,:,:3]=rgb;a[yi,:,3]=255
    return Image.fromarray(a)
add('sky_night_base',gradient([(8,15,32),(21,40,71),(48,62,90)],1920,1080),'parallax','authored gradient',parallax=.02,tiling=1920)
yy,xx=np.mgrid[:256,:256]; rr=np.hypot(xx-128,yy-128); m=np.clip((82-rr)*1.4,0,1)
rng=np.random.default_rng(176)
cloud=np.array(Image.fromarray(rng.integers(0,255,(24,24),dtype=np.uint8)).resize((256,256),Image.Resampling.BICUBIC))
shade=np.clip(203+cloud//6-(xx-128)*.09,0,255)
moon=np.stack([shade,shade,np.clip(shade+12,0,255),m*255],axis=-1).astype('uint8')
add('moon_full',Image.fromarray(moon),'parallax','authored independent moon',pivot=[128,128],parallax=.03)
stars=Image.new('RGBA',(1920,410)); sd=ImageDraw.Draw(stars); pts=np.random.default_rng(10)
for j in range(118):
    x=int(pts.integers(4,1916));y=int(pts.integers(12,402));b=int(pts.integers(42,143));sd.point((x,y),fill=(180,201,233,b))
add('stars_overlay',stars,'parallax','authored independent stars',parallax=.03,tiling=1920)
for n,col,sig,ap in [('lantern_glow',(255,155,62),43,135),('warm_window_glow',(255,171,83),48,95)]:
    a=np.zeros((256,256,4),dtype=np.uint8);a[:,:,:3]=col;a[:,:,3]=(np.exp(-(rr**2)/(2*sig**2))*ap*(rr<126)).astype(np.uint8);add(n,Image.fromarray(a),'lighting','authored light overlay',pivot=[128,128],blend='add',mirror=True)
f=np.zeros((192,1024,4),dtype=np.uint8);f[:,:,:3]=(144,173,200)
for y in range(192):f[y,:,3]=int(58*math.exp(-((y-99)/42)**2))
add('ground_mist',Image.fromarray(f),'atmosphere','authored ground mist',parallax=.9,tiling=1024)
# Validate rendered tile pixels, not the inputs.
tests={}
for n,d in D.items():
 if d['repeat_x']:
    im=A[n].convert('RGBA'); a=np.asarray(im)
    delta=int(np.abs(a[:,0,:].astype(int)-a[:,-1,:]).max())
    tests[n]={'max_edge_delta':delta,'exact_outer_texel_match':delta==0}
    if n in ('stone_road','forest_ground','mountains_far','mountains_mid','forest_far'):
        tw=min(700,im.width); h=max(1,round(im.height*tw/im.width))
        strip=Image.new('RGBA',(tw*3,h),'#22354a')
        for i in range(3):strip.alpha_composite(size(im,tw,h),(i*tw,0))
        strip.convert('RGB').save(P/(n+'_three_repeats.jpg'),quality=89)
(M/'environment_manifest.json').write_text(json.dumps({'region':'ENV_01','units':'reference pixels','viewport':[1920,1080],'character_height':[280,320],'base_floor_height':450,'assets':list(D.values()),'tests':tests},indent=2))
(M/'connection_contract.json').write_text(json.dumps({'origin':'top left image pixels; pivots are local pixel points','door_height':374,'tile_pitch':256,'ground_surface_y':0,'floor_pitch':450,'roof_attaches_to':'wall.roof_seat','ladder_attaches_to':'climb_top / climb_bottom','layering':['sky','moon/stars','far mountains','mid mountains','forest','facades','terrain','traversal','lighting','foreground'],'world_sections':'unbounded sequence, no fixed map data shipped','transition_pairs':{p:('ground join module, with matching end pixels' if 'transition_'+p.replace('/','_') in A else 'not delivered') for p in ['village/forest','forest/mountain','mountain/cave','forest/bamboo','village/river','river/mountain','mountain/shrine']}},indent=2))
