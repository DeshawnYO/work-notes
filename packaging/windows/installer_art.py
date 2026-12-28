"""Render studio-grade installer artwork and 5 progress story cards for Puppy Assistant."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont


def _load_fonts():
    font_dir = Path("C:/Windows/Fonts")
    reg_path = font_dir / ("msyh.ttc" if (font_dir / "msyh.ttc").exists() else "simhei.ttf")
    bold_path = font_dir / ("msyhbd.ttc" if (font_dir / "msyhbd.ttc").exists() else reg_path.name)
    return {
        "hero_title": ImageFont.truetype(str(bold_path), 26),
        "hero_sub": ImageFont.truetype(str(reg_path), 13),
        "hero_badge": ImageFont.truetype(str(bold_path), 10),
        "hero_chip": ImageFont.truetype(str(reg_path), 11),
        "slide_step": ImageFont.truetype(str(bold_path), 24),
        "slide_title": ImageFont.truetype(str(bold_path), 35),
        "slide_body": ImageFont.truetype(str(reg_path), 27),
    }


def _render_welcome(dog_src: Image.Image, fonts: dict, output: Path):
    w, h = 328, 628
    canvas = Image.new("RGBA", (w, h), (19, 52, 43, 255))
    draw = ImageDraw.Draw(canvas)

    # Rich celadon-emerald vertical gradient
    top_rgb = (19, 52, 43)
    mid_rgb = (27, 79, 65)
    bot_rgb = (22, 62, 51)
    for y in range(h):
        t = y / (h - 1)
        if t < 0.55:
            k = t / 0.55
            c = tuple(round(a * (1 - k) + b * k) for a, b in zip(top_rgb, mid_rgb))
        else:
            k = (t - 0.55) / 0.45
            c = tuple(round(a * (1 - k) + b * k) for a, b in zip(mid_rgb, bot_rgb))
        draw.line((0, y, w, y), fill=c + (255,))

    # Subtle decorative orbital rings
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    od.ellipse((-40, 70, 368, 478), outline=(255, 246, 229, 22), width=1)
    od.ellipse((8, 118, 320, 430), outline=(255, 246, 229, 34), width=1)
    od.ellipse((50, -70, 390, 210), fill=(116, 198, 168, 22))
    od.ellipse((-70, 430, 240, 690), fill=(240, 206, 152, 20))

    # Top eyebrow capsule
    od.rounded_rectangle((68, 46, 260, 72), radius=13, fill=(255, 255, 255, 24), outline=(255, 255, 255, 52), width=1)
    od.text((164, 59), "LOCAL WORK COMPANION", anchor="mm", font=fonts["hero_badge"], fill=(235, 247, 242, 235))

    # Layered warm cream portrait medallion
    od.ellipse((38, 128, 290, 380), fill=(245, 234, 214, 42))
    od.ellipse((48, 138, 280, 370), fill=(249, 241, 226, 255), outline=(255, 250, 242, 255), width=4)
    od.ellipse((56, 146, 272, 362), outline=(221, 204, 178, 180), width=1)

    canvas = Image.alpha_composite(canvas, overlay)

    dog = dog_src.copy()
    dog.thumbnail((206, 206), Image.Resampling.LANCZOS)
    canvas.paste(dog, ((w - dog.width) // 2, 152 + (206 - dog.height) // 2), dog)

    draw = ImageDraw.Draw(canvas)
    draw.text((164, 418), "Puppy Assistant", anchor="mm", font=fonts["hero_title"], fill=(255, 249, 239, 255))
    draw.text((164, 452), "懂跟进、会写汇报的本机工作搭子", anchor="mm", font=fonts["hero_sub"], fill=(208, 230, 222, 255))

    # Three capability pills
    chips = [("本机记录", 26, 114), ("主动盯闭环", 120, 206), ("Ctrl+J 对话", 212, 302)]
    chip_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    cd = ImageDraw.Draw(chip_layer)
    for label, x1, x2 in chips:
        cd.rounded_rectangle((x1, 486, x2, 514), radius=14, fill=(255, 255, 255, 26), outline=(255, 255, 255, 58), width=1)
        cd.text(((x1 + x2) // 2, 500), label, anchor="mm", font=fonts["hero_chip"], fill=(242, 250, 246, 255))
    cd.text((164, 575), "点点我，听听这次的新本领", anchor="mm", font=fonts["hero_sub"], fill=(212, 243, 226, 255))
    canvas = Image.alpha_composite(canvas, chip_layer)
    canvas.convert("RGB").save(output / "installer-welcome.bmp")


def _render_small(dog_src: Image.Image, output: Path):
    # Pure white outer background blends seamlessly with Inno Setup modern white header
    size = 220
    canvas = Image.new("RGBA", (size, size), (255, 255, 255, 255))
    draw = ImageDraw.Draw(canvas)
    draw.rounded_rectangle((14, 14, size - 15, size - 15), radius=52, fill=(245, 240, 230, 255), outline=(222, 212, 194, 255), width=3)
    dog = dog_src.copy()
    dog.thumbnail((168, 168), Image.Resampling.LANCZOS)
    canvas.paste(dog, ((size - dog.width) // 2, (size - dog.height) // 2 + 2), dog)
    small = canvas.resize((110, 110), Image.Resampling.LANCZOS).convert("RGB")
    small.save(output / "installer-small.bmp")


def _render_slides(root, fonts, output):
    # Reuse the poses shown on the desktop. All text is local and font-measured.
    stories = [
        ("curious", "首页", "本周日期居中显示",
         "窗口越宽，能看到的日期越多。", "点选中的日期就能打开日历。"),
        ("lie", "汇报提醒", "有进展，再提醒",
         "先看主要事项和汇报提纲。", "点「整理汇报」即可修改草稿。"),
        ("sit", "工作习惯", "用一句话安排工作",
         "每周可以选多日，每天可以设多个时间。", "核对执行预览，再保存习惯。"),
        ("happy", "AI 决策", "让助手接手日常核准",
         "在「工作习惯」开启自主决策。", "自动跟进和核准草稿，外发仍需授权。"),
        ("sleep", "Writing", "把随手记录写进文章",
         "可追加到已有文章，也能新建一篇。", "写下标题后，还可以让 AI 帮你润色。"),
    ]
    for idx, (pose,topic,title,line1,line2) in enumerate(stories,1):
        canvas=Image.new("RGBA",(1080,300),"white")
        draw=ImageDraw.Draw(canvas)
        bg=["#E7F5ED","#FCF2DB","#EDF1FC","#FCF2DB","#E7F5ED"][idx-1]
        draw.rounded_rectangle((1,1,1078,298),28,fill=bg)
        draw.ellipse((42,232,256,252),fill="#D6E2D8")
        with Image.open(root / f"static/floating-pet/real-{pose}.png") as sheet:
            x=(sheet.width//256//3)*256
            dog=sheet.crop((x,0,x+256,200)).convert("RGBA")
        dog=dog.crop(dog.getbbox())
        scale=min(250/dog.width,215/dog.height)
        dog=dog.resize((round(dog.width*scale),round(dog.height*scale)),Image.Resampling.LANCZOS)
        canvas.alpha_composite(dog,(150-dog.width//2,246-dog.height))
        draw.rounded_rectangle((290,25,1054,275),24,fill="white")
        draw.polygon([(268,154),(300,125),(300,164)],fill="white")
        for y,text,key,color in [(68,f"Puppy   /   {topic}","slide_step","#187250"),
                (121,title,"slide_title","#15392E"),(183,line1,"slide_body","#354F46"),(228,line2,"slide_body","#354F46")]:
            font=fonts[key]
            if draw.textlength(text,font=font)>700:raise ValueError("安装卡片文字过长："+text)
            draw.text((325,y),text,anchor="lm",font=font,fill=color)
        canvas.convert("RGB").save(output / f"slide-{idx}.bmp")


def render(root, output):
    root = Path(root)
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    dog = Image.open(root / "static/dog-assistant.png").convert("RGBA")
    fonts = _load_fonts()
    _render_welcome(dog, fonts, output)
    _render_small(dog, output)
    _render_slides(root, fonts, output)
