"""Draws the app icon and top shelf images from the site's favicon (client/public/favicon.svg),
with one parallax layer per card.

From tvos/ (needs cairo: `brew install cairo`):
    DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib uv run --with cairosvg python scripts/make-icon.py App/Assets.xcassets
"""
import json,os,sys
import cairosvg
A=sys.argv[1]
def w(p,d): os.makedirs(p,exist_ok=True); json.dump(d,open(p+'/Contents.json','w'),indent=2)
info={"author":"xcode","version":1}
w(A,{"info":info})
B=A+'/App Icon & Top Shelf Image.brandassets'
paper='<rect x="26" y="13" width="28" height="38" rx="5" fill="#F5F2EA" transform="rotate(12 40 32)"/>'
pink='<g transform="rotate(-6 25 32)"><rect x="11" y="12" width="29" height="40" rx="5" fill="#FF48B0"/><rect x="16" y="35" width="19" height="6" rx="1" fill="#14183A"/></g>'
bg='<rect x="-500" y="-500" width="1000" height="1000" fill="#1B2B6B"/>'
def png(path,body,W,H,zoom=1.15):
    h=64*zoom; v=h*W/H
    cairosvg.svg2png(bytestring=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{32.5-v/2} {32-h/2} {v} {h}">{body}</svg>'.encode(),write_to=path,output_width=W,output_height=H)
def stack(name,W,H,scales):
    S=f'{B}/{name}.imagestack'
    layers=[("Front",pink),("Middle",paper),("Back",bg)]
    w(S,{"info":info,"layers":[{"filename":n+".imagestacklayer"} for n,_ in layers]})
    for n,b in layers:
        w(f'{S}/{n}.imagestacklayer',{"info":info}); I=f'{S}/{n}.imagestacklayer/Content.imageset'
        w(I,{"info":info,"images":[{"idiom":"tv","filename":f"{n}@{s}x.png","scale":f"{s}x"} for s in scales]})
        for s in scales: png(f'{I}/{n}@{s}x.png',b,W*s,H*s)
def shelf(name,W,H):
    I=f'{B}/{name}.imageset'
    w(I,{"info":info,"images":[{"idiom":"tv","filename":f"shelf@{s}x.png","scale":f"{s}x"} for s in (1,2)]})
    for s in (1,2): png(f'{I}/shelf@{s}x.png',bg+paper+pink,W*s,H*s,1.4)
stack("App Icon",400,240,(1,2)); stack("App Icon - App Store",1280,768,(1,))
shelf("Top Shelf Image",1920,720); shelf("Top Shelf Image Wide",2320,720)
w(B,{"info":info,"assets":[
 {"filename":"App Icon - App Store.imagestack","idiom":"tv","role":"primary-app-icon","size":"1280x768"},
 {"filename":"App Icon.imagestack","idiom":"tv","role":"primary-app-icon","size":"400x240"},
 {"filename":"Top Shelf Image Wide.imageset","idiom":"tv","role":"top-shelf-image-wide","size":"2320x720"},
 {"filename":"Top Shelf Image.imageset","idiom":"tv","role":"top-shelf-image","size":"1920x720"}]})
