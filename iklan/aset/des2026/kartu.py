import sys
from PIL import Image, ImageDraw, ImageFont, ImageEnhance
F="/usr/share/fonts/opentype/inter/"
def f(n,s): return ImageFont.truetype(F+n,s)
W,H=1080,1350
def cover(path,fx=0.5,fy=0.5):
    im=Image.open(path).convert("RGB"); w,h=im.size
    s=max(W/w,H/h); im=im.resize((round(w*s),round(h*s)),Image.LANCZOS)
    w,h=im.size; x=int((w-W)*fx); y=int((h-H)*fy)
    im=im.crop((x,y,x+W,y+H))
    im=ImageEnhance.Color(im).enhance(1.12); im=ImageEnhance.Contrast(im).enhance(1.05)
    return im
def grad(im,y0,y1,a1=235,top=False):
    ov=Image.new("L",(W,H),0); d=ImageDraw.Draw(ov)
    for y in range(H):
        if top: t=max(0,min(1,(y1-y)/(y1-y0)))
        else: t=max(0,min(1,(y-y0)/(y1-y0)))
        d.line([(0,y),(W,y)],fill=int(a1*t**1.3))
    black=Image.new("RGB",(W,H),(8,14,20)); return Image.composite(black,im,ov)
def pill(d,xy,text,font,bg,fg,pad=(26,14),r=40):
    x,y=xy; b=d.textbbox((0,0),text,font=font); tw,th=b[2]-b[0],b[3]-b[1]
    d.rounded_rectangle([x,y,x+tw+2*pad[0],y+th+2*pad[1]],r,fill=bg)
    d.text((x+pad[0]-b[0],y+pad[1]-b[1]),text,font=font,fill=fg); return x+tw+2*pad[0], y+th+2*pad[1]
KUNING=(255,206,46); GELAP=(10,20,28)
def kartu(src,out,nama,info,harga,fx=0.5,fy=0.5,hook=None,hook2=None,badge=True):
    im=cover(src,fx,fy); im=grad(im,720,1350)
    if hook: im=grad(im,0,520,240,top=True)
    im=im.convert("RGBA"); d=ImageDraw.Draw(im)
    if hook:
        y=70
        for ln in hook.split("\n"):
            d.text((64,y),ln,font=f("InterDisplay-Black.otf",84),fill="white",stroke_width=2,stroke_fill=(10,20,28)); y+=96
        if hook2: d.text((66,y+8),hook2,font=f("InterDisplay-ExtraBold.otf",50),fill=KUNING,stroke_width=3,stroke_fill=(10,20,28))
    elif badge:
        pill(d,(56,56),"PGV SERIES  ·  PUNCAK",f("InterDisplay-Bold.otf" if False else "InterDisplay-ExtraBold.otf",30),(10,20,28,190),"white",pad=(24,14))
    d.text((60,935),nama,font=f("InterDisplay-Black.otf",80),fill="white")
    d.text((62,1040),info,font=f("InterDisplay-Medium.otf",38),fill=(235,240,245))
    pill(d,(56,1110),harga,f("InterDisplay-Black.otf",46),KUNING,GELAP,pad=(30,16))
    d.text((62,1240),"Chat WA buat cek tanggal kosong  →",font=f("InterDisplay-SemiBold.otf",32),fill=(255,255,255))
    im.convert("RGB").save(out,quality=92)
if __name__=="__main__":
    S="/tmp/ik/src/"; O="/tmp/ik/out/"
    c=[("a69zeqn/00.jpg","1-adisa1.jpg","Villa PGV Adisa 1","40–50 orang  •  6 kamar  •  Private pool","Mulai Rp1,8 jt/malam",1.0,0.5),
       ("2d1ugjg/00.jpg","2-manulang.jpg","Villa PGV Manulang","80–100 orang  •  8 kamar  •  View gunung","Mulai Rp3,5 jt/malam",0.3,0.5),
       ("o949zhg/03.jpg","3-brajamusti.jpg","Villa PGV Brajamusti","100–150 orang  •  15 kamar  •  Lapang bola","Mulai Rp5 jt/malam",0.5,0.5),
       ("ii3tk51/00.jpg","4-tretes51.jpg","Villa PGV Tretes 51","25–35 orang  •  6 kamar  •  Private pool","Mulai Rp1,8 jt/malam",0.35,0.5,None,None,False),
       ("x4wuwba/01.jpg","5-bali1.jpg","Villa PGV Bali 1","15–25 orang  •  4 kamar  •  Private pool","Mulai Rp1,5 jt/malam",0.5,0.5),
       ("s8g63dm/00.jpg","6-bali2.jpg","Villa PGV Bali 2","20–25 orang  •  5 kamar  •  Private pool","Mulai Rp1,5 jt/malam",0.3,0.5)]
    for t in c: kartu(S+t[0],O+t[1],*t[2:])
    kartu(S+"a69zeqn/00.jpg",O+"single-adisa1.jpg","Villa PGV Adisa 1","Private pool  •  Billiard  •  Karaoke  •  BBQ","Mulai Rp1,8 jt/malam",1.0,0.5,
          hook="Liburan rame-rame\nke Puncak?",hook2="Villa private pool muat 50 orang")
