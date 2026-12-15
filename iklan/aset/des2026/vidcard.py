from PIL import Image, ImageDraw, ImageFont, ImageEnhance
F="/usr/share/fonts/opentype/inter/"
f=lambda n,s: ImageFont.truetype(F+n,s)
KUN=(255,206,46); G=(10,20,28)
# banner CTA transparan 1080x1920
b=Image.new("RGBA",(1080,1920),(0,0,0,0)); d=ImageDraw.Draw(b)
d.rounded_rectangle([70,1470,1010,1700],40,fill=KUN)
def c(d,y,t,fn,fill):
    w=d.textlength(t,font=fn); d.text(((1080-w)/2,y),t,font=fn,fill=fill)
c(d,1500,"Klik \"Kirim Pesan\" 👇".replace(" 👇",""),f("InterDisplay-Black.otf",72),G)
c(d,1600,"cek villa kosong tahun baru",f("InterDisplay-ExtraBold.otf",52),G)
b.save("/tmp/vid/banner.png")
# end card
im=Image.open("/tmp/ik/src/a69zeqn/00.jpg").convert("RGB"); w,h=im.size; s=1920/h
im=im.resize((round(w*s),1920)); x=im.width-1080; im=im.crop((x,0,x+1080,1920))
im=ImageEnhance.Brightness(im).enhance(0.55)
d=ImageDraw.Draw(im)
c(d,330,"Villa tahun baru",f("InterDisplay-Black.otf",100),"white")
c(d,450,"MASIH ADA!",f("InterDisplay-Black.otf",120),KUN)
c(d,640,"Tinggal beberapa villa lagi",f("InterDisplay-SemiBold.otf",50),"white")
c(d,710,"private pool • muat sampai 150 orang",f("InterDisplay-SemiBold.otf",50),"white")
d.rounded_rectangle([90,1420,990,1640],40,fill=KUN)
c(d,1450,"Chat WA sekarang",f("InterDisplay-Black.otf",80),G)
c(d,1555,"sebelum tanggalnya full",f("InterDisplay-ExtraBold.otf",50),G)
c(d,1760,"PuncakGoVillas  •  0889-3939-090",f("InterDisplay-SemiBold.otf",42),"white")
im.save("/tmp/vid/endcard.png")
