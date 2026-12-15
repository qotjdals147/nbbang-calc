from PIL import Image, ImageDraw, ImageFont

F700 = '/workspace/fonts/NotoSansKR-700.ttf'
F500 = '/workspace/fonts/NotoSansKR-500.ttf'
ACC = '#0F766E'
DARK = '#0B1220'
SUB = '#42505F'

W, H = 1200, 630
img = Image.new('RGB', (W, H), '#FFFFFF')
d = ImageDraw.Draw(img)

# 배경: 위 흰색 → 아래 옅은 청록
for y in range(H):
    t = y / H
    r = int(255 - t * 20)
    g = int(255 - t * 8)
    b = int(255 - t * 6)
    d.line([(0, y), (W, y)], fill=(r, g, b))

d.rectangle([0, 0, W, 18], fill=ACC)


def f(path, size):
    return ImageFont.truetype(path, size)


d.text((72, 58), '앱팩 · 모임 정산', font=f(F700, 32), fill=ACC)
d.text((72, 108), '엔빵 계산소', font=f(F700, 84), fill=DARK)
d.text((72, 236), '1차·2차 차등 정산 계산기', font=f(F700, 46), fill=DARK)

d.text((72, 312), '2차 늦참자·술 안 마신 사람만 빼고 나누고', font=f(F500, 32), fill=SUB)
d.text((72, 356), '누가 누구에게 얼마 보낼지 최소 이체로 정리', font=f(F500, 32), fill=SUB)

# 예시 배지: 2차 84,000원 / 3명 · 준호 술 X
d.rounded_rectangle([72, 430, 596, 552], radius=22, fill='#E6F4F1', outline='#7CC8BC', width=3)
d.text((98, 448), '2차 84,000원 · 3명', font=f(F700, 40), fill='#0A5A54')
d.text((98, 498), '민수·지혜 30,000원 · 준호 24,000원', font=f(F500, 27), fill='#0A5A54')

d.rounded_rectangle([620, 430, 1128, 552], radius=22, fill='#FFF7ED', outline='#F0B472', width=3)
d.text((646, 448), '정산 영수증 이미지', font=f(F700, 40), fill='#8A4B06')
d.text((646, 498), '카톡에 바로 붙여 넣기 · 계좌 복사', font=f(F500, 27), fill='#8A4B06')

d.text((72, 588), 'nbbang-calc.pages.dev', font=f(F700, 26), fill=ACC)
d.text((700, 588), '무료 · 회원가입 없음', font=f(F500, 26), fill='#64748B')

img.save('/workspace/apps/nbbang-calc/og.png', optimize=True)
print('saved', img.size)
