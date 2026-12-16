from pathlib import Path
from PIL import Image,ImageDraw
import json,csv,numpy as np
R=Path(__file__).resolve().parents[1];M=R/'metadata';P=R/'previews';d=json.loads((M/'environment_manifest.json').read_text());a={p['id']:p for p in d['assets']}
images={n:Image.open(R/x['file']).convert('RGBA') for n,x in a.items()}
for n,x in a.items():
    im=images[n];assert im.size==tuple(x['size']) and max(im.size)<=2048
    pix=np.array(im).astype(int)
    pink=(np.minimum(pix[:,:,0],pix[:,:,2])-pix[:,:,1]>100)&(pix[:,:,3]>200)
    assert not pink.any(), (n,int(pink.sum()))
trans=[n for n,x in a.items() if x['category']=='transition']
proof=Image.new('RGB',(828,100*7+36),'#141f2e');p=ImageDraw.Draw(proof)
p.text((18,9),'BIOME JOIN CHECK | existing material → transition → existing material',fill='#ffdfaa')
rows=[]
for j,n in enumerate(n for n in trans if n in ['transition_village_forest','transition_forest_mountain','transition_mountain_cave','transition_forest_bamboo','transition_village_river','transition_river_mountain','transition_mountain_shrine']):
    left,right=(a[n]['sockets'][k] for k in ('left','right'))
    for k,key in enumerate([left,n,right]):
        proof.paste(images[key].crop((0,0,256,66)).convert('RGB'),(20+k*256,36+j*100))
    p.text((22,106+j*100),n.removeprefix('transition_').replace('_',' / '),fill='#f1e5d4')
for n in trans:
    l,r=(a[n]['sockets'][k] for k in ('left','right'))
    L,C,E=map(lambda k:np.asarray(images[k]),(l,n,r))
    assert np.array_equal(L[:,-1],C[:,0]) and np.array_equal(C[:,-1],E[:,0]),n
    rows.append(n)
proof.save(P/'seven_biome_joins.jpg',quality=91,subsampling=0)
alpha=[n for n,x in a.items() if x['alpha']!='opaque' and x['category'] in ('architecture','traversal','attachment','foreground','prop','scenery')]
for label,col in [('black','#000000'),('white','#ffffff'),('gray','#808080'),('gameplay','#263958')]:
    c=Image.new('RGB',(1320,170*((len(alpha)+5)//6)),col); dd=ImageDraw.Draw(c); ink='#272727' if label=='white' else '#eee2c6'
    for i,n in enumerate(alpha):
        s=images[n].copy();s.thumbnail((207,136))
        x=i%6*220;y=i//6*170;c.paste(s,(x+(220-s.width)//2,y+(138-s.height)//2),s);dd.text((x+8,y+142),n,fill=ink)
    c.save(P/f'alpha_{label}.jpg',quality=87)
out={'texture_count':len(a),'source_atlases':len(list((R/'sources').glob('*.webp'))),'decoded_rgba_mib_all_textures':round(sum(x['decoded_rgba_bytes'] for x in a.values())/2**20,2),'mirroring':'See per-asset manifest flag','transition_variants_with_both_joins_verified':len(rows),'max_runtime_dimension':max(max(im.size) for im in images.values()),'in_engine_test':False,'mobile_runtime_test':False}
(M/'qa_summary.json').write_text(json.dumps(out,indent=2))
with (M/'asset_checklist.csv').open('w',newline='') as f:
    w=csv.writer(f);w.writerow(['asset','category','source','width','height','alpha','mirror_x','visual_status','engine_status'])
    for n,x in a.items():w.writerow([n,x['category'],x['source'],*x['size'],x['alpha'],x['mirror_x'],'REVIEWED_PROTOTYPE','NOT TESTED'])
print(json.dumps(out))
